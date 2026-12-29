import { supabaseAdmin } from '../../config/supabase.js';
import { redis } from '../../config/redis.js';
import { AppError } from '../../utils/AppError.js';

export class TrackingService {
  /**
   * Fetches safe public tracking telemetry for a recipient using their unique 64-char token.
   */
  async getPublicTrackingByToken(token: string) {
    if (!token || token.trim().length < 32) {
      throw new AppError('Invalid live tracking link token', 400, 'INVALID_TRACKING_TOKEN');
    }

    const { data: delivery, error } = await supabaseAdmin
      .from('deliveries')
      .select(
        `
        id,
        tracking_code,
        status,
        delivery_mode,
        package_category,
        pickup_address,
        dropoff_address,
        recipient_name,
        is_pod,
        pod_item_amount,
        agreed_delivery_fee,
        pod_settled,
        dropoff_pin,
        assigned_at,
        picked_up_at,
        delivered_at,
        rider_id,
        fleet_vehicles (
          vehicle_class,
          plate_number,
          make_model
        ),
        rider_profiles (
          rating,
          rating_count,
          users (
            full_name,
            phone_number,
            profile_photo_url
          )
        )
      `
      )
      .eq('live_tracking_token', token.trim())
      .maybeSingle();

    if (error || !delivery) {
      throw new AppError('Delivery tracking link not found or expired', 404, 'TRACKING_NOT_FOUND');
    }

    let liveLocation: { lat: number; lng: number; heading: number; updatedAt: string } | null = null;

    if (
      delivery.rider_id &&
      ['ASSIGNED', 'RIDER_AT_PICKUP', 'PICKED_UP', 'IN_TRANSIT', 'RIDER_AT_DROPOFF'].includes(
        delivery.status
      )
    ) {
      const meta = await redis.hgetall(`courier:meta:${delivery.rider_id}`);
      if (meta && meta.lat && meta.lng) {
        liveLocation = {
          lat: Number(meta.lat),
          lng: Number(meta.lng),
          heading: Number(meta.heading ?? 0),
          updatedAt: meta.updatedAt,
        };
      }
    }

    // Only expose Drop-Off PIN once PoD is settled (or if delivery is prepaid)
    const canRevealDropoffPin = !delivery.is_pod || delivery.pod_settled;

    return {
      trackingCode: delivery.tracking_code,
      status: delivery.status,
      deliveryMode: delivery.delivery_mode,
      packageCategory: delivery.package_category,
      pickupAddress: delivery.pickup_address,
      dropoffAddress: delivery.dropoff_address,
      recipientName: delivery.recipient_name,
      isPod: delivery.is_pod,
      podSettled: delivery.pod_settled,
      podTotalDue: delivery.is_pod
        ? Number(delivery.pod_item_amount) + Number(delivery.agreed_delivery_fee ?? 0)
        : 0,
      dropoffPin: canRevealDropoffPin ? delivery.dropoff_pin : null,
      courier: delivery.rider_profiles,
      vehicle: delivery.fleet_vehicles,
      liveLocation,
      timestamps: {
        assignedAt: delivery.assigned_at,
        pickedUpAt: delivery.picked_up_at,
        deliveredAt: delivery.delivered_at,
      },
    };
  }
}

export const trackingService = new TrackingService();