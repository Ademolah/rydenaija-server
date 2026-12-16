import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { financialActionLimiter } from '../../middlewares/rateLimiter.middleware.js';
import { requireIdempotency } from '../../middlewares/idempotency.middleware.js';
import { validateRequest } from '../../middlewares/validate.middleware.js';
import { supabaseAdmin } from '../../config/supabase.js';
import { ledgerService } from './ledger.service.js';
import { paystackService } from './paystack.service.js';
import { handlePaystackWebhook } from './webhook.controller.js';

const router = Router();

// Paystack Webhook (authenticated via HMAC-SHA512 signature, not user JWT)
router.post('/webhooks/paystack', handlePaystackWebhook);

router.get('/summary', requireAuth, async (req, res, next) => {
  try {
    const { data: wallet } = await supabaseAdmin
      .from('wallets')
      .select('*')
      .eq('user_id', req.user!.id)
      .single();

    const { data: transactions } = await supabaseAdmin
      .from('ledger_transactions')
      .select('*')
      .eq('wallet_id', wallet!.id)
      .order('created_at', { ascending: false })
      .limit(30);

    res.json({
      status: 'success',
      data: {
        wallet,
        transactions: transactions ?? [],
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/dva/provision', requireAuth, financialActionLimiter, async (req, res, next) => {
  try {
    const parts = req.user!.full_name.trim().split(/\s+/);
    const firstName = parts[0] ?? 'Rydenaija';
    const lastName = parts.slice(1).join(' ') || 'Partner';

    const dva = await paystackService.createDedicatedVirtualAccount({
      email: req.user!.email ?? `${req.user!.id}@rydenaija.ng`,
      firstName,
      lastName,
      phone: req.user!.phone_number,
    });

    if (req.user!.rider_profile_id) {
      await supabaseAdmin
        .from('rider_profiles')
        .update({
          dva_account_number: dva.accountNumber,
          dva_bank_name: dva.bankName,
        })
        .eq('id', req.user!.rider_profile_id);
    }

    res.status(201).json({ status: 'success', data: dva });
  } catch (err) {
    next(err);
  }
});

const withdrawSchema = z.object({
  body: z.object({
    amountNgn: z.number().min(500).max(5_000_000),
    accountNumber: z.string().regex(/^\d{10}$/, 'NUBAN account number must be 10 digits'),
    bankCode: z.string().min(3).max(10),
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
      const idempotencyKey = req.headers['idempotency-key'] as string;
      const result = await ledgerService.withdrawToBank({
        userId: req.user!.id,
        amountNgn: req.body.amountNgn,
        accountNumber: req.body.accountNumber,
        bankCode: req.body.bankCode,
        reference: `WD:${req.user!.id}:${idempotencyKey}`,
      });

      res.json({ status: 'success', data: result });
    } catch (err) {
      next(err);
    }
  }
);

export default router;