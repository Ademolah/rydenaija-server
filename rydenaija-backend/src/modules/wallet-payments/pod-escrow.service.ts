import { supabaseAdmin } from '../../config/supabase.js';
import { redlock } from '../../config/redis.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import { generatePaymentReference } from '../../utils/crypto.js';
import { getIO } from '../../sockets/index.js';
import { ledgerService } from './ledger.service.js';
import { paystackService, type PaystackVerifyResult } from './paystack.service.js';

const ACTIVE_CHECKOUT_STATUSES = [
  'ASSIGNED',
  'RIDER_AT_PICKUP',
  'PICKED_UP',
  'IN_TRANSIT',
  'RIDER_AT_DROPOFF',
];

const ALREADY_HANDLED_PAYMENT_STATUSES = new Set([
  'SUCCESS',
  'OVERPAID',
  'UNDERPAID',
  'REFUND_PENDING',
  'REFUND_PROCESSING',
  'REFUNDED',
]);

const CHECKOUT_REUSE_WINDOW_MS = 15 * 60 * 1000;

function isLockContentionError(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name;
  return name === 'ExecutionError' || name === 'ResourceLockedError';
}

function getCallbackUrl(): string {
  return process.env.PAYSTACK_CALLBACK_URL?.trim() || 'https://standard.paystack.co/close';
}

function mapRefundStatus(rawStatus: string): string {
  switch (rawStatus.toLowerCase()) {
    case 'processing':
      return 'PROCESSING';
    case 'needs-attention':
      return 'NEEDS_ATTENTION';
    case 'processed':
      return 'PROCESSED';
    case 'failed':
      return 'FAILED';
    default:
      return 'PENDING';
  }
}

