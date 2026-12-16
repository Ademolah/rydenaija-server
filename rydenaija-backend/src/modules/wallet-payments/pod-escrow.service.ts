import { supabaseAdmin } from '../../config/supabase.js';
import { redlock } from '../../config/redis.js';
import { AppError } from '../../utils/AppError.js';
import { ledgerService } from './ledger.service.js';
import { getIO } from '../../sockets/index.js';

export class PodEscrowService {
  /**
   * Processes confirmed doorstep transfer for a Pay-on-Delivery order:
   * 1. Validates amount >= (pod_item_amount + agreed_delivery_fee)
   * 2. Credits merchant wallet with 100% of pod_item_amount
   * 3. Marks pod_settled = true and emits Drop-Off PIN via Socket.io
   */
  async settleDoorstepPodPayment(params: {
    deliveryId: string;
    amountPaidNgn: number;
    gatewayReference: string;
  }) {
    const lock = await redlock.acquire([`pod:lock:${params.deliveryId}`], 10_000);

    try {
      const { data: delivery, error } = await supabaseAdmin
        .from('deliveries')
        .select('*')
        .eq('id', params.deliveryId)
        .single();

      if (error || !delivery) {
        throw new AppError('PoD delivery not found', 404, 'DELIVERY_NOT_FOUND');
      }

      if (!delivery.is_pod) {
        throw new AppError('Delivery is not a Pay-on-Delivery order', 400, 'NOT_POD_ORDER');
      }

      if (delivery.pod_settled) {
        return { alreadySettled: true, deliveryId: delivery.id };
      }

      const itemCost = Number(delivery.pod_item_amount);
      const deliveryFee = Number(delivery.agreed_delivery_fee ?? delivery.sender_offer_fee);
      const expectedTotal = Number((itemCost + deliveryFee).toFixed(2));

      if (params.amountPaidNgn < expectedTotal) {
        throw new AppError(
          `Underpayment detected: received ₦${params.amountPaidNgn}, expected ₦${expectedTotal}`,
          400,
          'POD_UNDERPAYMENT'
        );
      }

      // Credit Merchant wallet immediately with 100% of item cost
      if (itemCost > 0) {
        await ledgerService.creditWallet({
          userId: delivery.sender_id,
          amountNgn: itemCost,
          txType: 'POD_MERCHANT_ESCROW_CREDIT',
          reference: `POD-MERCHANT:${delivery.id}:${params.gatewayReference}`,
          deliveryId: delivery.id,
          metadata: {
            gatewayReference: params.gatewayReference,
            totalCollected: params.amountPaidNgn,
          },
        });
      }

      await supabaseAdmin
        .from('deliveries')
        .update({ pod_settled: true })
        .eq('id', delivery.id);

      getIO().to(`delivery:${delivery.id}`).emit('pod:escrow:settled', {
        deliveryId: delivery.id,
        totalPaid: params.amountPaidNgn,
        dropoffPin: delivery.dropoff_pin,
      });

      return {
        alreadySettled: false,
        deliveryId: delivery.id,
        merchantCredited: itemCost,
        deliveryFeeHeldForDropoff: deliveryFee,
      };
    } finally {
      await lock.release().catch(() => undefined);
    }
  }
}

export const podEscrowService = new PodEscrowService();