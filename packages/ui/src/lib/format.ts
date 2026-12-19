const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'JPY',
  'KMF',
  'KRW',
  'MGA',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);

export function formatMinorCurrency(
  amountMinor: number,
  currency: string,
  locale = 'en-US'
): string {
  const code = currency.toUpperCase();
  const divisor = ZERO_DECIMAL_CURRENCIES.has(code) ? 1 : 100;
  const value = amountMinor / divisor;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      minimumFractionDigits: divisor === 1 ? 0 : 2,
      maximumFractionDigits: divisor === 1 ? 0 : 2,
    }).format(value);
  } catch {
    return `${code} ${value.toFixed(divisor === 1 ? 0 : 2)}`;
  }
}

export function formatCalendarDate(dateString: string | null | undefined): string {
  if (!dateString) {
    return '—';
  }
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateString);
  if (!isoMatch) {
    return dateString;
  }
  const year = Number(isoMatch[1]);
  const month = Number(isoMatch[2]) - 1;
  const day = Number(isoMatch[3]);
  const dt = new Date(Date.UTC(year, month, day));
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function getCurrencyMinorUnitDivisor(currency: string): number {
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? 1 : 100;
}

export function parseMajorToMinor(
  input: string | number,
  currency: string
): number | null {
  const raw = typeof input === 'number' ? String(input) : input.trim();
  if (!raw) {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }
  const divisor = getCurrencyMinorUnitDivisor(currency);
  return Math.round(parsed * divisor);
}

export function formatMinorToMajorInput(
  amountMinor: number,
  currency: string
): string {
  const divisor = getCurrencyMinorUnitDivisor(currency);
  const value = amountMinor / divisor;
  return divisor === 1 ? String(Math.round(value)) : value.toFixed(2);
}

export function formatDateTime(isoString: string | null | undefined): string {
  if (!isoString) {
    return '—';
  }
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) {
    return isoString;
  }
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) {
    return '?';
  }
  if (parts.length === 1) {
    return parts[0]!.slice(0, 2).toUpperCase();
  }
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}
