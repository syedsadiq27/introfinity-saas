import { createHash } from 'node:crypto';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantInquiryStatus } from './inquiry.types';

const MIN_HUMAN_SUBMISSION_MS = 1200;

export function detectTenantInquirySpam(params: {
  websiteTrap?: string;
  submittedAfterMs?: number;
}): { isSpam: boolean; reason: string | null } {
  if (
    typeof params.websiteTrap === 'string' &&
    params.websiteTrap.trim().length > 0
  ) {
    return { isSpam: true, reason: 'honeypot_triggered' };
  }
  if (
    typeof params.submittedAfterMs === 'number' &&
    params.submittedAfterMs < MIN_HUMAN_SUBMISSION_MS
  ) {
    return { isSpam: true, reason: 'submitted_too_quickly' };
  }
  return { isSpam: false, reason: null };
}

export function hashTenantInquiryCallerKey(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

export function canStaffAccessInquiryBranch(
  actorScope: TenantScope,
  branchId: string | null
): boolean {
  if (actorScope.type === 'tenant') {
    return true;
  }
  if (!branchId) {
    return true;
  }
  return scopeCovers(actorScope, {
    type: 'branches',
    branchIds: [branchId],
  });
}

export function canUpdateInquiryStatus(
  currentStatus: TenantInquiryStatus,
  nextStatus: TenantInquiryStatus
): boolean {
  if (currentStatus === 'converted' && nextStatus !== 'converted') {
    return false;
  }
  if (nextStatus === 'converted' && currentStatus !== 'converted') {
    return false;
  }
  return true;
}

export function isFollowUpDue(
  status: TenantInquiryStatus,
  followUpDate: string | null,
  todayIsoDate: string
): boolean {
  if (!followUpDate) {
    return false;
  }
  if (status === 'converted' || status === 'closed') {
    return false;
  }
  return followUpDate <= todayIsoDate;
}
