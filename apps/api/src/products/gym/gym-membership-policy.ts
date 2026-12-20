import {
  compareDateOnly,
  daysLeftInTimeZone,
  formatDateInTimeZone,
  todayInTimeZone,
} from '../../business/branches/branch-policy';
import { isValidCalendarDateOnly } from '../../business/customers/customer-policy';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import type {
  EffectiveMembershipStatus,
  GymPlanStatus,
  MembershipRenewalMode,
  StoredMembershipStatus,
} from './gym.types';

export type PlanAuthorityDecision =
  | { allowed: true }
  | {
      allowed: false;
      code: 'FORBIDDEN' | 'CONFLICT';
      message: string;
    };

export function addCalendarMonths(dateOnly: string, months: number): string {
  if (!isValidCalendarDateOnly(dateOnly)) {
    throw new Error(`Invalid YYYY-MM-DD calendar date: ${dateOnly}`);
  }
  if (!Number.isInteger(months) || months < 1 || months > 120) {
    throw new Error(`Duration months must be an integer between 1 and 120`);
  }
  const [year = 0, month = 1, day = 1] = dateOnly.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  utc.setUTCMonth(utc.getUTCMonth() + months);
  if (utc.getUTCDate() < day) {
    utc.setUTCDate(0);
  }
  return formatDateInTimeZone(utc, 'UTC');
}

export function computeEnrollmentPeriod(params: {
  durationMonths: number;
  branchTimeZone: string;
  startDate?: string;
  now?: Date;
}): {
  startDate: string;
  endDate: string;
  storedStatus: 'scheduled' | 'active';
} {
  const today = todayInTimeZone(params.branchTimeZone, params.now);
  const startDate = params.startDate ?? today;
  if (!isValidCalendarDateOnly(startDate)) {
    throw new Error(`Invalid enrollment startDate: ${startDate}`);
  }
  const endDate = addCalendarMonths(startDate, params.durationMonths);
  const storedStatus =
    compareDateOnly(startDate, today) > 0 ? 'scheduled' : 'active';
  return { startDate, endDate, storedStatus };
}

export function computeRenewalPeriod(params: {
  currentStartDate: string;
  currentEndDate: string;
  durationMonths: number;
  branchTimeZone: string;
  mode: MembershipRenewalMode;
  now?: Date;
}): {
  periodStart: string;
  periodEnd: string;
  nextStartDate: string;
  nextEndDate: string;
  nextStoredStatus: 'scheduled' | 'active';
} {
  const today = todayInTimeZone(params.branchTimeZone, params.now);
  let periodStart: string;

  if (params.mode === 'restart_from_today') {
    periodStart = today;
  } else {
    periodStart =
      compareDateOnly(params.currentEndDate, today) >= 0
        ? params.currentEndDate
        : today;
  }

  const periodEnd = addCalendarMonths(periodStart, params.durationMonths);
  const nextStartDate =
    params.mode === 'restart_from_today' ? today : params.currentStartDate;
  const nextStoredStatus =
    compareDateOnly(nextStartDate, today) > 0 ? 'scheduled' : 'active';

  return {
    periodStart,
    periodEnd,
    nextStartDate,
    nextEndDate: periodEnd,
    nextStoredStatus,
  };
}

export function resolveMembershipEffectiveState(params: {
  status: StoredMembershipStatus;
  startDate: string;
  endDate: string;
  branchTimeZone: string;
  customerArchived?: boolean;
  now?: Date;
}): {
  effectiveStatus: EffectiveMembershipStatus;
  daysRemaining: number;
} {
  if (params.status === 'canceled') {
    return { effectiveStatus: 'canceled', daysRemaining: 0 };
  }

  if (params.customerArchived) {
    return { effectiveStatus: 'archived', daysRemaining: 0 };
  }

  const today = todayInTimeZone(params.branchTimeZone, params.now);
  const remaining = daysLeftInTimeZone(
    params.endDate,
    params.branchTimeZone,
    params.now
  );

  if (compareDateOnly(params.startDate, today) > 0) {
    return {
      effectiveStatus: 'scheduled',
      daysRemaining: Math.max(0, remaining),
    };
  }

  if (compareDateOnly(params.endDate, today) < 0) {
    return { effectiveStatus: 'expired', daysRemaining: 0 };
  }

  return {
    effectiveStatus: 'active',
    daysRemaining: Math.max(0, remaining),
  };
}

