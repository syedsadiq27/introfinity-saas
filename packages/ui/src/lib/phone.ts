export type CountryCallingCodeOption = {
  code: string;
  label: string;
  country: string;
};

export const COUNTRY_CALLING_CODES: readonly CountryCallingCodeOption[] = [
  { code: '+91', label: 'India (+91)', country: 'IN' },
  { code: '+971', label: 'UAE (+971)', country: 'AE' },
  { code: '+1', label: 'United States / Canada (+1)', country: 'US' },
  { code: '+44', label: 'United Kingdom (+44)', country: 'GB' },
  { code: '+966', label: 'Saudi Arabia (+966)', country: 'SA' },
  { code: '+974', label: 'Qatar (+974)', country: 'QA' },
  { code: '+965', label: 'Kuwait (+965)', country: 'KW' },
  { code: '+973', label: 'Bahrain (+973)', country: 'BH' },
  { code: '+968', label: 'Oman (+968)', country: 'OM' },
  { code: '+65', label: 'Singapore (+65)', country: 'SG' },
  { code: '+60', label: 'Malaysia (+60)', country: 'MY' },
  { code: '+61', label: 'Australia (+61)', country: 'AU' },
  { code: '+49', label: 'Germany (+49)', country: 'DE' },
  { code: '+33', label: 'France (+33)', country: 'FR' },
  { code: '+92', label: 'Pakistan (+92)', country: 'PK' },
  { code: '+880', label: 'Bangladesh (+880)', country: 'BD' },
  { code: '+94', label: 'Sri Lanka (+94)', country: 'LK' },
  { code: '+977', label: 'Nepal (+977)', country: 'NP' },
  { code: '+63', label: 'Philippines (+63)', country: 'PH' },
  { code: '+27', label: 'South Africa (+27)', country: 'ZA' },
];

const E164_REGEX = /^\+[1-9]\d{7,14}$/;

export function splitE164Phone(
  e164: string | null | undefined,
  fallbackCallingCode?: string | null
): { callingCode: string; localNumber: string } {
  const trimmed = (e164 ?? '').trim();
  if (!trimmed) {
    return {
      callingCode: fallbackCallingCode ?? '',
      localNumber: '',
    };
  }
  if (!trimmed.startsWith('+')) {
    return {
      callingCode: fallbackCallingCode ?? '',
      localNumber: trimmed,
    };
  }
  const sortedCodes = [...COUNTRY_CALLING_CODES].sort(
    (a, b) => b.code.length - a.code.length
  );
  for (const option of sortedCodes) {
    if (trimmed.startsWith(option.code)) {
      return {
        callingCode: option.code,
        localNumber: trimmed.slice(option.code.length),
      };
    }
  }
  return {
    callingCode: fallbackCallingCode ?? '',
    localNumber: trimmed,
  };
}

export type ResolvedPhoneResult =
  | { ok: true; e164: string }
  | { ok: false; error: string };

export function resolvePhoneToE164(
  rawInput: string,
  explicitCallingCode?: string | null
): ResolvedPhoneResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Phone number is required.' };
  }

  if (trimmed.startsWith('+')) {
    const cleaned = `+${trimmed.slice(1).replace(/[\s\-().]/g, '')}`;
    if (!E164_REGEX.test(cleaned)) {
      return {
        ok: false,
        error:
          'Enter a valid international phone number (e.g. +919876543210 or +14155550199).',
      };
    }
    return { ok: true, e164: cleaned };
  }

  if (trimmed.startsWith('00')) {
    const cleaned = `+${trimmed.slice(2).replace(/[\s\-().]/g, '')}`;
    if (!E164_REGEX.test(cleaned)) {
      return {
        ok: false,
        error: 'Enter a valid international phone number.',
      };
    }
    return { ok: true, e164: cleaned };
  }

  const callingCode = (explicitCallingCode ?? '').trim();
  if (!callingCode) {
    return {
      ok: false,
      error:
        'Select a country code or enter the full number starting with + (e.g. +919876543210).',
    };
  }

  if (!/^\+[1-9]\d{0,3}$/.test(callingCode)) {
    return {
      ok: false,
      error: 'Selected country calling code is invalid.',
    };
  }

  let localDigits = trimmed.replace(/[\s\-().]/g, '');
  if (!/^\d+$/.test(localDigits)) {
    return {
      ok: false,
      error: 'Phone number should contain digits only (or start with +).',
    };
  }

  if (localDigits.startsWith('0') && localDigits.length >= 10) {
    localDigits = localDigits.replace(/^0+/, '');
  }

  const combined = `${callingCode}${localDigits}`;
  if (!E164_REGEX.test(combined)) {
    return {
      ok: false,
      error: `Phone number with ${callingCode} must be between 8 and 15 digits in total.`,
    };
  }

  return { ok: true, e164: combined };
}
