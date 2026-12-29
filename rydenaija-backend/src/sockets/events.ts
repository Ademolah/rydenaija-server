import type {
  AuthenticatedUser,
  BikeType,
  VehicleClass,
  VehicleFuelType,
} from '../types/express.js';

export type ChatSenderRole = 'SENDER' | 'RIDER' | 'SYSTEM';
export type ChatMessageType = 'TEXT' | 'QUICK_REPLY' | 'SYSTEM';
export type ChatState = 'NOT_OPEN' | 'OPEN' | 'CLOSED';

export interface CourierLocationPayload {
  cityCode: 'LOS' | 'ABV' | 'PHC';
  lat: number;
  lng: number;
  heading?: number;
  speedKmh?: number;
  vehicleClass: VehicleClass;
  bikeType?: BikeType | null;
  fuelType?: VehicleFuelType;
  activeDeliveryId?: string;
}

export interface ClientToServerEvents {
  'courier:location:update': (payload: CourierLocationPayload) => void;
  'courier:status:toggle': (payload: { isOnline: boolean; cityCode: 'LOS' | 'ABV' | 'PHC' }) => void;
  'delivery:room:join': (deliveryId: string, ack?: (ok: boolean) => void) => void;
  'delivery:room:leave': (deliveryId: string) => void;
  'chat:room:join': (deliveryId: string, ack?: (res: ChatRoomJoinAck) => void) => void;
  'chat:room:leave': (deliveryId: string) => void;
  'chat:typing': (payload: { deliveryId: string; isTyping: boolean }) => void;
}

export interface ServerToClientEvents {
  'delivery:new_request': (payload: {
    deliveryId: string;
    trackingCode: string;
    deliveryMode: 'EXPRESS' | 'SMART_BATCH';
    packageCategory: string;
    pickupAddress: string;
    dropoffAddress: string;
    distanceKm: number;
    senderOfferFee: number;
    fairbandFloor: number;
    fairbandCeiling: number;
    isPod: boolean;
  }) => void;
  'delivery:bid:received': (payload: {
    bidId: string;
    deliveryId: string;
    riderId: string;
    riderName: string;
    riderRating: number;
    riderRatingCount?: number;
    offeredFee: number;
    etaMinutes: number;
    expiresAt: string;
    ttlMs?: number;
    serverTime?: string;
    createdAt?: string;
    senderOfferFee?: number;
    isInitialOfferMatch?: boolean;
    vehicleClass?: VehicleClass;
    bikeType?: BikeType | null;
    vehicleFuelType?: string | null;
    plateNumber?: string | null;
    fleetTag?: string | null;
    vehicleMakeModel?: string;
  }) => void;
  'delivery:assigned': (payload: {
    deliveryId: string;
    riderId: string;
    agreedDeliveryFee: number;
    pickupPin?: string;
    riderName?: string;
    riderRating?: number;
    riderRatingCount?: number;
    vehicleClass?: VehicleClass;
    bikeType?: BikeType | null;
    plateNumber?: string | null;
    fleetTag?: string | null;
    vehicleMakeModel?: string | null;
    acceptedVia?: 'BID' | 'DIRECT_ACCEPT';
    initialRiderLocation?: {
      lat: number;
      lng: number;
      heading?: number;
      updatedAt?: string;
    } | null;
  }) => void;
  'delivery:status_changed': (payload: {
    deliveryId: string;
    status: string;
    updatedAt: string;
  }) => void;
  'delivery:courier_telemetry': (payload: {
    deliveryId: string;
    lat: number;
    lng: number;
    heading?: number;
    timestamp: string;
  }) => void;
  'pod:escrow:settled': (payload: {
    deliveryId: string;
    totalPaid: number;
  }) => void;
  'pod:dropoff_pin:ready': (payload: {
    deliveryId: string;
    dropoffPin: string | null;
  }) => void;
  'delivery:payment_updated': (payload: {
    deliveryId: string;
    status: string;
    refundQueued?: boolean;
  }) => void;
  'delivery:payment_confirmed': (payload: {
    deliveryId: string;
    paymentStatus: string;
    amountNgn: number;
    channel: string | null;
    overpaidRefundQueued: boolean;
  }) => void;
  'delivery:refund_updated': (payload: {
    deliveryId: string;
    status: string;
  }) => void;
  'wallet:payout_updated': (payload: {
    reference: string;
    status: string;
    amountNgn: number;
    reason?: string;
    refundedToWallet?: boolean;
  }) => void;
  'delivery:cancelled': (payload: {
    deliveryId: string;
    trackingCode: string;
    cancelledBy: string;
    reason: string | null;
  }) => void;
  'delivery:closed': (payload: {
    deliveryId: string;
    trackingCode: string;
    reason: 'ASSIGNED_TO_OTHER' | 'BID_REJECTED' | 'CANCELLED';
  }) => void;
  'delivery:rating:submitted': (payload: {
    deliveryId: string;
    riderId: string;
    stars: number;
    rating: number;
    ratingCount: number;
  }) => void;
  'socket:error': (payload: { code: string; message: string }) => void;
  'chat:message': (payload: DeliveryChatMessagePayload) => void;
  'chat:read': (payload: {
    deliveryId: string;
    readByUserId: string;
    readAt: string;
  }) => void;
  'chat:typing': (payload: {
    deliveryId: string;
    userId: string;
    senderRole: 'SENDER' | 'RIDER';
    isTyping: boolean;
  }) => void;
  'chat:closed': (payload: {
    deliveryId: string;
    status: string;
    closedAt: string;
    reason: string;
  }) => void;
}

export interface InterServerEvents {
  ping: () => void;
}

export interface SocketData {
  user: AuthenticatedUser;
}

export interface DeliveryChatMessagePayload {
  id: string;
  deliveryId: string;
  senderId: string | null;
  senderRole: ChatSenderRole;
  messageType: ChatMessageType;
  body: string;
  clientMessageId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface ChatRoomJoinAck {
  ok: boolean;
  chatState?: ChatState;
  canSend?: boolean;
  closedAt?: string | null;
  error?: string;
}