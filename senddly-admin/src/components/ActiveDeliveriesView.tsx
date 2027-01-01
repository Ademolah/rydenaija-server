import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Clock, MapPin, Package, RefreshCw, Search } from 'lucide-react';
import { formatNaira, formatRelativeTime, getLiveDeliveries } from '../lib/ops-api';
import type { AdminCityCode, LiveDeliveryRow } from '../types/ops';

type CityFilter = 'ALL' | AdminCityCode;

const STATUS_OPTIONS = [
  'ALL',
  'FAIRBAND_OPEN',
  'ASSIGNED',
  'RIDER_AT_PICKUP',
  'PICKED_UP',
  'IN_TRANSIT',
  'RIDER_AT_DROPOFF',
] as const;

type DeliveryStatusFilter = (typeof STATUS_OPTIONS)[number];

const STATUS_BADGE: Record<string, string> = {
  FAIRBAND_OPEN: 'bg-slate-100 text-slate-700',
  ASSIGNED: 'bg-blue-100 text-blue-800',
  RIDER_AT_PICKUP: 'bg-indigo-100 text-indigo-800',
  PICKED_UP: 'bg-amber-100 text-amber-800',
  IN_TRANSIT: 'bg-emerald-100 text-emerald-800',
  RIDER_AT_DROPOFF: 'bg-purple-100 text-purple-800',
};

function isPotentiallyStuck(row: LiveDeliveryRow): boolean {
  const now = Date.now();
  const createdAgeMin = (now - new Date(row.created_at).getTime()) / 60_000;
  const assignedRef = row.assigned_at ? new Date(row.assigned_at).getTime() : NaN;
  const pickedRef = row.picked_up_at ? new Date(row.picked_up_at).getTime() : assignedRef;

  if (row.status === 'FAIRBAND_OPEN' && createdAgeMin > 20) return true;
  if (
    (row.status === 'ASSIGNED' || row.status === 'RIDER_AT_PICKUP') &&
    Number.isFinite(assignedRef) &&
    (now - assignedRef) / 60_000 > 30
  ) {
    return true;
  }
  if (
    (row.status === 'PICKED_UP' ||
      row.status === 'IN_TRANSIT' ||
      row.status === 'RIDER_AT_DROPOFF') &&
    Number.isFinite(pickedRef) &&
    (now - pickedRef) / 60_000 > 90
  ) {
    return true;
  }
  return false;
}

export function ActiveDeliveriesView() {
  const [rows, setRows] = useState<LiveDeliveryRow[]>([]);
  const [cityFilter, setCityFilter] = useState<CityFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<DeliveryStatusFilter>('ALL');
  const [search, setSearch] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (city: CityFilter, signal?: AbortSignal) => {
    try {
      setError(null);
      const data = await getLiveDeliveries(city === 'ALL' ? undefined : city, 80, signal);
      setRows(data);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'Unable to fetch active deliveries');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void load(cityFilter, controller.signal);
    if (!autoRefresh) {
      return () => controller.abort();
    }
    const id = window.setInterval(() => {
      void load(cityFilter);
    }, 15_000);
    return () => {
      controller.abort();
      window.clearInterval(id);
    };
  }, [cityFilter, autoRefresh, load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (statusFilter !== 'ALL' && row.status !== statusFilter) return false;
      if (q) {
        const hay = [
          row.tracking_code,
          row.pickup_address,
          row.dropoff_address,
          row.package_category,
          row.vehicle_class_requested,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, statusFilter, search]);

  const stuckCount = useMemo(
    () => filtered.filter((r) => isPotentiallyStuck(r)).length,
    [filtered]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(['ALL', 'LOS', 'ABV', 'PHC'] as CityFilter[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setCityFilter(code)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  cityFilter === code
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {code === 'ALL' ? 'All Cities' : code}
              </button>
            ))}

            {stuckCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700">
                <AlertTriangle className="h-3.5 w-3.5" />
                {stuckCount} delayed / stuck
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              Auto-refresh (15s)
            </label>
            <button
              type="button"
              onClick={() => void load(cityFilter)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {STATUS_OPTIONS.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
                  statusFilter === st
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {st === 'ALL' ? 'All' : st.replace(/_/g, ' ')}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tracking code or street..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Order</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Route</th>
                <th className="px-4 py-3">Fare / Payment</th>
                <th className="px-4 py-3">Age</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    {loading ? 'Loading active deliveries...' : 'No active deliveries found.'}
                  </td>
                </tr>
              ) : (
                filtered.map((row) => {
                  const stuck = isPotentiallyStuck(row);
                  const badge = STATUS_BADGE[row.status] ?? 'bg-slate-100 text-slate-700';
                  return (
                    <tr
                      key={row.id}
                      className={stuck ? 'bg-rose-50/40' : 'hover:bg-slate-50'}
                    >
                      <td className="px-4 py-3 align-top">
                        <div className="flex items-center gap-1.5 font-mono font-bold text-slate-900">
                          <Package className="h-3.5 w-3.5 text-slate-400" />
                          {row.tracking_code}
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500">
                          {row.city_code} - {row.vehicle_class_requested.replace('_', ' ')} -{' '}
                          {row.delivery_mode}
                        </p>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${badge}`}>
                          {row.status.replace(/_/g, ' ')}
                        </span>
                        {stuck && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-rose-700">
                            <AlertTriangle className="h-3 w-3" />
                            Check progress
                          </div>
                        )}
                      </td>
                      <td className="max-w-sm px-4 py-3 align-top">
                        <div className="flex items-start gap-1.5 text-slate-800">
                          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          <span className="line-clamp-1">{row.pickup_address}</span>
                        </div>
                        <div className="mt-1 flex items-start gap-1.5 text-slate-600">
                          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" />
                          <span className="line-clamp-1">{row.dropoff_address}</span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-400">
                          {Number(row.distance_km).toFixed(1)} km - {row.package_category}
                        </p>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <p className="font-bold text-slate-900">
                          {formatNaira(row.agreed_delivery_fee ?? row.sender_offer_fee)}
                          {!row.agreed_delivery_fee && (
                            <span className="ml-1 text-[10px] font-normal text-slate-400">offer</span>
                          )}
                        </p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              row.payment_status === 'PAID'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {row.payment_status}
                          </span>
                          {row.is_pod && (
                            <span className="rounded bg-purple-50 px-1.5 py-0.5 text-[10px] font-semibold text-purple-700">
                              POD
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top text-slate-600">
                        <div className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          {formatRelativeTime(row.created_at)}
                        </div>
                        {row.picked_up_at && (
                          <p className="mt-1 text-[10px] text-slate-400">
                            Picked {formatRelativeTime(row.picked_up_at)}
                          </p>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
