import type { Socket } from 'socket.io';
import { z } from 'zod';
import {
  geoService,
  type BikeType,
  type VehicleClass,
  type VehicleFuelType,
} from './geo.service.js';
import { supabaseAdmin } from '../../config/supabase.js';
import { redis } from '../../config/redis.js';
import { logger } from '../../config/logger.js';
import { sendPushNotification } from '../../utils/push.js';
import type { TypedSocketServer } from '../../sockets/index.js';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from '../../sockets/events.js';

const APPROACHING_RADIUS_METERS = 500;
const VEHICLE_SPEC_CACHE_TTL_SEC = 300;
const DELIVERY_OWNER_CACHE_TTL_SEC = 30;
const DELIVERY_OWNER_NEGATIVE_TTL_SEC = 5;
const ACTIVE_TELEMETRY_STATUSES = new Set([
  'ASSIGNED',
  'RIDER_AT_PICKUP',
  'PICKED_UP',
  'IN_TRANSIT',
  'RIDER_AT_DROPOFF',
]);

async function verifyCourierOwnsActiveDelivery(
  deliveryId: string,
  riderProfileId: string
): Promise<boolean> {
  const cacheKey = 'delivery:owner:' + deliveryId;
  try {
    const cached = await redis.get(cacheKey);
    if (cached !== null) {
      return cached !== 'NONE' && cached === riderProfileId;
    }
  } catch {
    // Fall through to DB lookup
  }

  const { data: delivery, error } = await supabaseAdmin
    .from('deliveries')
    .select('rider_id, status')
    .eq('id', deliveryId)
    .maybeSingle();

  if (error) {
    logger.warn({ err: error, deliveryId, riderProfileId }, 'Telemetry ownership lookup failed');
    return false;
  }

  const isActive =
    Boolean(delivery?.rider_id) &&
    ACTIVE_TELEMETRY_STATUSES.has(String(delivery?.status ?? ''));

  if (!isActive || !delivery?.rider_id) {
    await redis
      .set(cacheKey, 'NONE', 'EX', DELIVERY_OWNER_NEGATIVE_TTL_SEC)
      .catch(() => undefined);
    return false;
  }

  const ownerId = String(delivery.rider_id);
  await redis
    .set(cacheKey, ownerId, 'EX', DELIVERY_OWNER_CACHE_TTL_SEC)
    .catch(() => undefined);

  return ownerId === riderProfileId;
}

interface CachedVehicleSpec {
  vehicleClass: VehicleClass;
  bikeType: BikeType | null;
  fuelType: VehicleFuelType;
}

const LOCATION_MIN_INTERVAL_MS = 1000;
const STATUS_TOGGLE_MIN_INTERVAL_MS = 1500;

const cityCodeEnum = z.enum(['LOS', 'ABV', 'PHC']);
type SupportedCityCode = z.infer<typeof cityCodeEnum>;

const locationSchema = z.object({
  cityCode: cityCodeEnum,
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  heading: z.number().finite().min(0).max(360).optional(),
  speedKmh: z.number().finite().min(0).max(200).optional(),
  vehicleClass: z.enum(['BIKE', 'MINI_VAN', 'TRUCK']),
  bikeType: z.enum(['MOTORCYCLE', 'BICYCLE']).optional().nullable(),
  fuelType: z.enum(['PMS', 'CNG', 'EV', 'PEDAL']).optional(),
  activeDeliveryId: z.string().uuid().optional(),
});

const statusToggleSchema = z.object({
  isOnline: z.boolean(),
  cityCode: cityCodeEnum,
});

