import { logger } from '../../config/logger.js';
import { supabaseAdmin } from '../../config/supabase.js';
import { emailService } from './email.service.js';

export interface WelcomeEmailDispatchParams {
  userId: string;
  email?: string | null;
  fullName?: string | null;
  firstName?: string | null;
  role: string;
}

export interface WithdrawalEmailDispatchParams {
  userId: string;
  reference: string;
  amountKobo: number;
  transferFeeKobo?: number | null;
  bankName?: string | null;
  bankCode?: string | null;
  accountNumber: string;
  accountHolderName: string;
  completedAtIso?: string;
}

export interface DeliveryCompletedEmailDispatchParams {
  deliveryId: string;
  senderUserId: string;
  trackingCode: string;
  agreedDeliveryFee?: number | null;
  paidAmountKobo?: number | null;
  senderOfferFee?: number | null;
  pickupAddress: string;
  dropoffAddress: string;
  recipientName: string;
  vehicleClass: string;
  deliveryMode: string;
  riderProfileId?: string | null;
  distanceKm?: number | null;
  paymentMethod?: string | null;
  completedAtIso?: string;
}

async function resolveUserEmail(
  userId: string,
  knownEmail?: string | null
): Promise<string> {
  const direct = knownEmail?.trim() || '';
  if (direct) return direct;

  const { data: authData } = await supabaseAdmin.auth.admin.getUserById(userId);
  return authData?.user?.email?.trim() || '';
}

/**
 * 1. Welcome email sent right after a new user profile is initialized.
 * Safe to fire-and-forget (`void ...`) — never throws into signup flows.
 */
export async function dispatchWelcomeEmail(
  params: WelcomeEmailDispatchParams
): Promise<void> {
  try {
    const email = await resolveUserEmail(params.userId, params.email);
    if (!email) {
      logger.warn(
        { userId: params.userId, role: params.role },
        'Skipping welcome email: no email found for user'
      );
      return;
    }

    const fullName =
      params.fullName?.trim() || params.firstName?.trim() || 'there';

    await emailService.sendWelcomeEmail({
      userId: params.userId,
      to: email,
      fullName,
      role: params.role,
    });
  } catch (err) {
    logger.error(
      { err, userId: params.userId },
      'Unexpected error dispatching welcome email'
    );
  }
}

/**
 * 2. Payout confirmation receipt sent when a rider bank withdrawal succeeds.
 * Safe to fire-and-forget (`void ...`) — never throws into payment or webhook flows.
 */
export async function dispatchWithdrawalSuccessEmail(
  params: WithdrawalEmailDispatchParams
): Promise<void> {
  try {
    const { data: user } = await supabaseAdmin
      .from('users')
      .select('email, full_name, first_name')
      .eq('id', params.userId)
      .maybeSingle();

    const email = await resolveUserEmail(params.userId, user?.email);
    if (!email) {
      logger.warn(
        { userId: params.userId, reference: params.reference },
        'Skipping withdrawal success email: no email found for user'
      );
      return;
    }

    const fullName =
      user?.full_name?.trim() ||
      user?.first_name?.trim() ||
      params.accountHolderName?.trim() ||
      'Rider';

    const amountNgn = Number((params.amountKobo / 100).toFixed(2));
    const feeKobo = Number(params.transferFeeKobo ?? 0);
    const transferFeeNgn =
      feeKobo > 0 ? Number((feeKobo / 100).toFixed(2)) : null;
    const bankName =
      params.bankName?.trim() || params.bankCode?.trim() || 'Bank Account';

    await emailService.sendWithdrawalSuccessEmail({
      userId: params.userId,
      to: email,
      fullName,
      amountNgn,
      bankName,
      accountNumber: params.accountNumber,
      accountHolderName: params.accountHolderName,
      reference: params.reference,
      transferFeeNgn,
      completedAtIso: params.completedAtIso,
    });
  } catch (err) {
    logger.error(
      { err, userId: params.userId, reference: params.reference },
      'Unexpected error dispatching withdrawal success email'
    );
  }
}

/**
 * 3. Delivery receipt sent to the sender/merchant when drop-off is completed.
 * Safe to fire-and-forget (`void ...`) — never throws into custody/settlement flows.
 */
export async function dispatchDeliveryCompletedEmail(
  params: DeliveryCompletedEmailDispatchParams
): Promise<void> {
  try {
    const { data: sender } = await supabaseAdmin
      .from('users')
      .select('email, full_name, first_name')
      .eq('id', params.senderUserId)
      .maybeSingle();

    const email = await resolveUserEmail(params.senderUserId, sender?.email);
    if (!email) {
      logger.warn(
        { deliveryId: params.deliveryId, senderUserId: params.senderUserId },
        'Skipping delivery completed email: no email found for sender'
      );
      return;
    }

    const senderName =
      sender?.full_name?.trim() || sender?.first_name?.trim() || 'Customer';

    let riderName: string | null = null;
    if (params.riderProfileId) {
      const { data: rp } = await supabaseAdmin
        .from('rider_profiles')
        .select('user_id')
        .eq('id', params.riderProfileId)
        .maybeSingle();

      if (rp?.user_id) {
        const { data: riderUser } = await supabaseAdmin
          .from('users')
          .select('full_name, first_name')
          .eq('id', rp.user_id)
          .maybeSingle();

        riderName =
          riderUser?.full_name?.trim() ||
          riderUser?.first_name?.trim() ||
          null;
      }
    }

    const agreedFee = Number(params.agreedDeliveryFee ?? 0);
    const paidNgn = Number(params.paidAmountKobo ?? 0) / 100;
    const offerFee = Number(params.senderOfferFee ?? 0);
    const totalAmountNgn = Number(
      (agreedFee > 0 ? agreedFee : paidNgn > 0 ? paidNgn : offerFee).toFixed(2)
    );

    const distanceKm =
      typeof params.distanceKm === 'number' &&
      Number.isFinite(params.distanceKm) &&
      params.distanceKm > 0
        ? params.distanceKm
        : null;

    await emailService.sendDeliveryCompletedEmail({
      deliveryId: params.deliveryId,
      senderUserId: params.senderUserId,
      to: email,
      senderName,
      trackingCode: params.trackingCode,
      totalAmountNgn,
      pickupAddress: params.pickupAddress,
      dropoffAddress: params.dropoffAddress,
      recipientName: params.recipientName,
      vehicleClass: params.vehicleClass,
      deliveryMode: params.deliveryMode,
      riderName,
      distanceKm,
      paymentMethod: params.paymentMethod,
      completedAtIso: params.completedAtIso,
    });
  } catch (err) {
    logger.error(
      { err, deliveryId: params.deliveryId, senderUserId: params.senderUserId },
      'Unexpected error dispatching delivery completed email'
    );
  }
}
