import { useCallback, useEffect, useState } from 'react';
import { Bike, CreditCard, Package, RefreshCw, ShieldAlert } from 'lucide-react';
import { getLiveOverview } from '../lib/ops-api';
import type { AdminCityCode, LiveOverview } from '../types/ops';

export type OpsTabKey = 'radar' | 'deliveries' | 'kyc' | 'payouts';

interface OpsOverviewBarProps {
  onNavigate?: (tab: OpsTabKey) => void;
}

const CITY_CODES: AdminCityCode[] = ['LOS', 'ABV', 'PHC'];

export function OpsOverviewBar({ onNavigate }: OpsOverviewBarProps) {
  const [overview, setOverview] = useState<LiveOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setError(null);
      const data = await getLiveOverview(signal);
      setOverview(data);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'Unable to load overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    const id = window.setInterval(() => {
      void load();
    }, 30_000);
    return () => {
      controller.abort();
      window.clearInterval(id);
    };
  }, [load]);

  const cardBase =
    'group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-emerald-300 hover:shadow';

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate?.('radar')}
          className={cardBase}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Online Riders
            </span>
            <span className="rounded-lg bg-emerald-50 p-1.5 text-emerald-600">
              <Bike className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold text-slate-900">
              {loading && !overview ? '--' : (overview?.totalOnlineRiders ?? 0)}
            </span>
            <div className="flex flex-wrap gap-1">
              {CITY_CODES.map((code) => (
                <span
                  key={code}
                  className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600"
                >
                  {code} {overview?.ridersByCity[code] ?? 0}
                </span>
              ))}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate?.('deliveries')}
          className={cardBase}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Active Deliveries
            </span>
            <span className="rounded-lg bg-blue-50 p-1.5 text-blue-600">
              <Package className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold text-slate-900">
              {loading && !overview ? '--' : (overview?.totalActiveDeliveries ?? 0)}
            </span>
            <div className="flex flex-wrap gap-1">
              {CITY_CODES.map((code) => (
                <span
                  key={code}
                  className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600"
                >
                  {code} {overview?.deliveriesByCity[code] ?? 0}
                </span>
              ))}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate?.('kyc')}
          className={cardBase}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Pending KYC
            </span>
            <span className="rounded-lg bg-amber-50 p-1.5 text-amber-600">
              <ShieldAlert className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-slate-900">
              {loading && !overview ? '--' : (overview?.pendingKycCount ?? 0)}
            </span>
            <span className="text-xs text-slate-500 group-hover:text-emerald-700">
              Review queue
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate?.('payouts')}
          className={cardBase}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Payouts Attention
            </span>
            <span
              className={`rounded-lg p-1.5 ${
                (overview?.payoutsAttentionCount ?? 0) > 0
                  ? 'bg-rose-50 text-rose-600'
                  : 'bg-slate-100 text-slate-500'
              }`}
            >
              <CreditCard className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-slate-900">
              {loading && !overview ? '--' : (overview?.payoutsAttentionCount ?? 0)}
            </span>
            <span className="text-xs text-slate-500 group-hover:text-emerald-700">
              Pending / Failed
            </span>
          </div>
        </button>
      </div>

      {error && (
        <div className="flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1 font-semibold underline"
          >
            <RefreshCw className="h-3 w-3" />
            Retry
          </button>
        </div>
      )}
    </div>
  );
}
