import type {
  AuthenticatedUser,
  BikeType,
  VehicleClass,
  VehicleFuelType,
} from '../types/express.js';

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
    offeredFee: number;
    etaMinutes: number;
    expiresAt: string;
    ttlMs?: number;
    serverTime?: string;
    senderOfferFee?: number;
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
    vehicleClass?: VehicleClass;
    bikeType?: BikeType | null;
    plateNumber?: string | null;
    fleetTag?: string | null;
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
  'socket:error': (payload: { code: string; message: string }) => void;
}

export interface InterServerEvents {
  ping: () => void;
}

export interface SocketData {
  user: AuthenticatedUser;
}