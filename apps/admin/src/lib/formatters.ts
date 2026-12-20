import type { BadgeProps } from '@saas/ui';

export function tenantStatusTone(status: string): BadgeProps['tone'] {
  switch (status) {
    case 'active':
      return 'success';
    case 'pending':
      return 'info';
    case 'suspended':
      return 'warning';
    case 'archived':
      return 'neutral';
    default:
      return 'neutral';
  }
}

export function tenantStatusLabel(status: string): string {
  switch (status) {
    case 'active':
      return 'Active';
    case 'pending':
      return 'Pending Onboarding';
    case 'suspended':
      return 'Suspended';
    case 'archived':
      return 'Archived';
    default:
      return status;
  }
}

export function subscriptionStatusTone(status: string): BadgeProps['tone'] {
  switch (status) {
    case 'active':
      return 'success';
    case 'trial':
      return 'info';
    case 'past_due':
      return 'warning';
    case 'suspended':
      return 'warning';
    case 'canceled':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function subscriptionStatusLabel(status: string): string {
  switch (status) {
    case 'active':
      return 'Active';
    case 'trial':
      return 'Trial';
    case 'past_due':
      return 'Past Due';
    case 'suspended':
      return 'Suspended';
    case 'canceled':
      return 'Canceled';
    default:
      return status;
  }
}

export function invitationStatusTone(status: string): BadgeProps['tone'] {
  switch (status) {
    case 'accepted':
      return 'success';
    case 'pending':
      return 'info';
    case 'expired':
      return 'warning';
    case 'revoked':
      return 'neutral';
    default:
      return 'neutral';
  }
}

export function invitationKindLabel(kind: string): string {
  switch (kind) {
    case 'owner_bootstrap':
      return 'Initial Owner Onboarding';
    case 'owner_recovery':
      return 'Verified Owner Recovery';
    case 'ownership_transfer':
      return 'Ownership Transfer';
    default:
      return 'Invitation';
  }
}

export const PLATFORM_AUDIT_ACTION_LABELS: Record<string, string> = {
  'tenant.provisioned': 'Tenant Created',
  'tenant.lifecycle_changed': 'Tenant Status Changed',
  'subscription.updated': 'Subscription Updated',
  'invitation.owner_bootstrap_reissued': 'Onboarding Invite Reissued',
  'invitation.owner_recovery_issued': 'Owner Recovery Issued',
  'owner_invitation.issued': 'Owner Invitation Issued',
  'platform_admin.granted': 'Operator Access Granted',
  'platform_admin.updated': 'Operator Permissions Updated',
  'platform_admin.revoked': 'Operator Access Revoked',
  'platform.data.import_executed': 'Bulk Data Import Executed',
  'platform.data.export_generated': 'Bulk Data Export Generated',
  'platform.inquiry.updated': 'Onboarding Inquiry Updated',
};

const ZERO_DECIMAL_CURRENCIES = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK']);
const THREE_DECIMAL_CURRENCIES = new Set(['BHD', 'KWD', 'OMR', 'JOD', 'TND']);

export function formatMinorCurrency(
  amountMinor: number,
  currency: string
): string {
  const code = (currency || 'USD').toUpperCase();
  const digits = ZERO_DECIMAL_CURRENCIES.has(code)
    ? 0
    : THREE_DECIMAL_CURRENCIES.has(code)
      ? 3
      : 2;
  const value = amountMinor / 10 ** digits;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  } catch {
    return `${code} ${value.toFixed(digits)}`;
  }
}

export function formatAuditAction(action: string): string {
  if (PLATFORM_AUDIT_ACTION_LABELS[action]) {
    return PLATFORM_AUDIT_ACTION_LABELS[action];
  }
  return action
    .replace(/[._-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function formatAuditMetadataEntry(
  key: string,
  value: string | number | boolean | null
): string {
  const label = key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
  if (value === null || value === '') {
    return `${label}: None`;
  }
  if (typeof value === 'boolean') {
    return `${label}: ${value ? 'Yes' : 'No'}`;
  }
  return `${label}: ${String(value)}`;
}

export function slugifyName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function toDateInputValue(iso: string | null | undefined): string {
  if (!iso) {
    return '';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toISOString().slice(0, 10);
}

export function dateInputToEndOfDayIso(dateValue: string): string | null {
  const trimmed = dateValue.trim();
  if (!trimmed) {
    return null;
  }
  return `${trimmed}T23:59:59.000Z`;
}
