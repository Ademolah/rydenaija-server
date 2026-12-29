import { logger } from '../../config/logger.js';
import { supabaseAdmin } from '../../config/supabase.js';
import { redis } from '../../config/redis.js';
import { AppError } from '../../utils/AppError.js';
import type { UserRole, VehicleClass } from '../../types/express.js';

function normalizeNigeriaPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 13 && digits.startsWith('234')) {
    return `+${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return `+234${digits.slice(1)}`;
  }
  if (digits.length === 10) {
    return `+234${digits}`;
  }
  return null;
}

function assertFutureOrToday(dateStr: string, label: string): void {
  const todayIso = new Date().toISOString().slice(0, 10);
  if (dateStr < todayIso) {
    throw new AppError(`${label} cannot be in the past.`, 400, 'EXPIRED_DOCUMENT');
  }
}

export class FleetService {
  private async resolveVerifiedRiderProfileId(
    rawPhone: string,
    excludeVehicleId?: string
  ): Promise<string> {
    const normalizedPhone = normalizeNigeriaPhone(rawPhone);
    if (!normalizedPhone) {
      throw new AppError(
        'Enter a valid Nigerian rider phone number (e.g. +2348012345678).',
        400,
        'INVALID_PHONE'
      );
    }

    const { data: userRow, error: userErr } = await supabaseAdmin
      .from('users')
      .select('id, role, kyc_tier, full_name, is_active, deleted_at')
      .eq('phone_number', normalizedPhone)
      .maybeSingle();

    if (userErr || !userRow || userRow.deleted_at) {
      throw new AppError(
        'No Senddly account found with that phone number.',
        404,
        'RIDER_NOT_FOUND'
      );
    }

    if (!userRow.is_active) {
      throw new AppError(
        'This rider account is currently suspended.',
        400,
        'RIDER_SUSPENDED'
      );
    }

    if (userRow.role !== 'RIDER') {
      throw new AppError(
        'That phone number does not belong to a registered rider account.',
        400,
        'NOT_A_RIDER'
      );
    }

    if (userRow.kyc_tier !== 2) {
      throw new AppError(
        'This rider must complete NIN verification before being assigned to a vehicle.',
        400,
        'RIDER_NIN_REQUIRED'
      );
    }

    const { data: riderProfile, error: riderErr } = await supabaseAdmin
      .from('rider_profiles')
      .select('id, kyc_status')
      .eq('user_id', userRow.id)
      .maybeSingle();

    if (riderErr || !riderProfile) {
      throw new AppError(
        'This rider has not completed their courier license profile yet.',
        400,
        'RIDER_PROFILE_MISSING'
      );
    }

    if (riderProfile.kyc_status === 'REJECTED' || riderProfile.kyc_status === 'SUSPENDED') {
      throw new AppError(
        'This rider is not eligible for fleet assignment.',
        400,
        'RIDER_NOT_ELIGIBLE'
      );
    }

    let conflictQuery = supabaseAdmin
      .from('fleet_vehicles')
      .select('id')
      .eq('rider_id', riderProfile.id)
      .eq('is_active', true)
      .limit(1);

    if (excludeVehicleId) {
      conflictQuery = conflictQuery.neq('id', excludeVehicleId);
    }

    const { data: existingAssignment } = await conflictQuery;
    if (existingAssignment && existingAssignment.length > 0) {
      throw new AppError(
        'This rider is already assigned to another active vehicle.',
        409,
        'RIDER_ALREADY_ASSIGNED'
      );
    }

    return riderProfile.id;
  }

  /**
   * Returns all vehicles owned by a fleet partner along with optional rider info & live Redis GPS.
   */
  async getFleetOverview(fleetOwnerId: string) {
    const { data: vehicles, error } = await supabaseAdmin
      .from('fleet_vehicles')
      .select(
        `
        id,
        rider_id,
        vehicle_class,
        plate_number,
        make_model,
        fuel_type,
        box_capacity_liters,
        is_box_inspected,
        is_active,
        roadworthiness_expiry,
        insurance_expiry,
        rider_profiles (
          id,
          kyc_status,
          is_online,
          is_pro,
          rating,
          lifetime_deliveries,
          users (
            full_name,
            phone_number
          )
        )
      `
      )
      .eq('fleet_owner_id', fleetOwnerId)
      .order('created_at', { ascending: false });

    if (error) {
      logger.error({ err: error, fleetOwnerId }, 'Failed to fetch fleet vehicles');
      throw new AppError('Failed to fetch fleet vehicles', 500, 'FLEET_FETCH_FAILED');
    }

    const enriched = await Promise.all(
      (vehicles ?? []).map(async (v) => {
        const rawRider = Array.isArray(v.rider_profiles)
          ? v.rider_profiles[0]
          : v.rider_profiles;

        const rider = rawRider as {
          id: string;
          kyc_status: string;
          is_online: boolean;
          is_pro: boolean;
          rating: number;
          lifetime_deliveries: number;
          users:
            | { full_name: string; phone_number: string }
            | Array<{ full_name: string; phone_number: string }>
            | null;
        } | null;

        const riderUser = rider
          ? Array.isArray(rider.users)
            ? rider.users[0]
            : rider.users
          : null;

        let liveTelemetry: {
          lat: number;
          lng: number;
          heading: number;
          updatedAt?: string;
        } | null = null;

        if (rider?.id && rider.kyc_status === 'APPROVED') {
          try {
            const liveMeta = await redis.hgetall(`courier:meta:${rider.id}`);
            if (liveMeta && liveMeta.lat) {
              liveTelemetry = {
                lat: Number(liveMeta.lat),
                lng: Number(liveMeta.lng),
                heading: Number(liveMeta.heading ?? 0),
                updatedAt: liveMeta.updatedAt,
              };
            }
          } catch {
            liveTelemetry = null;
          }
        }

        return {
          vehicleId: v.id,
          vehicleClass: v.vehicle_class as VehicleClass,
          plateNumber: v.plate_number,
          makeModel: v.make_model,
          fuelType: v.fuel_type,
          boxCapacityLiters: v.box_capacity_liters,
          isBoxInspected: v.is_box_inspected,
          isActive: v.is_active,
          roadworthinessExpiry: v.roadworthiness_expiry,
          insuranceExpiry: v.insurance_expiry,
          rider:
            rider && riderUser
              ? {
                  riderProfileId: rider.id,
                  kycStatus: rider.kyc_status,
                  fullName: riderUser.full_name,
                  phoneNumber: riderUser.phone_number,
                  isOnline: rider.is_online,
                  isPro: rider.is_pro,
                  rating: Number(rider.rating),
                  lifetimeDeliveries: rider.lifetime_deliveries,
                }
              : null,
          liveTelemetry,
        };
      })
    );

    return enriched;
  }

  /**
   * Registers a new vehicle under a fleet partner (optionally assigning a verified rider immediately).
   */
  async addVehicle(params: {
    fleetOwnerId: string;
    vehicleClass: VehicleClass;
    plateNumber: string;
    makeModel: string;
    fuelType: 'PMS' | 'CNG' | 'EV';
    boxCapacityLiters: number;
    roadworthinessExpiry: string;
    insuranceExpiry: string;
    riderPhoneNumber?: string;
  }) {
    assertFutureOrToday(params.roadworthinessExpiry, 'Roadworthiness expiry');
    assertFutureOrToday(params.insuranceExpiry, 'Insurance expiry');

    const cleanPlate = params.plateNumber.trim().toUpperCase();

    const { data: existingPlate } = await supabaseAdmin
      .from('fleet_vehicles')
      .select('id')
      .ilike('plate_number', cleanPlate)
      .maybeSingle();

    if (existingPlate) {
      throw new AppError(
        'This plate number is already registered on Senddly.',
        409,
        'DUPLICATE_PLATE_NUMBER'
      );
    }

    const riderId = params.riderPhoneNumber?.trim()
      ? await this.resolveVerifiedRiderProfileId(params.riderPhoneNumber.trim())
      : null;

    const { data: created, error } = await supabaseAdmin
      .from('fleet_vehicles')
      .insert({
        fleet_owner_id: params.fleetOwnerId,
        rider_id: riderId,
        vehicle_class: params.vehicleClass,
        plate_number: cleanPlate,
        make_model: params.makeModel.trim(),
        fuel_type: params.fuelType,
        box_capacity_liters: params.boxCapacityLiters,
        roadworthiness_expiry: params.roadworthinessExpiry,
        insurance_expiry: params.insuranceExpiry,
        is_active: true,
      })
      .select('*')
      .single();

    if (error || !created) {
      if ((error as { code?: string } | null)?.code === '23505') {
        throw new AppError(
          'This plate number is already registered on Senddly.',
          409,
          'DUPLICATE_PLATE_NUMBER'
        );
      }
      logger.error({ err: error, fleetOwnerId: params.fleetOwnerId }, 'Failed to add fleet vehicle');
      throw new AppError('Failed to add fleet vehicle', 500, 'FLEET_VEHICLE_CREATE_FAILED');
    }

    return created;
  }

  /**
   * Assigns a verified rider to a fleet vehicle, or unassigns when riderPhoneNumber is null.
   */
  async assignRider(params: {
    vehicleId: string;
    actorUserId: string;
    actorRole: UserRole;
    riderPhoneNumber: string | null;
  }) {
    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from('fleet_vehicles')
      .select('id, fleet_owner_id')
      .eq('id', params.vehicleId)
      .maybeSingle();

    if (fetchErr || !existing) {
      throw new AppError('Vehicle not found', 404, 'VEHICLE_NOT_FOUND');
    }

    if (params.actorRole !== 'ADMIN' && existing.fleet_owner_id !== params.actorUserId) {
      throw new AppError('You do not own this vehicle.', 403, 'FORBIDDEN');
    }

    const riderId = params.riderPhoneNumber?.trim()
      ? await this.resolveVerifiedRiderProfileId(
          params.riderPhoneNumber.trim(),
          params.vehicleId
        )
      : null;

    const { data: updated, error: updateErr } = await supabaseAdmin
      .from('fleet_vehicles')
      .update({ rider_id: riderId })
      .eq('id', params.vehicleId)
      .select('*')
      .single();

    if (updateErr || !updated) {
      logger.error({ err: updateErr, vehicleId: params.vehicleId }, 'Failed to update rider assignment');
      throw new AppError('Failed to update rider assignment', 500, 'ASSIGN_RIDER_FAILED');
    }

    return updated;
  }

  /**
   * Activates or pauses a vehicle in the owner's fleet.
   */
  async toggleVehicleStatus(params: {
    vehicleId: string;
    actorUserId: string;
    actorRole: UserRole;
    isActive: boolean;
  }) {
    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from('fleet_vehicles')
      .select('id, fleet_owner_id')
      .eq('id', params.vehicleId)
      .maybeSingle();

    if (fetchErr || !existing) {
      throw new AppError('Vehicle not found', 404, 'VEHICLE_NOT_FOUND');
    }

    if (params.actorRole !== 'ADMIN' && existing.fleet_owner_id !== params.actorUserId) {
      throw new AppError('You do not own this vehicle.', 403, 'FORBIDDEN');
    }

    const { data: updated, error: updateErr } = await supabaseAdmin
      .from('fleet_vehicles')
      .update({ is_active: params.isActive })
      .eq('id', params.vehicleId)
      .select('*')
      .single();

    if (updateErr || !updated) {
      logger.error({ err: updateErr, vehicleId: params.vehicleId }, 'Failed to update vehicle status');
      throw new AppError('Failed to update vehicle status', 500, 'VEHICLE_STATUS_FAILED');
    }

    return updated;
  }
}

export const fleetService = new FleetService();