import { supabaseAdmin } from '../../config/supabase.js';
import { redis } from '../../config/redis.js';
import { AppError } from '../../utils/AppError.js';

export class FleetService {
  /**
   * Returns all vehicles owned by a fleet partner along with rider status and live Redis GPS.
   */
  async getFleetOverview(fleetOwnerId: string) {
    const { data: vehicles, error } = await supabaseAdmin
      .from('fleet_vehicles')
      .select(
        `
        id,
        vehicle_class,
        plate_number,
        make_model,
        fuel_type,
        is_box_inspected,
        is_active,
        roadworthiness_expiry,
        insurance_expiry,
        rider_profiles!inner (
          id,
          is_online,
          is_pro,
          rating,
          lifetime_deliveries,
          users!inner (
            full_name,
            phone_number
          )
        )
      `
      )
      .eq('fleet_owner_id', fleetOwnerId);

    if (error) {
      throw new AppError('Failed to fetch fleet vehicles', 500, 'FLEET_FETCH_FAILED', error);
    }

    const enriched = await Promise.all(
      (vehicles ?? []).map(async (v) => {
        const rider = v.rider_profiles as unknown as {
          id: string;
          is_online: boolean;
          is_pro: boolean;
          rating: number;
          lifetime_deliveries: number;
          users: { full_name: string; phone_number: string };
        };

        const liveMeta = await redis.hgetall(`courier:meta:${rider.id}`);

        return {
          vehicleId: v.id,
          vehicleClass: v.vehicle_class,
          plateNumber: v.plate_number,
          makeModel: v.make_model,
          fuelType: v.fuel_type,
          isBoxInspected: v.is_box_inspected,
          isActive: v.is_active,
          roadworthinessExpiry: v.roadworthiness_expiry,
          insuranceExpiry: v.insurance_expiry,
          rider: {
            riderProfileId: rider.id,
            fullName: rider.users.full_name,
            phoneNumber: rider.users.phone_number,
            isOnline: rider.is_online,
            isPro: rider.is_pro,
            rating: Number(rider.rating),
            lifetimeDeliveries: rider.lifetime_deliveries,
          },
          liveTelemetry:
            liveMeta && liveMeta.lat
              ? {
                  lat: Number(liveMeta.lat),
                  lng: Number(liveMeta.lng),
                  heading: Number(liveMeta.heading ?? 0),
                  updatedAt: liveMeta.updatedAt,
                }
              : null,
        };
      })
    );

    return enriched;
  }
}

export const fleetService = new FleetService();