export class PodEscrowService {
  /**
   * Initializes (or reuses) a Paystack checkout session for a delivery's exact amount due.
   * Amounts are always calculated server-side in kobo.
   */
  async initializeDeliveryPayment(params: {
    deliveryId: string;
    actorUserId: string;
    actorEmail?: string | null;
    actorRiderProfileId?: string | null;
    forceNew?: boolean;
  }) {
    // Fast unlocked pre-check so already-paid/unauthorized hits never contend on Redlock
    const { data: preCheck, error: preErr } = await supabaseAdmin
      .from('deliveries')
      .select('id, sender_id, rider_id, status, payment_status, pod_settled')
      .eq('id', params.deliveryId)
      .single();

    if (preErr || !preCheck) {
      throw new AppError('Delivery not found', 404, 'DELIVERY_NOT_FOUND');
    }

    const preIsRider =
      Boolean(params.actorRiderProfileId) && preCheck.rider_id === params.actorRiderProfileId;
    if (!preIsRider && preCheck.sender_id !== params.actorUserId) {
      throw new AppError(
        'You are not authorized to collect payment for this delivery',
        403,
        'FORBIDDEN'
      );
    }

    if (!ACTIVE_CHECKOUT_STATUSES.includes(preCheck.status)) {
      throw new AppError(
        `Cannot collect payment while delivery is ${preCheck.status}`,
        409,
        'INVALID_DELIVERY_STATE'
      );
    }

    if (preCheck.payment_status === 'PAID' || preCheck.pod_settled) {
      throw new AppError('This delivery has already been paid.', 409, 'ALREADY_PAID');
    }

    const lock = await redlock
      .acquire([`checkout:init:${params.deliveryId}`], 15_000)
      .catch((err) => {
        if (isLockContentionError(err)) {
          throw new AppError(
            'Checkout session is already being prepared. Please wait a moment.',
            503,
            'CHECKOUT_BUSY'
          );
        }
        throw err;
      });

    try {
      const { data: delivery, error } = await supabaseAdmin
        .from('deliveries')
        .select('*')
        .eq('id', params.deliveryId)
        .single();

      if (error || !delivery) {
        throw new AppError('Delivery not found', 404, 'DELIVERY_NOT_FOUND');
      }

      const isAssignedRider =
        Boolean(params.actorRiderProfileId) && delivery.rider_id === params.actorRiderProfileId;
      const isSender = delivery.sender_id === params.actorUserId;

      if (!isAssignedRider && !isSender) {
        throw new AppError('You are not authorized to collect payment for this delivery', 403, 'FORBIDDEN');
      }

      if (!ACTIVE_CHECKOUT_STATUSES.includes(delivery.status)) {
        throw new AppError(
          `Cannot collect payment while delivery is ${delivery.status}`,
          409,
          'INVALID_DELIVERY_STATE'
        );
      }

      if (delivery.payment_status === 'PAID' || delivery.pod_settled) {
        throw new AppError('This delivery has already been paid.', 409, 'ALREADY_PAID');
      }

      const itemAmountKobo = delivery.is_pod
        ? Math.round(Number(delivery.pod_item_amount ?? 0) * 100)
        : 0;
      const deliveryFeeKobo = Math.round(
        Number(delivery.agreed_delivery_fee ?? delivery.sender_offer_fee) * 100
      );
      const expectedAmountKobo = itemAmountKobo + deliveryFeeKobo;

      if (expectedAmountKobo < 10_000) {
        throw new AppError('Calculated amount due must be at least ₦100', 400, 'INVALID_AMOUNT');
      }

      const purpose = delivery.is_pod ? 'POD_ESCROW' : 'DELIVERY_PAYMENT';
      const callbackUrl = getCallbackUrl();

      // Reuse an open checkout session created in the last 15 minutes with the same amount
      if (!params.forceNew) {
        const minCreatedAt = new Date(Date.now() - CHECKOUT_REUSE_WINDOW_MS).toISOString();
        const { data: openTx } = await supabaseAdmin
          .from('payment_transactions')
          .select('*')
          .eq('delivery_id', delivery.id)
          .eq('expected_amount_kobo', expectedAmountKobo)
          .in('status', ['INITIALIZED', 'PENDING'])
          .gte('created_at', minCreatedAt)
          .not('authorization_url', 'is', null)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (openTx && openTx.authorization_url) {
          return {
            paymentId: openTx.id,
            reference: openTx.reference,
            authorizationUrl: openTx.authorization_url,
            accessCode: openTx.paystack_access_code,
            amountNgn: Number((expectedAmountKobo / 100).toFixed(2)),
            amountKobo: expectedAmountKobo,
            itemAmountNgn: Number((itemAmountKobo / 100).toFixed(2)),
            deliveryFeeNgn: Number((deliveryFeeKobo / 100).toFixed(2)),
            purpose,
            trackingCode: delivery.tracking_code,
            recipientName: delivery.recipient_name,
            callbackUrl,
            reused: true,
          };
        }
      }

      const payerEmail =
        params.actorEmail?.trim() || `delivery-${delivery.tracking_code.toLowerCase()}@senddly.app`;
      const reference = generatePaymentReference('pay');

      const { data: ptx, error: insertErr } = await supabaseAdmin
        .from('payment_transactions')
        .insert({
          reference,
          delivery_id: delivery.id,
          initiated_by_user_id: params.actorUserId,
          purpose,
          expected_amount_kobo: expectedAmountKobo,
          item_amount_kobo: itemAmountKobo,
          delivery_fee_kobo: deliveryFeeKobo,
          currency: 'NGN',
          status: 'INITIALIZED',
          payer_email: payerEmail,
          metadata: {
            trackingCode: delivery.tracking_code,
            isPod: delivery.is_pod,
          },
        })
        .select('*')
        .single();

      if (insertErr || !ptx) {
        throw new AppError('Could not create payment session', 500, 'PAYMENT_RECORD_FAILED', insertErr);
      }

      const checkout = await paystackService.initializeTransaction({
        email: payerEmail,
        amountKobo: expectedAmountKobo,
        reference,
        callbackUrl,
        channels: ['card', 'bank_transfer', 'ussd', 'bank'],
        metadata: {
          purpose,
          deliveryId: delivery.id,
          trackingCode: delivery.tracking_code,
          paymentId: ptx.id,
        },
      });

      await supabaseAdmin
        .from('payment_transactions')
        .update({
          authorization_url: checkout.authorizationUrl,
          paystack_access_code: checkout.accessCode,
          status: 'PENDING',
        })
        .eq('id', ptx.id);

      await supabaseAdmin
        .from('deliveries')
        .update({ payment_status: 'PENDING' })
        .eq('id', delivery.id)
        .eq('payment_status', 'UNPAID');

      return {
        paymentId: ptx.id,
        reference: checkout.reference,
        authorizationUrl: checkout.authorizationUrl,
        accessCode: checkout.accessCode,
        amountNgn: Number((expectedAmountKobo / 100).toFixed(2)),
        amountKobo: expectedAmountKobo,
        itemAmountNgn: Number((itemAmountKobo / 100).toFixed(2)),
        deliveryFeeNgn: Number((deliveryFeeKobo / 100).toFixed(2)),
        purpose,
        trackingCode: delivery.tracking_code,
        recipientName: delivery.recipient_name,
        callbackUrl,
        reused: false,
      };
    } finally {
      await lock.release().catch(() => undefined);
    }
  }

