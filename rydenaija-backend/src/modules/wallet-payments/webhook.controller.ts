import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { supabaseAdmin } from '../../config/supabase.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import { verifyPaystackSignature } from '../../utils/crypto.js';
import { getIO } from '../../sockets/index.js';
import { ledgerService } from './ledger.service.js';
import { podEscrowService } from './pod-escrow.service.js';
import { dispatchWithdrawalSuccessEmail } from '../email/email.dispatchers.js';
import type { PaystackVerifyResult } from './paystack.service.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function buildEventKey(eventName: string, rawBody: Buffer, data: Record<string, unknown>): string {
  const idPart = data.id ?? data.transfer_code ?? data.reference;
  if (idPart) {
    return `${eventName}:${String(idPart)}`;
  }
  const digest = crypto.createHash('sha256').update(rawBody).digest('hex').slice(0, 24);
  return `${eventName}:${digest}`;
}

export const handlePaystackWebhook = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const signature = req.headers['x-paystack-signature'] as string | undefined;

    // Never fall back to JSON.stringify(req.body) — verify strictly against the raw Buffer
    if (!req.rawBody || !Buffer.isBuffer(req.rawBody)) {
      throw new AppError('Missing raw webhook body', 400, 'MISSING_RAW_BODY');
    }

    if (!verifyPaystackSignature(req.rawBody, signature)) {
      logger.warn({ ip: req.ip }, 'Rejected Paystack webhook with invalid HMAC signature');
      throw new AppError('Invalid webhook signature', 401, 'INVALID_WEBHOOK_SIGNATURE');
    }

    const body = req.body as {
      event?: string;
      data?: Record<string, unknown>;
    };

    const eventName = String(body.event ?? '');
    const data = body.data ?? {};
    const eventKey = buildEventKey(eventName, req.rawBody, data);

    const sanitizedPayload = {
      event: eventName,
      id: data.id ?? null,
      reference: data.reference ?? null,
      status: data.status ?? null,
      amount: data.amount ?? null,
      currency: data.currency ?? null,
      channel: data.channel ?? null,
      fees: data.fees ?? null,
      paid_at: data.paid_at ?? null,
    };

    let webhookEventId: string | undefined;
    const { data: created, error: insertError } = await supabaseAdmin
      .from('webhook_events')
      .insert({
        provider: 'PAYSTACK',
        event_key: eventKey,
        event_type: eventName,
        payload: sanitizedPayload as never,
        status: 'PROCESSING',
      })
      .select('id')
      .single();

    if (insertError) {
      if (insertError.code !== '23505') {
        throw insertError;
      }
      const { data: existingEvent } = await supabaseAdmin
        .from('webhook_events')
        .select('id, status')
        .eq('event_key', eventKey)
        .single();

      if (!existingEvent || ['PROCESSED', 'IGNORED', 'PROCESSING'].includes(existingEvent.status)) {
        res.status(200).json({ received: true, duplicate: true });
        return;
      }

      const { data: reclaimed } = await supabaseAdmin
        .from('webhook_events')
        .update({ status: 'PROCESSING', error_message: null })
        .eq('id', existingEvent.id)
        .eq('status', 'FAILED')
        .select('id')
        .maybeSingle();

      if (!reclaimed) {
        res.status(200).json({ received: true, duplicate: true });
        return;
      }
      webhookEventId = reclaimed.id;
    } else {
      webhookEventId = created.id;
    }

    try {
      // 1. Charge success (delivery checkout or wallet top-up)
      if (eventName === 'charge.success' && data.reference && data.amount !== undefined) {
        const parsedAmountKobo = Number(data.amount);
        if (!Number.isSafeInteger(parsedAmountKobo) || parsedAmountKobo <= 0) {
          throw new AppError('Invalid charge amount in webhook payload', 400, 'INVALID_WEBHOOK_AMOUNT');
        }
        const txStatus = String(data.status ?? '').toLowerCase();
        if (txStatus !== 'success') {
          throw new AppError('Non-success status on charge.success webhook', 400, 'INVALID_WEBHOOK_STATUS');
        }
        const rawFees = Number(data.fees ?? 0);
        const safeFeesKobo = Number.isFinite(rawFees) && rawFees >= 0 ? Math.round(rawFees) : 0;
        const reference = String(data.reference);
        const verified: PaystackVerifyResult = {
          transactionId: Number(data.id ?? 0),
          reference,
          status: txStatus,
          amountKobo: parsedAmountKobo,
          currency: String(data.currency ?? 'NGN').toUpperCase(),
          channel: data.channel ? String(data.channel) : null,
          feesKobo: safeFeesKobo,
          paidAt: data.paid_at ? String(data.paid_at) : null,
          metadata:
            data.metadata && typeof data.metadata === 'object'
              ? (data.metadata as Record<string, unknown>)
              : {},
        };

        const result = await podEscrowService.processVerifiedCharge({ reference, verified });

        if (
          result.outcome === 'UNKNOWN_REFERENCE' &&
          verified.metadata.purpose === 'WALLET_TOPUP' &&
          typeof verified.metadata.userId === 'string' &&
          UUID_PATTERN.test(verified.metadata.userId) &&
          verified.currency === 'NGN'
        ) {
          await ledgerService.creditWallet({
            userId: verified.metadata.userId,
            amountNgn: Number((verified.amountKobo / 100).toFixed(2)),
            txType: 'WALLET_TOPUP',
            reference: `PAYSTACK:${reference}`,
            metadata: { gateway: 'paystack', channel: verified.channel },
          });
        }
      }

      // 2. Rider payout transfer events
      else if (eventName === 'transfer.success' && data.reference) {
        const reference = String(data.reference);
        const { data: payout } = await supabaseAdmin
          .from('payout_requests')
          .update({
            status: 'SUCCESS',
            processed_at: new Date().toISOString(),
            failure_reason: null,
          })
          .eq('reference', reference)
          .is('reversal_ledger_tx_id', null)
          .select('user_id, reference, amount_kobo, transfer_fee_kobo, bank_name, bank_code, account_number, account_name, processed_at')
          .maybeSingle();

        if (payout) {
          getIO().to(`user:${payout.user_id}`).emit('wallet:payout_updated', {
            reference: payout.reference,
            status: 'SUCCESS',
            amountNgn: Number((Number(payout.amount_kobo) / 100).toFixed(2)),
          });

          void dispatchWithdrawalSuccessEmail({
            userId: payout.user_id,
            reference: payout.reference,
            amountKobo: Number(payout.amount_kobo),
            transferFeeKobo: Number(payout.transfer_fee_kobo ?? 0),
            bankName: payout.bank_name,
            bankCode: payout.bank_code,
            accountNumber: payout.account_number,
            accountHolderName: payout.account_name,
            completedAtIso: payout.processed_at ?? undefined,
          });
        }
      } else if (
        (eventName === 'transfer.failed' || eventName === 'transfer.reversed') &&
        data.reference
      ) {
        const reference = String(data.reference);
        const reason = String(data.reason ?? `Paystack ${eventName}`);

        const { data: existingPayout } = await supabaseAdmin
          .from('payout_requests')
          .select('id, reversal_ledger_tx_id')
          .eq('reference', reference)
          .maybeSingle();

        let payout: { user_id: string; reference: string; amount_kobo: number } | null = null;
        const nextStatus = eventName === 'transfer.reversed' ? 'REVERSED' : 'FAILED';

        if (existingPayout && !existingPayout.reversal_ledger_tx_id) {
          const reversalTx = await ledgerService.reverseWithdrawal({
            originalReference: reference,
            reason,
          });

          const { data: updatedPayout } = await supabaseAdmin
            .from('payout_requests')
            .update({
              status: nextStatus,
              failure_reason: reason,
              reversal_ledger_tx_id: reversalTx.id,
              processed_at: new Date().toISOString(),
            })
            .eq('reference', reference)
            .is('reversal_ledger_tx_id', null)
            .select('user_id, reference, amount_kobo')
            .maybeSingle();
          payout = updatedPayout;
        }

        if (payout) {
          getIO().to(`user:${payout.user_id}`).emit('wallet:payout_updated', {
            reference: payout.reference,
            status: nextStatus,
            reason,
            refundedToWallet: true,
            amountNgn: Number((Number(payout.amount_kobo) / 100).toFixed(2)),
          });
        }
      }

      // 3. Refund lifecycle webhooks
      else if (eventName.startsWith('refund.') && data.id) {
        const paystackRefundId = Number(data.id);
        const statusMap: Record<string, string> = {
          'refund.pending': 'PENDING',
          'refund.processing': 'PROCESSING',
          'refund.needs-attention': 'NEEDS_ATTENTION',
          'refund.processed': 'PROCESSED',
          'refund.failed': 'FAILED',
        };
        const mappedStatus = statusMap[eventName];

        if (mappedStatus) {
          const { data: refundRow } = await supabaseAdmin
            .from('payment_refunds')
            .update({
              status: mappedStatus,
              resolved_at: mappedStatus === 'PROCESSED' ? new Date().toISOString() : null,
            })
            .eq('paystack_refund_id', paystackRefundId)
            .select('payment_transaction_id, delivery_id, refund_type')
            .maybeSingle();

          if (refundRow) {
            if (refundRow.refund_type !== 'AUTO_OVERPAYMENT' && refundRow.refund_type !== 'AUTO_DUPLICATE') {
              const ptxStatus =
                mappedStatus === 'PROCESSED'
                  ? 'REFUNDED'
                  : mappedStatus === 'NEEDS_ATTENTION'
                    ? 'REFUND_NEEDS_ATTENTION'
                    : mappedStatus === 'FAILED'
                      ? 'REFUND_FAILED'
                      : 'REFUND_PROCESSING';

              await supabaseAdmin
                .from('payment_transactions')
                .update({ status: ptxStatus })
                .eq('id', refundRow.payment_transaction_id);

              if (refundRow.delivery_id && mappedStatus === 'PROCESSED') {
                await supabaseAdmin
                  .from('deliveries')
                  .update({ payment_status: 'REFUNDED' })
                  .eq('id', refundRow.delivery_id);
              }
            }

            if (refundRow.delivery_id) {
              getIO().to(`delivery:${refundRow.delivery_id}`).emit('delivery:refund_updated', {
                deliveryId: refundRow.delivery_id,
                status: mappedStatus,
              });
            }
          }
        }
      }

      // 4. Dispute / chargeback alert
      else if (eventName === 'charge.dispute.create') {
        const tx = data.transaction as { reference?: string } | undefined;
        if (tx?.reference) {
          const { data: ptx } = await supabaseAdmin
            .from('payment_transactions')
            .update({ status: 'DISPUTED' })
            .eq('reference', tx.reference)
            .select('delivery_id')
            .maybeSingle();

          if (ptx?.delivery_id) {
            await supabaseAdmin
              .from('deliveries')
              .update({ payment_status: 'DISPUTED' })
              .eq('id', ptx.delivery_id);
          }
        }
      }

      if (webhookEventId) {
        await supabaseAdmin
          .from('webhook_events')
          .update({ status: 'PROCESSED', processed_at: new Date().toISOString() })
          .eq('id', webhookEventId);
      }

      res.status(200).json({ received: true });
    } catch (processingErr) {
      if (webhookEventId) {
        await supabaseAdmin
          .from('webhook_events')
          .update({
            status: 'FAILED',
            error_message:
              processingErr instanceof Error ? processingErr.message : 'Processing failed',
          })
          .eq('id', webhookEventId);
      }
      throw processingErr;
    }
  } catch (err) {
    next(err);
  }
};