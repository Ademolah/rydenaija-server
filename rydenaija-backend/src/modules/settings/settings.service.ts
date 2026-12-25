import { supabaseAdmin } from '../../config/supabase.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import type { Json } from '../../types/database.types.js';
import type {
  AuthenticatedUser,
  BikeType,
  VehicleClass,
} from '../../types/express.js';

export type NavAppPreference = 'GOOGLE_MAPS' | 'WAZE' | 'APPLE_MAPS';

export type ChangeRequestType =
  | 'LEGAL_NAME_CHANGE'
  | 'VEHICLE_CHANGE'
  | 'OPERATING_CITY_CHANGE'
  | 'KYC_CORRECTION'
  | 'OTHER';

export interface UserPreferencesDto {
  pushEnabled: boolean;
  notifyOrderUpdates: boolean;
  notifyBiddingOffers: boolean;
  notifyPayments: boolean;
  notifyMarketing: boolean;
  defaultVehicleClass: VehicleClass;
  preferredNavApp: NavAppPreference;
  updatedAt: string | null;
}

export interface DeletionBlocker {
  code: string;
  message: string;
}

export interface DeletionEligibility {
  canDelete: boolean;
  blockers: DeletionBlocker[];
}

const ACTIVE_DELIVERY_STATUSES = [
  'FAIRBAND_OPEN',
  'ASSIGNED',
  'RIDER_AT_PICKUP',
  'PICKED_UP',
  'IN_TRANSIT',
  'RIDER_AT_DROPOFF',
] as const;

const PENDING_PAYOUT_STATUSES = ['RESERVED', 'PROCESSING', 'PENDING_OTP'] as const;

const DEFAULT_PREFERENCES: UserPreferencesDto = {
  pushEnabled: true,
  notifyOrderUpdates: true,
  notifyBiddingOffers: true,
  notifyPayments: true,
  notifyMarketing: false,
  defaultVehicleClass: 'BIKE',
  preferredNavApp: 'GOOGLE_MAPS',
  updatedAt: null,
};

const RETAINED_DATA_NOTICE =
  'Your personal identifiers, saved bank account, push tokens, and preferences are permanently removed. Completed financial ledger entries, tax/AML records, and anonymized delivery records are retained strictly as required by Nigerian law.';

function normalizeVehicleClass(val: string | null | undefined): VehicleClass {
  if (val === 'MINI_VAN' || val === 'TRUCK') return val;
  return 'BIKE';
}

function normalizeBikeType(
  val: string | null | undefined,
  vehicleClass: VehicleClass
): BikeType | null {
  if (vehicleClass !== 'BIKE') return null;
  if (val === 'BICYCLE') return 'BICYCLE';
  return 'MOTORCYCLE';
}

function normalizeNavApp(val: string | null | undefined): NavAppPreference {
  if (val === 'WAZE' || val === 'APPLE_MAPS') return val;
  return 'GOOGLE_MAPS';
}

function mapPreferencesRow(row: {
  push_enabled?: boolean | null;
  notify_order_updates?: boolean | null;
  notify_bidding_offers?: boolean | null;
  notify_payments?: boolean | null;
  notify_marketing?: boolean | null;
  default_vehicle_class?: string | null;
  preferred_nav_app?: string | null;
  updated_at?: string | null;
} | null): UserPreferencesDto {
  if (!row) return { ...DEFAULT_PREFERENCES };
  return {
    pushEnabled: row.push_enabled ?? true,
    notifyOrderUpdates: row.notify_order_updates ?? true,
    notifyBiddingOffers: row.notify_bidding_offers ?? true,
    notifyPayments: row.notify_payments ?? true,
    notifyMarketing: row.notify_marketing ?? false,
    defaultVehicleClass: normalizeVehicleClass(row.default_vehicle_class),
    preferredNavApp: normalizeNavApp(row.preferred_nav_app),
    updatedAt: row.updated_at ?? null,
  };
}