export function evaluatePlanReadAuthority(params: {
  actorScope: TenantScope;
  planBranchId: string | null;
}): boolean {
  if (params.planBranchId === null) {
    return true;
  }
  return scopeCovers(params.actorScope, {
    type: 'branches',
    branchIds: [params.planBranchId],
  });
}

export function evaluatePlanMutationAuthority(params: {
  actorScope: TenantScope;
  planBranchId: string | null;
  planStatus: GymPlanStatus;
  allowArchived?: boolean;
}): PlanAuthorityDecision {
  if (params.planBranchId === null) {
    if (params.actorScope.type !== 'tenant') {
      return {
        allowed: false,
        code: 'FORBIDDEN',
        message: 'Managing tenant-wide plans requires tenant-wide authority',
      };
    }
  } else if (
    !scopeCovers(params.actorScope, {
      type: 'branches',
      branchIds: [params.planBranchId],
    })
  ) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Plan is outside caller branch scope',
    };
  }

  if (params.planStatus === 'archived' && !params.allowArchived) {
    return {
      allowed: false,
      code: 'CONFLICT',
      message: 'Archived plans cannot be modified; reactivate first',
    };
  }

  return { allowed: true };
}

export function evaluatePlanEligibilityForBranch(params: {
  planBranchId: string | null;
  planCurrency: string;
  planStatus: GymPlanStatus;
  targetBranchId: string;
  targetBranchCurrency: string;
}): { eligible: true } | { eligible: false; message: string } {
  if (params.planStatus !== 'active') {
    return {
      eligible: false,
      message: 'Archived plans cannot be used for enrollment or renewal',
    };
  }
  if (
    params.planBranchId !== null &&
    params.planBranchId !== params.targetBranchId
  ) {
    return {
      eligible: false,
      message: 'Branch-scoped plan does not apply to the customer branch',
    };
  }
  if (
    params.planCurrency.toUpperCase() !==
    params.targetBranchCurrency.toUpperCase()
  ) {
    return {
      eligible: false,
      message: `Plan currency (${params.planCurrency}) does not match branch currency (${params.targetBranchCurrency})`,
    };
  }
  return { eligible: true };
}

export function computeForfeitedDaysOnRestart(params: {
  currentEndDate: string;
  branchTimeZone: string;
  now?: Date;
}): number {
  const remaining = daysLeftInTimeZone(
    params.currentEndDate,
    params.branchTimeZone,
    params.now
  );
  return Math.max(0, remaining);
}

export function hasOverlappingCurrentMembership(params: {
  existingMemberships: ReadonlyArray<{
    status: StoredMembershipStatus;
    startDate?: string;
    endDate: string;
  }>;
  branchTimeZone: string;
  proposedStartDate?: string;
  proposedEndDate?: string;
  now?: Date;
}): boolean {
  const today = todayInTimeZone(params.branchTimeZone, params.now);
  return params.existingMemberships.some((membership) => {
    if (membership.status === 'canceled') {
      return false;
    }
    if (compareDateOnly(membership.endDate, today) >= 0) {
      return true;
    }
    if (
      params.proposedStartDate &&
      params.proposedEndDate &&
      membership.startDate &&
      isValidCalendarDateOnly(membership.startDate) &&
      isValidCalendarDateOnly(membership.endDate)
    ) {
      return (
        compareDateOnly(params.proposedStartDate, membership.endDate) <= 0 &&
        compareDateOnly(membership.startDate, params.proposedEndDate) <= 0
      );
    }
    return false;
  });
}
