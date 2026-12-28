import { logger } from '../../config/logger.js';
import { supabaseAdmin } from '../../config/supabase.js';
import { getIO } from '../../sockets/index.js';
import { AppError } from '../../utils/AppError.js';
import { sendPushNotification } from '../../utils/push.js';
import type {
  AdminRiderApplication,
  AdminRiderDecision,
  ReadinessCheckItem,
  RiderKycStatus,
  RiderReadinessSummary,
  RiderReviewHistoryItem,
  RiderStatusSummary,
  SanitizedVehicle,
} from './admin.types.js';

const ALL_STATUSES: RiderKycStatus[] = [
  'PENDING',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'SUSPENDED',
];

const DECISION_TO_STATUS: Record<AdminRiderDecision, RiderKycStatus> = {
  APPROVE: 'APPROVED',
  REJECT: 'REJECTED',
  SUSPEND: 'SUSPENDED',
  SET_UNDER_REVIEW: 'UNDER_REVIEW',
};

interface DbError {
  code?: string;
  message?: string;
}

interface ReviewLogRow {
  id: string;
  rider_profile_id: string;
  rider_user_id: string;
  reviewer_user_id: string | null;
  previous_status: string;
  new_status: string;
  reason: string | null;
  readiness_snapshot: Record<string, unknown> | null;
  created_at: string;
}

interface UntypedReviewLogsClient {
  insert: (values: Record<string, unknown>) => Promise<{ error: DbError | null }>;
  select: (columns: string) => {
    eq: (column: string, value: string) => {
      order: (column: string, opts: { ascending: boolean }) => {
        limit: (n: number) => Promise<{
          data: ReviewLogRow[] | null;
          error: DbError | null;
        }>;
      };
    };
    in: (column: string, values: string[]) => {
      order: (column: string, opts: { ascending: boolean }) => Promise<{
        data: ReviewLogRow[] | null;
        error: DbError | null;
      }>;
    };
  };
}

function reviewLogsTable(): UntypedReviewLogsClient {
  return (
    supabaseAdmin as unknown as {
      from: (table: string) => UntypedReviewLogsClient;
    }
  ).from('rider_kyc_review_logs');
}

function getLagosTodayDate(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function maskLast4(raw?: string | null): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return null;
  return `**** ${digits.slice(-4)}`;
}

function sanitizeSearchQuery(raw?: string): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9@._+\- ]/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
}

function normalizeKycStatus(raw: string): RiderKycStatus {
  const upper = String(raw || 'PENDING').toUpperCase();
  if (ALL_STATUSES.includes(upper as RiderKycStatus)) {
    return upper as RiderKycStatus;
  }
  return 'PENDING';
}

function mapVehicle(row: {
  id: string;
  vehicle_class: string;
  bike_type: string | null;
  fuel_type: string;
  plate_number: string | null;
  fleet_tag: string | null;
  make_model: string;
  box_capacity_liters: number;
  roadworthiness_expiry: string | null;
  insurance_expiry: string | null;
  is_box_inspected: boolean;
  is_active: boolean;
  created_at: string;
}): SanitizedVehicle {
  return {
    id: row.id,
    vehicleClass: row.vehicle_class,
    bikeType: row.bike_type,
    fuelType: row.fuel_type,
    plateNumber: row.plate_number,
    fleetTag: row.fleet_tag,
    makeModel: row.make_model,
    boxCapacityLiters: Number(row.box_capacity_liters),
    roadworthinessExpiry: row.roadworthiness_expiry,
    insuranceExpiry: row.insurance_expiry,
    isBoxInspected: Boolean(row.is_box_inspected),
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
  };
}

