import { supabaseAdmin } from '../../config/supabase.js';
import { logger } from '../../config/logger.js';
import { redis, redlock } from '../../config/redis.js';
import { AppError } from '../../utils/AppError.js';
import { sendPushNotification } from '../../utils/push.js';
import {
  generateFourDigitPin,
  generateLiveTrackingToken,
  generateTrackingCode,
} from '../../utils/crypto.js';
import {
  fairBandEngine,
  type CityCode,
  type DeliveryMode,
  type PackageCategory,
  type VehicleClass,
} from './fairband.engine.js';
import { batchingService } from '../geo-dispatch/batching.service.js';
import { geoService } from '../geo-dispatch/geo.service.js';
import { getIO } from '../../sockets/index.js';
import { chatService } from '../chat/chat.service.js';

const BID_TTL_MS = 90_000;
const NOTIFIED_RIDERS_TTL_SEC = 3600;

export const MAX_PEDAL_DISTANCE_KM = 5;
export const MAX_EBIKE_DISTANCE_KM = 8;
const PEDAL_PICKUP_RADIUS_M = 3000;
const EBIKE_PICKUP_RADIUS_M = 4500;
const STANDARD_PICKUP_RADIUS_M = 6000;

export function getBicycleDispatchEligibility(params: {
  vehicleClass: VehicleClass;
  distanceKm: number;
  packageCategory: PackageCategory;
}): { allowPedal: boolean; allowEBike: boolean } {
  if (params.vehicleClass !== 'BIKE') {
    return { allowPedal: false, allowEBike: false };
  }
  if (params.packageCategory === 'FRAGILE_CAKE_ELECTRONICS') {
    return { allowPedal: false, allowEBike: false };
  }
  return {
    allowPedal: params.distanceKm <= MAX_PEDAL_DISTANCE_KM,
    allowEBike: params.distanceKm <= MAX_EBIKE_DISTANCE_KM,
  };
}

export class BiddingService {
  async createDeliveryOrder(params: {
    senderId: string;
    cityCode: CityCode;
    vehicleClass: VehicleClass;
    packageCategory: PackageCategory;
    deliveryMode: DeliveryMode;
    packageDescription?: string;
    distanceKm: number;
    senderOfferFee: number;
    paymentMethod: 'WALLET' | 'CARD' | 'BANK_TRANSFER' | 'POD_ESCROW';
    isPod: boolean;
    podItemAmount?: number;
    pickupLat: number;
    pickupLng: number;
    dropoffLat: number;
    dropoffLng: number;
    pickupAddress: string;
    dropoffAddress: string;
    recipientName: string;
    recipientPhone: string;
  }) {
    const quote = await fairBandEngine.calculateCorridor({
      cityCode: params.cityCode,
      vehicleClass: params.vehicleClass,
      packageCategory: params.packageCategory,
      deliveryMode: params.deliveryMode,
      distanceKm: params.distanceKm,
    });

    if (params.senderOfferFee < quote.floor || params.senderOfferFee > quote.ceiling) {
      throw new AppError(
        `Offer must be within FairBand corridor: ₦${quote.floor} – ₦${quote.ceiling}`,
        400,
        'OFFER_OUTSIDE_FAIRBAND',
        quote
      );
    }

    const trackingCode = generateTrackingCode();
    const pickupPin = generateFourDigitPin();
    const dropoffPin = generateFourDigitPin();
    const liveTrackingToken = generateLiveTrackingToken();

    const { data: delivery, error } = await supabaseAdmin
      .from('deliveries')
      .insert({
        tracking_code: trackingCode,
        city_code: params.cityCode,
        sender_id: params.senderId,
        status: 'FAIRBAND_OPEN',
        delivery_mode: params.deliveryMode,
        vehicle_class_requested: params.vehicleClass,
        package_category: params.packageCategory,
        package_description: params.packageDescription ?? null,
        fairband_floor: quote.floor,
        fairband_recommended: quote.recommended,
        fairband_ceiling: quote.ceiling,
        sender_offer_fee: params.senderOfferFee,
        distance_km: params.distanceKm,
        payment_method: params.paymentMethod,
        is_pod: params.isPod,
        pod_item_amount: params.isPod ? (params.podItemAmount ?? 0) : 0,
        pickup_location: `SRID=4326;POINT(${params.pickupLng} ${params.pickupLat})` as unknown as string,
        dropoff_location: `SRID=4326;POINT(${params.dropoffLng} ${params.dropoffLat})` as unknown as string,
        pickup_address: params.pickupAddress,
        dropoff_address: params.dropoffAddress,
        recipient_name: params.recipientName,
        recipient_phone: params.recipientPhone,
        pickup_pin: pickupPin,
        dropoff_pin: dropoffPin,
        live_tracking_token: liveTrackingToken,
      })
      .select('*')
      .single();

    if (error || !delivery) {
      throw new AppError('Failed to create delivery order', 500, 'DELIVERY_CREATE_FAILED', error);
    }

    const eligibility = getBicycleDispatchEligibility({
      vehicleClass: params.vehicleClass,
      distanceKm: params.distanceKm,
      packageCategory: params.packageCategory,
    });

    const nearbyCouriers = await geoService.findNearbyActiveCouriers({
      cityCode: params.cityCode,
      vehicleClass: params.vehicleClass,
      lat: params.pickupLat,
      lng: params.pickupLng,
      radiusMeters: STANDARD_PICKUP_RADIUS_M,
      includePedalBicycles: eligibility.allowPedal,
      includeEBikes: eligibility.allowEBike,
      pedalRadiusMeters: PEDAL_PICKUP_RADIUS_M,
      eBikeRadiusMeters: EBIKE_PICKUP_RADIUS_M,
    });

    if (nearbyCouriers.length > 0) {
      const { data: riders } = await supabaseAdmin
        .from('rider_profiles')
        .select('user_id')
        .in(
          'id',
          nearbyCouriers.map((c) => c.riderProfileId)
        );

      const io = getIO();
      for (const r of riders ?? []) {
        io.to(`user:${r.user_id}`).emit('delivery:new_request', {
          deliveryId: delivery.id,
          trackingCode: delivery.tracking_code,
          deliveryMode: params.deliveryMode,
          packageCategory: params.packageCategory,
          pickupAddress: delivery.pickup_address,
          dropoffAddress: delivery.dropoff_address,
          distanceKm: Number(delivery.distance_km),
          senderOfferFee: Number(delivery.sender_offer_fee),
          fairbandFloor: Number(delivery.fairband_floor),
          fairbandCeiling: Number(delivery.fairband_ceiling),
          isPod: delivery.is_pod,
        });

        void sendPushNotification({
          userId: r.user_id,
          title: 'New delivery request nearby',
          body: `${delivery.pickup_address} → ${delivery.dropoff_address} · ₦${Number(delivery.sender_offer_fee).toLocaleString('en-NG')}`,
          data: { deliveryId: delivery.id, type: 'NEW_REQUEST' },
          channelId: 'ride-requests-v1',
          priority: 'high',
          sound: 'ride_request.wav',
          ttl: 120,
          interruptionLevel: 'time-sensitive',
        });
      }

      const notifiedUserIds = (riders ?? []).map((r) => r.user_id).filter(Boolean);
      if (notifiedUserIds.length > 0) {
        try {
          const key = `delivery:notified:${delivery.id}`;
          await redis.sadd(key, ...notifiedUserIds);
          await redis.expire(key, NOTIFIED_RIDERS_TTL_SEC);
        } catch (redisErr) {
          logger.warn({ err: redisErr, deliveryId: delivery.id }, 'Failed to track notified riders');
        }
      }
    }

    return delivery;
  }

