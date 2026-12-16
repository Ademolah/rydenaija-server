import { supabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../utils/AppError.js';
import { hashNin } from '../../utils/crypto.js';
import { kycProvider } from './kyc.provider.js';
import type { UserRole } from '../../types/express.js';

export class AuthService {
  /**
   * Initializes a public.users record immediately after Supabase Phone/Email OTP signup.
   */
  async bootstrapUserProfile(params: {
    authUserId: string;
    phoneNumber: string;
    fullName: string;
    email?: string;
    role: Exclude<UserRole, 'ADMIN'>;
  }) {
    const { data: existing } = await supabaseAdmin
      .from('users')
      .select('*')
      .eq('id', params.authUserId)
      .maybeSingle();

    if (existing) {
      return existing;
    }

    const { data: created, error } = await supabaseAdmin
      .from('users')
      .insert({
        id: params.authUserId,
        phone_number: params.phoneNumber.trim(),
        full_name: params.fullName.trim(),
        email: params.email?.trim() ?? null,
        role: params.role,
        kyc_tier: 1,
      })
      .select('*')
      .single();

    if (error || !created) {
      throw new AppError('Failed to initialize user profile', 500, 'PROFILE_INIT_FAILED', error);
    }

    return created;
  }

  /**
   * Upgrades a Sender or E-Commerce Merchant to Tier 2 KYC (unlocks Pay-on-Delivery escrow).
   */
 /**
   * Upgrades a Sender or Informal Business to Tier 2 KYC using NIN only
   * (zero CAC or BVN required at launch to maximize merchant onboarding).
   */
  async upgradeMerchantToTier2(params: {
    userId: string;
    fullName: string;
    nin: string;
    isBusiness?: boolean;
  }) {
    const ninVerification = await kycProvider.verifyNin(params.nin, params.fullName);
    if (!ninVerification.verified || !ninVerification.fullNameMatch) {
      throw new AppError(
        'NIN verification failed or name does not match your profile.',
        400,
        'NIN_VERIFICATION_FAILED'
      );
    }

    const ninDigest = hashNin(params.nin);

    const { data: duplicate } = await supabaseAdmin
      .from('users')
      .select('id')
      .eq('nin_hash', ninDigest)
      .neq('id', params.userId)
      .maybeSingle();

    if (duplicate) {
      throw new AppError(
        'This NIN is already linked to another Rydenaija account.',
        409,
        'DUPLICATE_NIN'
      );
    }

    const { data: updated, error } = await supabaseAdmin
      .from('users')
      .update({
        kyc_tier: 2,
        nin_hash: ninDigest,
        role: params.isBusiness ? 'MERCHANT' : undefined,
      })
      .eq('id', params.userId)
      .select('*')
      .single();

    if (error || !updated) {
      throw new AppError('Failed to upgrade account to Tier 2 KYC', 500, 'KYC_UPGRADE_FAILED');
    }

    return updated;
  }

  /**
   * Submits Dispatch Rider KYC (NIN + FRSC Class A License + LASDRI/LASSRA + 2 Guarantors + Bike/Van).
   */
  async submitRiderKyc(params: {
    userId: string;
    fullName: string;
    nin: string;
    licenseNumber: string;
    lasdriCardNumber?: string;
    lassraId?: string;
    guarantor1Name: string;
    guarantor1Phone: string;
    guarantor2Name: string;
    guarantor2Phone: string;
    vehicle: {
      vehicleClass: 'BIKE' | 'MINI_VAN' | 'TRUCK';
      plateNumber: string;
      makeModel: string;
      fuelType: 'PMS' | 'CNG' | 'EV';
      boxCapacityLiters: number;
      roadworthinessExpiry: string;
      insuranceExpiry: string;
    };
  }) {
    const [ninRes, licenseRes] = await Promise.all([
      kycProvider.verifyNin(params.nin, params.fullName),
      kycProvider.verifyFrscLicense(params.licenseNumber),
    ]);

    if (!ninRes.verified || !ninRes.fullNameMatch) {
      throw new AppError('NIMC NIN check failed or name mismatch.', 400, 'NIN_CHECK_FAILED');
    }

    if (!licenseRes.verified) {
      throw new AppError('FRSC Rider/Driver license check failed.', 400, 'LICENSE_CHECK_FAILED');
    }

    const ninDigest = hashNin(params.nin);

    const { data: riderProfile, error: riderErr } = await supabaseAdmin
      .from('rider_profiles')
      .upsert(
        {
          user_id: params.userId,
          license_number: params.licenseNumber.trim().toUpperCase(),
          lasdri_card_number: params.lasdriCardNumber?.trim() ?? null,
          lassra_id: params.lassraId?.trim() ?? null,
          nin_hash: ninDigest,
          kyc_status: 'UNDER_REVIEW',
          guarantor_1_name: params.guarantor1Name.trim(),
          guarantor_1_phone: params.guarantor1Phone.trim(),
          guarantor_2_name: params.guarantor2Name.trim(),
          guarantor_2_phone: params.guarantor2Phone.trim(),
        },
        { onConflict: 'user_id' }
      )
      .select('*')
      .single();

    if (riderErr || !riderProfile) {
      throw new AppError('Failed to save rider KYC profile', 500, 'RIDER_KYC_SAVE_FAILED', riderErr);
    }

    const { data: vehicle, error: vehErr } = await supabaseAdmin
      .from('fleet_vehicles')
      .insert({
        rider_id: riderProfile.id,
        vehicle_class: params.vehicle.vehicleClass,
        plate_number: params.vehicle.plateNumber.trim().toUpperCase(),
        make_model: params.vehicle.makeModel.trim(),
        fuel_type: params.vehicle.fuelType,
        box_capacity_liters: params.vehicle.boxCapacityLiters,
        roadworthiness_expiry: params.vehicle.roadworthinessExpiry,
        insurance_expiry: params.vehicle.insuranceExpiry,
      })
      .select('*')
      .single();

    if (vehErr || !vehicle) {
      throw new AppError('Failed to register dispatch vehicle', 500, 'VEHICLE_SAVE_FAILED', vehErr);
    }

    await supabaseAdmin
      .from('users')
      .update({ role: 'RIDER', kyc_tier: 2, nin_hash: ninDigest })
      .eq('id', params.userId);

    return { riderProfile, vehicle };
  }
}

export const authService = new AuthService();