  /**
   * Single idempotent settlement engine called by both `charge.success` webhook
   * and the mobile verify endpoint.
   */
  async processVerifiedCharge(params: {
    reference: string;
    verified: PaystackVerifyResult;
  }) {
    let pendingRefund: Parameters<PodEscrowService['initiateRefund']>[0] | null = null;
    let postLockEmit: (() => void) | null = null;
    let resultPayload:
      | { outcome: 'UNDERPAID_REFUND_QUEUED'; status: string; deliveryId: string | null }
      | {
          outcome: 'CANCELLED_REFUND_QUEUED' | 'DUPLICATE_REFUND_QUEUED';
          status: string;
          deliveryId: string;
        }
      | {
          outcome: 'SETTLED';
          status: string;
          deliveryId: string;
          paidAmountKobo: number;
          overpaidRefundQueued: boolean;
        }
      | null = null;

    const checkAlreadySettled = async () => {
      const { data: latest } = await supabaseAdmin
        .from('payment_transactions')
        .select('status, delivery_id, paid_amount_kobo, expected_amount_kobo')
        .eq('reference', params.reference)
        .maybeSingle();

      if (latest && ALREADY_HANDLED_PAYMENT_STATUSES.has(latest.status)) {
        return {
          outcome: 'ALREADY_SETTLED' as const,
          status: latest.status,
          deliveryId: latest.delivery_id,
          paidAmountKobo: latest.paid_amount_kobo ?? latest.expected_amount_kobo,
        };
      }
      return null;
    };

    let lock: Awaited<ReturnType<typeof redlock.acquire>>;
    try {
      lock = await redlock.acquire([`pay:ref:${params.reference}`], 15_000);
    } catch (err) {
      if (isLockContentionError(err)) {
        const settled = await checkAlreadySettled();
        if (settled) return settled;
        throw new AppError(
          'Payment verification is already in progress. Please retry shortly.',
          503,
          'PAYMENT_VERIFICATION_BUSY'
        );
      }
      throw err;
    }

    try {
      const { data: ptx } = await supabaseAdmin
        .from('payment_transactions')
        .select('*')
        .eq('reference', params.reference)
        .maybeSingle();

      if (!ptx) {
        return { outcome: 'UNKNOWN_REFERENCE' as const };
      }

      if (ALREADY_HANDLED_PAYMENT_STATUSES.has(ptx.status)) {
        return {
          outcome: 'ALREADY_SETTLED' as const,
          status: ptx.status,
          deliveryId: ptx.delivery_id,
          paidAmountKobo: ptx.paid_amount_kobo ?? ptx.expected_amount_kobo,
        };
      }

      if (params.verified.status !== 'success') {
        const nextStatus = params.verified.status === 'abandoned' ? 'ABANDONED' : 'FAILED';
        await supabaseAdmin
          .from('payment_transactions')
          .update({
            status: params.verified.status === 'pending' ? 'PENDING' : nextStatus,
            channel: params.verified.channel,
          })
          .eq('id', ptx.id);

        return {
          outcome:
            params.verified.status === 'pending'
              ? ('STILL_PENDING' as const)
              : ('NOT_PAID' as const),
          status: params.verified.status,
          deliveryId: ptx.delivery_id,
        };
      }

      if (params.verified.currency !== 'NGN') {
        throw new AppError('Unexpected payment currency', 400, 'CURRENCY_MISMATCH');
      }

      const paidKobo = params.verified.amountKobo;
      const expectedKobo = Number(ptx.expected_amount_kobo);

      // Edge Case 1: Underpayment — update state under lock, refund & emit after release
      if (paidKobo < expectedKobo) {
        await supabaseAdmin
          .from('payment_transactions')
          .update({
            status: 'UNDERPAID',
            paid_amount_kobo: paidKobo,
            paystack_transaction_id: params.verified.transactionId,
            channel: params.verified.channel,
            gateway_fee_kobo: params.verified.feesKobo,
            paid_at: params.verified.paidAt ?? new Date().toISOString(),
          })
          .eq('id', ptx.id);

        pendingRefund = {
          paymentTransactionId: ptx.id,
          deliveryId: ptx.delivery_id,
          paystackTransactionRef: params.reference,
          amountKobo: paidKobo,
          refundType: 'AUTO_UNDERPAYMENT',
          reason: `Underpayment received (₦${(paidKobo / 100).toFixed(2)} of ₦${(expectedKobo / 100).toFixed(2)})`,
        };

        if (ptx.delivery_id) {
          const deliveryId = ptx.delivery_id;
          postLockEmit = () => {
            getIO().to(`delivery:${deliveryId}`).emit('delivery:payment_updated', {
              deliveryId,
              status: 'UNDERPAID',
              refundQueued: true,
            });
          };
        }

        resultPayload = {
          outcome: 'UNDERPAID_REFUND_QUEUED',
          status: 'UNDERPAID',
          deliveryId: ptx.delivery_id,
        };
      } else if (!ptx.delivery_id) {
        return { outcome: 'NON_DELIVERY_TX' as const, status: 'SUCCESS' };
      } else {
        let deliveryLock: Awaited<ReturnType<typeof redlock.acquire>>;
        try {
          deliveryLock = await redlock.acquire([`pod:lock:${ptx.delivery_id}`], 12_000);
        } catch (err) {
          if (isLockContentionError(err)) {
            const settled = await checkAlreadySettled();
            if (settled) return settled;
            throw new AppError(
              'Payment verification is already in progress. Please retry shortly.',
              503,
              'PAYMENT_VERIFICATION_BUSY'
            );
          }
          throw err;
        }

        try {
          const { data: delivery, error: dErr } = await supabaseAdmin
            .from('deliveries')
            .select('*')
            .eq('id', ptx.delivery_id)
            .single();

          if (dErr || !delivery) {
            throw new AppError('Delivery not found for payment', 404, 'DELIVERY_NOT_FOUND');
          }

          // Edge Case 2: Duplicate charge or cancelled order — auto-refund after lock release
          if (
            delivery.payment_status === 'PAID' ||
            delivery.pod_settled ||
            delivery.status === 'CANCELLED'
          ) {
            const isCancelled = delivery.status === 'CANCELLED';
            await supabaseAdmin
              .from('payment_transactions')
              .update({
                status: 'REFUND_PENDING',
                paid_amount_kobo: paidKobo,
                paystack_transaction_id: params.verified.transactionId,
                channel: params.verified.channel,
                gateway_fee_kobo: params.verified.feesKobo,
                paid_at: params.verified.paidAt ?? new Date().toISOString(),
              })
              .eq('id', ptx.id);

            pendingRefund = {
              paymentTransactionId: ptx.id,
              deliveryId: delivery.id,
              paystackTransactionRef: params.reference,
              amountKobo: paidKobo,
              refundType: isCancelled ? 'ORDER_CANCELLED' : 'AUTO_DUPLICATE',
              reason: isCancelled
                ? 'Payment arrived after order cancellation'
                : 'Duplicate payment detected for already-paid delivery',
            };

            resultPayload = {
              outcome: isCancelled ? 'CANCELLED_REFUND_QUEUED' : 'DUPLICATE_REFUND_QUEUED',
              status: 'REFUND_PENDING',
              deliveryId: delivery.id,
            };
          } else {
            // Edge Case 3: Settled (or overpaid) — commit under lock, emit & refund excess after release
            const overpaidKobo = paidKobo - expectedKobo;
            const now = params.verified.paidAt ?? new Date().toISOString();

            await supabaseAdmin
              .from('payment_transactions')
              .update({
                status: overpaidKobo > 0 ? 'OVERPAID' : 'SUCCESS',
                paid_amount_kobo: paidKobo,
                paystack_transaction_id: params.verified.transactionId,
                channel: params.verified.channel,
                gateway_fee_kobo: params.verified.feesKobo,
                paid_at: now,
              })
              .eq('id', ptx.id);

            if (delivery.is_pod && Number(ptx.item_amount_kobo) > 0) {
              const itemNgn = Number((Number(ptx.item_amount_kobo) / 100).toFixed(2));
              await ledgerService.creditWallet({
                userId: delivery.sender_id,
                amountNgn: itemNgn,
                txType: 'POD_MERCHANT_ESCROW_CREDIT',
                reference: `POD-MERCH:${delivery.id}:${ptx.reference}`,
                deliveryId: delivery.id,
                metadata: {
                  gatewayReference: ptx.reference,
                  channel: params.verified.channel,
                },
              });
            }

            const { error: updErr } = await supabaseAdmin
              .from('deliveries')
              .update({
                payment_status: 'PAID',
                paid_amount_kobo: expectedKobo,
                payment_confirmed_at: now,
                pod_settled: delivery.is_pod ? true : delivery.pod_settled,
              })
              .eq('id', delivery.id);

            if (updErr) {
              throw new AppError(
                'Could not update delivery payment status',
                500,
                'DELIVERY_PAY_UPDATE_FAILED',
                updErr
              );
            }

            if (overpaidKobo > 0) {
              pendingRefund = {
                paymentTransactionId: ptx.id,
                deliveryId: delivery.id,
                paystackTransactionRef: params.reference,
                amountKobo: overpaidKobo,
                refundType: 'AUTO_OVERPAYMENT',
                reason: `Overpayment excess refunded (₦${(overpaidKobo / 100).toFixed(2)})`,
              };
            }

            const channel = params.verified.channel;
            const amountNgn = Number((expectedKobo / 100).toFixed(2));
            postLockEmit = () => {
              // Security: NEVER broadcast dropoffPin to the shared delivery room.
              getIO().to(`delivery:${delivery.id}`).emit('delivery:payment_confirmed', {
                deliveryId: delivery.id,
                paymentStatus: 'PAID',
                amountNgn,
                channel,
                overpaidRefundQueued: overpaidKobo > 0,
              });

              if (delivery.is_pod) {
                getIO().to(`delivery:${delivery.id}`).emit('pod:escrow:settled', {
                  deliveryId: delivery.id,
                  totalPaid: amountNgn,
                });
                getIO().to(`user:${delivery.sender_id}`).emit('pod:dropoff_pin:ready', {
                  deliveryId: delivery.id,
                  dropoffPin: delivery.dropoff_pin,
                });
              }
            };

            resultPayload = {
              outcome: 'SETTLED',
              status: 'PAID',
              deliveryId: delivery.id,
              paidAmountKobo: expectedKobo,
              overpaidRefundQueued: overpaidKobo > 0,
            };
          }
        } finally {
          await deliveryLock.release().catch(() => undefined);
        }
      }
    } finally {
      await lock.release().catch(() => undefined);
    }

    if (postLockEmit) {
      postLockEmit();
    }

    if (pendingRefund) {
      await this.safeAutoRefund(pendingRefund);
    }

    return resultPayload!;
  }

