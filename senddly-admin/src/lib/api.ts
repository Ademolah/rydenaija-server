import type {
  AuthUser,
  PaginatedRiders,
  ReviewPayload,
  RiderDetailResponse,
  RiderStatusFilter,
  RiderStatusSummary,
} from '../types/admin';

const rawBase =
  import.meta.env.VITE_API_BASE_URL?.trim() || 'http://localhost:3000/api/v1';

export const API_BASE_URL = rawBase.replace(/\/+$/, '');

export class ApiError extends Error {
  statusCode: number;
  code: string;
  details?: unknown;

  constructor(
    message: string,
    statusCode: number,
    code: string,
    details?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

interface Envelope<T> {
  status?: string;
  message?: string;
  code?: string;
  details?: unknown;
  data?: T;
}

async function apiRequest<T>(
  path: string,
  accessToken: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
    });
  } catch {
    throw new ApiError(
      'Unable to reach the Senddly API. Check your internet connection or CORS_ORIGIN setting.',
      0,
      'NETWORK_ERROR'
    );
  }

  let payload: Envelope<T> | null = null;
  try {
    payload = (await response.json()) as Envelope<T>;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw new ApiError(
      payload?.message || `Request failed with status ${response.status}.`,
      response.status,
      payload?.code || 'REQUEST_FAILED',
      payload?.details
    );
  }

  if (payload?.data === undefined) {
    throw new ApiError(
      'Unexpected empty response from server.',
      response.status,
      'INVALID_RESPONSE'
    );
  }

  return payload.data;
}

export function fetchAuthMe(accessToken: string) {
  return apiRequest<{ user: AuthUser }>('/auth/me', accessToken);
}

export function fetchRiderSummary(accessToken: string) {
  return apiRequest<RiderStatusSummary>('/admin/riders/summary', accessToken);
}

export function fetchRiders(
  accessToken: string,
  params: {
    status: RiderStatusFilter;
    search: string;
    page: number;
    limit: number;
  }
) {
  const qs = new URLSearchParams();
  qs.set('status', params.status);
  qs.set('page', String(params.page));
  qs.set('limit', String(params.limit));
  if (params.search.trim()) {
    qs.set('search', params.search.trim());
  }
  return apiRequest<PaginatedRiders>(
    `/admin/riders?${qs.toString()}`,
    accessToken
  );
}

export function fetchRiderDetail(accessToken: string, riderProfileId: string) {
  return apiRequest<RiderDetailResponse>(
    `/admin/riders/${encodeURIComponent(riderProfileId)}`,
    accessToken
  );
}

export function submitRiderReview(
  accessToken: string,
  riderProfileId: string,
  body: ReviewPayload
) {
  return apiRequest<RiderDetailResponse>(
    `/admin/riders/${encodeURIComponent(riderProfileId)}/review`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    }
  );
}
