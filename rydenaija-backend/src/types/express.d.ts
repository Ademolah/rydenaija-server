export type UserRole = 'SENDER' | 'MERCHANT' | 'RIDER' | 'FLEET_OWNER' | 'ADMIN';

export interface AuthenticatedUser {
  id: string;
  phone_number: string;
  email: string | null;
  full_name: string;
  role: UserRole;
  kyc_tier: 1 | 2;
  is_active: boolean;
  rider_profile_id?: string;
  rider_kyc_status?: string;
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