import type { ChatState } from '../../sockets/events.js';

export type ChatViewerRole = 'SENDER' | 'RIDER' | 'ADMIN';

export const OPEN_CHAT_STATUSES = new Set([
  'ASSIGNED',
  'RIDER_AT_PICKUP',
  'PICKED_UP',
  'IN_TRANSIT',
  'RIDER_AT_DROPOFF',
]);

export const PRE_OPEN_CHAT_STATUSES = new Set([
  'ORDER_CREATED',
  'FAIRBAND_OPEN',
]);

export const TERMINAL_CHAT_STATUSES = new Set([
  'DELIVERED',
  'CANCELLED',
  'DISPUTED',
]);

export interface ChatAccessSnapshot {
  chatState: ChatState;
  canSend: boolean;
  closedAt: string | null;
}

export function getChatRoom(deliveryId: string): string {
  return `delivery:${deliveryId}:chat`;
}

export function computeChatAccess(params: {
  status: string;
  riderId: string | null;
  chatClosedAt: string | null;
  deliveredAt?: string | null;
  updatedAt?: string | null;
  viewerRole: ChatViewerRole;
}): ChatAccessSnapshot {
  if (params.chatClosedAt || TERMINAL_CHAT_STATUSES.has(params.status)) {
    return {
      chatState: 'CLOSED',
      canSend: false,
      closedAt:
        params.chatClosedAt ?? params.deliveredAt ?? params.updatedAt ?? null,
    };
  }

  if (PRE_OPEN_CHAT_STATUSES.has(params.status) || !params.riderId) {
    return {
      chatState: 'NOT_OPEN',
      canSend: false,
      closedAt: null,
    };
  }

  if (OPEN_CHAT_STATUSES.has(params.status)) {
    return {
      chatState: 'OPEN',
      canSend: params.viewerRole !== 'ADMIN',
      closedAt: null,
    };
  }

  return {
    chatState: 'CLOSED',
    canSend: false,
    closedAt: params.updatedAt ?? null,
  };
}

export function normalizeChatBody(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}