export function evaluateRiderReadiness(params: {
  userKycTier: number;
  hasNinHash: boolean;
  guarantor1Name: string | null;
  guarantor1Phone: string | null;
  guarantor2Name: string | null;
  guarantor2Phone: string | null;
  lasdriCardNumber: string | null;
  lassraId: string | null;
  goodsInTransitVerified: boolean;
  payoutVerifiedAt: string | null;
  payoutNameMatch: string | null;
  activeVehicle: SanitizedVehicle | null;
}): RiderReadinessSummary {
  const today = getLagosTodayDate();
  const checks: ReadinessCheckItem[] = [];

  const tier2Ok = params.userKycTier >= 2 && params.hasNinHash;
  checks.push({
    key: 'tier2_nin',
    label: 'Tier 2 NIN verified',
    passed: tier2Ok,
    required: true,
    detail: tier2Ok
      ? 'NIN verified and hashed on account.'
      : 'Applicant has not completed Tier 2 NIN verification.',
  });

  const g1Ok = Boolean(
    params.guarantor1Name?.trim() && params.guarantor1Phone?.trim()
  );
  checks.push({
    key: 'guarantor_1',
    label: 'Primary guarantor provided',
    passed: g1Ok,
    required: true,
    detail: g1Ok
      ? 'Guarantor 1 name and phone number recorded.'
      : 'Missing primary guarantor name or phone number.',
  });

  const veh = params.activeVehicle;
  checks.push({
    key: 'vehicle_attached',
    label: 'Active vehicle attached',
    passed: Boolean(veh),
    required: true,
    detail: veh
      ? `${veh.vehicleClass} - ${veh.makeModel}`
      : 'No active vehicle linked to this rider profile.',
  });

  if (veh) {
    const isBicycle =
      veh.vehicleClass.toUpperCase() === 'BIKE' &&
      String(veh.bikeType ?? '').toUpperCase() === 'BICYCLE';

    if (isBicycle) {
      checks.push({
        key: 'vehicle_docs',
        label: 'Bicycle exempt from motor docs',
        passed: true,
        required: true,
        detail: veh.fleetTag
          ? `Fleet tag: ${veh.fleetTag}`
          : 'No plate, roadworthiness, or insurance required for bicycle.',
      });
    } else {
      const hasPlate = Boolean(veh.plateNumber?.trim());
      const rwDate = veh.roadworthinessExpiry?.slice(0, 10) ?? '';
      const insDate = veh.insuranceExpiry?.slice(0, 10) ?? '';
      const rwValid = Boolean(rwDate) && rwDate >= today;
      const insValid = Boolean(insDate) && insDate >= today;
      const docsOk = hasPlate && rwValid && insValid;

      const issues: string[] = [];
      if (!hasPlate) issues.push('missing plate number');
      if (!rwDate) issues.push('missing roadworthiness expiry');
      else if (!rwValid) issues.push(`roadworthiness expired (${rwDate})`);
      if (!insDate) issues.push('missing insurance expiry');
      else if (!insValid) issues.push(`insurance expired (${insDate})`);

      checks.push({
        key: 'vehicle_docs',
        label: 'Motorized vehicle documents valid',
        passed: docsOk,
        required: true,
        detail: docsOk
          ? `Plate ${veh.plateNumber} | RW ${rwDate} | Ins ${insDate}`
          : `Issues: ${issues.join(', ')}.`,
      });
    }
  } else {
    checks.push({
      key: 'vehicle_docs',
      label: 'Vehicle documents valid',
      passed: false,
      required: true,
      detail: 'Attach an active vehicle before checking documents.',
    });
  }

  const bankMatched =
    Boolean(params.payoutVerifiedAt) && params.payoutNameMatch === 'MATCHED';
  checks.push({
    key: 'payout_bank',
    label: 'Payout bank name matched',
    passed: bankMatched,
    required: false,
    detail: bankMatched
      ? 'Verified bank account name matches profile.'
      : params.payoutNameMatch === 'MISMATCH_REVIEW'
        ? 'Bank account name flagged for mismatch review.'
        : 'Payout bank not linked yet (rider can add later).',
  });

  const g2Ok = Boolean(
    params.guarantor2Name?.trim() && params.guarantor2Phone?.trim()
  );
  checks.push({
    key: 'guarantor_2',
    label: 'Secondary guarantor',
    passed: g2Ok,
    required: false,
    detail: g2Ok ? 'Guarantor 2 provided.' : 'Optional second guarantor not set.',
  });

  const cityDocsOk = Boolean(
    params.lasdriCardNumber?.trim() || params.lassraId?.trim()
  );
  checks.push({
    key: 'lagos_ids',
    label: 'LASDRI / LASSRA ID',
    passed: cityDocsOk,
    required: false,
    detail: cityDocsOk
      ? 'State courier ID reference recorded.'
      : 'Optional LASDRI/LASSRA ID not provided.',
  });

  checks.push({
    key: 'box_inspected',
    label: 'Delivery box inspected',
    passed: Boolean(veh?.isBoxInspected),
    required: false,
    detail: veh?.isBoxInspected
      ? 'Delivery box marked inspected.'
      : 'Not yet marked inspected.',
  });

  checks.push({
    key: 'goods_in_transit',
    label: 'Goods-in-transit verified',
    passed: params.goodsInTransitVerified,
    required: false,
    detail: params.goodsInTransitVerified
      ? 'Goods-in-transit badge enabled.'
      : 'Not yet verified.',
  });

  const blockers = checks
    .filter((c) => c.required && !c.passed)
    .map((c) => `${c.label}: ${c.detail}`);

  const warnings = checks
    .filter((c) => !c.required && !c.passed)
    .map((c) => c.label);

  return {
    isReadyToApprove: blockers.length === 0,
    blockers,
    warnings,
    checks,
  };
}