  /**
   * Fetches a single open delivery request for an approved courier tapping a NEW_REQUEST push.
   * Returns only broadcast-safe fields matching delivery:new_request.
   */
  async getOpenDeliveryRequestForRider(deliveryId: string): Promise<
    | {
        ok: true;
        request: {
          deliveryId: string;
          trackingCode: string;
          deliveryMode: 'EXPRESS' | 'SMART_BATCH';
          packageCategory: string;
          pickupAddress: string;
          dropoffAddress: string;
          distanceKm: number;
          senderOfferFee: number;
          fairbandFloor: number;
          fairbandCeiling: number;
          isPod: boolean;
        };
      }
    | {
        ok: false;
        status: 404 | 409;
        code: string;
        message: string;
      }
  > {
    const { data: delivery, error } = await supabaseAdmin
      .from('deliveries')
      .select(
        'id, tracking_code, delivery_mode, package_category, pickup_address, dropoff_address, distance_km, sender_offer_fee, fairband_floor, fairband_ceiling, is_pod, status'
      )
      .eq('id', deliveryId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (!delivery) {
      return {
        ok: false,
        status: 404,
        code: 'DELIVERY_NOT_FOUND',
        message: 'Delivery request not found.',
      };
    }

    if (delivery.status !== 'FAIRBAND_OPEN') {
      return {
        ok: false,
        status: 409,
        code: 'DELIVERY_NOT_OPEN',
        message: 'This delivery request is no longer available.',
      };
    }

    return {
      ok: true,
      request: {
        deliveryId: delivery.id,
        trackingCode: delivery.tracking_code,
        deliveryMode:
          delivery.delivery_mode === 'SMART_BATCH' ? 'SMART_BATCH' : 'EXPRESS',
        packageCategory: delivery.package_category,
        pickupAddress: delivery.pickup_address,
        dropoffAddress: delivery.dropoff_address,
        distanceKm: Number(delivery.distance_km),
        senderOfferFee: Number(delivery.sender_offer_fee),
        fairbandFloor: Number(delivery.fairband_floor),
        fairbandCeiling: Number(delivery.fairband_ceiling),
        isPod: Boolean(delivery.is_pod),
      },
    };
  }

  /**
   * Submits a binding counter-offer from an approved courier.
   * Enforces bicycle distance & fragile-cargo eligibility server-side.
   */
  async submitRiderBid(params: {
    deliveryId: string;
    riderProfileId: string;
    riderUserId: string;
    offeredFee: number;
    etaMinutes: number;
  }) {
    const { data: delivery, error } = await supabaseAdmin
      .from('deliveries')
      .select('*')
      .eq('id', params.deliveryId)
      .single();

    if (error || !delivery) {
      throw new AppError('Delivery not found', 404, 'DELIVERY_NOT_FOUND');
    }

    if (delivery.status !== 'FAIRBAND_OPEN') {
      throw new AppError('Bidding is closed for this delivery', 409, 'BIDDING_CLOSED');
    }

    if (
      params.offeredFee < Number(delivery.fairband_floor) ||
      params.offeredFee > Number(delivery.fairband_ceiling)
    ) {
      throw new AppError(
        `Counter-offer must stay within ₦${delivery.fairband_floor} – ₦${delivery.fairband_ceiling}`,
        400,
        'BID_OUTSIDE_FAIRBAND'
      );
    }

    const { data: vehicle } = await supabaseAdmin
      .from('fleet_vehicles')
      .select('id, vehicle_class, bike_type, fuel_type, plate_number, fleet_tag, make_model')
      .eq('rider_id', params.riderProfileId)
      .eq('is_active', true)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!vehicle) {
      throw new AppError('No active verified vehicle found on your account', 409, 'NO_ACTIVE_VEHICLE');
    }

    const isBicycle =
      vehicle.vehicle_class === 'BIKE' && vehicle.bike_type === 'BICYCLE';

    if (isBicycle) {
      const eligibility = getBicycleDispatchEligibility({
        vehicleClass: delivery.vehicle_class_requested as VehicleClass,
        distanceKm: Number(delivery.distance_km),
        packageCategory: delivery.package_category as PackageCategory,
      });
      const allowed =
        vehicle.fuel_type === 'EV' ? eligibility.allowEBike : eligibility.allowPedal;

      if (!allowed) {
        const capKm =
          vehicle.fuel_type === 'EV' ? MAX_EBIKE_DISTANCE_KM : MAX_PEDAL_DISTANCE_KM;
        throw new AppError(
          delivery.package_category === 'FRAGILE_CAKE_ELECTRONICS'
            ? 'Fragile orders require a motorized bike or van.'
            : `This delivery exceeds the ${capKm} km bicycle limit.`,
          403,
          'BICYCLE_ORDER_INELIGIBLE'
        );
      }
    }

    await batchingService.assertRiderCapacity(
      params.riderProfileId,
      delivery.delivery_mode as DeliveryMode
    );

    const nowMs = Date.now();
    const serverTime = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + BID_TTL_MS).toISOString();

