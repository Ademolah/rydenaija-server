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
const MAX_JOINED_CHAT_ROOMS = 25;
const JOIN_WINDOW_MS = 10_000;
const MAX_JOINS_PER_WINDOW = 20;

const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID_PATTERN.test(value);

export const registerChatSocketHandlers = (
  _io: TypedSocketServer,
  socket: Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
): void => {
  const user = socket.data.user;
  const joinedRoles = new Map<string, ChatViewerRole>();
  const lastTypingEmit = new Map<string, number>();
  let joinWindowStart = Date.now();
  let joinAttempts = 0;

  socket.on('chat:room:join', async (deliveryId, ack) => {
    const reply = typeof ack === 'function' ? ack : undefined;

    if (!user?.id || !isUuid(deliveryId)) {
      reply?.({ ok: false, error: 'Invalid delivery ID' });
      return;
    }

    const now = Date.now();
    if (now - joinWindowStart > JOIN_WINDOW_MS) {
      joinWindowStart = now;
      joinAttempts = 0;
    }
    joinAttempts += 1;
    if (joinAttempts > MAX_JOINS_PER_WINDOW) {
      reply?.({ ok: false, error: 'Too many room join attempts' });
      return;
    }

    if (!joinedRoles.has(deliveryId) && joinedRoles.size >= MAX_JOINED_CHAT_ROOMS) {
      reply?.({ ok: false, error: 'Maximum active chat rooms reached' });
      return;
    }

    try {
      const { viewerRole, access } = await chatService.authorizeSocketChatJoin(user, deliveryId);
      const room = getChatRoom(deliveryId);
      await socket.join(room);
      joinedRoles.set(deliveryId, viewerRole);

      reply?.({
        ok: true,
        chatState: access.chatState,
        canSend: access.canSend,
        closedAt: access.closedAt,
      });
    } catch (err) {
      const message = err instanceof AppError ? err.message : 'Unable to join chat room';
      reply?.({ ok: false, error: message });
    }
  });

  socket.on('chat:room:leave', async (deliveryId) => {
    if (!isUuid(deliveryId)) return;
    joinedRoles.delete(deliveryId);
    lastTypingEmit.delete(deliveryId);
    await socket.leave(getChatRoom(deliveryId));
  });

  socket.on('chat:typing', (payload) => {
    const deliveryId =
      payload && typeof payload === 'object'
        ? (payload as { deliveryId?: unknown }).deliveryId
        : undefined;
    if (!user?.id || !isUuid(deliveryId)) return;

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