const RIDER_SELECT =
  'id, user_id, kyc_status, is_online, is_pro, rating, lifetime_deliveries, on_time_rate, nin_hash, license_number, lasdri_card_number, lassra_id, goods_in_transit_verified, guarantor_1_name, guarantor_1_phone, guarantor_2_name, guarantor_2_phone, payout_bank_name, payout_bank_code, payout_account_name, payout_account_number, payout_name_match, payout_account_verified_at, created_at, updated_at';

const USER_SELECT =
  'id, first_name, last_name, full_name, email, phone_number, role, kyc_tier, nin_hash, is_active, profile_photo_url, created_at';

const VEHICLE_SELECT =
  'id, rider_id, vehicle_class, bike_type, fuel_type, plate_number, fleet_tag, make_model, box_capacity_liters, roadworthiness_expiry, insurance_expiry, is_box_inspected, is_active, created_at';

export class AdminService {
  async getRiderStatusSummary(): Promise<RiderStatusSummary> {
    const counts: Record<RiderKycStatus, number> = {
      PENDING: 0,
      UNDER_REVIEW: 0,
      APPROVED: 0,
      REJECTED: 0,
      SUSPENDED: 0,
    };

    const results = await Promise.all(
      ALL_STATUSES.map(async (status) => {
        const { count, error } = await supabaseAdmin
          .from('rider_profiles')
          .select('id', { count: 'exact', head: true })
          .eq('kyc_status', status);

        if (error) {
          throw new AppError(
            'Failed to load rider status counts',
            500,
            'ADMIN_SUMMARY_FAILED',
            error
          );
        }
        return { status, count: count ?? 0 };
      })
    );

    let total = 0;
    for (const item of results) {
      counts[item.status] = item.count;
      total += item.count;
    }

    return { total, counts };
  }