    const { data: bid, error: bidError } = await supabaseAdmin
      .from('delivery_bids')
      .upsert(
        {
          delivery_id: params.deliveryId,
          rider_id: params.riderProfileId,
          offered_fee: params.offeredFee,
          eta_minutes: params.etaMinutes,
          status: 'PENDING',
          expires_at: expiresAt,
        },
        { onConflict: 'delivery_id,rider_id' }
      )
      .select('*')
      .single();

    if (bidError || !bid) {
      throw new AppError('Failed to submit counter-offer', 500, 'BID_SUBMIT_FAILED');
    }

    const { data: riderSummary } = await supabaseAdmin
      .from('rider_profiles')
      .select('rating, rating_count, users!inner(full_name)')
      .eq('id', params.riderProfileId)
      .single();

    const riderUser = riderSummary?.users as unknown as { full_name?: string } | undefined;
    const resolvedBikeType =
      vehicle.vehicle_class === 'BIKE'
        ? vehicle.bike_type === 'BICYCLE'
          ? 'BICYCLE'
          : 'MOTORCYCLE'
        : null;
    const riderRating = Number(riderSummary?.rating ?? 5.0);
    const riderRatingCount = Number(riderSummary?.rating_count ?? 0);
    const isInitialOfferMatch =
      Math.abs(Number(bid.offered_fee) - Number(delivery.sender_offer_fee)) < 0.01;

    getIO().to(`user:${delivery.sender_id}`).emit('delivery:bid:received', {
      bidId: bid.id,
      deliveryId: delivery.id,
      riderId: params.riderProfileId,
      riderName: riderUser?.full_name ?? 'Senddly Courier',
      riderRating,
      riderRatingCount,
      offeredFee: Number(bid.offered_fee),
      etaMinutes: bid.eta_minutes,
      expiresAt,
      ttlMs: BID_TTL_MS,
      serverTime,
      createdAt: bid.created_at ?? serverTime,
      senderOfferFee: Number(delivery.sender_offer_fee),
      isInitialOfferMatch,
      vehicleClass: vehicle.vehicle_class as VehicleClass,
      bikeType: resolvedBikeType,
      vehicleFuelType: vehicle.fuel_type,
      plateNumber: vehicle.plate_number ?? null,
      fleetTag: vehicle.fleet_tag ?? null,
      vehicleMakeModel: vehicle.make_model,
    });

    const vehicleHint = isBicycle ? ' · Bicycle' : '';
    void sendPushNotification({
      userId: delivery.sender_id,
      title: 'Rider offer received',
      body: `${riderUser?.full_name ?? 'A rider'} offered ₦${Number(bid.offered_fee).toLocaleString('en-NG')} (${bid.eta_minutes} min away${vehicleHint})`,
      data: { deliveryId: delivery.id, type: 'BID_RECEIVED' },
    });

