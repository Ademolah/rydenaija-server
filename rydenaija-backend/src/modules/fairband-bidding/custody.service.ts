import { supabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../utils/AppError.js';
import { sendPushNotification } from '../../utils/push.js';
import { getIO } from '../../sockets/index.js';
import { chatService } from '../chat/chat.service.js';
import { dispatchDeliveryCompletedEmail } from '../email/email.dispatchers.js';

export class CustodyService {
  /**
   * Verifies the Sender's 4-digit Pickup PIN + Pickup Photo Proof to start transit.
   */
  async confirmPickup(params: {
    deliveryId: string;
    riderProfileId: string;
    pickupPin: string;
    pickupPhotoUrl: string;
  }) {
    const { data: delivery, error } = await supabaseAdmin
      .from('deliveries')
      .select('*')
      .eq('id', params.deliveryId)
      .single();

    if (error || !delivery) {
      throw new AppError('Delivery not found', 404, 'DELIVERY_NOT_FOUND');
    }

    if (delivery.rider_id !== params.riderProfileId) {
      throw new AppError('You are not assigned to this delivery', 403, 'FORBIDDEN_DELIVERY');
    }

    if (!['ASSIGNED', 'RIDER_AT_PICKUP'].includes(delivery.status)) {
      throw new AppError(`Cannot confirm pickup from status ${delivery.status}`, 409, 'INVALID_STATE');
    }

    if (delivery.pickup_pin !== params.pickupPin.trim()) {
      throw new AppError('Invalid 4-digit Pickup PIN from sender', 400, 'INVALID_PICKUP_PIN');
    }

    const now = new Date().toISOString();

    const { data: updated, error: updateErr } = await supabaseAdmin
      .from('deliveries')
      .update({
        status: 'IN_TRANSIT',
        pickup_photo_url: params.pickupPhotoUrl,
        picked_up_at: now,
      })
      .eq('id', params.deliveryId)
      .select('*')
      .single();

    if (updateErr || !updated) {
      throw new AppError('Failed to transition delivery to IN_TRANSIT', 500, 'PICKUP_UPDATE_FAILED');
    }

    getIO()
      .to(`delivery:${delivery.id}`)
      .to(`user:${delivery.sender_id}`)
      .emit('delivery:status_changed', {
        deliveryId: delivery.id,
        status: 'IN_TRANSIT',
        updatedAt: now,
      });

    void chatService.recordSystemEvent({
      deliveryId: delivery.id,
      senderUserId: delivery.sender_id,
      riderProfileId: delivery.rider_id,
      eventKey: 'delivery_picked_up',
      body: 'Parcel picked up · Now in transit to drop-off.',
    });

    void sendPushNotification({
      userId: delivery.sender_id,
      title: 'Parcel picked up',
      body: `Order ${updated.tracking_code} is now in transit to ${updated.dropoff_address}.`,
      data: {
        deliveryId: updated.id,
        trackingCode: updated.tracking_code,
        type: 'DELIVERY_STATUS_CHANGED',
      },
    });

    return updated;
  }

  /**
   * Verifies PoD escrow settlement (if applicable), Recipient's 4-digit Drop-Off PIN,
   * and Drop-Off Photo Proof, then atomically settles rider earnings (with ₦3,500 daily cap).
   */
  async confirmDropoff(params: {
    deliveryId: string;
    riderProfileId: string;
    dropoffPin: string;
    dropoffPhotoUrl: string;
  }) {
    const { data: delivery, error } = await supabaseAdmin
      .from('deliveries')
      .select('*')
      .eq('id', params.deliveryId)
      .single();

    if (error || !delivery) {
      throw new AppError('Delivery not found', 404, 'DELIVERY_NOT_FOUND');
    }

    if (delivery.rider_id !== params.riderProfileId) {
      throw new AppError('You are not assigned to this delivery', 403, 'FORBIDDEN_DELIVERY');
    }

    if (!['PICKED_UP', 'IN_TRANSIT', 'RIDER_AT_DROPOFF'].includes(delivery.status)) {
      throw new AppError(`Cannot complete drop-off from status ${delivery.status}`, 409, 'INVALID_STATE');
    }

    if (delivery.is_pod && !delivery.pod_settled) {
      throw new AppError(
        'Pay-on-Delivery payment has not been confirmed yet. Collect payment first.',
        402,
        'POD_UNSETTLED'
      );
    }

    if (!delivery.is_pod && delivery.payment_status !== 'PAID') {
       throw new AppError(
    'Payment has not been confirmed yet. Tap "Make payment here" to collect payment.',
    402,
    'PAYMENT_REQUIRED'
      );
    }

    if (delivery.dropoff_pin !== params.dropoffPin.trim()) {
      throw new AppError('Invalid 4-digit Drop-Off PIN from recipient', 400, 'INVALID_DROPOFF_PIN');
    }

    const now = new Date().toISOString();

    const { data: completed, error: completeErr } = await supabaseAdmin
      .from('deliveries')
      .update({
        status: 'DELIVERED',
        dropoff_photo_url: params.dropoffPhotoUrl,
        delivered_at: now,
      })
      .eq('id', params.deliveryId)
      .select('*')
      .single();

    if (completeErr || !completed) {
      throw new AppError('Failed to mark delivery as DELIVERED', 500, 'DROPOFF_UPDATE_FAILED');
    }

    // Atomically settle rider wallet in PostgreSQL (8-10% commission + ₦3,500 daily cap)
    const { data: settlement, error: settleErr } = await supabaseAdmin.rpc(
      'settle_delivery_earnings',
      {
        p_delivery_id: delivery.id,
        p_idempotency_ref: `SETTLE:${delivery.id}`,
      }
    );

    if (settleErr) {
      throw new AppError('Delivery marked delivered, but wallet settlement failed', 500, 'SETTLEMENT_ERROR', settleErr);
    }

    getIO()
      .to(`delivery:${delivery.id}`)
      .to(`user:${delivery.sender_id}`)
      .emit('delivery:status_changed', {
        deliveryId: delivery.id,
        status: 'DELIVERED',
        updatedAt: now,
      });

    void chatService.closeDeliveryChat({
      deliveryId: delivery.id,
      status: 'DELIVERED',
      senderUserId: delivery.sender_id,
      riderProfileId: delivery.rider_id,
      closedAt: completed.chat_closed_at ?? now,
      eventKey: 'delivery_delivered',
      reason: 'Delivery completed · Chat is now closed.',
    });

    void sendPushNotification({
      userId: delivery.sender_id,
      title: 'Parcel delivered',
      body: `Order ${completed.tracking_code} has been delivered to ${completed.dropoff_address}.`,
      data: {
        deliveryId: completed.id,
        trackingCode: completed.tracking_code,
        type: 'DELIVERY_DELIVERED',
      },
    });

    void dispatchDeliveryCompletedEmail({
      deliveryId: completed.id,
      senderUserId: completed.sender_id,
      trackingCode: completed.tracking_code,
      agreedDeliveryFee: completed.agreed_delivery_fee,
      paidAmountKobo: completed.paid_amount_kobo,
      senderOfferFee: completed.sender_offer_fee,
      pickupAddress: completed.pickup_address,
      dropoffAddress: completed.dropoff_address,
      recipientName: completed.recipient_name,
      vehicleClass: completed.vehicle_class_requested,
      deliveryMode: completed.delivery_mode,
      riderProfileId: completed.rider_id,
      distanceKm: completed.distance_km,
      paymentMethod: completed.payment_method || (completed.is_pod ? 'POD' : null),
      completedAtIso: completed.delivered_at ?? now,
    });

    return { delivery: completed, settlement };
  }
}

export const custodyService = new CustodyService();