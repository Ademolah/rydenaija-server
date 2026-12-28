export type RiderKycStatus =
  | 'PENDING'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUSPENDED';

export type RiderStatusFilter = 'ALL' | RiderKycStatus;

export type AdminRiderDecision =
  | 'APPROVE'
  | 'REJECT'
  | 'SUSPEND'
  | 'SET_UNDER_REVIEW';

export interface AuthUser {
  id: string;
  email: string | null;
  first_name?: string;
  last_name?: string;
  full_name: string;
  role: string;
  is_active?: boolean;
}

export interface ReadinessCheckItem {
  key: string;
  label: string;
  passed: boolean;
  required: boolean;
  detail: string;
}

export interface RiderReadinessSummary {
  isReadyToApprove: boolean;
  blockers: string[];
  warnings: string[];
  checks: ReadinessCheckItem[];
}

export interface SanitizedVehicle {
  id: string;
  vehicleClass: string;
  bikeType: string | null;
  fuelType: string;
  plateNumber: string | null;
  fleetTag: string | null;
  makeModel: string;
  boxCapacityLiters: number;
  roadworthinessExpiry: string | null;
  insuranceExpiry: string | null;
  isBoxInspected: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface RiderReviewHistoryItem {
  id: string;
  previousStatus: string;
  newStatus: string;
  reason: string | null;
  reviewerUserId: string | null;
  reviewerName: string | null;
  readinessSnapshot: Record<string, unknown>;
  createdAt: string;
}

export interface AdminRiderApplication {
  riderProfileId: string;
  userId: string;
  kycStatus: RiderKycStatus;
  isOnline: boolean;
  isPro: boolean;
  rating: number;
  lifetimeDeliveries: number;
  onTimeRate: number;
  applicant: {
    firstName: string;
    lastName: string;
    fullName: string;
    email: string | null;
    phoneNumber: string;
    role: string;
    kycTier: number;
    isActive: boolean;
    profilePhotoUrl: string | null;
    createdAt: string;
  };
  kycDetails: {
    ninVerified: boolean;
    licenseNumber: string | null;
    lasdriCardNumber: string | null;
    lassraId: string | null;
    goodsInTransitVerified: boolean;
    guarantor1Name: string | null;
    guarantor1Phone: string | null;
    guarantor2Name: string | null;
    guarantor2Phone: string | null;
  };
  payoutAccount: {
    bankName: string | null;
    bankCode: string | null;
    accountName: string | null;
    accountLast4: string | null;
    nameMatch: string | null;
    verifiedAt: string | null;
  };
  activeVehicle: SanitizedVehicle | null;
  vehicles: SanitizedVehicle[];
  readiness: RiderReadinessSummary;
  latestReview: RiderReviewHistoryItem | null;
  submittedAt: string;
  updatedAt: string;
}

export interface RiderStatusSummary {
  total: number;
  counts: Record<RiderKycStatus, number>;
}

export interface PaginatedRiders {
  items: AdminRiderApplication[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface RiderDetailResponse {
  application: AdminRiderApplication;
  reviewHistory: RiderReviewHistoryItem[];
}

export interface ReviewPayload {
  decision: AdminRiderDecision;
  reason?: string | null;
  overrideBlockers?: boolean;
  markGoodsInTransitVerified?: boolean;
  markBoxInspected?: boolean;
}