function formatNaira(amount: number): string {
  return `₦${Number(amount).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export class SettingsService {
  /**
   * Returns a single consolidated Settings snapshot for both Senders/Merchants and Riders.
   * Never exposes payout_recipient_code, nin_hash, or guarantor phone numbers.
   */
  async getSettingsSnapshot(user: AuthenticatedUser) {
    const [
      settingsRes,
      walletRes,
      universalBankRes,
      riderRes,
      vehicleRes,
      openReqRes,
      eligibility,
    ] = await Promise.all([
      supabaseAdmin
        .from('user_settings')
        .select('*')
        .eq('user_id', user.id)
        .maybeSingle(),
      supabaseAdmin
        .from('wallets')
        .select('id, available_balance, escrow_balance, currency, is_frozen')
        .eq('user_id', user.id)
        .maybeSingle(),
      supabaseAdmin
        .from('user_payout_accounts')
        .select(
          'account_number, bank_code, bank_name, account_name, name_match, verified_at'
        )
        .eq('user_id', user.id)
        .maybeSingle(),
      user.rider_profile_id
        ? supabaseAdmin
            .from('rider_profiles')
            .select(
              'id, kyc_status, is_online, is_pro, rating, lifetime_deliveries, on_time_rate, goods_in_transit_verified, license_number, lasdri_card_number, lassra_id, payout_account_number, payout_bank_code, payout_bank_name, payout_account_name, payout_name_match, payout_account_verified_at'
            )
            .eq('id', user.rider_profile_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      user.rider_profile_id
        ? supabaseAdmin
            .from('fleet_vehicles')
            .select(
              'id, vehicle_class, bike_type, plate_number, fleet_tag, make_model, fuel_type, box_capacity_liters, roadworthiness_expiry, insurance_expiry, is_box_inspected'
            )
            .eq('rider_id', user.rider_profile_id)
            .eq('is_active', true)
            .order('updated_at', { ascending: false })
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      supabaseAdmin
        .from('profile_change_requests')
        .select('id, request_type, status, reason, created_at')
        .eq('user_id', user.id)
        .in('status', ['OPEN', 'IN_REVIEW'])
        .order('created_at', { ascending: false })
        .limit(5),
      this.getDeletionEligibility(user).catch((err) => {
        logger.warn(
          { err, userId: user.id },
          'Deletion eligibility unavailable during settings snapshot'
        );
        return { canDelete: false, blockers: [] } satisfies DeletionEligibility;
      }),
    ]);

    if (settingsRes.error) {
      logger.warn({ err: settingsRes.error, userId: user.id }, 'Failed to read user_settings');
    }
    if (walletRes.error) {
      logger.warn({ err: walletRes.error, userId: user.id }, 'Failed to read wallets');
    }
    if (universalBankRes.error) {
      logger.warn(
        { err: universalBankRes.error, userId: user.id },
        'Failed to read user_payout_accounts'
      );
    }
    if (riderRes.error) {
      logger.warn({ err: riderRes.error, userId: user.id }, 'Failed to read rider_profiles');
    }
    if (vehicleRes.error) {
      logger.warn({ err: vehicleRes.error, userId: user.id }, 'Failed to read fleet_vehicles');
    }
    if (openReqRes.error) {
      logger.warn(
        { err: openReqRes.error, userId: user.id },
        'Failed to read profile_change_requests'
      );
    }

    const universalBank = universalBankRes.data;
    const riderData = riderRes.data;
    const fallbackRiderBank =
      !universalBank &&
      riderData?.payout_account_number &&
      riderData?.payout_bank_code
        ? {
            account_number: riderData.payout_account_number,
            bank_code: riderData.payout_bank_code,
            bank_name: riderData.payout_bank_name,
            account_name: riderData.payout_account_name,
            name_match: riderData.payout_name_match,
            verified_at: riderData.payout_account_verified_at,
          }
        : null;

    const activeBank = universalBank ?? fallbackRiderBank;
    const bankAccount = activeBank
      ? {
          accountNumber: activeBank.account_number,
          accountLast4: activeBank.account_number.slice(-4),
          bankCode: activeBank.bank_code,
          bankName: activeBank.bank_name,
          accountName: activeBank.account_name,
          nameMatch: activeBank.name_match ?? 'MISMATCH_REVIEW',
          verifiedAt: activeBank.verified_at,
        }
      : null;

    const wallet = walletRes.data
      ? {
          id: walletRes.data.id,
          availableBalance: Number(walletRes.data.available_balance ?? 0),
          escrowBalance: Number(walletRes.data.escrow_balance ?? 0),
          currency: walletRes.data.currency,
          isFrozen: walletRes.data.is_frozen,
        }
      : null;

    const vehicle = vehicleRes.data
      ? (() => {
          const vehicleClass = normalizeVehicleClass(vehicleRes.data.vehicle_class);
          return {
            id: vehicleRes.data.id,
            vehicleClass,
            bikeType: normalizeBikeType(vehicleRes.data.bike_type, vehicleClass),
            plateNumber: vehicleRes.data.plate_number ?? null,
            fleetTag: vehicleRes.data.fleet_tag ?? null,
            makeModel: vehicleRes.data.make_model,
            fuelType: vehicleRes.data.fuel_type,
            boxCapacityLiters: vehicleRes.data.box_capacity_liters,
            roadworthinessExpiry: vehicleRes.data.roadworthiness_expiry ?? null,
            insuranceExpiry: vehicleRes.data.insurance_expiry ?? null,
            isBoxInspected: vehicleRes.data.is_box_inspected,
          };
        })()
      : null;

    const rider = riderData
      ? {
          id: riderData.id,
          kycStatus: riderData.kyc_status,
          isOnline: riderData.is_online,
          isPro: riderData.is_pro,
          rating: Number(riderData.rating ?? 0),
          lifetimeDeliveries: riderData.lifetime_deliveries,
          onTimeRate: Number(riderData.on_time_rate ?? 0),
          goodsInTransitVerified: riderData.goods_in_transit_verified,
          documents: {
            hasLicense: Boolean(riderData.license_number),
            hasLasdri: Boolean(riderData.lasdri_card_number),
            hasLassra: Boolean(riderData.lassra_id),
          },
          vehicle,
        }
      : null;

    const openRequests = (openReqRes.data ?? []).map((r) => ({
      id: r.id,
      requestType: r.request_type,
      status: r.status,
      reason: r.reason,
      createdAt: r.created_at,
    }));

    return {
      profile: {
        id: user.id,
        firstName: user.first_name,
        lastName: user.last_name,
        fullName: user.full_name,
        phoneNumber: user.phone_number,
        email: user.email,
        role: user.role,
        kycTier: user.kyc_tier === 2 ? 2 : 1,
        bvnVerified: Boolean(user.bvn_verified),
        cacNumber: user.cac_number ?? null,
        profilePhotoUrl: user.profile_photo_url ?? null,
        createdAt: user.created_at ?? null,
        nameLocked: user.kyc_tier === 2,
      },
      preferences: mapPreferencesRow(settingsRes.data),
      wallet,
      bankAccount,
      rider,
      openChangeRequests: openRequests,
      deletionEligibility: eligibility,
      retainedDataNotice: RETAINED_DATA_NOTICE,
    };
  }

  /**
   * Updates editable profile fields (firstName, lastName).
   * Strictly locks legal name updates once Tier 2 NIN verification is complete so payout
   * name matching cannot be bypassed.
   */
  async updateProfile(
    user: AuthenticatedUser,
    params: { firstName: string; lastName: string }
  ) {
    if (user.kyc_tier === 2) {
      throw new AppError(
        'Your legal name is locked to your verified NIN. Submit a change request for Support to update it.',
        403,
        'KYC_NAME_LOCKED'
      );
    }

    const firstName = params.firstName.trim();
    const lastName = params.lastName.trim();
    const fullName = `${firstName} ${lastName}`.trim();

    if (firstName.length < 2 || lastName.length < 2) {
      throw new AppError(
        'First name and last name must each be at least 2 characters.',
        400,
        'INVALID_NAME'
      );
    }

    const { data: updated, error } = await supabaseAdmin
      .from('users')
      .update({
        first_name: firstName,
        last_name: lastName,
        full_name: fullName,
        updated_at: new Date().toISOString(),
      })
      .eq('id', user.id)
      .select(
        'id, first_name, last_name, full_name, phone_number, email, role, kyc_tier, bvn_verified, cac_number, profile_photo_url, created_at'
      )
      .single();

    if (error || !updated) {
      throw new AppError('Could not update profile details', 500, 'PROFILE_UPDATE_FAILED', error);
    }

    return {
      id: updated.id,
      firstName: updated.first_name,
      lastName: updated.last_name,
      fullName: updated.full_name,
      phoneNumber: updated.phone_number,
      email: updated.email,
      role: updated.role,
      kycTier: updated.kyc_tier === 2 ? 2 : 1,
      bvnVerified: updated.bvn_verified,
      cacNumber: updated.cac_number,
      profilePhotoUrl: updated.profile_photo_url,
      createdAt: updated.created_at,
      nameLocked: updated.kyc_tier === 2,
    };
  }

  /**
   * Lazily creates or updates per-user settings and notification preferences.
   */
  async updatePreferences(
    userId: string,
    patch: Partial<Omit<UserPreferencesDto, 'updatedAt'>>
  ): Promise<UserPreferencesDto> {
    const { data: existing, error: readErr } = await supabaseAdmin
      .from('user_settings')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (readErr) {
      throw new AppError('Could not load current preferences', 500, 'PREFERENCES_READ_FAILED', readErr);
    }

    const merged = {
      ...mapPreferencesRow(existing),
      ...patch,
    };

    const { data: saved, error: upsertErr } = await supabaseAdmin
      .from('user_settings')
      .upsert(
        {
          user_id: userId,
          push_enabled: merged.pushEnabled,
          notify_order_updates: merged.notifyOrderUpdates,
          notify_bidding_offers: merged.notifyBiddingOffers,
          notify_payments: merged.notifyPayments,
          notify_marketing: merged.notifyMarketing,
          default_vehicle_class: merged.defaultVehicleClass,
          preferred_nav_app: merged.preferredNavApp,
        },
        { onConflict: 'user_id' }
      )
      .select('*')
      .single();

    if (upsertErr || !saved) {
      throw new AppError('Could not save preferences', 500, 'PREFERENCES_SAVE_FAILED', upsertErr);
    }

    return mapPreferencesRow(saved);
  }

  /**
   * Creates a tracked request for locked fields (e.g., vehicle class swap, legal name correction).
   * Prevents duplicate open requests of the same type.
   */
  async createChangeRequest(
    userId: string,
    params: {
      requestType: ChangeRequestType;
      reason: string;
      requestedDetails?: Record<string, string | number | boolean | null | undefined>;
    }
  ) {
    const { data: existing, error: dupErr } = await supabaseAdmin
      .from('profile_change_requests')
      .select('id, status')
      .eq('user_id', userId)
      .eq('request_type', params.requestType)
      .in('status', ['OPEN', 'IN_REVIEW'])
      .maybeSingle();

    if (dupErr) {
      throw new AppError(
        'Could not check existing change requests',
        500,
        'CHANGE_REQUEST_CHECK_FAILED',
        dupErr
      );
    }

    if (existing) {
      throw new AppError(
        'You already have an open request of this type awaiting review.',
        409,
        'CHANGE_REQUEST_PENDING'
      );
    }

    const sanitizedDetails = Object.fromEntries(
      Object.entries(params.requestedDetails ?? {}).filter(([, v]) => v !== undefined)
    ) as Record<string, string | number | boolean | null>;

    const { data: created, error } = await supabaseAdmin
      .from('profile_change_requests')
      .insert({
        user_id: userId,
        request_type: params.requestType,
        status: 'OPEN',
        reason: params.reason.trim(),
        requested_details: sanitizedDetails as NonNullable<Json>,
      })
      .select('id, request_type, status, reason, requested_details, created_at')
      .single();

    if (error || !created) {
      throw new AppError(
        'Could not submit your change request',
        500,
        'CHANGE_REQUEST_CREATE_FAILED',
        error
      );
    }

    return {
      id: created.id,
      requestType: created.request_type,
      status: created.status,
      reason: created.reason,
      requestedDetails: created.requested_details,
      createdAt: created.created_at,
    };
  }

  /**
   * Fail-closed deletion eligibility check.
   * Ensures no active deliveries, unsettled PoD funds, pending payouts, frozen wallets,
   * remaining wallet balance, or active fleet vehicles exist before deletion.
   */
  async getDeletionEligibility(user: AuthenticatedUser): Promise<DeletionEligibility> {
    const blockers: DeletionBlocker[] = [];

    const [
      senderActiveRes,
      riderActiveRes,
      unsettledPodRes,
      pendingPayoutsRes,
      walletRes,
      fleetRes,
    ] = await Promise.all([
      supabaseAdmin
        .from('deliveries')
        .select('id', { count: 'exact', head: true })
        .eq('sender_id', user.id)
        .in('status', [...ACTIVE_DELIVERY_STATUSES]),
      user.rider_profile_id
        ? supabaseAdmin
            .from('deliveries')
            .select('id', { count: 'exact', head: true })
            .eq('rider_id', user.rider_profile_id)
            .in('status', [...ACTIVE_DELIVERY_STATUSES])
        : Promise.resolve({ count: 0, error: null }),
      supabaseAdmin
        .from('deliveries')
        .select('id', { count: 'exact', head: true })
        .eq('sender_id', user.id)
        .eq('is_pod', true)
        .eq('pod_settled', false)
        .eq('status', 'DELIVERED'),
      supabaseAdmin
        .from('payout_requests')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .in('status', [...PENDING_PAYOUT_STATUSES]),
      supabaseAdmin
        .from('wallets')
        .select('available_balance, escrow_balance, is_frozen')
        .eq('user_id', user.id)
        .maybeSingle(),
      user.role === 'FLEET_OWNER'
        ? supabaseAdmin
            .from('fleet_vehicles')
            .select('id', { count: 'exact', head: true })
            .eq('fleet_owner_id', user.id)
            .eq('is_active', true)
        : Promise.resolve({ count: 0, error: null }),
    ]);

    const anyErr =
      senderActiveRes.error ||
      riderActiveRes.error ||
      unsettledPodRes.error ||
      pendingPayoutsRes.error ||
      walletRes.error ||
      fleetRes.error;

    if (anyErr) {
      logger.error({ err: anyErr, userId: user.id }, 'Deletion eligibility check failed');
      throw new AppError(
        'Could not verify account deletion eligibility. Please try again.',
        503,
        'ELIGIBILITY_CHECK_UNAVAILABLE'
      );
    }

    const totalActiveDeliveries =
      (senderActiveRes.count ?? 0) + (riderActiveRes.count ?? 0);
    if (totalActiveDeliveries > 0) {
      blockers.push({
        code: 'ACTIVE_DELIVERIES',
        message: `Complete or cancel your ${totalActiveDeliveries} active ${
          totalActiveDeliveries === 1 ? 'delivery' : 'deliveries'
        } before deleting your account.`,
      });
    }

    const unsettledPodCount = unsettledPodRes.count ?? 0;
    if (unsettledPodCount > 0) {
      blockers.push({
        code: 'UNSETTLED_POD',
        message: `You have ${unsettledPodCount} delivered Pay-on-Delivery ${
          unsettledPodCount === 1 ? 'order' : 'orders'
        } awaiting escrow settlement.`,
      });
    }

    const pendingPayoutsCount = pendingPayoutsRes.count ?? 0;
    if (pendingPayoutsCount > 0) {
      blockers.push({
        code: 'PENDING_PAYOUTS',
        message: `Wait for your ${pendingPayoutsCount} pending bank ${
          pendingPayoutsCount === 1 ? 'withdrawal' : 'withdrawals'
        } to finish processing.`,
      });
    }

    if (walletRes.data) {
      const available = Number(walletRes.data.available_balance ?? 0);
      const escrow = Number(walletRes.data.escrow_balance ?? 0);

      if (walletRes.data.is_frozen) {
        blockers.push({
          code: 'WALLET_FROZEN',
          message:
            'Your wallet is currently under compliance review. Contact Senddly Support to close this account.',
        });
      }

      if (available > 0) {
        blockers.push({
          code: 'WALLET_BALANCE_POSITIVE',
          message: `Withdraw your remaining ${formatNaira(
            available
          )} wallet balance before deleting your account.`,
        });
      }

      if (escrow > 0) {
        blockers.push({
          code: 'ESCROW_BALANCE_POSITIVE',
          message: `You still have ${formatNaira(
            escrow
          )} held in escrow awaiting settlement.`,
        });
      }
    }

    const activeFleetCount = fleetRes.count ?? 0;
    if (activeFleetCount > 0) {
      blockers.push({
        code: 'ACTIVE_FLEET_VEHICLES',
        message: `Deactivate or reassign your ${activeFleetCount} active fleet ${
          activeFleetCount === 1 ? 'vehicle' : 'vehicles'
        } first.`,
      });
    }

    return {
      canDelete: blockers.length === 0,
      blockers,
    };
  }

  /**
   * Irreversibly anonymizes personal data, clears payout/push/preferences records,
   * bans the Supabase Auth user, and revokes all active sessions without breaking
   * immutable financial ledger foreign keys.
   */
  async deleteAccount(
    user: AuthenticatedUser,
    accessToken: string | undefined,
    reason?: string
  ) {
    const eligibility = await this.getDeletionEligibility(user);
    if (!eligibility.canDelete) {
      throw new AppError(
        eligibility.blockers[0]?.message ??
          'Resolve active account items before deleting your account.',
        409,
        'ACCOUNT_DELETION_BLOCKED',
        { blockers: eligibility.blockers }
      );
    }

    const nowIso = new Date().toISOString();
    const shortHex = user.id.replace(/-/g, '').slice(0, 15);
    const anonPhone = `del_${shortHex}`;
    const anonEmail = `deleted+${shortHex}@deleted.senddly.invalid`;
    const cleanReason = reason?.trim() || null;

    // 1. Anonymize public.users FIRST so if a DB constraint fails, no secondary data is lost.
    // Once this succeeds, requireAuth immediately blocks all further API requests.
    const { error: userUpdateErr } = await supabaseAdmin
      .from('users')
      .update({
        first_name: 'Deleted',
        last_name: 'User',
        full_name: 'Deleted User',
        email: null,
        phone_number: anonPhone,
        profile_photo_url: null,
        expo_push_token: null,
        cac_number: null,
        is_active: false,
        deleted_at: nowIso,
        deletion_requested_at: nowIso,
        deletion_reason: cleanReason,
        updated_at: nowIso,
      })
      .eq('id', user.id);

    if (userUpdateErr) {
      logger.error({ err: userUpdateErr, userId: user.id }, 'Failed to anonymize users row');
      throw new AppError(
        'Could not complete account deletion right now. Please try again or contact Support.',
        500,
        'ACCOUNT_DELETE_FAILED'
      );
    }

    // 2. Write audit log + scrub secondary PII tables (failures logged as critical for ops)
    const cleanupTasks: Promise<unknown>[] = [
      (async () => {
        const { error } = await supabaseAdmin.from('account_deletion_logs').insert({
          user_id: user.id,
          role: user.role,
          source: 'IN_APP',
          reason: cleanReason,
          retained_notice_version: 'v1',
        });
        if (error) {
          logger.error({ err: error, userId: user.id }, 'CRITICAL: deletion log insert failed');
        }
      })(),
      (async () => {
        const { error } = await supabaseAdmin
          .from('user_payout_accounts')
          .delete()
          .eq('user_id', user.id);
        if (error) {
          logger.error(
            { err: error, userId: user.id },
            'CRITICAL: failed to delete user_payout_accounts on account deletion'
          );
        }
      })(),
      (async () => {
        const { error } = await supabaseAdmin
          .from('user_settings')
          .delete()
          .eq('user_id', user.id);
        if (error) {
          logger.error(
            { err: error, userId: user.id },
            'CRITICAL: failed to delete user_settings on account deletion'
          );
        }
      })(),
    ];

    if (user.rider_profile_id) {
      const riderProfileId = user.rider_profile_id;
      cleanupTasks.push(
        (async () => {
          // Preserve rider_profiles.nin_hash (NOT NULL & AML audit hash); scrub all plaintext PII
          const { error } = await supabaseAdmin
            .from('rider_profiles')
            .update({
              is_online: false,
              guarantor_1_name: null,
              guarantor_1_phone: null,
              guarantor_2_name: null,
              guarantor_2_phone: null,
              license_number: null,
              lasdri_card_number: null,
              lassra_id: null,
              dva_account_number: null,
              dva_bank_name: null,
              payout_account_number: null,
              payout_bank_code: null,
              payout_bank_name: null,
              payout_account_name: null,
              payout_recipient_code: null,
              payout_name_match: null,
              payout_account_verified_at: null,
              payout_updated_at: nowIso,
            })
            .eq('id', riderProfileId);

          if (error) {
            logger.error(
              { err: error, userId: user.id, riderProfileId },
              'CRITICAL: failed to scrub rider_profiles PII on account deletion'
            );
          }
        })(),
        (async () => {
          const { error } = await supabaseAdmin
            .from('fleet_vehicles')
            .update({ is_active: false, updated_at: nowIso })
            .eq('rider_id', riderProfileId);

          if (error) {
            logger.error(
              { err: error, userId: user.id, riderProfileId },
              'CRITICAL: failed to deactivate fleet_vehicles on account deletion'
            );
          }
        })()
      );
    }

    await Promise.all(cleanupTasks);

    // 3. Permanently ban auth user (never hard-delete auth.users while ledger FKs exist)
    try {
      const authLookup = await supabaseAdmin.auth.admin.getUserById(user.id);
      const hasEmail = Boolean(authLookup.data.user?.email);

      const { error: banErr } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
        ban_duration: '876000h',
        ...(hasEmail ? { email: anonEmail, email_confirm: true } : {}),
        user_metadata: { deleted: true, deleted_at: nowIso },
      });

      if (banErr) {
        logger.error({ err: banErr, userId: user.id }, 'CRITICAL: failed to ban deleted auth user');
      }
    } catch (err) {
      logger.error({ err, userId: user.id }, 'CRITICAL: exception while banning deleted auth user');
    }

    if (accessToken) {
      try {
        await supabaseAdmin.auth.admin.signOut(accessToken, 'global');
      } catch (err) {
        logger.warn({ err, userId: user.id }, 'Global session signOut after deletion returned warning');
      }
    }

    logger.info({ userId: user.id, role: user.role }, 'Account deleted and anonymized');

    return {
      deleted: true,
      deletedAt: nowIso,
      retainedDataNotice: RETAINED_DATA_NOTICE,
    };
  }
}

export const settingsService = new SettingsService();