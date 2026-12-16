import type { Request, Response, NextFunction } from 'express';
import { verifyPaystackSignature } from '../../utils/crypto.js';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../config/logger.js';
import { podEscrowService } from './pod-escrow.service.js';
import { ledgerService } from './ledger.service.js';

export const handlePaystackWebhook = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const signature = req.headers['x-paystack-signature'] as string | undefined;
    const rawPayload = req.rawBody ?? JSON.stringify(req.body);

    if (!verifyPaystackSignature(rawPayload, signature)) {
      logger.warn({ ip: req.ip }, 'Rejected Paystack webhook with invalid HMAC signature');
      throw new AppError('Invalid webhook signature', 401, 'INVALID_WEBHOOK_SIGNATURE');
    }

    const event = req.body as {
      event: string;
      data?: {
        reference?: string;
        amount?: number; // in kobo
        metadata?: {
          purpose?: 'POD_ESCROW' | 'WALLET_TOPUP';
          deliveryId?: string;
          userId?: string;
        };
      };
    };

    if (event.event === 'charge.success' && event.data?.reference && event.data.amount) {
      const amountNgn = Number((event.data.amount / 100).toFixed(2));
      const meta = event.data.metadata ?? {};

      if (meta.purpose === 'POD_ESCROW' && meta.deliveryId) {
        await podEscrowService.settleDoorstepPodPayment({
          deliveryId: meta.deliveryId,
          amountPaidNgn: amountNgn,
          gatewayReference: event.data.reference,
        });
      } else if (meta.userId) {
        await ledgerService.creditWallet({
          userId: meta.userId,
          amountNgn,
          txType: 'WALLET_TOPUP',
          reference: `PAYSTACK:${event.data.reference}`,
          metadata: { gateway: 'paystack' },
        });
      }
    }

    res.status(200).json({ received: true });
  } catch (err) {
    next(err);
  }
};