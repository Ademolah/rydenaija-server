import { logger } from '../../config/logger.js';
import { supabaseAdmin } from '../../config/supabase.js';
import { dispatchWelcomeEmail } from '../email/email.dispatchers.js';
import { AppError } from '../../utils/AppError.js';
import { hashNin } from '../../utils/crypto.js';
import { kycProvider } from './kyc.provider.js';
import type { UserRole } from '../../types/express.js';

function stripNinHash<T extends { nin_hash?: unknown }>(row: T): Omit<T, 'nin_hash'> {
  const safe: Partial<T> = { ...row };
  delete safe.nin_hash;
  return safe as Omit<T, 'nin_hash'>;
}

function resolveNames(params: {
  firstName?: string;
  lastName?: string;
  fullName?: string;
}): { firstName: string; lastName: string; fullName: string } {
  const cleanFirst = params.firstName?.trim() ?? '';
  const cleanLast = params.lastName?.trim() ?? '';

  if (cleanFirst && cleanLast) {
    if (cleanFirst.length < 2 || cleanLast.length < 2) {
      throw new AppError(
        'Please provide both your first name and last name exactly as they appear on your NIN.',
        400,
        'INVALID_NAME'
      );
    }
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

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === '23505';
}

function isNinUniqueViolation(error: unknown): boolean {
  if (!isUniqueViolation(error)) return false;
  const errObj = error as { message?: string; details?: string } | null;
  const text = `${errObj?.message ?? ''} ${errObj?.details ?? ''}`.toLowerCase();
  return text.includes('nin_hash');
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
      return stripNinHash(existing);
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
      if (isUniqueViolation(error)) {
        const { data: raced } = await supabaseAdmin
          .from('users')
          .select('*')
          .eq('id', params.authUserId)
          .maybeSingle();

        if (raced) {
          return stripNinHash(raced);
        }

        const errObj = error as { message?: string; details?: string } | null;
        const errText = `${errObj?.message ?? ''} ${errObj?.details ?? ''}`.toLowerCase();

        if (errText.includes('phone')) {
          throw new AppError(
            'This phone number is already registered to another Senddly account.',
            409,
            'DUPLICATE_PHONE'
          );
        }

        if (errText.includes('email')) {
          throw new AppError(
            'This email address is already registered to another Senddly account.',
            409,
            'DUPLICATE_EMAIL'
          );
        }

        throw new AppError(
          'An account with these details already exists.',
          409,
          'PROFILE_ALREADY_EXISTS'
        );
      }

      logger.error(
        { err: error, authUserId: params.authUserId },
        'Failed to initialize user profile'
      );
      throw new AppError('Failed to initialize user profile', 500, 'PROFILE_INIT_FAILED');
    }

    void dispatchWelcomeEmail({
      userId: created.id,
      email: created.email,
      fullName: created.full_name,
      firstName: created.first_name,
      role: created.role,
    });

    return stripNinHash(created);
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
    const cleanNin = params.nin.trim();
    const { data: userRow, error: userErr } = await supabaseAdmin
      .from('users')
      .select('*')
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

    const ninDigest = hashNin(cleanNin);

    if (userRow.nin_hash && userRow.nin_hash !== ninDigest) {
      throw new AppError(
        'A different NIN is already verified on this account. Contact Senddly Support.',
        409,
        'NIN_ALREADY_LOCKED'
      );
    }

    const canUpgradeToMerchant =
      Boolean(params.isBusiness) && (userRow.role === 'SENDER' || userRow.role === 'MERCHANT');

    if (userRow.kyc_tier === 2 && userRow.nin_hash === ninDigest) {
      if (canUpgradeToMerchant && userRow.role === 'SENDER') {
        const { data: promoted, error: promoteErr } = await supabaseAdmin
          .from('users')
          .update({ role: 'MERCHANT' })
          .eq('id', params.userId)
          .select('*')
          .single();

        if (promoteErr || !promoted) {
          throw new AppError('Failed to upgrade account to Merchant', 500, 'KYC_UPGRADE_FAILED');
        }
        return stripNinHash(promoted);
      }
      return stripNinHash(userRow);
    }

    await assertNinNotLinkedElsewhere(ninDigest, params.userId);

    const ninVerification = await kycProvider.verifyNin(cleanNin, { firstName, lastName });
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
      if (isUniqueViolation(error)) {
        throw new AppError(
          'This NIN is already linked to another Senddly account.',
          409,
          'DUPLICATE_NIN'
        );
      }
      throw new AppError('Failed to upgrade account to Tier 2 KYC', 500, 'KYC_UPGRADE_FAILED');
    }

    return stripNinHash(updated);
  }

  /**
   * Submits Dispatch Rider KYC (NIN + Guarantor + Vehicle or Bicycle).
   * Bicycles skip plate_number, roadworthiness_expiry, and insurance_expiry and receive an auto-generated fleet_tag (CYC-XXXX).
   */
  async submitRiderKyc(params: {
    userId: string;
    nin?: string;
    licenseNumber?: string;
    lasdriCardNumber?: string;
    lassraId?: string;
    guarantor1Name: string;
    guarantor1Phone: string;
    guarantor2Name?: string;
    guarantor2Phone?: string;
    vehicle: {
      vehicleClass: 'BIKE' | 'MINI_VAN' | 'TRUCK';
      bikeType?: 'MOTORCYCLE' | 'BICYCLE' | null;
      plateNumber?: string | null;
      makeModel: string;
      fuelType?: 'PMS' | 'CNG' | 'EV' | 'PEDAL';
      boxCapacityLiters?: number;
      roadworthinessExpiry?: string | null;
      insuranceExpiry?: string | null;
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
    const preserveRole = userRow.role === 'FLEET_OWNER' || userRow.role === 'ADMIN';

    if (params.nin) {
      const cleanNin = params.nin.trim();
      const providedDigest = hashNin(cleanNin);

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

        const ninRes = await kycProvider.verifyNin(cleanNin, { firstName, lastName });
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

        const { error: userUpdateErr } = await supabaseAdmin
          .from('users')
          .update({
            ...(preserveRole ? {} : { role: 'RIDER' }),
            kyc_tier: 2,
            nin_hash: providedDigest,
          })
          .eq('id', params.userId);

        if (userUpdateErr) {
          if (isUniqueViolation(userUpdateErr)) {
            throw new AppError(
              'This NIN is already linked to another Senddly account.',
              409,
              'DUPLICATE_NIN'
            );
          }
          throw new AppError('Failed to save verified NIN', 500, 'KYC_UPGRADE_FAILED');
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

    const isBike = params.vehicle.vehicleClass === 'BIKE';
    const bikeType: 'MOTORCYCLE' | 'BICYCLE' | null = isBike
      ? (params.vehicle.bikeType ?? 'MOTORCYCLE')
      : null;
    const isBicycle = isBike && bikeType === 'BICYCLE';

    const fuelType: 'PMS' | 'CNG' | 'EV' | 'PEDAL' = isBicycle
      ? params.vehicle.fuelType === 'EV'
        ? 'EV'
        : 'PEDAL'
      : params.vehicle.fuelType && params.vehicle.fuelType !== 'PEDAL'
        ? params.vehicle.fuelType
        : 'PMS';

    const defaultCapacity = isBicycle
      ? 30
      : params.vehicle.vehicleClass === 'TRUCK'
        ? 3500
        : params.vehicle.vehicleClass === 'MINI_VAN'
          ? 800
          : 55;
    const boxCapacityLiters = params.vehicle.boxCapacityLiters ?? defaultCapacity;

    const plateNumber = isBicycle
      ? null
      : params.vehicle.plateNumber?.trim().toUpperCase() || null;
    const roadworthinessExpiry = isBicycle
      ? null
      : params.vehicle.roadworthinessExpiry?.trim() || null;
    const insuranceExpiry = isBicycle
      ? null
      : params.vehicle.insuranceExpiry?.trim() || null;

    if (!isBicycle && (!plateNumber || !roadworthinessExpiry || !insuranceExpiry)) {
      throw new AppError(
        'Plate number, roadworthiness expiry, and insurance expiry are required for motorized vehicles.',
        400,
        'VEHICLE_DOCS_REQUIRED'
      );
    }

    const { data: riderProfile, error: riderErr } = await supabaseAdmin
      .from('rider_profiles')
      .upsert(
        {
          user_id: params.userId,
          license_number: isBicycle ? null : params.licenseNumber?.trim() || null,
          lasdri_card_number: params.lasdriCardNumber?.trim() || null,
          lassra_id: params.lassraId?.trim() || null,
          nin_hash: ninDigest,
          kyc_status: 'UNDER_REVIEW',
          guarantor_1_name: params.guarantor1Name.trim(),
          guarantor_1_phone: params.guarantor1Phone.trim(),
          guarantor_2_name: params.guarantor2Name?.trim() || null,
          guarantor_2_phone: params.guarantor2Phone?.trim() || null,
        },
        { onConflict: 'user_id' }
      )
      .select('*')
      .single();

    if (riderErr || !riderProfile) {
      if (isNinUniqueViolation(riderErr)) {
        throw new AppError(
          'This NIN is already linked to another courier profile.',
          409,
          'DUPLICATE_NIN'
        );
      }
      if (isUniqueViolation(riderErr)) {
        throw new AppError(
          'A courier profile with these credentials already exists.',
          409,
          'DUPLICATE_RIDER_PROFILE'
        );
      }
      logger.error({ err: riderErr, userId: params.userId }, 'Failed to save rider KYC profile');
      throw new AppError('Failed to save rider KYC profile', 500, 'RIDER_KYC_SAVE_FAILED');
    }

    const { data: vehicle, error: vehErr } = await supabaseAdmin
      .from('fleet_vehicles')
      .insert({
        rider_id: riderProfile.id,
        vehicle_class: params.vehicle.vehicleClass,
        bike_type: bikeType,
        plate_number: plateNumber,
        make_model: params.vehicle.makeModel.trim(),
        fuel_type: fuelType,
        box_capacity_liters: boxCapacityLiters,
        roadworthiness_expiry: roadworthinessExpiry,
        insurance_expiry: insuranceExpiry,
      })
      .select('*')
      .single();

    if (vehErr || !vehicle) {
      if (isUniqueViolation(vehErr)) {
        const errText = `${(vehErr as { message?: string }).message ?? ''} ${(vehErr as { details?: string }).details ?? ''}`.toLowerCase();
        throw new AppError(
          errText.includes('fleet_tag')
            ? 'Could not assign a unique cycle tag. Please try again.'
            : 'This plate number is already registered on Senddly.',
          409,
          errText.includes('fleet_tag') ? 'DUPLICATE_FLEET_TAG' : 'DUPLICATE_PLATE_NUMBER'
        );
      }
      logger.error({ err: vehErr, userId: params.userId }, 'Failed to register dispatch vehicle');
      throw new AppError('Failed to register dispatch vehicle', 500, 'VEHICLE_SAVE_FAILED');
    }

    if (!preserveRole && userRow.role !== 'RIDER') {
      const { error: roleUpdateErr } = await supabaseAdmin
        .from('users')
        .update({ role: 'RIDER', kyc_tier: 2, nin_hash: ninDigest })
        .eq('id', params.userId);

      if (roleUpdateErr) {
        throw new AppError('Failed to finalize courier role', 500, 'KYC_UPGRADE_FAILED');
      }
    }

    return { riderProfile: stripNinHash(riderProfile), vehicle };
  }
}

export const authService = new AuthService();