  private async hydrateApplications(
    riders: Array<{
      id: string;
      user_id: string;
      kyc_status: string;
      is_online: boolean;
      is_pro: boolean;
      rating: number;
      lifetime_deliveries: number;
      on_time_rate: number;
      nin_hash: string;
      license_number: string | null;
      lasdri_card_number: string | null;
      lassra_id: string | null;
      goods_in_transit_verified: boolean;
      guarantor_1_name: string | null;
      guarantor_1_phone: string | null;
      guarantor_2_name: string | null;
      guarantor_2_phone: string | null;
      payout_bank_name: string | null;
      payout_bank_code: string | null;
      payout_account_name: string | null;
      payout_account_number: string | null;
      payout_name_match: string | null;
      payout_account_verified_at: string | null;
      created_at: string;
      updated_at: string;
    }>
  ): Promise<AdminRiderApplication[]> {
    if (riders.length === 0) return [];

    const userIds = Array.from(new Set(riders.map((r) => r.user_id)));
    const riderIds = riders.map((r) => r.id);

    const [usersRes, vehiclesRes, logsRes] = await Promise.all([
      supabaseAdmin.from('users').select(USER_SELECT).in('id', userIds),
      supabaseAdmin
        .from('fleet_vehicles')
        .select(VEHICLE_SELECT)
        .in('rider_id', riderIds)
        .order('created_at', { ascending: false }),
      reviewLogsTable()
        .select(
          'id, rider_profile_id, rider_user_id, reviewer_user_id, previous_status, new_status, reason, readiness_snapshot, created_at'
        )
        .in('rider_profile_id', riderIds)
        .order('created_at', { ascending: false }),
    ]);

    if (usersRes.error) {
      throw new AppError(
        'Failed to load applicant profiles',
        500,
        'ADMIN_LIST_FAILED',
        usersRes.error
      );
    }

    const userMap = new Map((usersRes.data ?? []).map((u) => [u.id, u]));

    const vehiclesByRider = new Map<string, SanitizedVehicle[]>();
    for (const v of vehiclesRes.data ?? []) {
      if (!v.rider_id) continue;
      const list = vehiclesByRider.get(v.rider_id) ?? [];
      list.push(mapVehicle(v));
      vehiclesByRider.set(v.rider_id, list);
    }

    const latestLogByRider = new Map<string, ReviewLogRow>();
    const reviewerIds = new Set<string>();
    if (!logsRes.error && logsRes.data) {
      for (const log of logsRes.data) {
        if (!latestLogByRider.has(log.rider_profile_id)) {
          latestLogByRider.set(log.rider_profile_id, log);
          if (log.reviewer_user_id) reviewerIds.add(log.reviewer_user_id);
        }
      }
    }

    const reviewerNameMap = new Map<string, string>();
    const missingReviewerIds = Array.from(reviewerIds).filter((id) => !userMap.has(id));
    for (const [id, u] of userMap.entries()) {
      reviewerNameMap.set(id, u.full_name || u.first_name || 'Admin');
    }
    if (missingReviewerIds.length > 0) {
      const { data: reviewers } = await supabaseAdmin
        .from('users')
        .select('id, full_name, first_name')
        .in('id', missingReviewerIds);
      for (const rev of reviewers ?? []) {
        reviewerNameMap.set(rev.id, rev.full_name || rev.first_name || 'Admin');
      }
    }

    return riders.map((rider) => {
      const user = userMap.get(rider.user_id);
      const vehicles = vehiclesByRider.get(rider.id) ?? [];
      const activeVehicle = vehicles.find((v) => v.isActive) ?? vehicles[0] ?? null;
      const latestLog = latestLogByRider.get(rider.id) ?? null;

      const readiness = evaluateRiderReadiness({
        userKycTier: user?.kyc_tier ?? 1,
        hasNinHash: Boolean(rider.nin_hash || user?.nin_hash),
        guarantor1Name: rider.guarantor_1_name,
        guarantor1Phone: rider.guarantor_1_phone,
        guarantor2Name: rider.guarantor_2_name,
        guarantor2Phone: rider.guarantor_2_phone,
        lasdriCardNumber: rider.lasdri_card_number,
        lassraId: rider.lassra_id,
        goodsInTransitVerified: Boolean(rider.goods_in_transit_verified),
        payoutVerifiedAt: rider.payout_account_verified_at,
        payoutNameMatch: rider.payout_name_match,
        activeVehicle,
      });

      return {
        riderProfileId: rider.id,
        userId: rider.user_id,
        kycStatus: normalizeKycStatus(rider.kyc_status),
        isOnline: Boolean(rider.is_online),
        isPro: Boolean(rider.is_pro),
        rating: Number(rider.rating),
        lifetimeDeliveries: Number(rider.lifetime_deliveries),
        onTimeRate: Number(rider.on_time_rate),
        applicant: {
          firstName: user?.first_name ?? '',
          lastName: user?.last_name ?? '',
          fullName: user?.full_name ?? 'Unknown applicant',
          email: user?.email ?? null,
          phoneNumber: user?.phone_number ?? '',
          role: user?.role ?? 'RIDER',
          kycTier: user?.kyc_tier ?? 1,
          isActive: Boolean(user?.is_active ?? true),
          profilePhotoUrl: user?.profile_photo_url ?? null,
          createdAt: user?.created_at ?? rider.created_at,
        },
        kycDetails: {
          ninVerified: Boolean(
            (user?.kyc_tier ?? 1) >= 2 && (rider.nin_hash || user?.nin_hash)
          ),
          licenseNumber: rider.license_number,
          lasdriCardNumber: rider.lasdri_card_number,
          lassraId: rider.lassra_id,
          goodsInTransitVerified: Boolean(rider.goods_in_transit_verified),
          guarantor1Name: rider.guarantor_1_name,
          guarantor1Phone: rider.guarantor_1_phone,
          guarantor2Name: rider.guarantor_2_name,
          guarantor2Phone: rider.guarantor_2_phone,
        },
        payoutAccount: {
          bankName: rider.payout_bank_name,
          bankCode: rider.payout_bank_code,
          accountName: rider.payout_account_name,
          accountLast4: maskLast4(rider.payout_account_number),
          nameMatch: rider.payout_name_match,
          verifiedAt: rider.payout_account_verified_at,
        },
        activeVehicle,
        vehicles,
        readiness,
        latestReview: latestLog
          ? {
              id: latestLog.id,
              previousStatus: latestLog.previous_status,
              newStatus: latestLog.new_status,
              reason: latestLog.reason,
              reviewerUserId: latestLog.reviewer_user_id,
              reviewerName: latestLog.reviewer_user_id
                ? (reviewerNameMap.get(latestLog.reviewer_user_id) ?? 'Admin')
                : null,
              readinessSnapshot: latestLog.readiness_snapshot ?? {},
              createdAt: latestLog.created_at,
            }
          : null,
        submittedAt: rider.created_at,
        updatedAt: rider.updated_at,
      };
    });
  }

