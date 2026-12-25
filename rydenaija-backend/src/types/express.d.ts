export type UserRole = 'SENDER' | 'MERCHANT' | 'RIDER' | 'FLEET_OWNER' | 'ADMIN';
export type VehicleClass = 'BIKE' | 'MINI_VAN' | 'TRUCK';
export type BikeType = 'MOTORCYCLE' | 'BICYCLE';
export type VehicleFuelType = 'PMS' | 'CNG' | 'EV' | 'PEDAL';

export interface AuthenticatedUser {
  id: string;
  phone_number: string;
  email: string | null;
  first_name: string;
  last_name: string;
  full_name: string;
  role: UserRole;
  kyc_tier: 1 | 2;
  is_active: boolean;
  bvn_verified?: boolean;
  cac_number?: string | null;
  profile_photo_url?: string | null;
  created_at?: string;
  deleted_at?: string | null;
  rider_profile_id?: string;
  rider_kyc_status?: string;
  vehicle_id?: string;
  vehicle_class?: VehicleClass;
  bike_type?: BikeType | null;
  vehicle_fuel_type?: VehicleFuelType;
  plate_number?: string | null;
  fleet_tag?: string | null;
  vehicle_make_model?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      accessToken?: string;
      rawBody?: Buffer;
    }
  }
}

export {};