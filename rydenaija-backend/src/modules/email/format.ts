export function formatNaira(amountNgn: number): string {
  const safe = Number.isFinite(amountNgn) ? amountNgn : 0;
  const sign = safe < 0 ? '-' : '';
  const formatted = Math.abs(safe).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}₦${formatted}`;
}

export function formatLagosDateTime(iso?: string | Date): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) {
    return new Date().toISOString();
  }
  try {
    const formatted = new Intl.DateTimeFormat('en-NG', {
      timeZone: 'Africa/Lagos',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(date);
    return `${formatted} WAT`;
  } catch {
    return date.toUTCString();
  }
}

export function maskAccountLast4(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  const last4 = digits.slice(-4);
  return last4 ? `•••• ${last4}` : '••••';
}

export function firstNameOf(fullName?: string | null): string {
  const cleaned = (fullName || '').trim();
  if (!cleaned) return 'there';
  return cleaned.split(/\s+/)[0];
}

export function formatVehicleLabel(vehicleClass: string): string {
  switch (String(vehicleClass || '').toUpperCase()) {
    case 'BIKE':
      return 'Dispatch Bike';
    case 'MINI_VAN':
      return 'Mini Van';
    case 'TRUCK':
      return 'Truck';
    default:
      return vehicleClass || 'Standard Vehicle';
  }
}

export function formatDeliveryModeLabel(mode: string): string {
  switch (String(mode || '').toUpperCase()) {
    case 'SMART_BATCH':
      return 'Shared · Smart Batch';
    case 'EXPRESS':
      return 'Direct Express';
    default:
      return mode || 'Standard';
  }
}

export function formatPaymentMethodLabel(method?: string | null): string {
  switch (String(method || '').toUpperCase()) {
    case 'CARD':
      return 'Card';
    case 'BANK_TRANSFER':
      return 'Bank Transfer';
    case 'WALLET':
      return 'Senddly Wallet';
    case 'POD':
      return 'Pay on Delivery';
    default:
      return method ? String(method) : 'Online Payment';
  }
}
