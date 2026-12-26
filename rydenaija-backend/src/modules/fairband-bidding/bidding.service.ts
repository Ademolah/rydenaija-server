import { supabaseAdmin } from '../../config/supabase.js';
import { redlock } from '../../config/redis.js';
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

const BID_TTL_MS = 20_000;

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
        });
      }
    }

    return delivery;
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
      .select('rating, users!inner(full_name)')
      .eq('id', params.riderProfileId)
      .single();

    const riderUser = riderSummary?.users as unknown as { full_name?: string } | undefined;
    const resolvedBikeType =
      vehicle.vehicle_class === 'BIKE'
        ? vehicle.bike_type === 'BICYCLE'
          ? 'BICYCLE'
          : 'MOTORCYCLE'
        : null;

    getIO().to(`user:${delivery.sender_id}`).emit('delivery:bid:received', {
      bidId: bid.id,
      deliveryId: delivery.id,
      riderId: params.riderProfileId,
      riderName: riderUser?.full_name ?? 'Senddly Courier',
      riderRating: Number(riderSummary?.rating ?? 5.0),
      offeredFee: Number(bid.offered_fee),
      etaMinutes: bid.eta_minutes,
      expiresAt,
      ttlMs: BID_TTL_MS,
      serverTime,
      senderOfferFee: Number(delivery.sender_offer_fee),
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

  /**
   * Atomically accepts a courier bid under a Redis Redlock distributed lock.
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
        .single();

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

      const { data: vehicle } = await supabaseAdmin
        .from('fleet_vehicles')
        .select('id, vehicle_class, bike_type, plate_number, fleet_tag')
        .eq('rider_id', bid.rider_id)
        .eq('is_active', true)
        .limit(1)
        .single();

      if (!vehicle) {
        throw new AppError('Rider has no active verified vehicle', 409, 'NO_ACTIVE_VEHICLE');
      }

      const now = new Date().toISOString();

      await supabaseAdmin
        .from('delivery_bids')
        .update({ status: 'ACCEPTED' })
        .eq('id', bid.id);

      await supabaseAdmin
        .from('delivery_bids')
        .update({ status: 'REJECTED' })
        .eq('delivery_id', params.deliveryId)
        .neq('id', bid.id);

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
        .select('*')
        .single();

      if (updateError || !updatedDelivery) {
        throw new AppError('Failed to lock delivery assignment', 500, 'ASSIGNMENT_FAILED');
      }

      const { data: riderProfile } = await supabaseAdmin
        .from('rider_profiles')
        .select('user_id')
        .eq('id', bid.rider_id)
        .single();

      const io = getIO();
      if (riderProfile) {
        io.to(`user:${riderProfile.user_id}`).emit('delivery:assigned', {
          deliveryId: updatedDelivery.id,
          riderId: bid.rider_id,
          agreedDeliveryFee: Number(bid.offered_fee),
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
      }

      io.to(`user:${delivery.sender_id}`).emit('delivery:assigned', {
        deliveryId: updatedDelivery.id,
        riderId: bid.rider_id,
        agreedDeliveryFee: Number(bid.offered_fee),
        pickupPin: updatedDelivery.pickup_pin,
        vehicleClass: vehicle.vehicle_class as VehicleClass,
        bikeType:
          vehicle.vehicle_class === 'BIKE'
            ? vehicle.bike_type === 'BICYCLE'
              ? 'BICYCLE'
              : 'MOTORCYCLE'
            : null,
        plateNumber: vehicle.plate_number ?? null,
        fleetTag: vehicle.fleet_tag ?? null,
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
      }

      return updatedDelivery;
    } finally {
      await lock.release().catch(() => undefined);
    }
  }
}

export const biddingService = new BiddingService();