const SUPPORTED_CURRENCIES: ReadonlySet<string> = new Set(
  typeof Intl.supportedValuesOf === 'function'
    ? Intl.supportedValuesOf('currency').map((code) => code.toUpperCase())
    : []
);

export function isValidIsoCurrency(value: string): boolean {
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalized)) {
    return false;
  }
  if (SUPPORTED_CURRENCIES.size > 0) {
    return SUPPORTED_CURRENCIES.has(normalized);
  }
  try {
    new Intl.NumberFormat('en', {
      style: 'currency',
      currency: normalized,
    });
    return true;
  } catch {
    return false;
  }
}

export function getCurrencyMinorUnitDigits(currency: string): number {
  const normalized = currency.trim().toUpperCase();
  if (!isValidIsoCurrency(normalized)) {
    throw new Error(`Unsupported ISO-4217 currency code: ${currency}`);
  }
  const resolved = new Intl.NumberFormat('en', {
    style: 'currency',
    currency: normalized,
  }).resolvedOptions();
  return resolved.maximumFractionDigits ?? 2;
}

export function isValidTimeZone(timeZone: string): boolean {
  const trimmed = timeZone.trim();
  if (!trimmed || trimmed.length > 64) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function isValidLocale(locale: string): boolean {
  const trimmed = locale.trim();
  if (!trimmed || trimmed.length < 2 || trimmed.length > 32) {
    return false;
  }
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(trimmed)) {
    return false;
  }
  try {
    return Intl.getCanonicalLocales(trimmed).length > 0;
  } catch {
    return false;
  }
}
