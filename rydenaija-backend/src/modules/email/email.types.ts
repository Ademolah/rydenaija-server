export type EmailType =
  | 'WELCOME'
  | 'WITHDRAWAL_SUCCESS'
  | 'DELIVERY_COMPLETED'
  | 'AUTH_OTP';

export type AuthOtpPurpose =
  | 'signup'
  | 'recovery'
  | 'magiclink'
  | 'email_change'
  | 'reauthentication'
  | 'invite';

export type UserEmailRole = 'SENDER' | 'MERCHANT' | 'RIDER' | 'FLEET_OWNER' | string;

export interface WelcomeEmailInput {
  userId: string;
  to: string;
  fullName: string;
  role: UserEmailRole;
}

export interface WithdrawalSuccessEmailInput {
  userId?: string | null;
  to: string;
  fullName: string;
  amountNgn: number;
  bankName: string;
  accountNumber: string;
  accountHolderName: string;
  reference: string;
  transferFeeNgn?: number | null;
  completedAtIso?: string;
}

export interface DeliveryCompletedEmailInput {
  deliveryId: string;
  senderUserId?: string | null;
  to: string;
  senderName: string;
  trackingCode: string;
  totalAmountNgn: number;
  pickupAddress: string;
  dropoffAddress: string;
  recipientName: string;
  vehicleClass: 'BIKE' | 'MINI_VAN' | 'TRUCK' | string;
  deliveryMode: 'EXPRESS' | 'SMART_BATCH' | string;
  riderName?: string | null;
  distanceKm?: number | null;
  paymentMethod?: string | null;
  completedAtIso?: string;
}

export interface AuthOtpEmailInput {
  eventKey: string;
  authUserId?: string | null;
  to: string;
  firstName?: string | null;
  otp: string;
  purpose: AuthOtpPurpose;
}

export interface EmailSendResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  messageId?: string;
  error?: string;
}
