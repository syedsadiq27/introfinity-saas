import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import type { CustomerStatus, PhotoCrop } from './customers.types';

export const DEFAULT_PHOTO_CROP: PhotoCrop = {
  x: 0,
  y: 0,
  width: 100,
  height: 100,
};

const E164_PHONE_REGEX = /^\+[1-9]\d{6,14}$/;
const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export function normalizeE164Phone(
  raw: string
): { valid: true; e164: string } | { valid: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, message: 'Phone number is required' };
  }
  if (/[^\d+\s\-().]/.test(trimmed)) {
    return {
      valid: false,
      message: 'Phone number contains unsupported characters',
    };
  }
  const stripped = trimmed.replace(/[\s\-().]/g, '');
  if (!stripped.startsWith('+')) {
    return {
      valid: false,
      message: 'Phone number must include an international country code (+...)',
    };
  }
  if (!E164_PHONE_REGEX.test(stripped)) {
    return {
      valid: false,
      message: 'Phone number must be a valid E.164 international phone number',
    };
  }
  return { valid: true, e164: stripped };
}

export function isValidE164Phone(raw: string): boolean {
  return normalizeE164Phone(raw).valid;
}

export function isValidPhotoCrop(crop: PhotoCrop): boolean {
  if (
    !Number.isFinite(crop.x) ||
    !Number.isFinite(crop.y) ||
    !Number.isFinite(crop.width) ||
    !Number.isFinite(crop.height)
  ) {
    return false;
  }
  if (crop.x < 0 || crop.y < 0 || crop.width < 1 || crop.height < 1) {
    return false;
  }
  if (crop.x + crop.width > 100 || crop.y + crop.height > 100) {
    return false;
  }
  return true;
}

export function normalizePhotoCrop(value: unknown): PhotoCrop | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  if (
    typeof raw.x !== 'number' ||
    typeof raw.y !== 'number' ||
    typeof raw.width !== 'number' ||
    typeof raw.height !== 'number'
  ) {
    return null;
  }
  const crop: PhotoCrop = {
    x: raw.x,
    y: raw.y,
    width: raw.width,
    height: raw.height,
  };
  return isValidPhotoCrop(crop) ? crop : null;
}

export function isValidCalendarDateOnly(value: string): boolean {
  const match = DATE_ONLY_REGEX.exec(value.trim());
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
  );
}

export type CustomerAuthorityDecision =
  | { allowed: true }
  | {
      allowed: false;
      code: 'FORBIDDEN' | 'CONFLICT';
      message: string;
    };

export function evaluateCustomerMutationAuthority(params: {
  actorScope: TenantScope;
  branchId: string;
  targetBranchId?: string;
  customerStatus: CustomerStatus;
  allowArchived?: boolean;
}): CustomerAuthorityDecision {
  const {
    actorScope,
    branchId,
    targetBranchId,
    customerStatus,
    allowArchived = false,
  } = params;

  if (!scopeCovers(actorScope, { type: 'branches', branchIds: [branchId] })) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Customer branch is outside caller scope',
    };
  }

  if (
    targetBranchId &&
    targetBranchId !== branchId &&
    !scopeCovers(actorScope, {
      type: 'branches',
      branchIds: [targetBranchId],
    })
  ) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Target branch is outside caller scope',
    };
  }

  if (!allowArchived && customerStatus === 'archived') {
    return {
      allowed: false,
      code: 'CONFLICT',
      message: 'Archived customers cannot be modified; restore first',
    };
  }

  return { allowed: true };
}

export const CUSTOMER_SEARCH_INDEX_VERSION = 1;
export const MAX_CUSTOMER_SEARCH_TRIGRAMS = 120;

function collectStringTrigrams(value: string, out: Set<string>): void {
  if (value.length < 3) {
    return;
  }
  for (let i = 0; i <= value.length - 3; i += 1) {
    out.add(value.slice(i, i + 3));
  }
}

export function buildCustomerSearchIndexFields(params: {
  fullName: string;
  phone: string;
  email: string | null;
}): {
  searchTrigrams: string[];
  searchIndexVersion: number;
} {
  const unique = new Set<string>();
  const normalizedName = params.fullName
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  collectStringTrigrams(normalizedName, unique);

  const phoneDigits = params.phone.replace(/\D/g, '');
  collectStringTrigrams(phoneDigits, unique);

  if (params.email) {
    collectStringTrigrams(params.email.trim().toLowerCase(), unique);
  }

  const all = Array.from(unique);
  if (all.length > MAX_CUSTOMER_SEARCH_TRIGRAMS) {
    return {
      searchTrigrams: all.slice(0, MAX_CUSTOMER_SEARCH_TRIGRAMS),
      searchIndexVersion: 0,
    };
  }
  return {
    searchTrigrams: all,
    searchIndexVersion: CUSTOMER_SEARCH_INDEX_VERSION,
  };
}

export function selectCustomerSearchTrigram(rawQuery: string): string | null {
  const trimmed = rawQuery.trim().toLowerCase();
  if (!trimmed) {
    return null;
  }
  const collapsed = trimmed.replace(/\s+/g, ' ');
  const digits = collapsed.replace(/\D/g, '');

  if (!/[a-z]/i.test(collapsed)) {
    return digits.length >= 3 ? digits.slice(-3) : null;
  }

  if (collapsed.length < 3) {
    return null;
  }

  const tokens = collapsed.split(' ').filter((token) => token.length >= 3);
  if (tokens.length > 0) {
    tokens.sort((a, b) => b.length - a.length);
    return tokens[0]!.slice(-3);
  }

  if (trimmed.includes('  ')) {
    return null;
  }
  return collapsed.slice(-3);
}
