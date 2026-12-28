import type { RiderKycStatus } from '../types/admin';

export function getLagosTodayDate(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function isDateExpired(isoOrDate: string | null | undefined): boolean {
  if (!isoOrDate) return false;
  return isoOrDate.slice(0, 10) < getLagosTodayDate();
}

export function formatLagosDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Not available';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Not available';
  try {
    return new Intl.DateTimeFormat('en-NG', {
      timeZone: 'Africa/Lagos',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(parsed);
  } catch {
    return parsed.toISOString();
  }
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return 'Not set';
  const raw = iso.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [year, month, day] = raw.split('-').map(Number);
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    return `${day} ${months[month - 1] ?? ''} ${year}`;
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Not set';
  return parsed.toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatStatusLabel(status: RiderKycStatus | string): string {
  switch (String(status).toUpperCase()) {
    case 'UNDER_REVIEW':
      return 'Under Review';
    case 'APPROVED':
      return 'Approved';
    case 'REJECTED':
      return 'Rejected';
    case 'SUSPENDED':
      return 'Suspended';
    case 'PENDING':
      return 'Pending';
    case 'ALL':
      return 'All';
    default:
      return String(status);
  }
}

export function formatVehicleClass(
  vehicleClass: string,
  bikeType?: string | null
): string {
  switch (vehicleClass.toUpperCase()) {
    case 'MINI_VAN':
      return 'Mini Van';
    case 'TRUCK':
      return 'Truck';
    default:
      return String(bikeType ?? '').toUpperCase() === 'BICYCLE'
        ? 'Bicycle'
        : 'Motorcycle';
  }
}

export function formatPayoutMatch(match: string | null | undefined): string {
  if (match === 'MATCHED') return 'Name matched';
  if (match === 'MISMATCH_REVIEW') return 'Mismatch review';
  return 'Not linked';
}
