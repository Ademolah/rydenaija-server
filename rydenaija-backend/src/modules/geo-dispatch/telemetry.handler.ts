import type { Socket } from 'socket.io';
import { z } from 'zod';
import { geoService } from './geo.service';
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

const locationSchema = z.object({
  cityCode: z.enum(['LOS', 'ABV', 'PHC']),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  heading: z.number().min(0).max(360).optional(),
  speedKmh: z.number().min(0).max(200).optional(),
  vehicleClass: z.enum(['BIKE', 'MINI_VAN', 'TRUCK']),
  activeDeliveryId: z.string().uuid().optional(),
});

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

function parsePoint(raw: unknown): { lat: number; lng: number } | null {
  if (!raw) return null;

  // PostgREST / GeoJSON format: { type: 'Point', coordinates: [lng, lat] }
  if (
    typeof raw === 'object' &&
    'coordinates' in raw &&
    Array.isArray((raw as { coordinates: unknown[] }).coordinates)
  ) {
    const [lng, lat] = (raw as { coordinates: number[] }).coordinates;
    if (typeof lat === 'number' && typeof lng === 'number') return { lat, lng };
  }

  // WKT format: "POINT(lng lat)" or "SRID=4326;POINT(lng lat)"
  if (typeof raw === 'string') {
    const match = raw.match(/POINT\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)/i);
    if (match) {
      return { lng: Number(match[1]), lat: Number(match[2]) };
    }
  }

  return null;
}

async function checkAndNotifyApproaching(
  deliveryId: string,
  riderLat: number,
  riderLng: number
): Promise<void> {
  const dedupeKey = `notify:approaching:${deliveryId}`;
  const alreadySent = await redis.get(dedupeKey);
  if (alreadySent) return;

  const { data: delivery } = await supabaseAdmin
    .from('deliveries')
    .select('id, sender_id, status, dropoff_location, dropoff_address')
    .eq('id', deliveryId)
    .single();

  if (!delivery || !['PICKED_UP', 'IN_TRANSIT'].includes(delivery.status)) {
    return;
  }

  const dropoff = parsePoint(delivery.dropoff_location);
  if (!dropoff) return;

  const distance = haversineMeters(riderLat, riderLng, dropoff.lat, dropoff.lng);
  if (distance > APPROACHING_RADIUS_METERS) return;

  // Atomic lock so concurrent GPS pings never send duplicate alerts
  const locked = await redis.set(dedupeKey, '1', 'EX', 3600, 'NX');
  if (locked !== 'OK') return;

  await sendPushNotification({
    userId: delivery.sender_id,
    title: 'Rider is almost there',
    body: `Your courier is less than 500m from ${delivery.dropoff_address}. Get the 4-digit delivery PIN ready.`,
    data: { deliveryId: delivery.id, type: 'RIDER_APPROACHING' },
  });
}

export const registerTelemetryHandlers = (
  io: TypedSocketServer,
  socket: Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
): void => {
  const user = socket.data.user;

  socket.on('courier:location:update', async (rawPayload) => {
    if (user.role !== 'RIDER' || !user.rider_profile_id || user.rider_kyc_status !== 'APPROVED') {
      return;
    }

    const parsed = locationSchema.safeParse(rawPayload);
    if (!parsed.success) return;

    const payload = parsed.data;

    try {
      await geoService.updateCourierLocation({
        riderProfileId: user.rider_profile_id,
        cityCode: payload.cityCode,
        lat: payload.lat,
        lng: payload.lng,
        vehicleClass: payload.vehicleClass,
        heading: payload.heading,
      });

      if (payload.activeDeliveryId) {
        io.to(`delivery:${payload.activeDeliveryId}`).emit('delivery:courier_telemetry', {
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
    } catch (err) {
      logger.error({ err, riderId: user.rider_profile_id }, 'Telemetry update failed');
    }
  });

  socket.on('courier:status:toggle', async ({ isOnline, cityCode }) => {
    if (user.role !== 'RIDER' || !user.rider_profile_id || user.rider_kyc_status !== 'APPROVED') {
      socket.emit('socket:error', {
        code: 'RIDER_UNAPPROVED',
        message: 'Only KYC-approved riders can toggle online availability.',
      });
      return;
    }

    await supabaseAdmin
      .from('rider_profiles')
      .update({ is_online: isOnline })
      .eq('id', user.rider_profile_id);

    if (isOnline) {
      await socket.join(`city:${cityCode}:riders`);
    } else {
      await socket.leave(`city:${cityCode}:riders`);
      await geoService.removeCourierFromRadar(user.rider_profile_id, cityCode);
    }
  });
};