export type AdminCityCode = 'LOS' | 'ABV' | 'PHC';

export interface LiveOverview {
  totalOnlineRiders: number;
  ridersByCity: Record<AdminCityCode, number>;
  ridersByPool: Record<string, number>;
  totalActiveDeliveries: number;
  deliveriesByCity: Record<AdminCityCode, number>;
  pendingKycCount: number;
  payoutsAttentionCount: number;
  timestamp: string;
}

export interface LiveRiderPin {
  riderProfileId: string;
  userId: string;
  fullName: string;
  phoneNumber: string;
  cityCode: AdminCityCode;
  vehicleClass: string;
  bikeType: string | null;
  fuelType: string | null;
  plateNumber: string | null;
  lat: number;
  lng: number;
  heading: number | null;
  updatedAt: string | null;
  activeDeliveryId: string | null;
  activeDeliveryStatus: string | null;
  activeTrackingCode: string | null;
}

export interface LiveTelemetryEvent {
  riderProfileId: string;
  fullName: string;
  cityCode: AdminCityCode;
  vehicleClass: string;
  bikeType: string | null;
  fuelType: string | null;
  lat: number;
  lng: number;
  heading: number | null;
  activeDeliveryId: string | null;
  timestamp: string;
}

export interface LiveDeliveryRow {
  id: string;
  tracking_code: string;
  city_code: string;
  status: string;
  delivery_mode: string;
  vehicle_class_requested: string;
  package_category: string;
  pickup_address: string;
  dropoff_address: string;
  distance_km: number;
  sender_offer_fee: number;
  agreed_delivery_fee: number | null;
  payment_status: string;
  is_pod: boolean;
  created_at: string;
  assigned_at: string | null;
  picked_up_at: string | null;
  sender_id: string;
  rider_id: string | null;
}

export type PayoutStatusFilter = 'ALL' | 'PENDING' | 'SUCCESS' | 'FAILED' | 'REVERSED';

export interface PayoutQueueRow {
  id: string;
  user_id: string;
  reference: string;
  amount_kobo: number;
  transfer_fee_kobo: number;
  bank_name: string | null;
  bank_code: string;
  account_name: string;
  account_number: string;
  status: string;
  failure_reason: string | null;
  created_at: string;
  processed_at: string | null;
}
