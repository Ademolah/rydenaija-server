import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  RefreshCw,
  RotateCcw,
  Search,
  XCircle,
} from 'lucide-react';
import { formatKoboToNaira, formatRelativeTime, getPayoutQueue } from '../lib/ops-api';
import type { PayoutQueueRow, PayoutStatusFilter } from '../types/ops';

const STATUS_TABS: PayoutStatusFilter[] = ['ALL', 'PENDING', 'FAILED', 'REVERSED', 'SUCCESS'];

function maskAccountNumber(num: string): string {
  const clean = num.trim();
  if (clean.length <= 4) return clean;
  return '*'.repeat(Math.max(0, clean.length - 4)) + clean.slice(-4);
}

function StatusPill({ status }: { status: string }) {
  if (status === 'SUCCESS') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
        <CheckCircle2 className="h-3 w-3" />
        SUCCESS
      </span>
    );
  }
  if (status === 'FAILED') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800">
        <XCircle className="h-3 w-3" />
        FAILED
      </span>
    );
  }
  if (status === 'REVERSED') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
        <RotateCcw className="h-3 w-3" />
        REVERSED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-800">
      <Banknote className="h-3 w-3" />
      {status}
    </span>
  );
}

export function PayoutsQueueView() {
  const [rows, setRows] = useState<PayoutQueueRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<PayoutStatusFilter>('ALL');
  const [search, setSearch] = useState('');
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());
  const [copiedRef, setCopiedRef] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (status: PayoutStatusFilter, signal?: AbortSignal) => {
    try {
      setError(null);
      const data = await getPayoutQueue(status, 80, signal);
      setRows(data);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'Unable to fetch payouts queue');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void load(statusFilter, controller.signal);
    return () => controller.abort();
  }, [statusFilter, load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.reference, r.account_name, r.bank_name ?? '', r.bank_code]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [rows, search]);

  const totals = useMemo(() => {
    let pendingKobo = 0;
    let attentionCount = 0;
    let feesKobo = 0;
    for (const r of filtered) {
      feesKobo += Number(r.transfer_fee_kobo ?? 0);
      if (r.status === 'PENDING') {
        pendingKobo += Number(r.amount_kobo ?? 0);
        attentionCount += 1;
      } else if (r.status === 'FAILED' || r.status === 'REVERSED') {
        attentionCount += 1;
      }
    }
    return { pendingKobo, attentionCount, feesKobo };
  }, [filtered]);

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const copyReference = (ref: string) => {
    void navigator.clipboard.writeText(ref).then(() => {
      setCopiedRef(ref);
      window.setTimeout(() => {
        setCopiedRef((curr) => (curr === ref ? null : curr));
      }, 1500);
    });
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Pending Payout Volume
          </p>
          <p className="mt-1 text-xl font-bold text-slate-900">
            {formatKoboToNaira(totals.pendingKobo)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Rows Needing Attention
          </p>
          <p className="mt-1 text-xl font-bold text-rose-700">{totals.attentionCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Transfer Fees (Shown)
          </p>
          <p className="mt-1 text-xl font-bold text-slate-900">
            {formatKoboToNaira(totals.feesKobo)}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {STATUS_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  statusFilter === tab
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative w-56">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search reference or bank..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => void load(statusFilter)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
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
                <th className="px-4 py-3">Reference</th>
                <th className="px-4 py-3">Recipient Bank</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    {loading ? 'Loading payout requests...' : 'No payout requests in this queue.'}
                  </td>
                </tr>
              ) : (
                filtered.map((row) => {
                  const revealed = revealedIds.has(row.id);
                  return (
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 align-top">
                        <button
                          type="button"
                          onClick={() => copyReference(row.reference)}
                          className="inline-flex items-center gap-1.5 font-mono font-semibold text-slate-900 hover:text-emerald-700"
                        >
                          <span>{row.reference}</span>
                          {copiedRef === row.reference ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3 text-slate-400" />
                          )}
                        </button>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <p className="font-semibold text-slate-900">{row.account_name}</p>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-600">
                          <span>{row.bank_name || row.bank_code}</span>
                          <span className="font-mono">
                            {revealed ? row.account_number : maskAccountNumber(row.account_number)}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleReveal(row.id)}
                            aria-label={revealed ? 'Hide account number' : 'Reveal account number'}
                            className="text-slate-400 hover:text-slate-700"
                          >
                            {revealed ? (
                              <EyeOff className="h-3.5 w-3.5" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <p className="font-bold text-slate-900">
                          {formatKoboToNaira(row.amount_kobo)}
                        </p>
                        <p className="mt-0.5 text-[10px] text-slate-400">
                          Fee {formatKoboToNaira(row.transfer_fee_kobo)}
                        </p>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <StatusPill status={row.status} />
                        {row.failure_reason && (
                          <p className="mt-1 max-w-xs text-[11px] text-rose-700">
                            {row.failure_reason}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top text-slate-600">
                        <p>{formatRelativeTime(row.created_at)}</p>
                        {row.processed_at && (
                          <p className="mt-0.5 text-[10px] text-slate-400">
                            Settled {formatRelativeTime(row.processed_at)}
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
