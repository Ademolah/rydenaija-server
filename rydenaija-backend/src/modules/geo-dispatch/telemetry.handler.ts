import type { Socket } from 'socket.io';
import { z } from 'zod';
import { geoService } from './geo.service';
import { supabaseAdmin } from '../../config/supabase.js';
import { logger } from '../../config/logger.js';
import type { TypedSocketServer } from '../../sockets/index.js';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from '../../sockets/events.js';

const locationSchema = z.object({
  cityCode: z.enum(['LOS', 'ABV', 'PHC']),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  heading: z.number().min(0).max(360).optional(),
  speedKmh: z.number().min(0).max(200).optional(),
  vehicleClass: z.enum(['BIKE', 'MINI_VAN', 'TRUCK']),
  activeDeliveryId: z.string().uuid().optional(),
});

export const registerTelemetryHandlers = (
  io: TypedSocketServer,
  socket: Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
): void => {
  const user = socket.data.user;

  socket.on('courier:location:update', async (rawPayload) => {
    if (user.role !== 'RIDER' || !user.rider_profile_id || user.rider_kyc_status !== 'APPROVED') {
      return;
    }

    const parsed = locationSchema.safeParse(rawPayload);
    if (!parsed.success) return;

    const payload = parsed.data;

    try {
      await geoService.updateCourierLocation({
        riderProfileId: user.rider_profile_id,
        cityCode: payload.cityCode,
        lat: payload.lat,
        lng: payload.lng,
        vehicleClass: payload.vehicleClass,
        heading: payload.heading,
      });

      if (payload.activeDeliveryId) {
        io.to(`delivery:${payload.activeDeliveryId}`).emit('delivery:courier_telemetry', {
          deliveryId: payload.activeDeliveryId,
          lat: payload.lat,
          lng: payload.lng,
          heading: payload.heading,
          timestamp: new Date().toISOString(),
        });
      }
    } catch (err) {
      logger.error({ err, riderId: user.rider_profile_id }, 'Telemetry update failed');
    }
  });

  socket.on('courier:status:toggle', async ({ isOnline, cityCode }) => {
    if (user.role !== 'RIDER' || !user.rider_profile_id || user.rider_kyc_status !== 'APPROVED') {
      socket.emit('socket:error', {
        code: 'RIDER_UNAPPROVED',
        message: 'Only KYC-approved riders can toggle online availability.',
      });
      return;
    }

    await supabaseAdmin
      .from('rider_profiles')
      .update({ is_online: isOnline })
      .eq('id', user.rider_profile_id);

    if (isOnline) {
      await socket.join(`city:${cityCode}:riders`);
    } else {
      await socket.leave(`city:${cityCode}:riders`);
      await geoService.removeCourierFromRadar(user.rider_profile_id, cityCode);
    }
  });
};