  async listRiderApplications(params: {
    status?: RiderKycStatus | 'ALL';
    search?: string;
    page: number;
    limit: number;
  }): Promise<{
    items: AdminRiderApplication[];
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  }> {
    const cleanSearch = sanitizeSearchQuery(params.search);
    const offset = (params.page - 1) * params.limit;

    let matchingUserIds: string[] = [];
    let matchingRiderIds: string[] = [];

    if (cleanSearch) {
      const pattern = `%${cleanSearch}%`;
      const [usersMatch, vehiclesMatch] = await Promise.all([
        supabaseAdmin
          .from('users')
          .select('id')
          .or(
            `full_name.ilike.${pattern},email.ilike.${pattern},phone_number.ilike.${pattern}`
          )
          .limit(200),
        supabaseAdmin
          .from('fleet_vehicles')
          .select('rider_id')
          .or(`plate_number.ilike.${pattern},fleet_tag.ilike.${pattern},make_model.ilike.${pattern}`)
          .limit(200),
      ]);

      matchingUserIds = (usersMatch.data ?? []).map((u) => u.id);
      matchingRiderIds = (vehiclesMatch.data ?? [])
        .map((v) => v.rider_id)
        .filter((id): id is string => Boolean(id));

      if (matchingUserIds.length === 0 && matchingRiderIds.length === 0) {
        return {
          items: [],
          page: params.page,
          limit: params.limit,
          total: 0,
          totalPages: 0,
        };
      }
    }

    let query = supabaseAdmin
      .from('rider_profiles')
      .select(RIDER_SELECT, { count: 'exact' });

    if (params.status && params.status !== 'ALL') {
      query = query.eq('kyc_status', params.status);
    }

    if (cleanSearch) {
      const orParts: string[] = [];
      if (matchingRiderIds.length > 0) {
        orParts.push(`id.in.(${matchingRiderIds.join(',')})`);
      }
      if (matchingUserIds.length > 0) {
        orParts.push(`user_id.in.(${matchingUserIds.join(',')})`);
      }
      query = query.or(orParts.join(','));
    }

    const { data: riders, count, error } = await query
      .order('updated_at', { ascending: false })
      .range(offset, offset + params.limit - 1);

    if (error) {
      throw new AppError(
        'Failed to list rider applications',
        500,
        'ADMIN_LIST_FAILED',
        error
      );
    }

    const items = await this.hydrateApplications(riders ?? []);
    const total = count ?? items.length;

    return {
      items,
      page: params.page,
      limit: params.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / params.limit),
    };
  }

  async getRiderApplicationDetail(riderProfileId: string): Promise<{
    application: AdminRiderApplication;
    reviewHistory: RiderReviewHistoryItem[];
  }> {
    const { data: rider, error } = await supabaseAdmin
      .from('rider_profiles')
      .select(RIDER_SELECT)
      .eq('id', riderProfileId)
      .maybeSingle();

    if (error) {
      throw new AppError(
        'Failed to load rider application',
        500,
        'ADMIN_DETAIL_FAILED',
        error
      );
    }

    if (!rider) {
      throw new AppError('Rider profile not found', 404, 'RIDER_NOT_FOUND');
    }

    const [hydrated, historyRes] = await Promise.all([
      this.hydrateApplications([rider]),
      reviewLogsTable()
        .select(
          'id, rider_profile_id, rider_user_id, reviewer_user_id, previous_status, new_status, reason, readiness_snapshot, created_at'
        )
        .eq('rider_profile_id', riderProfileId)
        .order('created_at', { ascending: false })
        .limit(20),
    ]);

    const historyRows = !historyRes.error && historyRes.data ? historyRes.data : [];
    const reviewerIds = Array.from(
      new Set(
        historyRows
          .map((h) => h.reviewer_user_id)
          .filter((id): id is string => Boolean(id))
      )
    );

    const reviewerMap = new Map<string, string>();
    if (reviewerIds.length > 0) {
      const { data: reviewers } = await supabaseAdmin
        .from('users')
        .select('id, full_name, first_name')
        .in('id', reviewerIds);
      for (const rev of reviewers ?? []) {
        reviewerMap.set(rev.id, rev.full_name || rev.first_name || 'Admin');
      }
    }

    const reviewHistory: RiderReviewHistoryItem[] = historyRows.map((h) => ({
      id: h.id,
      previousStatus: h.previous_status,
      newStatus: h.new_status,
      reason: h.reason,
      reviewerUserId: h.reviewer_user_id,
      reviewerName: h.reviewer_user_id
        ? (reviewerMap.get(h.reviewer_user_id) ?? 'Admin')
        : null,
      readinessSnapshot: h.readiness_snapshot ?? {},
      createdAt: h.created_at,
    }));

    return {
      application: hydrated[0],
      reviewHistory,
    };
  }

  async reviewRiderApplication(params: {
    riderProfileId: string;
    reviewerUserId: string;
    decision: AdminRiderDecision;
    reason?: string | null;
    overrideBlockers?: boolean;
    markGoodsInTransitVerified?: boolean;
    markBoxInspected?: boolean;
  }) {
    const cleanReason = params.reason?.trim() || null;
    const nextStatus = DECISION_TO_STATUS[params.decision];

    if (
      (params.decision === 'REJECT' || params.decision === 'SUSPEND') &&
      (!cleanReason || cleanReason.length < 5)
    ) {
      throw new AppError(
        'Provide a clear reason (at least 5 characters) when rejecting or suspending a rider.',
        400,
        'REVIEW_REASON_REQUIRED'
      );
    }

    const { application } = await this.getRiderApplicationDetail(
      params.riderProfileId
    );
    const previousStatus = application.kycStatus;

    if (params.decision === 'APPROVE' && !application.readiness.isReadyToApprove) {
      if (!params.overrideBlockers) {
        throw new AppError(
          'Rider has unmet verification checks and cannot be approved yet.',
          400,
          'RIDER_NOT_READY',
          { blockers: application.readiness.blockers }
        );
      }
      if (!cleanReason || cleanReason.length < 5) {
        throw new AppError(
          'Provide an override reason (at least 5 characters) when approving with unmet checks.',
          400,
          'OVERRIDE_REASON_REQUIRED'
        );
      }
    }

    const updatePayload: {
      kyc_status: string;
      is_online?: boolean;
      goods_in_transit_verified?: boolean;
      updated_at: string;
    } = {
      kyc_status: nextStatus,
      updated_at: new Date().toISOString(),
    };

    if (nextStatus === 'REJECTED' || nextStatus === 'SUSPENDED') {
      updatePayload.is_online = false;
    }

    if (typeof params.markGoodsInTransitVerified === 'boolean') {
      updatePayload.goods_in_transit_verified = params.markGoodsInTransitVerified;
    }

    const { error: updateErr } = await supabaseAdmin
      .from('rider_profiles')
      .update(updatePayload)
      .eq('id', params.riderProfileId);

    if (updateErr) {
      throw new AppError(
        'Failed to update rider KYC status',
        500,
        'RIDER_REVIEW_UPDATE_FAILED',
        updateErr
      );
    }

    if (
      typeof params.markBoxInspected === 'boolean' &&
      application.activeVehicle?.id
    ) {
      const { error: vehErr } = await supabaseAdmin
        .from('fleet_vehicles')
        .update({
          is_box_inspected: params.markBoxInspected,
          updated_at: new Date().toISOString(),
        })
        .eq('id', application.activeVehicle.id);

      if (vehErr) {
        logger.warn(
          { err: vehErr, vehicleId: application.activeVehicle.id },
          'Failed to update fleet_vehicles.is_box_inspected during admin review'
        );
      }
    }

    const { error: logErr } = await reviewLogsTable().insert({
      rider_profile_id: params.riderProfileId,
      rider_user_id: application.userId,
      reviewer_user_id: params.reviewerUserId,
      previous_status: previousStatus,
      new_status: nextStatus,
      reason: cleanReason,
      readiness_snapshot: {
        isReadyToApprove: application.readiness.isReadyToApprove,
        blockers: application.readiness.blockers,
        warnings: application.readiness.warnings,
        overrideUsed: Boolean(
          params.decision === 'APPROVE' &&
            !application.readiness.isReadyToApprove &&
            params.overrideBlockers
        ),
      },
    });

    if (logErr) {
      logger.warn(
        { err: logErr, riderProfileId: params.riderProfileId },
        'Failed to insert rider_kyc_review_logs audit entry'
      );
    }

    try {
      (
        getIO() as unknown as {
          to: (room: string) => {
            emit: (event: string, payload: Record<string, unknown>) => unknown;
          };
        }
      )
        .to(`user:${application.userId}`)
        .emit('rider:kyc_status_changed', {
          riderProfileId: params.riderProfileId,
          kycStatus: nextStatus,
          reason: cleanReason,
          updatedAt: updatePayload.updated_at,
        });
    } catch (err) {
      logger.warn(
        { err, riderUserId: application.userId },
        'Socket emit skipped for rider:kyc_status_changed'
      );
    }

    if (previousStatus !== nextStatus) {
      const notificationCopy =
        nextStatus === 'APPROVED'
          ? {
              title: 'Rider account approved',
              body: 'You are verified and ready to go online and accept deliveries.',
            }
          : nextStatus === 'REJECTED'
            ? {
                title: 'Application needs attention',
                body: cleanReason
                  ? `Review feedback: ${cleanReason}`
                  : 'Please check your documents or contact Senddly Support.',
              }
            : nextStatus === 'SUSPENDED'
              ? {
                  title: 'Rider account suspended',
                  body: cleanReason
                    ? `Reason: ${cleanReason}`
                    : 'Contact Senddly Support for assistance.',
                }
              : {
                  title: 'Application under review',
                  body: 'Your rider application is back in review with our team.',
                };

      void sendPushNotification({
        userId: application.userId,
        title: notificationCopy.title,
        body: notificationCopy.body,
        data: {
          type: 'RIDER_KYC_STATUS_CHANGED',
          kycStatus: nextStatus,
          riderProfileId: params.riderProfileId,
        },
      });
    }

    return this.getRiderApplicationDetail(params.riderProfileId);
  }
}

export const adminService = new AdminService();
