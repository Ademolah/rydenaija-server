import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { supabaseAdmin } from '../config/supabase.js';
import type { UserRole } from '../types/express.js';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from './events.js';

import { registerBiddingSocketHandlers } from '../modules/fairband-bidding/bidding.socket.js';
import { registerTelemetryHandlers } from '../modules/geo-dispatch/telemetry.handler.js';


export type TypedSocketServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

let ioInstance: TypedSocketServer | null = null;

export const getIO = (): TypedSocketServer => {
  if (!ioInstance) {
    throw new Error('Socket.io server has not been initialized');
  }
  return ioInstance;
};

export const initSocketServer = (httpServer: HttpServer): TypedSocketServer => {
  const io: TypedSocketServer = new Server(httpServer, {
    cors: {
      origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
      credentials: true,
    },
    pingTimeout: 20000,
    pingInterval: 10000,
  });

  // Authenticate every WebSocket handshake against Supabase Auth
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token as string | undefined;
      if (!token) {
        return next(new Error('Authentication token required'));
      }

      const { data: authData, error } = await supabaseAdmin.auth.getUser(token);
      if (error || !authData.user) {
        return next(new Error('Invalid or expired authentication token'));
      }

      const { data: profile } = await supabaseAdmin
        .from('users')
        .select('id, phone_number, email,first_name, last_name, full_name, role, kyc_tier, is_active')
        .eq('id', authData.user.id)
        .single();

      if (!profile || !profile.is_active) {
        return next(new Error('Account inactive or uninitialized'));
      }

      let riderProfileId: string | undefined;
      let riderKycStatus: string | undefined;

      if (profile.role === 'RIDER') {
        const { data: rider } = await supabaseAdmin
          .from('rider_profiles')
          .select('id, kyc_status')
          .eq('user_id', profile.id)
          .maybeSingle();

        riderProfileId = rider?.id;
        riderKycStatus = rider?.kyc_status;
      }

      socket.data.user = {
        id: profile.id,
        phone_number: profile.phone_number,
        email: profile.email,
        first_name: profile.first_name,
        last_name: profile.last_name,
        full_name: profile.full_name,
        role: profile.role as UserRole,
        kyc_tier: profile.kyc_tier === 2 ? 2 : 1,
        is_active: profile.is_active,
        rider_profile_id: riderProfileId,
        rider_kyc_status: riderKycStatus,
      };

      next();
    } catch (err) {
      logger.error({ err }, 'Socket handshake authentication failure');
      next(new Error('Socket authentication error'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    void socket.join(`user:${user.id}`);
    logger.debug({ userId: user.id, role: user.role }, 'Socket client connected');

    registerTelemetryHandlers(io, socket);
    registerBiddingSocketHandlers(io, socket);

   socket.on('delivery:room:join', async (deliveryId, ack) => {
      if (!user?.id || !deliveryId) {
        ack?.(false);
        return;
      }

      const { data: delivery } = await supabaseAdmin
        .from('deliveries')
        .select('id, sender_id, rider_id')
        .eq('id', deliveryId)
        .maybeSingle();

      const isParticipant =
        delivery &&
        (delivery.sender_id === user.id || delivery.rider_id === user.id);

      if (!isParticipant && user.role !== 'ADMIN') {
        socket.emit('socket:error', {
          code: 'FORBIDDEN',
          message: 'You are not authorized to join this delivery room.',
        });
        ack?.(false);
        return;
      }

      await socket.join(`delivery:${deliveryId}`);
      ack?.(true);
    });
    
    socket.on('disconnect', (reason) => {
      logger.debug({ userId: user.id, reason }, 'Socket client disconnected');
    });
  });

  ioInstance = io;
  return io;
};