async function getAuthoritativeVehicleSpec(
  riderProfileId: string,
  fallbackClass: VehicleClass
): Promise<CachedVehicleSpec> {
  const cacheKey = `courier:vehicle:${riderProfileId}`;
  try {
    const cached = await redis.get(cacheKey);
    if (cached) {
      return JSON.parse(cached) as CachedVehicleSpec;
    }
  } catch {
    // Fall through to DB lookup
  }

  const { data: vehicle } = await supabaseAdmin
    .from('fleet_vehicles')
    .select('vehicle_class, bike_type, fuel_type')
    .eq('rider_id', riderProfileId)
    .eq('is_active', true)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const vehicleClass = (vehicle?.vehicle_class ?? fallbackClass) as VehicleClass;
  const spec: CachedVehicleSpec = {
    vehicleClass,
    bikeType:
      vehicleClass === 'BIKE'
        ? vehicle?.bike_type === 'BICYCLE'
          ? 'BICYCLE'
          : 'MOTORCYCLE'
        : null,
    fuelType: (vehicle?.fuel_type ?? 'PMS') as VehicleFuelType,
  };

  if (vehicle) {
    await redis
      .set(cacheKey, JSON.stringify(spec), 'EX', VEHICLE_SPEC_CACHE_TTL_SEC)
      .catch(() => undefined);
  }

  return spec;
}

function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function toValidPoint(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  const latNum = typeof lat === 'number' ? lat : typeof lat === 'string' && lat.trim() !== '' ? Number(lat) : NaN;
  const lngNum = typeof lng === 'number' ? lng : typeof lng === 'string' && lng.trim() !== '' ? Number(lng) : NaN;
  if (
    !Number.isFinite(latNum) ||
    !Number.isFinite(lngNum) ||
    Math.abs(latNum) > 90 ||
    Math.abs(lngNum) > 180
  ) {
    return null;
  }
  return { lat: latNum, lng: lngNum };
}

