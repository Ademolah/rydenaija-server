import { supabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../utils/AppError.js';
import { hashNin } from '../../utils/crypto.js';
import { kycProvider } from './kyc.provider.js';
import type { UserRole } from '../../types/express.js';

function resolveNames(params: {
  firstName?: string;
  lastName?: string;
  fullName?: string;
}): { firstName: string; lastName: string; fullName: string } {
  const cleanFirst = params.firstName?.trim() ?? '';
  const cleanLast = params.lastName?.trim() ?? '';

  if (cleanFirst && cleanLast) {
    return {
      firstName: cleanFirst,
      lastName: cleanLast,
      fullName: `${cleanFirst} ${cleanLast}`.trim(),
    };
  }

  const parts = (params.fullName ?? '').trim().split(/\s+/).filter(Boolean);
  const derivedFirst = parts[0] ?? '';
  const derivedLast = parts.slice(1).join(' ');

  if (derivedFirst.length < 2 || derivedLast.length < 2) {
    throw new AppError(
      'Please provide both your first name and last name exactly as they appear on your NIN.',
      400,
      'INVALID_NAME'
    );
  }

  return {
    firstName: derivedFirst,
    lastName: derivedLast,
    fullName: `${derivedFirst} ${derivedLast}`,
  };
}

async function assertNinNotLinkedElsewhere(ninDigest: string, userId: string): Promise<void> {
  const [{ data: userDup }, { data: riderDup }] = await Promise.all([
    supabaseAdmin
      .from('users')
      .select('id')
      .eq('nin_hash', ninDigest)
      .neq('id', userId)
      .maybeSingle(),
    supabaseAdmin
      .from('rider_profiles')
      .select('id')
      .eq('nin_hash', ninDigest)
      .neq('user_id', userId)
      .maybeSingle(),
  ]);

  if (userDup || riderDup) {
    throw new AppError(
      'This NIN is already linked to another Senddly account.',
      409,
      'DUPLICATE_NIN'
    );
  }
}

export class AuthService {
  /**
   * Initializes a public.users record immediately after Supabase signup.
   */
  async bootstrapUserProfile(params: {
    authUserId: string;
    phoneNumber: string;
    firstName?: string;
    lastName?: string;
    fullName?: string;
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

    const { firstName, lastName, fullName } = resolveNames({
      firstName: params.firstName,
      lastName: params.lastName,
      fullName: params.fullName,
    });

    const { data: created, error } = await supabaseAdmin
      .from('users')
      .insert({
        id: params.authUserId,
        phone_number: params.phoneNumber.trim(),
        first_name: firstName,
        last_name: lastName,
        full_name: fullName,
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
   * Verifies NIN against the user's signup first_name + last_name and upgrades to Tier 2.
   * Never overwrites RIDER, FLEET_OWNER, or ADMIN roles to MERCHANT.
   */
  async upgradeMerchantToTier2(params: {
    userId: string;
    nin: string;
    isBusiness?: boolean;
  }) {
    const { data: userRow, error: userErr } = await supabaseAdmin
      .from('users')
      .select('id, role, first_name, last_name, full_name, kyc_tier, nin_hash')
      .eq('id', params.userId)
      .single();

    if (userErr || !userRow) {
      throw new AppError('User profile not found', 404, 'USER_NOT_FOUND');
    }

    const { firstName, lastName } = resolveNames({
      firstName: userRow.first_name ?? undefined,
      lastName: userRow.last_name ?? undefined,
      fullName: userRow.full_name ?? undefined,
    });

    const ninDigest = hashNin(params.nin.trim());

    if (userRow.nin_hash && userRow.nin_hash !== ninDigest) {
      throw new AppError(
        'A different NIN is already verified on this account. Contact Senddly Support.',
        409,
        'NIN_ALREADY_LOCKED'
      );
    }

    if (userRow.kyc_tier === 2 && userRow.nin_hash === ninDigest) {
      return userRow;
    }

    await assertNinNotLinkedElsewhere(ninDigest, params.userId);

    const ninVerification = await kycProvider.verifyNin(params.nin, { firstName, lastName });
    if (!ninVerification.verified) {
      throw new AppError(
        'We could not find a valid NIMC record for this NIN. Check the 11 digits and try again.',
        400,
        'NIN_NOT_FOUND'
      );
    }

    if (!ninVerification.fullNameMatch) {
      throw new AppError(
        'Your first name and last name do not match the NIMC record for this NIN.',
        400,
        'NIN_NAME_MISMATCH'
      );
    }

    const canUpgradeToMerchant =
      Boolean(params.isBusiness) && (userRow.role === 'SENDER' || userRow.role === 'MERCHANT');

    const { data: updated, error } = await supabaseAdmin
      .from('users')
      .update({
        kyc_tier: 2,
        nin_hash: ninDigest,
        ...(canUpgradeToMerchant ? { role: 'MERCHANT' } : {}),
      })
      .eq('id', params.userId)
      .select('*')
      .single();

    if (error || !updated) {
      if ((error as { code?: string } | null)?.code === '23505') {
        throw new AppError(
          'This NIN is already linked to another Senddly account.',
          409,
          'DUPLICATE_NIN'
        );
      }
      throw new AppError('Failed to upgrade account to Tier 2 KYC', 500, 'KYC_UPGRADE_FAILED');
    }

    return updated;
  }

  /**
   * Submits Dispatch Rider KYC (NIN + FRSC License + LASDRI/LASSRA + 2 Guarantors + Vehicle).
   * Reuses users.nin_hash if the rider already completed Step 1 NIN verification.
   */
  async submitRiderKyc(params: {
    userId: string;
    nin?: string;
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
    const { data: userRow, error: userErr } = await supabaseAdmin
      .from('users')
      .select('id, role, first_name, last_name, full_name, kyc_tier, nin_hash')
      .eq('id', params.userId)
      .single();

    if (userErr || !userRow) {
      throw new AppError('User profile not found', 404, 'USER_NOT_FOUND');
    }

    let ninDigest = userRow.nin_hash as string | null;

    if (params.nin) {
      const providedDigest = hashNin(params.nin.trim());
      if (ninDigest && ninDigest !== providedDigest) {
        throw new AppError(
          'This NIN does not match the verified NIN on your account.',
          409,
          'NIN_ALREADY_LOCKED'
        );
      }
      if (!ninDigest) {
        const { firstName, lastName } = resolveNames({
          firstName: userRow.first_name ?? undefined,
          lastName: userRow.last_name ?? undefined,
          fullName: userRow.full_name ?? undefined,
        });
        await assertNinNotLinkedElsewhere(providedDigest, params.userId);
        const ninRes = await kycProvider.verifyNin(params.nin, { firstName, lastName });
        if (!ninRes.verified) {
          throw new AppError(
            'We could not find a valid NIMC record for this NIN.',
            400,
            'NIN_NOT_FOUND'
          );
        }
        if (!ninRes.fullNameMatch) {
          throw new AppError(
            'Your first name and last name do not match the NIMC record for this NIN.',
            400,
            'NIN_NAME_MISMATCH'
          );
        }
        ninDigest = providedDigest;
      }
    } else if (!ninDigest || userRow.kyc_tier !== 2) {
      throw new AppError(
        'Please complete NIN verification before submitting courier details.',
        400,
        'NIN_REQUIRED'
      );
    }

    await assertNinNotLinkedElsewhere(ninDigest, params.userId);

    const licenseRes = await kycProvider.verifyFrscLicense(params.licenseNumber);
    if (!licenseRes.verified) {
      throw new AppError('FRSC Rider/Driver license check failed.', 400, 'LICENSE_CHECK_FAILED');
    }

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
      if ((riderErr as { code?: string } | null)?.code === '23505') {
        throw new AppError(
          'This NIN is already linked to another courier profile.',
          409,
          'DUPLICATE_NIN'
        );
      }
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
      if ((vehErr as { code?: string } | null)?.code === '23505') {
        throw new AppError(
          'This plate number is already registered on Senddly.',
          409,
          'DUPLICATE_PLATE_NUMBER'
        );
      }
      throw new AppError('Failed to register dispatch vehicle', 500, 'VEHICLE_SAVE_FAILED', vehErr);
    }

    const preserveRole = userRow.role === 'FLEET_OWNER' || userRow.role === 'ADMIN';
    await supabaseAdmin
      .from('users')
      .update({
        ...(preserveRole ? {} : { role: 'RIDER' }),
        kyc_tier: 2,
        nin_hash: ninDigest,
      })
      .eq('id', params.userId);

    return { riderProfile, vehicle };
  }
}

export const authService = new AuthService();