    return bid;
  }

  private async getInitialRiderLocation(riderProfileId: string): Promise<{
    lat: number;
    lng: number;
    heading?: number;
    updatedAt?: string;
  } | null> {
    try {
      const meta = await redis.hgetall(`courier:meta:${riderProfileId}`);
      if (!meta || !meta.lat || !meta.lng) return null;
      const lat = Number(meta.lat);
      const lng = Number(meta.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      const heading = meta.heading !== undefined ? Number(meta.heading) : undefined;
      return {
        lat,
        lng,
        heading: heading !== undefined && Number.isFinite(heading) ? heading : undefined,
        updatedAt: meta.updatedAt || undefined,
      };
    } catch {
      return null;
    }
  }

  private async broadcastDeliveryClosed(params: {
    deliveryId: string;
    trackingCode: string;
    reason: 'ASSIGNED_TO_OTHER' | 'BID_REJECTED' | 'CANCELLED';
    excludeUserIds?: string[];
    extraRiderProfileIds?: string[];
  }): Promise<void> {
    try {
      const excluded = new Set(params.excludeUserIds ?? []);
      const targetUserIds = new Set<string>();

      if (params.extraRiderProfileIds && params.extraRiderProfileIds.length > 0) {
        const { data: profiles } = await supabaseAdmin
          .from('rider_profiles')
          .select('user_id')
          .in('id', Array.from(new Set(params.extraRiderProfileIds)));
        for (const p of profiles ?? []) {
          if (p.user_id && !excluded.has(p.user_id)) {
            targetUserIds.add(p.user_id);
          }
        }
      }

      try {
        const key = `delivery:notified:${params.deliveryId}`;
        const notified = await redis.smembers(key);
        for (const uid of notified) {
          if (uid && !excluded.has(uid)) {
            targetUserIds.add(uid);
          }
        }
        await redis.del(key);
      } catch (redisErr) {
        logger.warn({ err: redisErr, deliveryId: params.deliveryId }, 'Failed reading notified riders from Redis');
      }

      if (targetUserIds.size === 0) return;

      const io = getIO();
      for (const uid of targetUserIds) {
        io.to(`user:${uid}`).emit('delivery:closed', {
          deliveryId: params.deliveryId,
          trackingCode: params.trackingCode,
          reason: params.reason,
        });
      }
    } catch (err) {
      logger.warn({ err, deliveryId: params.deliveryId }, 'Failed to broadcast delivery:closed');
    }
  }

  /**
   * Lists non-expired pending counter-offers ordered deterministically:
   * lowest price -> highest proven rating -> most ratings -> earliest submission.
   */
  async listDeliveryBids(params: {
    deliveryId: string;
    viewerUserId: string;
    viewerRole: string;
  }) {
    const { data: delivery, error } = await supabaseAdmin
      .from('deliveries')
      .select('id, sender_id, status, sender_offer_fee')
      .eq('id', params.deliveryId)
      .maybeSingle();

    if (error || !delivery) {
      throw new AppError('Delivery not found', 404, 'DELIVERY_NOT_FOUND');
    }

    if (delivery.sender_id !== params.viewerUserId && params.viewerRole !== 'ADMIN') {
      throw new AppError('You are not authorized to view offers for this delivery.', 403, 'FORBIDDEN');
    }

    const serverTime = new Date().toISOString();
    if (delivery.status !== 'FAIRBAND_OPEN') {
      return {
        deliveryId: delivery.id,
        status: delivery.status,
        senderOfferFee: Number(delivery.sender_offer_fee),
        serverTime,
        bids: [],
      };
    }

    const { data: rows, error: bidsErr } = await supabaseAdmin
      .from('delivery_bids')
      .select('id, delivery_id, rider_id, offered_fee, eta_minutes, expires_at, created_at')
      .eq('delivery_id', delivery.id)
      .eq('status', 'PENDING')
      .gt('expires_at', serverTime);

    if (bidsErr) {
      logger.error({ err: bidsErr, deliveryId: delivery.id }, 'Failed to fetch delivery bids');
      throw new AppError('Failed to fetch counter-offers.', 500, 'BIDS_FETCH_FAILED');
    }

    const activeRows = rows ?? [];
    if (activeRows.length === 0) {
      return {
        deliveryId: delivery.id,
        status: delivery.status,
        senderOfferFee: Number(delivery.sender_offer_fee),
        serverTime,
        bids: [],
      };
    }

    const riderIds = Array.from(new Set(activeRows.map((r) => r.rider_id)));

    const [{ data: profiles }, { data: vehicles }] = await Promise.all([
      supabaseAdmin
        .from('rider_profiles')
        .select('id, rating, rating_count, users!inner(full_name)')
        .in('id', riderIds),
      supabaseAdmin
        .from('fleet_vehicles')
        .select('rider_id, vehicle_class, bike_type, fuel_type, plate_number, fleet_tag, make_model, updated_at')
        .in('rider_id', riderIds)
        .eq('is_active', true)
        .order('updated_at', { ascending: false }),
    ]);

    const profileMap = new Map<
      string,
      { fullName: string; rating: number; ratingCount: number }
    >();
    for (const p of profiles ?? []) {
      const rawUser = p.users as unknown as
        | { full_name?: string }
        | Array<{ full_name?: string }>
        | null;
      const u = Array.isArray(rawUser) ? rawUser[0] : rawUser;
      profileMap.set(p.id, {
        fullName: u?.full_name ?? 'Senddly Courier',
        rating: Number(p.rating ?? 5.0),
        ratingCount: Number(p.rating_count ?? 0),
      });
    }

    const vehicleMap = new Map<
      string,
      {
        vehicle_class: string;
        bike_type: string | null;
        fuel_type: string;
        plate_number: string | null;
        fleet_tag: string | null;
        make_model: string;
      }
    >();
    for (const v of vehicles ?? []) {
      if (v.rider_id && !vehicleMap.has(v.rider_id)) {
        vehicleMap.set(v.rider_id, v);
      }
    }

    const senderOfferFee = Number(delivery.sender_offer_fee);
    const bids = activeRows.map((b) => {
      const p = profileMap.get(b.rider_id);
      const v = vehicleMap.get(b.rider_id);
      const offeredFee = Number(b.offered_fee);
      const resolvedBikeType =
        v?.vehicle_class === 'BIKE'
          ? v.bike_type === 'BICYCLE'
            ? ('BICYCLE' as const)
            : ('MOTORCYCLE' as const)
          : null;

      return {
        bidId: b.id,
        deliveryId: b.delivery_id,
        riderId: b.rider_id,
        riderName: p?.fullName ?? 'Senddly Courier',
        riderRating: p?.rating ?? 5.0,
        riderRatingCount: p?.ratingCount ?? 0,
        offeredFee,
        etaMinutes: b.eta_minutes,
        expiresAt: b.expires_at,
        ttlMs: BID_TTL_MS,
        serverTime,
        createdAt: b.created_at,
        senderOfferFee,
        isInitialOfferMatch: Math.abs(offeredFee - senderOfferFee) < 0.01,
        vehicleClass: v?.vehicle_class as VehicleClass | undefined,
        bikeType: resolvedBikeType,
        vehicleFuelType: v?.fuel_type ?? null,
        plateNumber: v?.plate_number ?? null,
        fleetTag: v?.fleet_tag ?? null,
        vehicleMakeModel: v?.make_model,
      };
    });

    bids.sort((a, b) => {
      if (a.offeredFee !== b.offeredFee) return a.offeredFee - b.offeredFee;
      const aScore = a.riderRatingCount > 0 ? a.riderRating : 0;
      const bScore = b.riderRatingCount > 0 ? b.riderRating : 0;
      if (aScore !== bScore) return bScore - aScore;
      if (a.riderRatingCount !== b.riderRatingCount) {
        return b.riderRatingCount - a.riderRatingCount;
      }
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });

    return {
      deliveryId: delivery.id,
      status: delivery.status,
      senderOfferFee,
      serverTime,
      bids,
    };
  }

  /**
   * Returns only the sender display name for the assigned rider while a delivery is ongoing.
   */
  async getDeliverySenderName(params: {
    deliveryId: string;
    viewerRiderProfileId?: string;
    viewerRole: string;
  }): Promise<{ senderName: string | null; isOngoing: boolean }> {
    const { data: delivery, error } = await supabaseAdmin
      .from('deliveries')
      .select('id, sender_id, rider_id, status')
      .eq('id', params.deliveryId)
      .maybeSingle();

    if (error || !delivery) {
      throw new AppError('Delivery not found', 404, 'DELIVERY_NOT_FOUND');
    }

    const isAssignedRider =
      Boolean(params.viewerRiderProfileId) &&
      delivery.rider_id === params.viewerRiderProfileId;
    const isAdmin = params.viewerRole === 'ADMIN';

    if (!isAssignedRider && !isAdmin) {
      throw new AppError('You are not authorized to view this delivery sender.', 403, 'FORBIDDEN');
    }

    const status = String(delivery.status ?? '').toUpperCase();
    const isOngoing = !['DELIVERED', 'CANCELLED', 'FAIRBAND_OPEN'].includes(status);
    if (!isOngoing) {
      return { senderName: null, isOngoing: false };
    }

    const { data: senderUser } = await supabaseAdmin
      .from('users')
      .select('full_name')
      .eq('id', delivery.sender_id)
      .maybeSingle();

    const rawName = senderUser?.full_name;
    const senderName =
      typeof rawName === 'string' && rawName.trim() ? rawName.trim() : null;

    return { senderName, isOngoing: true };
  }

  /**
   * Atomically accepts a courier bid under Redis Redlock + conditional DB update.
   */
  async acceptBid(params: { deliveryId: string; bidId: string; senderId: string }) {
    const lock = await redlock.acquire([`delivery:lock:${params.deliveryId}`], 10_000);

    try {
      const { data: delivery } = await supabaseAdmin
        .from('deliveries')
        .select('*')
        .eq('id', params.deliveryId)
        .single();

      if (!delivery || delivery.sender_id !== params.senderId) {
        throw new AppError('Delivery not found or unauthorized', 404, 'DELIVERY_NOT_FOUND');
      }

      if (delivery.status !== 'FAIRBAND_OPEN') {
        throw new AppError('Delivery has already been assigned or cancelled', 409, 'ALREADY_ASSIGNED');
      }

      const { data: bid } = await supabaseAdmin
        .from('delivery_bids')
        .select('*')
        .eq('id', params.bidId)
        .eq('delivery_id', params.deliveryId)
        .maybeSingle();

      if (!bid || bid.status !== 'PENDING') {
        throw new AppError('Bid is no longer available', 409, 'BID_UNAVAILABLE');
      }

      if (new Date(bid.expires_at).getTime() < Date.now()) {
        await supabaseAdmin.from('delivery_bids').update({ status: 'EXPIRED' }).eq('id', bid.id);
        throw new AppError(
          `This ${Math.round(BID_TTL_MS / 1000)}-second counter-offer has expired`,
          410,
          'BID_EXPIRED'
        );
      }

      const { data: riderProfile } = await supabaseAdmin
        .from('rider_profiles')
        .select('user_id, kyc_status, rating, rating_count, users!inner(full_name, is_active, deleted_at)')
        .eq('id', bid.rider_id)
        .maybeSingle();

      const rawRiderUser = riderProfile?.users as unknown as
        | { full_name?: string; is_active?: boolean; deleted_at?: string | null }
        | Array<{ full_name?: string; is_active?: boolean; deleted_at?: string | null }>
        | null;
      const riderUser = Array.isArray(rawRiderUser) ? rawRiderUser[0] : rawRiderUser;

      if (
        !riderProfile ||
        riderProfile.kyc_status !== 'APPROVED' ||
        !riderUser?.is_active ||
        riderUser?.deleted_at
      ) {
        throw new AppError('This rider is no longer eligible for dispatch.', 409, 'RIDER_UNAVAILABLE');
      }

      await batchingService.assertRiderCapacity(
        bid.rider_id,
        delivery.delivery_mode as DeliveryMode
      );

      const { data: vehicle } = await supabaseAdmin
        .from('fleet_vehicles')
        .select('id, vehicle_class, bike_type, plate_number, fleet_tag, make_model')
        .eq('rider_id', bid.rider_id)
        .eq('is_active', true)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!vehicle) {
        throw new AppError('Rider has no active verified vehicle', 409, 'NO_ACTIVE_VEHICLE');
      }

      const { data: losingBids } = await supabaseAdmin
        .from('delivery_bids')
        .select('rider_id')
        .eq('delivery_id', params.deliveryId)
        .eq('status', 'PENDING')
        .neq('id', bid.id);

      const now = new Date().toISOString();

      // Flip delivery FIRST with conditional status check so bids never corrupt on race
      const { data: updatedDelivery, error: updateError } = await supabaseAdmin
        .from('deliveries')
        .update({
          status: 'ASSIGNED',
          rider_id: bid.rider_id,
          vehicle_id: vehicle.id,
          agreed_delivery_fee: bid.offered_fee,
          assigned_at: now,
        })
        .eq('id', params.deliveryId)
        .eq('status', 'FAIRBAND_OPEN')
        .select('*')
        .maybeSingle();

      if (updateError) {
        logger.error({ err: updateError, deliveryId: params.deliveryId }, 'Failed to lock delivery assignment');
        throw new AppError('Failed to lock delivery assignment', 500, 'ASSIGNMENT_FAILED');
      }

      if (!updatedDelivery) {
        throw new AppError('Delivery has already been assigned or cancelled', 409, 'ALREADY_ASSIGNED');
      }

      await supabaseAdmin
        .from('delivery_bids')
        .update({ status: 'ACCEPTED' })
        .eq('id', bid.id);

      await supabaseAdmin
        .from('delivery_bids')
        .update({ status: 'REJECTED' })
        .eq('delivery_id', params.deliveryId)
        .eq('status', 'PENDING')
        .neq('id', bid.id);

      const initialRiderLocation = await this.getInitialRiderLocation(bid.rider_id);
      const resolvedBikeType =
        vehicle.vehicle_class === 'BIKE'
          ? vehicle.bike_type === 'BICYCLE'
            ? ('BICYCLE' as const)
            : ('MOTORCYCLE' as const)
          : null;

      const io = getIO();
      io.to(`user:${riderProfile.user_id}`).emit('delivery:assigned', {
        deliveryId: updatedDelivery.id,
        riderId: bid.rider_id,
        agreedDeliveryFee: Number(bid.offered_fee),
        acceptedVia: 'BID',
      });

      void chatService.recordSystemEvent({
        deliveryId: updatedDelivery.id,
        senderUserId: delivery.sender_id,
        riderProfileId: bid.rider_id,
        eventKey: 'delivery_assigned',
        body: 'Rider assigned · Use this chat to coordinate pickup details.',
      });

      void sendPushNotification({
        userId: riderProfile.user_id,
        title: 'Offer accepted',
        body: 'Head to the pickup address to begin the delivery.',
        data: { deliveryId: updatedDelivery.id, type: 'DELIVERY_ASSIGNED' },
      });

      io.to(`user:${delivery.sender_id}`).emit('delivery:assigned', {
        deliveryId: updatedDelivery.id,
        riderId: bid.rider_id,
        agreedDeliveryFee: Number(bid.offered_fee),
        pickupPin: updatedDelivery.pickup_pin,
        riderName: riderUser?.full_name ?? 'Senddly Courier',
        riderRating: Number(riderProfile.rating ?? 5.0),
        riderRatingCount: Number(riderProfile.rating_count ?? 0),
        vehicleClass: vehicle.vehicle_class as VehicleClass,
        bikeType: resolvedBikeType,
        plateNumber: vehicle.plate_number ?? null,
        fleetTag: vehicle.fleet_tag ?? null,
        vehicleMakeModel: vehicle.make_model ?? null,
        acceptedVia: 'BID',
        initialRiderLocation,
      });

      void this.broadcastDeliveryClosed({
        deliveryId: updatedDelivery.id,
        trackingCode: updatedDelivery.tracking_code,
        reason: 'ASSIGNED_TO_OTHER',
        excludeUserIds: [riderProfile.user_id],
        extraRiderProfileIds: (losingBids ?? []).map((b) => b.rider_id),
      });

      return updatedDelivery;
    } finally {
      await lock.release().catch(() => undefined);
    }
  }

  /**
   * Atomically lets a rider accept the sender's initial offer price,
   * immediately closing the broadcast and invalidating all pending counter-offers.
   */
  async acceptInitialOffer(params: {
    deliveryId: string;
    riderProfileId: string;
    riderUserId: string;
  }) {
    const lock = await redlock.acquire([`delivery:lock:${params.deliveryId}`], 10_000);

    try {
      const { data: delivery, error } = await supabaseAdmin
        .from('deliveries')
        .select('*')
        .eq('id', params.deliveryId)
        .maybeSingle();

      if (error || !delivery) {
        throw new AppError('Delivery not found', 404, 'DELIVERY_NOT_FOUND');
      }

      if (delivery.sender_id === params.riderUserId) {
        throw new AppError('You cannot accept your own delivery request.', 403, 'SELF_ACCEPT_FORBIDDEN');
      }

      if (delivery.status !== 'FAIRBAND_OPEN') {
        throw new AppError(
          'This delivery has already been accepted or closed.',
          409,
          'ALREADY_ASSIGNED'
        );
      }

      const { data: vehicle } = await supabaseAdmin
        .from('fleet_vehicles')
        .select('id, vehicle_class, bike_type, fuel_type, plate_number, fleet_tag, make_model')
        .eq('rider_id', params.riderProfileId)
        .eq('is_active', true)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!vehicle) {
        throw new AppError('No active verified vehicle found on your account', 409, 'NO_ACTIVE_VEHICLE');
      }

      const isBicycle =
        vehicle.vehicle_class === 'BIKE' && vehicle.bike_type === 'BICYCLE';

      if (isBicycle) {
        const eligibility = getBicycleDispatchEligibility({
          vehicleClass: delivery.vehicle_class_requested as VehicleClass,
          distanceKm: Number(delivery.distance_km),
          packageCategory: delivery.package_category as PackageCategory,
        });
        const allowed =
          vehicle.fuel_type === 'EV' ? eligibility.allowEBike : eligibility.allowPedal;

        if (!allowed) {
          const capKm =
            vehicle.fuel_type === 'EV' ? MAX_EBIKE_DISTANCE_KM : MAX_PEDAL_DISTANCE_KM;
          throw new AppError(
            delivery.package_category === 'FRAGILE_CAKE_ELECTRONICS'
              ? 'Fragile orders require a motorized bike or van.'
              : `This delivery exceeds the ${capKm} km bicycle limit.`,
            403,
            'BICYCLE_ORDER_INELIGIBLE'
          );
        }
      }

      await batchingService.assertRiderCapacity(
        params.riderProfileId,
        delivery.delivery_mode as DeliveryMode
      );

      const { data: losingBids } = await supabaseAdmin
        .from('delivery_bids')
        .select('rider_id')
        .eq('delivery_id', params.deliveryId)
        .eq('status', 'PENDING');

      const now = new Date().toISOString();

      const { data: updatedDelivery, error: updateError } = await supabaseAdmin
        .from('deliveries')
        .update({
          status: 'ASSIGNED',
          rider_id: params.riderProfileId,
          vehicle_id: vehicle.id,
          agreed_delivery_fee: delivery.sender_offer_fee,
          assigned_at: now,
        })
        .eq('id', params.deliveryId)
        .eq('status', 'FAIRBAND_OPEN')
        .select('*')
        .maybeSingle();

      if (updateError) {
        logger.error({ err: updateError, deliveryId: params.deliveryId }, 'Failed to accept initial offer');
        throw new AppError('Failed to lock delivery assignment', 500, 'ASSIGNMENT_FAILED');
      }

      if (!updatedDelivery) {
        throw new AppError(
          'This delivery has already been accepted or closed.',
          409,
          'ALREADY_ASSIGNED'
        );
      }

      if ((losingBids ?? []).length > 0) {
        await supabaseAdmin
          .from('delivery_bids')
          .update({ status: 'REJECTED' })
          .eq('delivery_id', params.deliveryId)
          .eq('status', 'PENDING');
      }

      const { data: riderProfile } = await supabaseAdmin
        .from('rider_profiles')
        .select('rating, rating_count, users!inner(full_name)')
        .eq('id', params.riderProfileId)
        .maybeSingle();

      const rawRiderUser = riderProfile?.users as unknown as
        | { full_name?: string }
        | Array<{ full_name?: string }>
        | null;
      const riderUser = Array.isArray(rawRiderUser) ? rawRiderUser[0] : rawRiderUser;
      const initialRiderLocation = await this.getInitialRiderLocation(params.riderProfileId);
      const resolvedBikeType =
        vehicle.vehicle_class === 'BIKE'
          ? vehicle.bike_type === 'BICYCLE'
            ? ('BICYCLE' as const)
            : ('MOTORCYCLE' as const)
          : null;

      const agreedFee = Number(delivery.sender_offer_fee);
      const io = getIO();

      io.to(`user:${params.riderUserId}`).emit('delivery:assigned', {
        deliveryId: updatedDelivery.id,
        riderId: params.riderProfileId,
        agreedDeliveryFee: agreedFee,
        acceptedVia: 'DIRECT_ACCEPT',
      });

      io.to(`user:${delivery.sender_id}`).emit('delivery:assigned', {
        deliveryId: updatedDelivery.id,
        riderId: params.riderProfileId,
        agreedDeliveryFee: agreedFee,
        pickupPin: updatedDelivery.pickup_pin,
        riderName: riderUser?.full_name ?? 'Senddly Courier',
        riderRating: Number(riderProfile?.rating ?? 5.0),
        riderRatingCount: Number(riderProfile?.rating_count ?? 0),
        vehicleClass: vehicle.vehicle_class as VehicleClass,
        bikeType: resolvedBikeType,
        plateNumber: vehicle.plate_number ?? null,
        fleetTag: vehicle.fleet_tag ?? null,
        vehicleMakeModel: vehicle.make_model ?? null,
        acceptedVia: 'DIRECT_ACCEPT',
        initialRiderLocation,
      });

      void chatService.recordSystemEvent({
        deliveryId: updatedDelivery.id,
        senderUserId: delivery.sender_id,
        riderProfileId: params.riderProfileId,
        eventKey: 'delivery_assigned',
        body: 'Rider accepted your offer · Use this chat to coordinate pickup details.',
      });

      void sendPushNotification({
        userId: delivery.sender_id,
        title: 'Rider accepted your offer',
        body: `${riderUser?.full_name ?? 'A rider'} accepted ₦${agreedFee.toLocaleString('en-NG')} and is heading to pickup.`,
        data: { deliveryId: updatedDelivery.id, type: 'DELIVERY_ASSIGNED' },
      });

      void this.broadcastDeliveryClosed({
        deliveryId: updatedDelivery.id,
        trackingCode: updatedDelivery.tracking_code,
        reason: 'ASSIGNED_TO_OTHER',
        excludeUserIds: [params.riderUserId],
        extraRiderProfileIds: (losingBids ?? []).map((b) => b.rider_id),
      });

      return updatedDelivery;
    } finally {
      await lock.release().catch(() => undefined);
    }
  }

  /**
   * Cancels a delivery before pickup under a Redis Redlock distributed lock.
   */
  async cancelDelivery(params: {
    deliveryId: string;
    senderId: string;
    reason?: string;
  }) {
    const lock = await redlock.acquire([`delivery:lock:${params.deliveryId}`], 10_000);

    try {
      const { data: delivery, error } = await supabaseAdmin
        .from('deliveries')
        .select('id, tracking_code, sender_id, rider_id, status')
        .eq('id', params.deliveryId)
        .single();

      if (error || !delivery || delivery.sender_id !== params.senderId) {
        throw new AppError('Delivery not found or unauthorized', 404, 'DELIVERY_NOT_FOUND');
      }

      if (delivery.status === 'CANCELLED') {
        throw new AppError('This delivery has already been cancelled', 409, 'ALREADY_CANCELLED');
      }

      const cancellableStatuses = new Set(['FAIRBAND_OPEN', 'ASSIGNED']);
      if (!cancellableStatuses.has(delivery.status)) {
        throw new AppError(
          'Deliveries cannot be cancelled once the rider has arrived or picked up the parcel',
          409,
          'CANCELLATION_NOT_ALLOWED'
        );
      }

      const { data: pendingBids } = await supabaseAdmin
        .from('delivery_bids')
        .select('rider_id')
        .eq('delivery_id', params.deliveryId)
        .eq('status', 'PENDING');

      const riderIdsToNotify = new Set<string>();
      if (delivery.rider_id) riderIdsToNotify.add(delivery.rider_id);
      for (const bid of pendingBids ?? []) {
        if (bid.rider_id) riderIdsToNotify.add(bid.rider_id);
      }

      const now = new Date().toISOString();
      const cleanReason = params.reason?.trim() || null;

      const { data: updatedDelivery, error: updateError } = await supabaseAdmin
        .from('deliveries')
        .update({
          status: 'CANCELLED',
          cancellation_reason: cleanReason,
          cancelled_by: params.senderId,
          updated_at: now,
        })
        .eq('id', params.deliveryId)
        .select('*')
        .single();

      if (updateError || !updatedDelivery) {
        throw new AppError('Failed to cancel delivery', 500, 'CANCEL_FAILED', updateError);
      }

      if ((pendingBids ?? []).length > 0) {
        await supabaseAdmin
          .from('delivery_bids')
          .update({ status: 'REJECTED' })
          .eq('delivery_id', params.deliveryId)
          .eq('status', 'PENDING');
      }

      if (riderIdsToNotify.size > 0) {
        const { data: riders } = await supabaseAdmin
          .from('rider_profiles')
          .select('user_id')
          .in('id', Array.from(riderIdsToNotify));

        const io = getIO();
        const wasAssigned = delivery.status === 'ASSIGNED';

        if (wasAssigned) {
          void chatService.closeDeliveryChat({
            deliveryId: updatedDelivery.id,
            status: 'CANCELLED',
            senderUserId: delivery.sender_id,
            riderProfileId: delivery.rider_id,
            closedAt: updatedDelivery.chat_closed_at ?? now,
            eventKey: 'delivery_cancelled',
            reason: 'Delivery cancelled · Chat is now closed.',
          });
        }

        for (const r of riders ?? []) {
          io.to(`user:${r.user_id}`).emit('delivery:cancelled', {
            deliveryId: updatedDelivery.id,
            trackingCode: updatedDelivery.tracking_code,
            cancelledBy: params.senderId,
            reason: cleanReason,
          });

          void sendPushNotification({
            userId: r.user_id,
            title: wasAssigned ? 'Assigned delivery cancelled' : 'Delivery request cancelled',
            body: cleanReason
              ? `Order ${updatedDelivery.tracking_code} was cancelled: ${cleanReason}`
              : `Order ${updatedDelivery.tracking_code} was cancelled by the sender.`,
            data: { deliveryId: updatedDelivery.id, type: 'DELIVERY_CANCELLED' },
          });
        }

        void this.broadcastDeliveryClosed({
          deliveryId: updatedDelivery.id,
          trackingCode: updatedDelivery.tracking_code,
          reason: 'CANCELLED',
          excludeUserIds: (riders ?? []).map((r) => r.user_id),
        });
      } else {
        void this.broadcastDeliveryClosed({
          deliveryId: updatedDelivery.id,
          trackingCode: updatedDelivery.tracking_code,
          reason: 'CANCELLED',
        });
      }

      return updatedDelivery;
    } finally {
      await lock.release().catch(() => undefined);
    }
  }
}

export const biddingService = new BiddingService();