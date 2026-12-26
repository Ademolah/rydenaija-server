import { supabaseAdmin } from '../../config/supabase.js';
import { logger } from '../../config/logger.js';
import { getIO } from '../../sockets/index.js';
import type {
  ChatMessageType,
  ChatSenderRole,
  DeliveryChatMessagePayload,
} from '../../sockets/events.js';
import type { AuthenticatedUser } from '../../types/express.js';
import { AppError } from '../../utils/AppError.js';
import { sendPushNotification } from '../../utils/push.js';
import {
  type ChatAccessSnapshot,
  type ChatViewerRole,
  computeChatAccess,
  getChatRoom,
  normalizeChatBody,
} from './chat.policy.js';

interface DeliveryChatRow {
  id: string;
  tracking_code: string;
  status: string;
  sender_id: string;
  rider_id: string | null;
  chat_closed_at: string | null;
  delivered_at: string | null;
  updated_at: string;
}

interface DeliveryMessageDbRow {
  id: string;
  delivery_id: string;
  sender_id: string | null;
  sender_role: string;
  message_type: string;
  body: string;
  client_message_id: string | null;
  read_at: string | null;
  created_at: string;
}

interface CounterpartySummary {
  userId: string;
  role: 'SENDER' | 'RIDER';
  firstName: string;
  fullName: string;
  avatarUrl: string | null;
  phoneNumber: string | null;
}

const DELIVERY_CHAT_SELECT =
  'id, tracking_code, status, sender_id, rider_id, chat_closed_at, delivered_at, updated_at';

const MESSAGE_SELECT =
  'id, delivery_id, sender_id, sender_role, message_type, body, client_message_id, read_at, created_at';

