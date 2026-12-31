import type { Socket } from 'socket.io';
import { logger } from '../../config/logger.js';
import { supabaseAdmin } from '../../config/supabase.js';
import type { TypedSocketServer } from '../../sockets/index.js';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from '../../sockets/events.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_JOINED_DELIVERY_ROOMS = 25;
const JOIN_WINDOW_MS = 10_000;
const MAX_JOINS_PER_WINDOW = 20;

const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID_PATTERN.test(value);

export const registerBiddingSocketHandlers = (
  _io: TypedSocketServer,
  socket: Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
): void => {
  const user = socket.data.user;
  const joinedDeliveries = new Set<string>();
  let joinWindowStart = Date.now();
  let joinAttempts = 0;

  socket.on('delivery:room:join', async (deliveryId, ack) => {
    const reply = (ok: boolean) => {
      if (typeof ack === 'function') ack(ok);
    };

    if (!user?.id || !isUuid(deliveryId)) {
      reply(false);
      return;
    }

    const now = Date.now();
    if (now - joinWindowStart > JOIN_WINDOW_MS) {
      joinWindowStart = now;
      joinAttempts = 0;
    }
    joinAttempts += 1;
    if (joinAttempts > MAX_JOINS_PER_WINDOW) {
      reply(false);
      return;
    }

    if (!joinedDeliveries.has(deliveryId) && joinedDeliveries.size >= MAX_JOINED_DELIVERY_ROOMS) {
      reply(false);
      return;
    }

    try {
      const { data: delivery, error } = await supabaseAdmin
        .from('deliveries')
        .select('sender_id, rider_id')
        .eq('id', deliveryId)
        .maybeSingle();

      if (error) {
        logger.warn({ err: error, deliveryId, userId: user.id }, 'Delivery room lookup failed');
        reply(false);
        return;
      }

      const isAuthorized =
        Boolean(delivery) &&
        (delivery!.sender_id === user.id ||
          (Boolean(user.rider_profile_id) && delivery!.rider_id === user.rider_profile_id) ||
          user.role === 'ADMIN');

      if (!isAuthorized) {
        reply(false);
        return;
      }

      await socket.join(`delivery:${deliveryId}`);
      joinedDeliveries.add(deliveryId);
      reply(true);
    } catch (err) {
      logger.error({ err, deliveryId, userId: user.id }, 'Delivery room join error');
      reply(false);
    }
  });

  socket.on('delivery:room:leave', async (deliveryId) => {
    if (!isUuid(deliveryId)) return;
    joinedDeliveries.delete(deliveryId);
    await socket.leave(`delivery:${deliveryId}`);
  });

  socket.on('disconnect', () => {
    joinedDeliveries.clear();
  });
};
