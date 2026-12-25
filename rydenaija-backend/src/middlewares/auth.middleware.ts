import type { Request, Response, NextFunction } from 'express';
import { supabaseAdmin } from '../config/supabase.js';
import { AppError } from '../utils/AppError.js';
import type { UserRole, VehicleClass } from '../types/express.js';

const VALID_VEHICLE_CLASSES = new Set<string>(['BIKE', 'MINI_VAN', 'TRUCK']);

export const requireAuth = async (
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError('Missing or malformed Authorization header', 401, 'UNAUTHORIZED');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError('Access token is empty', 401, 'UNAUTHORIZED');
    }

    const { data: authData, error: authError } = await supabaseAdmin.auth.getUser(token);
    if (authError || !authData.user) {
      throw new AppError('Invalid or expired session token', 401, 'INVALID_TOKEN');
    }

    const { data: profile, error: profileError } = await supabaseAdmin
      .from('users')
      .select(
        'id, phone_number, email, first_name, last_name, full_name, role, kyc_tier, is_active, bvn_verified, cac_number, profile_photo_url, created_at, deleted_at'
      )
      .eq('id', authData.user.id)
      .single();

    if (profileError || !profile) {
      throw new AppError('User profile not initialized', 403, 'PROFILE_NOT_FOUND');
    }

    if (profile.deleted_at) {
      throw new AppError('This account has been deleted.', 403, 'ACCOUNT_DELETED');
    }

    if (!profile.is_active) {
      throw new AppError('Account is suspended. Contact Senddly Support.', 403, 'ACCOUNT_SUSPENDED');
    }

    let riderProfileId: string | undefined;
    let riderKycStatus: string | undefined;
    let vehicleId: string | undefined;
    let vehicleClass: VehicleClass | undefined;
    let bikeType: 'MOTORCYCLE' | 'BICYCLE' | null | undefined;
    let vehicleFuelType: 'PMS' | 'CNG' | 'EV' | 'PEDAL' | undefined;
    let plateNumber: string | null | undefined;
    let fleetTag: string | null | undefined;
    let vehicleMakeModel: string | undefined;

    if (profile.role === 'RIDER') {
      const { data: rider } = await supabaseAdmin
        .from('rider_profiles')
        .select('id, kyc_status')
        .eq('user_id', profile.id)
        .maybeSingle();

      riderProfileId = rider?.id;
      riderKycStatus = rider?.kyc_status;

      if (rider?.id) {
        const { data: vehicle } = await supabaseAdmin
          .from('fleet_vehicles')
          .select('id, vehicle_class, bike_type, fuel_type, plate_number, fleet_tag, make_model')
          .eq('rider_id', rider.id)
          .eq('is_active', true)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (vehicle && VALID_VEHICLE_CLASSES.has(vehicle.vehicle_class)) {
          vehicleId = vehicle.id;
          vehicleClass = vehicle.vehicle_class as VehicleClass;
          bikeType =
            vehicle.vehicle_class === 'BIKE'
              ? vehicle.bike_type === 'BICYCLE'
                ? 'BICYCLE'
                : 'MOTORCYCLE'
              : null;
          vehicleFuelType = vehicle.fuel_type as 'PMS' | 'CNG' | 'EV' | 'PEDAL';
          plateNumber = vehicle.plate_number ?? null;
          fleetTag = vehicle.fleet_tag ?? null;
          vehicleMakeModel = vehicle.make_model;
        }
      }
    }

    req.accessToken = token;
    req.user = {
      id: profile.id,
      phone_number: profile.phone_number,
      email: profile.email,
      first_name: profile.first_name,
      last_name: profile.last_name,
      full_name: profile.full_name,
      role: profile.role as UserRole,
      kyc_tier: profile.kyc_tier === 2 ? 2 : 1,
      is_active: profile.is_active,
      bvn_verified: profile.bvn_verified,
      cac_number: profile.cac_number,
      profile_photo_url: profile.profile_photo_url,
      created_at: profile.created_at,
      deleted_at: profile.deleted_at,
      rider_profile_id: riderProfileId,
      rider_kyc_status: riderKycStatus,
      vehicle_id: vehicleId,
      vehicle_class: vehicleClass,
      bike_type: bikeType,
      vehicle_fuel_type: vehicleFuelType,
      plate_number: plateNumber,
      fleet_tag: fleetTag,
      vehicle_make_model: vehicleMakeModel,
    };

    next();
  } catch (err) {
    next(err);
  }
};