  /**
   * Queues a full or partial Paystack refund and records it in `payment_refunds`.
   */
  async initiateRefund(params: {
    paymentTransactionId: string;
    deliveryId?: string | null;
    paystackTransactionRef: string;
    amountKobo: number;
    refundType:
      | 'AUTO_DUPLICATE'
      | 'AUTO_UNDERPAYMENT'
      | 'AUTO_OVERPAYMENT'
      | 'ORDER_CANCELLED'
      | 'DISPUTE'
      | 'ADMIN_MANUAL';
    reason: string;
    initiatedBy?: string;
  }) {
    const { data: ptx } = await supabaseAdmin
      .from('payment_transactions')
      .select('*')
      .eq('id', params.paymentTransactionId)
      .single();

    if (!ptx || !ptx.paid_amount_kobo) {
      throw new AppError('Settled payment transaction not found', 404, 'PAYMENT_NOT_FOUND');
    }

    const { data: priorRefunds } = await supabaseAdmin
      .from('payment_refunds')
      .select('amount_kobo, status')
      .eq('payment_transaction_id', ptx.id)
      .neq('status', 'FAILED');

    const alreadyRefunded = (priorRefunds ?? []).reduce(
      (sum, r) => sum + Number(r.amount_kobo),
      0
    );
    const remainingKobo = Number(ptx.paid_amount_kobo) - alreadyRefunded;

    if (params.amountKobo <= 0 || params.amountKobo > remainingKobo) {
      throw new AppError(
        `Refund exceeds remaining refundable balance (₦${(remainingKobo / 100).toFixed(2)})`,
        400,
        'REFUND_EXCEEDS_BALANCE'
      );
    }

    const reference = generatePaymentReference('ref');
    const isFullRefund = params.amountKobo === Number(ptx.paid_amount_kobo);

    const { data: refundRow, error } = await supabaseAdmin
      .from('payment_refunds')
      .insert({
        payment_transaction_id: ptx.id,
        delivery_id: params.deliveryId ?? ptx.delivery_id,
        reference,
        amount_kobo: params.amountKobo,
        currency: 'NGN',
        status: 'PENDING',
        refund_type: params.refundType,
        reason: params.reason,
        initiated_by: params.initiatedBy ?? null,
      })
      .select('*')
      .single();

    if (error || !refundRow) {
      throw new AppError('Could not record refund request', 500, 'REFUND_RECORD_FAILED', error);
    }

    try {
      const result = await paystackService.createRefund({
        transaction: params.paystackTransactionRef,
        amountKobo: isFullRefund ? undefined : params.amountKobo,
        customerNote: params.reason,
        merchantNote: `${params.refundType}: ${params.reason}`,
      });

      const mapped = mapRefundStatus(result.status);
      const { data: updatedRefund } = await supabaseAdmin
        .from('payment_refunds')
        .update({
          paystack_refund_id: result.paystackRefundId,
          status: mapped,
          resolved_at: mapped === 'PROCESSED' ? new Date().toISOString() : null,
        })
        .eq('id', refundRow.id)
        .select('*')
        .single();

      if (params.refundType !== 'AUTO_OVERPAYMENT' && params.refundType !== 'AUTO_DUPLICATE') {
        await supabaseAdmin
          .from('payment_transactions')
          .update({
            status: mapped === 'PROCESSED' ? 'REFUNDED' : 'REFUND_PENDING',
          })
          .eq('id', ptx.id);

        if (isFullRefund && (params.deliveryId ?? ptx.delivery_id)) {
          await supabaseAdmin
            .from('deliveries')
            .update({
              payment_status: mapped === 'PROCESSED' ? 'REFUNDED' : 'REFUND_PENDING',
            })
            .eq('id', (params.deliveryId ?? ptx.delivery_id)!);
        }
      }

      return updatedRefund ?? refundRow;
    } catch (err) {
      await supabaseAdmin
        .from('payment_refunds')
        .update({
          status: 'FAILED',
          failure_reason: err instanceof Error ? err.message : 'Paystack refund failed',
        })
        .eq('id', refundRow.id);
      throw err;
    }
  }

  private async safeAutoRefund(params: Parameters<PodEscrowService['initiateRefund']>[0]) {
    try {
      await this.initiateRefund(params);
    } catch (err) {
      logger.error(
        { err, paymentTransactionId: params.paymentTransactionId, refundType: params.refundType },
        'Auto-refund failed — manual dashboard intervention required'
      );
    }
  }
}

export const podEscrowService = new PodEscrowService();