function mapMessage(row: DeliveryMessageDbRow): DeliveryChatMessagePayload {
  return {
    id: row.id,
    deliveryId: row.delivery_id,
    senderId: row.sender_id,
    senderRole: row.sender_role as ChatSenderRole,
    messageType: row.message_type as ChatMessageType,
    body: row.body,
    clientMessageId: row.client_message_id,
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

function safeGetIO() {
  try {
    return getIO();
  } catch {
    return null;
  }
}

function sanitizePhoneForDisplay(phone: string | null | undefined, canSend: boolean): string | null {
  if (!canSend || !phone) return null;
  if (phone.startsWith('del_')) return null;
  return phone;
}

function truncatePreview(text: string, maxLen = 120): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 3)}...`;
}

export class ChatService {
  private async fetchDelivery(deliveryId: string): Promise<DeliveryChatRow> {
    const { data, error } = await supabaseAdmin
      .from('deliveries')
      .select(DELIVERY_CHAT_SELECT)
      .eq('id', deliveryId)
      .maybeSingle();

    if (error) {
      logger.error({ err: error, deliveryId }, 'Failed to fetch delivery for chat');
      throw new AppError('Could not load delivery chat', 500, 'CHAT_LOAD_FAILED');
    }

    if (!data) {
      throw new AppError('Delivery not found', 404, 'DELIVERY_NOT_FOUND');
    }

    return data as DeliveryChatRow;
  }

  private async resolveRiderUserId(riderProfileId: string | null): Promise<string | null> {
    if (!riderProfileId) return null;

    const { data, error } = await supabaseAdmin
      .from('rider_profiles')
      .select('user_id')
      .eq('id', riderProfileId)
      .maybeSingle();

    if (error) {
      logger.warn({ err: error, riderProfileId }, 'Failed to resolve rider user_id for chat');
      return null;
    }

    return data?.user_id ?? null;
  }

  private async resolveViewerRole(
    user: AuthenticatedUser,
    delivery: DeliveryChatRow
  ): Promise<ChatViewerRole> {
    if (delivery.sender_id === user.id) {
      return 'SENDER';
    }

    let riderProfileId = user.rider_profile_id;
    if (!riderProfileId && user.role === 'RIDER') {
      const { data: profile } = await supabaseAdmin
        .from('rider_profiles')
        .select('id')
        .eq('user_id', user.id)
        .maybeSingle();
      riderProfileId = profile?.id;
    }

    if (riderProfileId && delivery.rider_id === riderProfileId) {
      return 'RIDER';
    }

    if (user.role === 'ADMIN') {
      return 'ADMIN';
    }

    throw new AppError('You are not authorized to access this delivery chat', 403, 'FORBIDDEN_CHAT');
  }

  private async countUnread(deliveryId: string, viewerUserId: string, viewerRole: ChatViewerRole): Promise<number> {
    if (viewerRole === 'ADMIN') return 0;

    const { count, error } = await supabaseAdmin
      .from('delivery_messages')
      .select('id', { count: 'exact', head: true })
      .eq('delivery_id', deliveryId)
      .neq('sender_role', 'SYSTEM')
      .neq('sender_id', viewerUserId)
      .is('read_at', null);

    if (error) {
      logger.warn({ err: error, deliveryId, viewerUserId }, 'Failed to count unread chat messages');
      return 0;
    }

    return count ?? 0;
  }

  private async fetchCounterparty(
    delivery: DeliveryChatRow,
    viewerRole: ChatViewerRole,
    canSend: boolean
  ): Promise<CounterpartySummary | null> {
    let targetUserId: string | null = null;
    let role: 'SENDER' | 'RIDER' = 'RIDER';

    if (viewerRole === 'SENDER' || viewerRole === 'ADMIN') {
      targetUserId = await this.resolveRiderUserId(delivery.rider_id);
      role = 'RIDER';
    } else {
      targetUserId = delivery.sender_id;
      role = 'SENDER';
    }

    if (!targetUserId) return null;

    const { data: profile } = await supabaseAdmin
      .from('users')
      .select('id, first_name, full_name, profile_photo_url, phone_number')
      .eq('id', targetUserId)
      .maybeSingle();

    if (!profile) return null;

    return {
      userId: profile.id,
      role,
      firstName: profile.first_name?.trim() || (role === 'RIDER' ? 'Rider' : 'Sender'),
      fullName: profile.full_name?.trim() || (role === 'RIDER' ? 'Senddly Rider' : 'Sender'),
      avatarUrl: profile.profile_photo_url ?? null,
      phoneNumber: sanitizePhoneForDisplay(profile.phone_number, canSend),
    };
  }

  async authorizeSocketChatJoin(
    user: AuthenticatedUser,
    deliveryId: string
  ): Promise<{ viewerRole: ChatViewerRole; access: ChatAccessSnapshot }> {
    const delivery = await this.fetchDelivery(deliveryId);
    const viewerRole = await this.resolveViewerRole(user, delivery);
    const access = computeChatAccess({
      status: delivery.status,
      riderId: delivery.rider_id,
      chatClosedAt: delivery.chat_closed_at,
      deliveredAt: delivery.delivered_at,
      updatedAt: delivery.updated_at,
      viewerRole,
    });
    return { viewerRole, access };
  }

  async getSummary(params: { user: AuthenticatedUser; deliveryId: string }) {
    const delivery = await this.fetchDelivery(params.deliveryId);
    const viewerRole = await this.resolveViewerRole(params.user, delivery);
    const access = computeChatAccess({
      status: delivery.status,
      riderId: delivery.rider_id,
      chatClosedAt: delivery.chat_closed_at,
      deliveredAt: delivery.delivered_at,
      updatedAt: delivery.updated_at,
      viewerRole,
    });
    const unreadCount = await this.countUnread(delivery.id, params.user.id, viewerRole);

    return {
      deliveryId: delivery.id,
      trackingCode: delivery.tracking_code,
      status: delivery.status,
      viewerRole,
      unreadCount,
      ...access,
    };
  }

  async listMessages(params: {
    user: AuthenticatedUser;
    deliveryId: string;
    limit?: number;
    before?: string;
    beforeId?: string;
  }) {
    const delivery = await this.fetchDelivery(params.deliveryId);
    const viewerRole = await this.resolveViewerRole(params.user, delivery);
    const access = computeChatAccess({
      status: delivery.status,
      riderId: delivery.rider_id,
      chatClosedAt: delivery.chat_closed_at,
      deliveredAt: delivery.delivered_at,
      updatedAt: delivery.updated_at,
      viewerRole,
    });

    const pageSize = Math.min(50, Math.max(1, params.limit ?? 30));

    let query = supabaseAdmin
      .from('delivery_messages')
      .select(MESSAGE_SELECT)
      .eq('delivery_id', delivery.id)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(pageSize + 1);

    if (params.before && params.beforeId) {
      query = query.or(
        `created_at.lt.${params.before},and(created_at.eq.${params.before},id.lt.${params.beforeId})`
      );
    } else if (params.before) {
      query = query.lt('created_at', params.before);
    }

    const [{ data: rows, error }, unreadCount, counterparty] = await Promise.all([
      query,
      this.countUnread(delivery.id, params.user.id, viewerRole),
      this.fetchCounterparty(delivery, viewerRole, access.canSend),
    ]);

    if (error) {
      logger.error({ err: error, deliveryId: delivery.id }, 'Failed to list delivery messages');
      throw new AppError('Could not load messages', 500, 'CHAT_MESSAGES_FETCH_FAILED');
    }

    const list = (rows ?? []) as DeliveryMessageDbRow[];
    const hasMore = list.length > pageSize;
    const sliced = hasMore ? list.slice(0, pageSize) : list;
    const oldest = sliced[sliced.length - 1];

    return {
      deliveryId: delivery.id,
      trackingCode: delivery.tracking_code,
      status: delivery.status,
      viewerRole,
      counterparty,
      unreadCount,
      ...access,
      // Newest-first order matches React Native inverted FlatList natively
      messages: sliced.map(mapMessage),
      hasMore,
      nextCursor:
        hasMore && oldest
          ? { before: oldest.created_at, beforeId: oldest.id }
          : null,
    };
  }

  async sendMessage(params: {
    user: AuthenticatedUser;
    deliveryId: string;
    body: string;
    messageType?: 'TEXT' | 'QUICK_REPLY';
    clientMessageId?: string;
  }): Promise<{ message: DeliveryChatMessagePayload; duplicate: boolean }> {
    const delivery = await this.fetchDelivery(params.deliveryId);
    const viewerRole = await this.resolveViewerRole(params.user, delivery);

    if (viewerRole === 'ADMIN') {
      throw new AppError('Admins have read-only access to delivery chats', 403, 'CHAT_READ_ONLY');
    }

    // Idempotent retry check runs BEFORE CHAT_CLOSED so a flaky retry of an already-saved
    // message right after drop-off resolves cleanly instead of showing a false send error.
    if (params.clientMessageId) {
      const { data: existing } = await supabaseAdmin
        .from('delivery_messages')
        .select(MESSAGE_SELECT)
        .eq('delivery_id', delivery.id)
        .eq('sender_id', params.user.id)
        .eq('client_message_id', params.clientMessageId)
        .maybeSingle();

      if (existing) {
        return { message: mapMessage(existing as DeliveryMessageDbRow), duplicate: true };
      }
    }

    const access = computeChatAccess({
      status: delivery.status,
      riderId: delivery.rider_id,
      chatClosedAt: delivery.chat_closed_at,
      deliveredAt: delivery.delivered_at,
      updatedAt: delivery.updated_at,
      viewerRole,
    });

    if (access.chatState === 'NOT_OPEN') {
      throw new AppError(
        'Chat opens once a rider is assigned to this delivery.',
        409,
        'CHAT_NOT_OPEN'
      );
    }

    if (!access.canSend) {
      throw new AppError(
        'This delivery has ended and chat is now closed.',
        409,
        'CHAT_CLOSED'
      );
    }

    const cleanBody = normalizeChatBody(params.body);
    if (cleanBody.length < 1 || cleanBody.length > 1000) {
      throw new AppError(
        'Message must be between 1 and 1,000 characters.',
        400,
        'INVALID_MESSAGE_BODY'
      );
    }

    const { data: inserted, error } = await supabaseAdmin
      .from('delivery_messages')
      .insert({
        delivery_id: delivery.id,
        sender_id: params.user.id,
        sender_role: viewerRole,
        message_type: params.messageType ?? 'TEXT',
        body: cleanBody,
        client_message_id: params.clientMessageId ?? null,
      })
      .select(MESSAGE_SELECT)
      .single();

    if (error) {
      // Concurrent duplicate retry raced past the pre-check
      if (error.code === '23505' && params.clientMessageId) {
        const { data: existing } = await supabaseAdmin
          .from('delivery_messages')
          .select(MESSAGE_SELECT)
          .eq('delivery_id', delivery.id)
          .eq('sender_id', params.user.id)
          .eq('client_message_id', params.clientMessageId)
          .maybeSingle();

        if (existing) {
          return { message: mapMessage(existing as DeliveryMessageDbRow), duplicate: true };
        }
      }

      logger.error({ err: error, deliveryId: delivery.id, userId: params.user.id }, 'Failed to insert chat message');
      throw new AppError('Could not send message right now', 500, 'CHAT_SEND_FAILED');
    }

    const payload = mapMessage(inserted as DeliveryMessageDbRow);
    const recipientUserId =
      viewerRole === 'SENDER'
        ? await this.resolveRiderUserId(delivery.rider_id)
        : delivery.sender_id;

    const io = safeGetIO();
    const chatRoom = getChatRoom(delivery.id);

    if (io) {
      const broadcast = io.to(chatRoom).to(`user:${params.user.id}`);
      if (recipientUserId) {
        broadcast.to(`user:${recipientUserId}`);
      }
      broadcast.emit('chat:message', payload);
    }

    // Presence-gated push notification: skip only if recipient is actively viewing this chat thread
    if (recipientUserId) {
      let recipientViewingChat = false;
      if (io) {
        try {
          const socketsInChat = await io.in(chatRoom).fetchSockets();
          recipientViewingChat = socketsInChat.some(
            (s) => s.data.user?.id === recipientUserId
          );
        } catch (err) {
          logger.warn({ err, deliveryId: delivery.id }, 'Failed to check chat room presence');
        }
      }

      if (!recipientViewingChat) {
        const senderLabel =
          params.user.first_name?.trim() ||
          (viewerRole === 'RIDER' ? 'Your rider' : 'Sender');

        void sendPushNotification({
          userId: recipientUserId,
          title: `${senderLabel} · ${delivery.tracking_code}`,
          body: truncatePreview(cleanBody),
          channelId: 'chat-messages',
          priority: 'high',
          sound: 'default',
          data: {
            type: 'CHAT_MESSAGE',
            deliveryId: delivery.id,
            trackingCode: delivery.tracking_code,
            messageId: payload.id,
            senderRole: viewerRole,
          },
        });
      }
    }

    return { message: payload, duplicate: false };
  }

  async markAsRead(params: { user: AuthenticatedUser; deliveryId: string }) {
    const delivery = await this.fetchDelivery(params.deliveryId);
    const viewerRole = await this.resolveViewerRole(params.user, delivery);

    if (viewerRole === 'ADMIN') {
      return { deliveryId: delivery.id, updatedCount: 0, readAt: null };
    }

    const readAt = new Date().toISOString();

    const { data: updatedRows, error } = await supabaseAdmin
      .from('delivery_messages')
      .update({ read_at: readAt })
      .eq('delivery_id', delivery.id)
      .neq('sender_role', 'SYSTEM')
      .neq('sender_id', params.user.id)
      .is('read_at', null)
      .select('id');

    if (error) {
      logger.error({ err: error, deliveryId: delivery.id }, 'Failed to mark chat messages read');
      throw new AppError('Could not update read status', 500, 'CHAT_READ_FAILED');
    }

    const updatedCount = updatedRows?.length ?? 0;

    if (updatedCount > 0) {
      const io = safeGetIO();
      if (io) {
        const counterpartyUserId =
          viewerRole === 'SENDER'
            ? await this.resolveRiderUserId(delivery.rider_id)
            : delivery.sender_id;

        const target = io.to(getChatRoom(delivery.id));
        if (counterpartyUserId) {
          target.to(`user:${counterpartyUserId}`);
        }
        target.emit('chat:read', {
          deliveryId: delivery.id,
          readByUserId: params.user.id,
          readAt,
        });
      }
    }

    return {
      deliveryId: delivery.id,
      updatedCount,
      readAt: updatedCount > 0 ? readAt : null,
    };
  }

  /**
   * Idempotent system timeline notice (never throws so custody/dispatch flows stay safe).
   */
  async recordSystemEvent(params: {
    deliveryId: string;
    senderUserId: string;
    riderProfileId: string | null;
    eventKey: string;
    body: string;
  }): Promise<DeliveryChatMessagePayload | null> {
    try {
      const { data: inserted, error } = await supabaseAdmin
        .from('delivery_messages')
        .insert({
          delivery_id: params.deliveryId,
          sender_id: null,
          sender_role: 'SYSTEM',
          message_type: 'SYSTEM',
          body: normalizeChatBody(params.body),
          event_key: params.eventKey,
        })
        .select(MESSAGE_SELECT)
        .single();

      if (error) {
        if (error.code === '23505') return null; // Already posted for this eventKey
        logger.warn({ err: error, deliveryId: params.deliveryId, eventKey: params.eventKey }, 'Failed to insert system chat event');
        return null;
      }

      const payload = mapMessage(inserted as DeliveryMessageDbRow);
      const io = safeGetIO();
      if (io) {
        const riderUserId = await this.resolveRiderUserId(params.riderProfileId);
        const target = io.to(getChatRoom(params.deliveryId)).to(`user:${params.senderUserId}`);
        if (riderUserId) {
          target.to(`user:${riderUserId}`);
        }
        target.emit('chat:message', payload);
      }

      return payload;
    } catch (err) {
      logger.warn({ err, deliveryId: params.deliveryId, eventKey: params.eventKey }, 'Unexpected error recording system chat event');
      return null;
    }
  }

  /**
   * Closes delivery chat immediately: ensures chat_closed_at is set, posts one idempotent
   * system notice, and emits chat:closed to both participants and any open chat room.
   */
  async closeDeliveryChat(params: {
    deliveryId: string;
    status: string;
    senderUserId: string;
    riderProfileId: string | null;
    closedAt?: string | null;
    eventKey: string;
    reason: string;
    insertSystemMessage?: boolean;
  }): Promise<void> {
    try {
      const closedAt = params.closedAt ?? new Date().toISOString();

      // Safety fallback in case the trigger did not populate chat_closed_at
      await supabaseAdmin
        .from('deliveries')
        .update({ chat_closed_at: closedAt })
        .eq('id', params.deliveryId)
        .is('chat_closed_at', null);

      if (params.insertSystemMessage !== false) {
        await this.recordSystemEvent({
          deliveryId: params.deliveryId,
          senderUserId: params.senderUserId,
          riderProfileId: params.riderProfileId,
          eventKey: params.eventKey,
          body: params.reason,
        });
      }

      const io = safeGetIO();
      if (io) {
        const riderUserId = await this.resolveRiderUserId(params.riderProfileId);
        const target = io.to(getChatRoom(params.deliveryId)).to(`user:${params.senderUserId}`);
        if (riderUserId) {
          target.to(`user:${riderUserId}`);
        }
        target.emit('chat:closed', {
          deliveryId: params.deliveryId,
          status: params.status,
          closedAt,
          reason: params.reason,
        });
      }
    } catch (err) {
      logger.warn({ err, deliveryId: params.deliveryId }, 'Failed to broadcast chat:closed');
    }
  }
}

export const chatService = new ChatService();