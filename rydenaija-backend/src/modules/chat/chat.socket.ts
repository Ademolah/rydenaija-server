import type { Socket } from 'socket.io';
import type { TypedSocketServer } from '../../sockets/index.js';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from '../../sockets/events.js';
import { AppError } from '../../utils/AppError.js';
import { getChatRoom, type ChatViewerRole } from './chat.policy.js';
import { chatService } from './chat.service.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPING_THROTTLE_MS = 800;

export const registerChatSocketHandlers = (
  _io: TypedSocketServer,
  socket: Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
): void => {
  const user = socket.data.user;
  const joinedRoles = new Map<string, ChatViewerRole>();
  const lastTypingEmit = new Map<string, number>();

  socket.on('chat:room:join', async (deliveryId, ack) => {
    if (!user?.id || !deliveryId || !UUID_PATTERN.test(deliveryId)) {
      ack?.({ ok: false, error: 'Invalid delivery ID' });
      return;
    }

    try {
      const { viewerRole, access } = await chatService.authorizeSocketChatJoin(user, deliveryId);
      const room = getChatRoom(deliveryId);
      await socket.join(room);
      joinedRoles.set(deliveryId, viewerRole);

      ack?.({
        ok: true,
        chatState: access.chatState,
        canSend: access.canSend,
        closedAt: access.closedAt,
      });
    } catch (err) {
      const message = err instanceof AppError ? err.message : 'Unable to join chat room';
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('chat:room:leave', async (deliveryId) => {
    if (!deliveryId || !UUID_PATTERN.test(deliveryId)) return;
    joinedRoles.delete(deliveryId);
    lastTypingEmit.delete(deliveryId);
    await socket.leave(getChatRoom(deliveryId));
  });

  socket.on('chat:typing', (payload) => {
    const deliveryId = payload?.deliveryId;
    if (!user?.id || !deliveryId || !UUID_PATTERN.test(deliveryId)) return;

    const room = getChatRoom(deliveryId);
    const role = joinedRoles.get(deliveryId);
    if (!role || role === 'ADMIN' || !socket.rooms.has(room)) return;

    const isTyping = Boolean(payload.isTyping);
    const now = Date.now();
    const last = lastTypingEmit.get(deliveryId) ?? 0;

    if (isTyping && now - last < TYPING_THROTTLE_MS) return;
    lastTypingEmit.set(deliveryId, isTyping ? now : 0);

    socket.to(room).emit('chat:typing', {
      deliveryId,
      userId: user.id,
      senderRole: role,
      isTyping,
    });
  });

  socket.on('disconnect', () => {
    joinedRoles.clear();
    lastTypingEmit.clear();
  });
};