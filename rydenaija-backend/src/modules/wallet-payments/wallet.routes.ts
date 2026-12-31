import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { financialActionLimiter } from '../../middlewares/rateLimiter.middleware.js';
import { requireIdempotency } from '../../middlewares/idempotency.middleware.js';
import { validateRequest } from '../../middlewares/validate.middleware.js';
import { supabaseAdmin } from '../../config/supabase.js';
import { redis } from '../../config/redis.js';
import { AppError } from '../../utils/AppError.js';
import { computeNameMatchStatus } from '../../utils/crypto.js';
import { ledgerService } from './ledger.service.js';
import { paystackService } from './paystack.service.js';
import { podEscrowService } from './pod-escrow.service.js';
const router = Router();

router.get('/summary', requireAuth, async (req, res, next) => {
  try {
    const { data: wallet } = await supabaseAdmin
      .from('wallets')
      .select('id, user_id, available_balance, escrow_balance, currency, is_frozen, created_at, updated_at')
      .eq('user_id', req.user!.id)
      .maybeSingle();

    const [{ data: transactions }, { data: payoutRequests }, bankAccount] = await Promise.all([
      wallet
        ? supabaseAdmin
            .from('ledger_transactions')
            .select('id, wallet_id, delivery_id, tx_type, direction, amount, balance_before, balance_after, reference, metadata, created_at')
            .eq('wallet_id', wallet.id)
            .order('created_at', { ascending: false })
            .limit(30)
        : Promise.resolve({ data: [] }),
      supabaseAdmin
        .from('payout_requests')
        .select(
          'id, reference, amount_kobo, transfer_fee_kobo, bank_name, bank_code, account_number, account_name, status, failure_reason, created_at, processed_at'
        )
        .eq('user_id', req.user!.id)
        .order('created_at', { ascending: false })
        .limit(20),
      ledgerService.getSavedBankAccountForUser(req.user!.id, req.user!.rider_profile_id),
    ]);

    res.json({
      status: 'success',
      data: {
        wallet: wallet ?? null,
        transactions: transactions ?? [],
        payoutRequests: payoutRequests ?? [],
        bankAccount,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Nigerian bank list (cached for 6h)
router.get('/banks', requireAuth, async (_req, res, next) => {
  try {
    const banks = await paystackService.listNigerianBanks();
    res.json({ status: 'success', data: banks });
  } catch (err) {
    next(err);
  }
});

const resolveBankSchema = z.object({
  body: z.object({
    accountNumber: z.string().regex(/^\d{10}$/, 'NUBAN account number must be 10 digits'),
    bankCode: z.string().trim().min(2).max(15),
  }),
});

router.post(
  '/bank-account/resolve',
  requireAuth,
  financialActionLimiter,
  validateRequest(resolveBankSchema),
  async (req, res, next) => {
    try {
      const accountName = await paystackService.resolveBankAccount(
        req.body.accountNumber,
        req.body.bankCode
      );
      const nameMatch = computeNameMatchStatus(req.user!.full_name, accountName);

      res.json({
        status: 'success',
        data: {
          accountNumber: req.body.accountNumber,
          bankCode: req.body.bankCode,
          accountName,
          nameMatch,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

const saveBankSchema = z.object({
  body: z.object({
    accountNumber: z.string().regex(/^\d{10}$/, 'NUBAN account number must be 10 digits'),
    bankCode: z.string().trim().min(2).max(15),
    bankName: z.string().trim().max(120).optional(),
  }),
});

router.get('/bank-account', requireAuth, async (req, res, next) => {
  try {
    const account = await ledgerService.getSavedBankAccountForUser(
      req.user!.id,
      req.user!.rider_profile_id
    );
    res.json({ status: 'success', data: account });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/bank-account',
  requireAuth,
  financialActionLimiter,
  validateRequest(saveBankSchema),
  async (req, res, next) => {
    try {
      const saved = await ledgerService.saveBankAccount({
        userId: req.user!.id,
        riderProfileId: req.user!.rider_profile_id,
        legalName: req.user!.full_name,
        accountNumber: req.body.accountNumber,
        bankCode: req.body.bankCode,
        bankName: req.body.bankName,
      });

      res.status(201).json({ status: 'success', data: saved });
    } catch (err) {
      next(err);
    }
  }
);

router.delete('/bank-account', requireAuth, financialActionLimiter, async (req, res, next) => {
  try {
    const result = await ledgerService.removeBankAccount(
      req.user!.id,
      req.user!.rider_profile_id
    );
    res.json({ status: 'success', data: result });
  } catch (err) {
    next(err);
  }
});

// Initialize or reuse in-app Paystack checkout session for a delivery
const initCheckoutSchema = z.object({
  body: z
    .object({
      forceNew: z.boolean().optional(),
    })
    .optional(),
});

router.post(
  '/deliveries/:deliveryId/checkout',
  requireAuth,
  financialActionLimiter,
  validateRequest(initCheckoutSchema),
  async (req, res, next) => {
    try {
      const deliveryId = String(req.params.deliveryId);
      const session = await podEscrowService.initializeDeliveryPayment({
        deliveryId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRiderProfileId: req.user!.rider_profile_id,
        forceNew: Boolean(req.body?.forceNew),
      });

      res.status(201).json({ status: 'success', data: session });
    } catch (err) {
      next(err);
    }
  }
);

// Server-side verification fallback called right after WebView closes or completes
router.get(
  '/payments/:reference/verify',
  requireAuth,
  financialActionLimiter,
  async (req, res, next) => {
    try {
      const reference = String(req.params.reference);
      const { data: ptx } = await supabaseAdmin
        .from('payment_transactions')
        .select('id, delivery_id, initiated_by_user_id, payer_user_id, status')
        .eq('reference', reference)
        .maybeSingle();

      if (!ptx) {
        throw new AppError('Payment reference not found', 404, 'PAYMENT_NOT_FOUND');
      }

      let authorized =
        ptx.initiated_by_user_id === req.user!.id || ptx.payer_user_id === req.user!.id;

      if (!authorized && ptx.delivery_id) {
        const { data: del } = await supabaseAdmin
          .from('deliveries')
          .select('sender_id, rider_id')
          .eq('id', ptx.delivery_id)
          .maybeSingle();

        authorized = Boolean(
          del &&
            (del.sender_id === req.user!.id ||
              (req.user!.rider_profile_id && del.rider_id === req.user!.rider_profile_id))
        );
      }

      if (!authorized) {
        throw new AppError('Not authorized to view this payment', 403, 'FORBIDDEN');
      }

      const verified = await paystackService.verifyTransaction(reference);
      const result = await podEscrowService.processVerifiedCharge({ reference, verified });

      res.json({
        status: 'success',
        data: {
          reference,
          channel: verified.channel,
          amountNgn: Number((verified.amountKobo / 100).toFixed(2)),
          ...result,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// Admin-initiated manual refund
const refundSchema = z.object({
  body: z.object({
    amountNgn: z.number().positive().optional(),
    reason: z.string().trim().min(5).max(250),
  }),
});

router.post(
  '/payments/:reference/refund',
  requireAuth,
  financialActionLimiter,
  requireIdempotency,
  validateRequest(refundSchema),
  async (req, res, next) => {
    try {
      const { data: actor } = await supabaseAdmin
        .from('users')
        .select('role')
        .eq('id', req.user!.id)
        .single();

      if (String(actor?.role ?? '').toUpperCase() !== 'ADMIN') {
        throw new AppError('Admin permission required to issue manual refunds', 403, 'ADMIN_ONLY');
      }

      const reference = String(req.params.reference);
      const { data: ptx } = await supabaseAdmin
        .from('payment_transactions')
        .select('id, delivery_id, paid_amount_kobo')
        .eq('reference', reference)
        .maybeSingle();

      if (!ptx || !ptx.paid_amount_kobo) {
        throw new AppError('Settled payment transaction not found', 404, 'PAYMENT_NOT_FOUND');
      }

      const amountKobo = req.body.amountNgn
        ? Math.round(req.body.amountNgn * 100)
        : Number(ptx.paid_amount_kobo);

      const refund = await podEscrowService.initiateRefund({
        paymentTransactionId: ptx.id,
        deliveryId: ptx.delivery_id,
        paystackTransactionRef: reference,
        amountKobo,
        refundType: 'ADMIN_MANUAL',
        reason: req.body.reason,
        initiatedBy: req.user!.id,
      });

      res.status(201).json({ status: 'success', data: refund });
    } catch (err) {
      next(err);
    }
  }
);

// Instant payout withdrawal (uses saved bank account by default)
const withdrawSchema = z.object({
  body: z.object({
    amountNgn: z.number().min(500).max(5_000_000),
    accountNumber: z
      .string()
      .regex(/^\d{10}$/, 'NUBAN account number must be 10 digits')
      .optional(),
    bankCode: z.string().trim().min(2).max(15).optional(),
  }),
});

router.post(
  '/withdraw',
  requireAuth,
  financialActionLimiter,
  requireIdempotency,
  validateRequest(withdrawSchema),
  async (req, res, next) => {
    try {
      const idempotencyKey = String(req.headers['idempotency-key']);
      const result = await ledgerService.withdrawToBank({
        userId: req.user!.id,
        riderProfileId: req.user!.rider_profile_id,
        legalName: req.user!.full_name,
        amountNgn: req.body.amountNgn,
        idempotencyKey,
        accountNumber: req.body.accountNumber,
        bankCode: req.body.bankCode,
      });

      res.json({ status: 'success', data: result });
    } catch (err) {
      next(err);
    }
  }
);

// DVA provisioning (preserved for Phase 2)
router.post('/dva/provision', requireAuth, financialActionLimiter, async (req, res, next) => {
  const riderProfileId = req.user!.rider_profile_id;
  if (!riderProfileId) {
    next(
      new AppError(
        'A rider profile is required to provision a dedicated virtual account.',
        403,
        'RIDER_PROFILE_REQUIRED'
      )
    );
    return;
  }

  const lockKey = `dva:provision:${req.user!.id}`;
  let lockAcquired = false;

  try {
    const acquired = await redis.set(lockKey, '1', 'EX', 30, 'NX');
    if (acquired !== 'OK') {
      throw new AppError(
        'A virtual account setup request is already in progress. Please wait a moment.',
        409,
        'DVA_PROVISION_IN_PROGRESS'
      );
    }
    lockAcquired = true;

    const { data: existingRider, error: lookupError } = await supabaseAdmin
      .from('rider_profiles')
      .select('dva_account_number, dva_bank_name')
      .eq('id', riderProfileId)
      .maybeSingle();

    if (lookupError) {
      throw lookupError;
    }
    if (!existingRider) {
      throw new AppError('Rider profile not found.', 404, 'RIDER_PROFILE_NOT_FOUND');
    }

    if (existingRider.dva_account_number && existingRider.dva_bank_name) {
      res.status(200).json({
        status: 'success',
        data: {
          accountNumber: existingRider.dva_account_number,
          bankName: existingRider.dva_bank_name,
          accountName: req.user!.full_name,
        },
      });
      return;
    }

    const parts = req.user!.full_name.trim().split(/\s+/);
    const firstName = parts[0] ?? 'Senddly';
    const lastName = parts.slice(1).join(' ') || 'Partner';

    const dva = await paystackService.createDedicatedVirtualAccount({
      email: req.user!.email ?? `${req.user!.id}@senddly.com`,
      firstName,
      lastName,
      phone: req.user!.phone_number,
    });

    const { error: updateError } = await supabaseAdmin
      .from('rider_profiles')
      .update({
        dva_account_number: dva.accountNumber,
        dva_bank_name: dva.bankName,
      })
      .eq('id', riderProfileId);

    if (updateError) {
      throw updateError;
    }

    res.status(201).json({ status: 'success', data: dva });
  } catch (err) {
    next(err);
  } finally {
    if (lockAcquired) {
      await redis.del(lockKey).catch(() => undefined);
    }
  }
});

export default router;