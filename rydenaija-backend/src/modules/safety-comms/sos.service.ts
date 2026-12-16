import { supabaseAdmin } from '../../config/supabase.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import { getIO } from '../../sockets/index.js';

export class SosService {
  async triggerEmergencySos(params: {
    triggeredByUserId: string;
    deliveryId: string;
    lat: number;
    lng: number;
    reason?: string;
  }) {
    const { data: delivery, error } = await supabaseAdmin
      .from('deliveries')
      .select('id, tracking_code, sender_id, rider_id, status')
      .eq('id', params.deliveryId)
      .single();

    if (error || !delivery) {
      throw new AppError('Delivery not found for SOS alert', 404, 'DELIVERY_NOT_FOUND');
    }

    const alertPayload = {
      deliveryId: delivery.id,
      trackingCode: delivery.tracking_code,
      triggeredByUserId: params.triggeredByUserId,
      lat: params.lat,
      lng: params.lng,
      reason: params.reason ?? 'EMERGENCY_SOS_TRIGGERED',
      timestamp: new Date().toISOString(),
    };

    logger.fatal(alertPayload, '🚨 CRITICAL SOS ALERT TRIGGERED ON ACTIVE DELIVERY');

    getIO().to(`delivery:${delivery.id}`).emit('socket:error', {
      code: 'SOS_ALERT_ACTIVE',
      message: 'Emergency SOS triggered. Rydenaija Safety Response Team has been alerted.',
    });

    return alertPayload;
  }
}

export const sosService = new SosService();