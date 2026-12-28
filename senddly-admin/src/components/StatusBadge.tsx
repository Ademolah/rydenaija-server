import { formatStatusLabel } from '../lib/format';
import type { RiderKycStatus } from '../types/admin';

const STATUS_STYLES: Record<RiderKycStatus, string> = {
  APPROVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  UNDER_REVIEW: 'bg-amber-50 text-amber-800 border-amber-200',
  REJECTED: 'bg-red-50 text-red-700 border-red-200',
  SUSPENDED: 'bg-red-50 text-red-800 border-red-200',
  PENDING: 'bg-gray-100 text-gray-700 border-gray-200',
};

export function StatusBadge({ status }: { status: RiderKycStatus | string }) {
  const normalized = String(status).toUpperCase() as RiderKycStatus;
  const style =
    STATUS_STYLES[normalized] ?? 'bg-gray-100 text-gray-700 border-gray-200';
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border whitespace-nowrap ${style}`}
    >
      {formatStatusLabel(normalized)}
    </span>
  );
}

export function ReadinessBadge({
  isReady,
  blockerCount,
}: {
  isReady: boolean;
  blockerCount: number;
}) {
  if (isReady) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
        Ready
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200 whitespace-nowrap">
      {blockerCount} {blockerCount === 1 ? 'blocker' : 'blockers'}
    </span>
  );
}
