'use client';

import * as React from 'react';
import { cn } from '../lib/cn';
import {
  COUNTRY_CALLING_CODES,
  resolvePhoneToE164,
} from '../lib/phone';
import { Input } from './input';
import { Select } from './select';

export interface PhoneInputProps {
  id?: string;
  value: string;
  callingCode: string;
  onValueChange: (value: string) => void;
  onCallingCodeChange: (code: string) => void;
  error?: string | null;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
}

export function PhoneInput({
  id,
  value,
  callingCode,
  onValueChange,
  onCallingCodeChange,
  error,
  placeholder = 'Local number or +international',
  disabled,
  required,
  className,
}: PhoneInputProps) {
  const startsInternational =
    value.trim().startsWith('+') || value.trim().startsWith('00');
  const resolved = React.useMemo(
    () =>
      value.trim() ? resolvePhoneToE164(value, callingCode) : null,
    [value, callingCode]
  );

  return (
    <div className={cn('space-y-1', className)}>
      <div className="flex gap-2">
        <Select
          aria-label="Country calling code"
          value={callingCode}
          onChange={(e) => onCallingCodeChange(e.target.value)}
          disabled={disabled || startsInternational}
          className="w-[155px] shrink-0"
        >
          <option value="">Country code…</option>
          {COUNTRY_CALLING_CODES.map((item) => (
            <option key={item.code} value={item.code}>
              {item.label}
            </option>
          ))}
        </Select>
        <Input
          id={id}
          type="tel"
          inputMode="tel"
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          placeholder={placeholder}
          disabled={disabled}
          required={required}
          aria-invalid={Boolean(error)}
          className={cn(
            'min-w-0 flex-1',
            error && 'border-red-400 focus-visible:ring-red-500/30'
          )}
        />
      </div>
      {error ? (
        <p className="text-xs text-red-600" role="alert">
          {error}
        </p>
      ) : resolved?.ok ? (
        <p className="text-[11px] text-[var(--ink-muted)]">
          Saved as <span className="font-mono">{resolved.e164}</span>
        </p>
      ) : (
        <p className="text-[11px] text-[var(--ink-muted)]">
          {startsInternational
            ? 'International number preserved verbatim.'
            : callingCode
              ? `Local number will be saved with ${callingCode}. Start with + for another country.`
              : 'Select a country code or enter the full number starting with +.'}
        </p>
      )}
    </div>
  );
}
