import type { Socket } from 'socket.io';
import { supabaseAdmin } from '../../config/supabase.js';
import type { TypedSocketServer } from '../../sockets/index.js';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from '../../sockets/events.js';

export const registerBiddingSocketHandlers = (
  _io: TypedSocketServer,
  socket: Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
): void => {
  const user = socket.data.user;

  socket.on('delivery:room:join', async (deliveryId, ack) => {
    const { data: delivery } = await supabaseAdmin
      .from('deliveries')
      .select('sender_id, rider_id')
      .eq('id', deliveryId)
      .maybeSingle();

    const isAuthorized =
      delivery &&
      (delivery.sender_id === user.id ||
        (user.rider_profile_id && delivery.rider_id === user.rider_profile_id) ||
        user.role === 'ADMIN');

    if (!isAuthorized) {
      ack?.(false);
      return;
    }

    await socket.join(`delivery:${deliveryId}`);
    ack?.(true);
  });

  socket.on('delivery:room:leave', async (deliveryId) => {
    await socket.leave(`delivery:${deliveryId}`);
  });
};