function parsePoint(raw: unknown): { lat: number; lng: number } | null {
  if (!raw) return null;

  if (typeof raw === 'object') {
    const obj = raw as {
      coordinates?: unknown;
      lat?: unknown;
      lng?: unknown;
      latitude?: unknown;
      longitude?: unknown;
    };
    if (Array.isArray(obj.coordinates) && obj.coordinates.length >= 2) {
      return toValidPoint(obj.coordinates[1], obj.coordinates[0]);
    }
    return toValidPoint(obj.lat ?? obj.latitude, obj.lng ?? obj.longitude);
  }

  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();

  if (trimmed.startsWith('{')) {
    try {
      return parsePoint(JSON.parse(trimmed));
    } catch {
      return null;
    }
  }

  const wktMatch = trimmed.match(
    /POINT\s*(?:ZM|Z|M)?\s*\(\s*([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/i
  );
  if (wktMatch) {
    return toValidPoint(wktMatch[2], wktMatch[1]);
  }

  if (
    /^[0-9a-fA-F]+$/.test(trimmed) &&
    trimmed.length >= 42 &&
    trimmed.length % 2 === 0
  ) {
    const buf = Buffer.from(trimmed, 'hex');
    const endian = buf[0];
    if (endian !== 0 && endian !== 1) return null;

    const littleEndian = endian === 1;
    const geomType = littleEndian ? buf.readUInt32LE(1) : buf.readUInt32BE(1);
    const baseType = geomType & 0x1fffffff;
    const isPoint =
      baseType === 1 ||
      baseType === 1001 ||
      baseType === 2001 ||
      baseType === 3001;
    if (!isPoint) return null;

    const hasSrid = (geomType & 0x20000000) !== 0;
    const offset = hasSrid ? 9 : 5;
    if (buf.length < offset + 16) return null;

    const lng = littleEndian ? buf.readDoubleLE(offset) : buf.readDoubleBE(offset);
    const lat = littleEndian ? buf.readDoubleLE(offset + 8) : buf.readDoubleBE(offset + 8);
    return toValidPoint(lat, lng);
  }

  return null;
}

async function checkAndNotifyApproaching(
  deliveryId: string,
  riderLat: number,
  riderLng: number
): Promise<void> {
  const pickupDedupeKey = `notify:approaching_pickup:${deliveryId}`;
  const dropoffDedupeKey = `notify:approaching:${deliveryId}`;
  const [pickupSent, dropoffSent] = await redis.mget(pickupDedupeKey, dropoffDedupeKey);
  if (pickupSent && dropoffSent) return;

  const { data: delivery } = await supabaseAdmin
    .from('deliveries')
    .select('id, tracking_code, sender_id, status, pickup_location, pickup_address, dropoff_location, dropoff_address')
    .eq('id', deliveryId)
    .maybeSingle();

  if (!delivery) return;

  if (delivery.status === 'ASSIGNED') {
    if (pickupSent) return;
    const pickup = parsePoint(delivery.pickup_location);
    if (!pickup) return;

    const distance = haversineMeters(riderLat, riderLng, pickup.lat, pickup.lng);
    if (distance > APPROACHING_RADIUS_METERS) return;

    const locked = await redis.set(pickupDedupeKey, '1', 'EX', 3600, 'NX');
    if (locked !== 'OK') return;

    await sendPushNotification({
      userId: delivery.sender_id,
      title: 'Rider is almost at pickup',
      body: `Your courier is less than 500m from ${delivery.pickup_address}. Have your parcel and 4-digit pickup PIN ready.`,
      data: {
        deliveryId: delivery.id,
        trackingCode: delivery.tracking_code,
        type: 'RIDER_APPROACHING_PICKUP',
      },
    });
    return;
  }

  if (!['PICKED_UP', 'IN_TRANSIT'].includes(delivery.status) || dropoffSent) {
    return;
  }

  const dropoff = parsePoint(delivery.dropoff_location);
  if (!dropoff) return;

  const distance = haversineMeters(riderLat, riderLng, dropoff.lat, dropoff.lng);
  if (distance > APPROACHING_RADIUS_METERS) return;

  const locked = await redis.set(dropoffDedupeKey, '1', 'EX', 3600, 'NX');
  if (locked !== 'OK') return;

  await sendPushNotification({
    userId: delivery.sender_id,
    title: 'Rider is almost there',
    body: `Your courier is less than 500m from ${delivery.dropoff_address}. Get the 4-digit delivery PIN ready.`,
    data: {
      deliveryId: delivery.id,
      trackingCode: delivery.tracking_code,
      type: 'RIDER_APPROACHING',
    },
  });
}

export const registerTelemetryHandlers = (
  io: TypedSocketServer,
  socket: Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
): void => {
  const user = socket.data.user;
  let lastLocationAt = 0;
  let lastToggleAt = 0;
  let activeCityCode: SupportedCityCode | null = null;

  socket.on('courier:location:update', async (rawPayload) => {
    if (user.role !== 'RIDER' || !user.rider_profile_id || user.rider_kyc_status !== 'APPROVED') {
      return;
    }

    const now = Date.now();
    if (now - lastLocationAt < LOCATION_MIN_INTERVAL_MS) return;

    const parsed = locationSchema.safeParse(rawPayload);
    if (!parsed.success) return;
    lastLocationAt = now;

    const payload = parsed.data;

    try {
      const spec = await getAuthoritativeVehicleSpec(
        user.rider_profile_id,
        payload.vehicleClass
      );

      await geoService.updateCourierLocation({
        riderProfileId: user.rider_profile_id,
        cityCode: payload.cityCode,
        lat: payload.lat,
        lng: payload.lng,
        vehicleClass: spec.vehicleClass,
        bikeType: spec.bikeType,
        fuelType: spec.fuelType,
        heading: payload.heading,
      });

        (io as unknown as { to: (r: string) => { emit: (e: string, p: unknown) => void } })
          .to('admin:live')
          .emit('admin:courier_telemetry', {
            riderProfileId: user.rider_profile_id,
            fullName: user.full_name,
            cityCode: payload.cityCode,
            vehicleClass: spec.vehicleClass,
            bikeType: spec.bikeType,
            fuelType: spec.fuelType,
            lat: payload.lat,
            lng: payload.lng,
            heading: payload.heading ?? null,
            activeDeliveryId: payload.activeDeliveryId ?? null,
            timestamp: new Date().toISOString(),
          });

      if (payload.activeDeliveryId) {
        const ownsActiveDelivery = await verifyCourierOwnsActiveDelivery(
          payload.activeDeliveryId,
          user.rider_profile_id
        );
        if (ownsActiveDelivery) {
          io.to('delivery:' + payload.activeDeliveryId).emit('delivery:courier_telemetry', {
            deliveryId: payload.activeDeliveryId,
            lat: payload.lat,
            lng: payload.lng,
            heading: payload.heading,
            timestamp: new Date().toISOString(),
          });

          void checkAndNotifyApproaching(
            payload.activeDeliveryId,
            payload.lat,
            payload.lng
          ).catch((err) => {
            logger.error(
              { err, deliveryId: payload.activeDeliveryId },
              'Approaching proximity notification failed'
            );
          });
        }
      }
    } catch (err) {
      logger.error({ err, riderId: user.rider_profile_id }, 'Telemetry update failed');
    }
  });

  socket.on('courier:status:toggle', async (rawPayload) => {
    if (user.role !== 'RIDER' || !user.rider_profile_id || user.rider_kyc_status !== 'APPROVED') {
      socket.emit('socket:error', {
        code: 'RIDER_UNAPPROVED',
        message: 'Only KYC-approved riders can toggle online availability.',
      });
      return;
    }

    const now = Date.now();
    if (now - lastToggleAt < STATUS_TOGGLE_MIN_INTERVAL_MS) return;

    const parsed = statusToggleSchema.safeParse(rawPayload);
    if (!parsed.success) {
      socket.emit('socket:error', {
        code: 'INVALID_STATUS_PAYLOAD',
        message: 'Invalid online status update payload.',
      });
      return;
    }
    lastToggleAt = now;

    const { isOnline, cityCode } = parsed.data;

    try {
      if (isOnline) {
        const [{ data: liveUser }, { data: liveRider }] = await Promise.all([
          supabaseAdmin
            .from('users')
            .select('is_active, deleted_at')
            .eq('id', user.id)
            .maybeSingle(),
          supabaseAdmin
            .from('rider_profiles')
            .select('kyc_status')
            .eq('id', user.rider_profile_id)
            .maybeSingle(),
        ]);

        const stillAllowed =
          Boolean(liveUser?.is_active) &&
          !liveUser?.deleted_at &&
          liveRider?.kyc_status === 'APPROVED';

        if (!stillAllowed) {
          user.rider_kyc_status = liveRider?.kyc_status;
          if (activeCityCode) {
            await socket.leave(`city:${activeCityCode}:riders`);
            await geoService.removeCourierFromRadar(user.rider_profile_id, activeCityCode);
            activeCityCode = null;
          }
          await supabaseAdmin
            .from('rider_profiles')
            .update({ is_online: false })
            .eq('id', user.rider_profile_id);
          socket.emit('socket:error', {
            code: 'RIDER_UNAPPROVED',
            message: 'Your account is not eligible to go online.',
          });
          return;
        }
      }

      const { error: updateError } = await supabaseAdmin
        .from('rider_profiles')
        .update({ is_online: isOnline })
        .eq('id', user.rider_profile_id);

      if (updateError) {
        logger.error({ err: updateError, riderId: user.rider_profile_id }, 'Rider status update failed');
        socket.emit('socket:error', {
          code: 'STATUS_UPDATE_FAILED',
          message: 'Could not update availability right now.',
        });
        return;
      }

      if (isOnline) {
        if (activeCityCode && activeCityCode !== cityCode) {
          await socket.leave(`city:${activeCityCode}:riders`);
          await geoService.removeCourierFromRadar(user.rider_profile_id, activeCityCode);
        }
        await socket.join(`city:${cityCode}:riders`);
        activeCityCode = cityCode;
      } else {
        if (activeCityCode && activeCityCode !== cityCode) {
          await socket.leave(`city:${activeCityCode}:riders`);
          await geoService.removeCourierFromRadar(user.rider_profile_id, activeCityCode);
        }
        await socket.leave(`city:${cityCode}:riders`);
        await geoService.removeCourierFromRadar(user.rider_profile_id, cityCode);
        activeCityCode = null;
      }
    } catch (err) {
      logger.error({ err, riderId: user.rider_profile_id }, 'Courier status toggle error');
      socket.emit('socket:error', {
        code: 'STATUS_UPDATE_FAILED',
        message: 'Could not update availability right now.',
      });
    }
  });

  socket.on('disconnect', () => {
    activeCityCode = null;
    lastLocationAt = 0;
    lastToggleAt = 0;
  });
};