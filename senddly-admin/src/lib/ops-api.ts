import { io, type Socket } from 'socket.io-client';
import { supabase } from './supabase';
import type {
  AdminCityCode,
  LiveDeliveryRow,
  LiveOverview,
  LiveRiderPin,
  PayoutQueueRow,
  PayoutStatusFilter,
} from '../types/ops';

const rawApiBase = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() ||
  'http://localhost:4000/api/v1'
).replace(/\/+$/, '');

const explicitSocketUrl = (
  import.meta.env.VITE_SOCKET_URL as string | undefined
)?.trim();

export const ADMIN_API_BASE_URL = rawApiBase;
export const ADMIN_SOCKET_URL = (
  explicitSocketUrl || rawApiBase.replace(/\/api\/v1$/i, '')
).replace(/\/+$/, '');

async function adminGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (sessionError || !token) {
    throw new Error('Admin session expired. Please sign in again.');
  }

  const res = await fetch(`${ADMIN_API_BASE_URL}${path}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    signal,
  });

  let payload: { status?: string; data?: T; message?: string } | null = null;
  try {
    payload = (await res.json()) as { status?: string; data?: T; message?: string };
  } catch {
    payload = null;
  }

  if (!res.ok) {
    throw new Error(payload?.message || `Request failed (${res.status})`);
  }

  if (!payload || payload.data === undefined) {
    throw new Error('Unexpected empty response from Senddly API.');
  }

  return payload.data;
}

export function getLiveOverview(signal?: AbortSignal): Promise<LiveOverview> {
  return adminGet<LiveOverview>('/admin/live/overview', signal);
}

export function getLiveRiders(
  cityCode?: AdminCityCode,
  signal?: AbortSignal
): Promise<LiveRiderPin[]> {
  const qs = cityCode ? `?cityCode=${encodeURIComponent(cityCode)}` : '';
  return adminGet<LiveRiderPin[]>(`/admin/live/riders${qs}`, signal);
}

export function getLiveDeliveries(
  cityCode?: AdminCityCode,
  limit = 60,
  signal?: AbortSignal
): Promise<LiveDeliveryRow[]> {
  const params = new URLSearchParams();
  if (cityCode) params.set('cityCode', cityCode);
  params.set('limit', String(limit));
  return adminGet<LiveDeliveryRow[]>(`/admin/live/deliveries?${params.toString()}`, signal);
}

export function getPayoutQueue(
  status?: PayoutStatusFilter,
  limit = 60,
  signal?: AbortSignal
): Promise<PayoutQueueRow[]> {
  const params = new URLSearchParams();
  if (status && status !== 'ALL') params.set('status', status);
  params.set('limit', String(limit));
  return adminGet<PayoutQueueRow[]>(`/admin/finance/payouts?${params.toString()}`, signal);
}

export function connectAdminLiveSocket(): Socket {
  return io(ADMIN_SOCKET_URL, {
    transports: ['websocket'],
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1500,
    auth: (cb: (data: { token?: string }) => void) => {
      void supabase.auth
        .getSession()
        .then(({ data }) => {
          cb({ token: data.session?.access_token });
        })
        .catch(() => {
          cb({});
        });
    },
  });
}

export function formatNaira(amount: number | null | undefined): string {
  const safe = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  return `\u20A6${safe.toLocaleString('en-NG', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

export function formatKoboToNaira(kobo: number | null | undefined): string {
  const safe = Number.isFinite(Number(kobo)) ? Number(kobo) / 100 : 0;
  return `\u20A6${safe.toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return 'Just now';
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return 'Unknown';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function formatVehicleLabel(
  vehicleClass: string,
  bikeType?: string | null,
  fuelType?: string | null
): string {
  if (vehicleClass === 'MINI_VAN') return 'Mini Van';
  if (vehicleClass === 'TRUCK') return 'Truck';
  if (bikeType === 'BICYCLE') return 'Bicycle';
  if (fuelType === 'EV') return 'E-Bike';
  return 'Bike';
}
