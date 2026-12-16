import type { Request, Response, NextFunction } from 'express';
import { supabaseAdmin } from '../config/supabase.js';
import { AppError } from '../utils/AppError.js';
import type { UserRole } from '../types/express.js';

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
      .select('id, phone_number, email, full_name, role, kyc_tier, is_active')
      .eq('id', authData.user.id)
      .single();

    if (profileError || !profile) {
      throw new AppError('User profile not initialized', 403, 'PROFILE_NOT_FOUND');
    }

    if (!profile.is_active) {
      throw new AppError('Account is suspended. Contact Rydenaija Support.', 403, 'ACCOUNT_SUSPENDED');
    }

    let riderProfileId: string | undefined;
    let riderKycStatus: string | undefined;

    if (profile.role === 'RIDER') {
      const { data: rider } = await supabaseAdmin
        .from('rider_profiles')
        .select('id, kyc_status')
        .eq('user_id', profile.id)
        .maybeSingle();

      riderProfileId = rider?.id;
      riderKycStatus = rider?.kyc_status;
    }

    req.accessToken = token;
    req.user = {
      id: profile.id,
      phone_number: profile.phone_number,
      email: profile.email,
      full_name: profile.full_name,
      role: profile.role as UserRole,
      kyc_tier: (profile.kyc_tier === 2 ? 2 : 1),
      is_active: profile.is_active,
      rider_profile_id: riderProfileId,
      rider_kyc_status: riderKycStatus,
    };

    next();
  } catch (err) {
    next(err);
  }
};