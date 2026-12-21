import {
  getCurrencyMinorUnitDigits,
  isValidIsoCurrency,
  isValidLocale,
  isValidTimeZone,
} from '../../common/localization';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import type { BranchStatus } from './branches.types';

export const BRANCH_OPERATIONAL_FIELDS = [
  'name',
  'location',
  'managerName',
  'phone',
  'locale',
  'defaultCountryCallingCode',
] as const;

export const BRANCH_TENANT_ONLY_FIELDS = [
  'code',
  'currency',
  'timezone',
] as const;

const TENANT_ONLY_FIELD_SET = new Set<string>(BRANCH_TENANT_ONLY_FIELDS);

export type BranchUpdateAuthorityDecision =
  | { allowed: true }
  | {
      allowed: false;
      code: 'FORBIDDEN' | 'CONFLICT';
      message: string;
    };

export function evaluateBranchUpdateAuthority(params: {
  actorScope: TenantScope;
  branchId: string;
  branchStatus: BranchStatus;
  patchKeys: readonly string[];
}): BranchUpdateAuthorityDecision {
  const { actorScope, branchId, branchStatus, patchKeys } = params;

  if (!scopeCovers(actorScope, { type: 'branches', branchIds: [branchId] })) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Branch is outside caller scope',
    };
  }

  if (branchStatus === 'archived') {
    return {
      allowed: false,
      code: 'CONFLICT',
      message: 'Archived branches cannot be modified; reactivate first',
    };
  }

  const attemptsRestrictedField = patchKeys.some((key) =>
    TENANT_ONLY_FIELD_SET.has(key)
  );
  if (attemptsRestrictedField && actorScope.type !== 'tenant') {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message:
        'Updating branch code, currency, or timezone requires tenant-wide authority',
    };
  }

  return { allowed: true };
}

export function normalizeBranchCode(code: string | null): string | null {
  if (code === null) {
    return null;
  }
  const normalized = code.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

export {
  getCurrencyMinorUnitDigits,
  isValidIsoCurrency,
  isValidLocale,
  isValidTimeZone,
};

type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function assertValidTimeZone(timeZone: string): string {
  const trimmed = timeZone.trim();
  if (!isValidTimeZone(trimmed)) {
    throw new Error(`Invalid IANA timezone: ${timeZone}`);
  }
  return trimmed;
}

function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const tz = assertValidTimeZone(timeZone);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value || 0);

  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour'),
    minute: read('minute'),
    second: read('second'),
  };
}

export function formatDateInTimeZone(date: Date, timeZone: string): string {
  const parts = getZonedParts(date, timeZone);
  const month = String(parts.month).padStart(2, '0');
  const day = String(parts.day).padStart(2, '0');
  return `${parts.year}-${month}-${day}`;
}

export function todayInTimeZone(
  timeZone: string,
  now: Date = new Date()
): string {
  return formatDateInTimeZone(now, timeZone);
}

export function toDateOnlyString(
  value: string | Date | { toDate: () => Date } | null | undefined
): string | null {
  if (!value) {
    return null;
  }
  if (typeof value === 'string') {
    const match = value.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match?.[1]) {
      return match[1];
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      return null;
    }
    return formatDateInTimeZone(parsed, 'UTC');
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return null;
    }
    return formatDateInTimeZone(value, 'UTC');
  }
  if (typeof value === 'object' && 'toDate' in value) {
    return formatDateInTimeZone(value.toDate(), 'UTC');
  }
  return null;
}

export function compareDateOnly(a: string, b: string): number {
  const left = Date.UTC(
    Number(a.slice(0, 4)),
    Number(a.slice(5, 7)) - 1,
    Number(a.slice(8, 10))
  );
  const right = Date.UTC(
    Number(b.slice(0, 4)),
    Number(b.slice(5, 7)) - 1,
    Number(b.slice(8, 10))
  );
  return left - right;
}

export function daysLeftInTimeZone(
  expiration: string | Date | { toDate: () => Date } | null | undefined,
  timeZone: string,
  now: Date = new Date()
): number {
  const expiry = toDateOnlyString(expiration);
  if (!expiry) {
    return 0;
  }
  const today = todayInTimeZone(timeZone, now);
  return Math.round(compareDateOnly(expiry, today) / (1000 * 60 * 60 * 24));
}

export function isBeforeTodayInTimeZone(
  dateOnly: string,
  timeZone: string,
  now: Date = new Date()
): boolean {
  return compareDateOnly(dateOnly, todayInTimeZone(timeZone, now)) < 0;
}

export function isSameDayInTimeZone(
  instant: string | Date | { toDate: () => Date } | null | undefined,
  timeZone: string,
  now: Date = new Date()
): boolean {
  if (!instant) {
    return false;
  }
  const date =
    typeof instant === 'object' && 'toDate' in instant
      ? instant.toDate()
      : instant instanceof Date
        ? instant
        : new Date(String(instant));
  if (Number.isNaN(date.getTime())) {
    return false;
  }
  return (
    formatDateInTimeZone(date, timeZone) === todayInTimeZone(timeZone, now)
  );
}

export function isSameMonthInTimeZone(
  instant: string | Date | { toDate: () => Date } | null | undefined,
  timeZone: string,
  now: Date = new Date()
): boolean {
  if (!instant) {
    return false;
  }
  const date =
    typeof instant === 'object' && 'toDate' in instant
      ? instant.toDate()
      : instant instanceof Date
        ? instant
        : new Date(String(instant));
  if (Number.isNaN(date.getTime())) {
    return false;
  }
  const target = getZonedParts(date, timeZone);
  const current = getZonedParts(now, timeZone);
  return target.year === current.year && target.month === current.month;
}

export function zonedDateTimeToUtc(
  dateOnly: string,
  timeZone: string,
  hour = 0,
  minute = 0,
  second = 0
): Date {
  const tz = assertValidTimeZone(timeZone);
  const [year = 0, month = 1, day = 1] = dateOnly.split('-').map(Number);
  let utcMs = Date.UTC(year, month - 1, day, hour, minute, second);

  for (let i = 0; i < 4; i += 1) {
    const parts = getZonedParts(new Date(utcMs), tz);
    const asUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    const desired = Date.UTC(year, month - 1, day, hour, minute, second);
    utcMs += desired - asUtc;
  }

  return new Date(utcMs);
}

export function startOfZonedDayMs(dateOnly: string, timeZone: string): number {
  return zonedDateTimeToUtc(dateOnly, timeZone, 0, 0, 0).getTime();
}

export function startOfTodayInTimeZoneMs(
  timeZone: string,
  now: Date = new Date()
): number {
  return startOfZonedDayMs(todayInTimeZone(timeZone, now), timeZone);
}

export function dateOnlyDaysAgo(
  timeZone: string,
  daysAgo: number,
  now: Date = new Date()
): string {
  const today = todayInTimeZone(timeZone, now);
  const [year = 0, month = 1, day = 1] = today.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day - daysAgo));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function startOfLastNDaysInTimeZoneMs(
  timeZone: string,
  days: number,
  now: Date = new Date()
): number {
  const safeDays = Math.max(1, Math.floor(days));
  return startOfZonedDayMs(
    dateOnlyDaysAgo(timeZone, safeDays - 1, now),
    timeZone
  );
}

export function startOfMonthInTimeZoneMs(
  timeZone: string,
  now: Date = new Date()
): number {
  const parts = getZonedParts(now, timeZone);
  const monthStart = `${parts.year}-${String(parts.month).padStart(2, '0')}-01`;
  return startOfZonedDayMs(monthStart, timeZone);
}
