import {
  computeDeltaPercent,
  type ReportBranchMeta,
} from '../../business/billing/billing-reporting-policy';
import type { ResolvedReportWindow } from '../../business/billing/billing-reporting.types';
import { isValidCalendarDateOnly } from '../../business/customers/customer-policy';
import { resolveMembershipEffectiveState } from './gym-membership-policy';
import type {
  GymMembershipAnalyticsResponse,
  GymMembershipBranchBreakdown,
  GymMembershipPlanBreakdown,
} from './gym-analytics.types';
import type { MembershipEventKind, StoredMembershipStatus } from './gym.types';

export type AnalyticsMembershipInput = {
  membershipId: string;
  branchId: string;
  branchTimeZone: string;
  planId: string;
  planName: string;
  planCurrency: string;
  planDurationMonths: number;
  status: StoredMembershipStatus;
  customerArchived: boolean;
  startDate: string;
  startDateMissingInLegacy: boolean;
  endDate: string;
};

export type AnalyticsMembershipHistoryInput = {
  eventId: string;
  membershipId: string;
  branchId: string;
  planId: string | null;
  kind: MembershipEventKind;
  origin?: 'operational' | 'historical_imported';
  effectiveDate: string | null;
  missingDateInLegacy: boolean;
};

function isInWindow(dateOnly: string, from: string, to: string): boolean {
  return dateOnly >= from && dateOnly <= to;
}

export function aggregateGymMembershipAnalytics(params: {
  window: ResolvedReportWindow;
  branchId: string | null;
  branches: ReportBranchMeta[];
  memberships: AnalyticsMembershipInput[];
  historyEvents: AnalyticsMembershipHistoryInput[];
  generatedAt: string;
  now?: Date;
}): GymMembershipAnalyticsResponse {
  const { window } = params;
  const now = params.now ?? new Date();

  const snapshot = {
    totalCount: 0,
    activeCount: 0,
    scheduledCount: 0,
    expiredCount: 0,
    archivedCount: 0,
    canceledCount: 0,
    expiringTodayCount: 0,
    expiringIn7DaysCount: 0,
    expiringIn30DaysCount: 0,
  };

  const planMap = new Map<string, GymMembershipPlanBreakdown>();
  const branchMap = new Map<string, GymMembershipBranchBreakdown>();

  for (const branch of params.branches) {
    branchMap.set(branch.branchId, {
      branchId: branch.branchId,
      branchName: branch.name,
      branchCode: branch.code,
      timezone: branch.timezone,
      activeCount: 0,
      scheduledCount: 0,
      expiredCount: 0,
      archivedCount: 0,
      canceledCount: 0,
      expiringTodayCount: 0,
      expiringIn7DaysCount: 0,
      expiringIn30DaysCount: 0,
      totalCount: 0,
      newEnrollmentsInPeriod: 0,
      renewalsInPeriod: 0,
      importedStartsInPeriod: 0,
    });
  }

  const getBranchRow = (branchId: string, timeZone: string) => {
    let row = branchMap.get(branchId);
    if (!row) {
      row = {
        branchId,
        branchName: branchId,
        branchCode: null,
        timezone: timeZone,
        activeCount: 0,
        scheduledCount: 0,
        expiredCount: 0,
        archivedCount: 0,
        canceledCount: 0,
        expiringTodayCount: 0,
        expiringIn7DaysCount: 0,
        expiringIn30DaysCount: 0,
        totalCount: 0,
        newEnrollmentsInPeriod: 0,
        renewalsInPeriod: 0,
        importedStartsInPeriod: 0,
      };
      branchMap.set(branchId, row);
    }
    return row;
  };

  const membershipPlanById = new Map<string, string>();
  const membershipsMissingStartDate = new Set<string>();

  for (const m of params.memberships) {
    membershipPlanById.set(m.membershipId, m.planId);
    if (m.startDateMissingInLegacy || !isValidCalendarDateOnly(m.startDate)) {
      membershipsMissingStartDate.add(m.membershipId);
    }

    const effective = resolveMembershipEffectiveState({
      status: m.status,
      startDate: m.startDate,
      endDate: m.endDate,
      branchTimeZone: m.branchTimeZone,
      customerArchived: m.customerArchived,
      now,
    });

    snapshot.totalCount += 1;
    const branchRow = getBranchRow(m.branchId, m.branchTimeZone);
    branchRow.totalCount += 1;

    let planRow = planMap.get(m.planId);
    if (!planRow) {
      planRow = {
        planId: m.planId,
        planName: m.planName || m.planId,
        branchId: m.branchId || null,
        branchName: branchRow.branchName || null,
        currency: m.planCurrency || 'USD',
        durationMonths: m.planDurationMonths || 1,
        activeCount: 0,
        expiringIn7DaysCount: 0,
        expiringIn30DaysCount: 0,
        expiredCount: 0,
        totalCount: 0,
        newEnrollmentsInPeriod: 0,
        renewalsInPeriod: 0,
        importedStartsInPeriod: 0,
      };
      planMap.set(m.planId, planRow);
    }
    planRow.totalCount += 1;

    if (effective.effectiveStatus === 'active') {
      snapshot.activeCount += 1;
      branchRow.activeCount += 1;
      planRow.activeCount += 1;

      if (effective.daysRemaining === 0) {
        snapshot.expiringTodayCount += 1;
        branchRow.expiringTodayCount += 1;
      }
      if (effective.daysRemaining >= 0 && effective.daysRemaining <= 7) {
        snapshot.expiringIn7DaysCount += 1;
        branchRow.expiringIn7DaysCount += 1;
        planRow.expiringIn7DaysCount += 1;
      }
      if (effective.daysRemaining >= 0 && effective.daysRemaining <= 30) {
        snapshot.expiringIn30DaysCount += 1;
        branchRow.expiringIn30DaysCount += 1;
        planRow.expiringIn30DaysCount += 1;
      }
    } else if (effective.effectiveStatus === 'scheduled') {
      snapshot.scheduledCount += 1;
      branchRow.scheduledCount += 1;
    } else if (effective.effectiveStatus === 'expired') {
      snapshot.expiredCount += 1;
      branchRow.expiredCount += 1;
      planRow.expiredCount += 1;
    } else if (effective.effectiveStatus === 'archived') {
      snapshot.archivedCount += 1;
      branchRow.archivedCount += 1;
    } else if (effective.effectiveStatus === 'canceled') {
      snapshot.canceledCount += 1;
      branchRow.canceledCount += 1;
    }
  }

  let newEnrollments = 0;
  let renewals = 0;
  let importedMembershipStarts = 0;
  let historicalRenewals = 0;
  let cancellations = 0;
  let previousNewEnrollments = 0;
  let previousRenewals = 0;
  let previousImportedMembershipStarts = 0;
  let excludedMissingStartDateCount = 0;

  for (const ev of params.historyEvents) {
    if (
      ev.missingDateInLegacy ||
      !ev.effectiveDate ||
      !isValidCalendarDateOnly(ev.effectiveDate)
    ) {
      if (ev.kind === 'enrolled') {
        excludedMissingStartDateCount += 1;
      }
      continue;
    }

    const planId = ev.planId ?? membershipPlanById.get(ev.membershipId) ?? null;
    const isImported = ev.origin === 'historical_imported';

    if (isInWindow(ev.effectiveDate, window.from, window.to)) {
      const branchRow = getBranchRow(ev.branchId, window.timeZone);
      if (ev.kind === 'enrolled') {
        if (isImported) {
          importedMembershipStarts += 1;
          branchRow.importedStartsInPeriod += 1;
          if (planId && planMap.has(planId)) {
            planMap.get(planId)!.importedStartsInPeriod += 1;
          }
        } else {
          newEnrollments += 1;
          branchRow.newEnrollmentsInPeriod += 1;
          if (planId && planMap.has(planId)) {
            planMap.get(planId)!.newEnrollmentsInPeriod += 1;
          }
        }
      } else if (ev.kind === 'renewed') {
        if (isImported) {
          historicalRenewals += 1;
        } else {
          renewals += 1;
          branchRow.renewalsInPeriod += 1;
          if (planId && planMap.has(planId)) {
            planMap.get(planId)!.renewalsInPeriod += 1;
          }
        }
      } else if (ev.kind === 'canceled') {
        cancellations += 1;
      }
    } else if (
      isInWindow(ev.effectiveDate, window.previousFrom, window.previousTo)
    ) {
      if (ev.kind === 'enrolled') {
        if (isImported) {
          previousImportedMembershipStarts += 1;
        } else {
          previousNewEnrollments += 1;
        }
      } else if (ev.kind === 'renewed' && !isImported) {
        previousRenewals += 1;
      }
    }
  }

  if (
    excludedMissingStartDateCount === 0 &&
    membershipsMissingStartDate.size > 0
  ) {
    excludedMissingStartDateCount = membershipsMissingStartDate.size;
  }

  const byPlan = Array.from(planMap.values()).sort((a, b) => {
    if (b.activeCount !== a.activeCount) {
      return b.activeCount - a.activeCount;
    }
    return a.planName.localeCompare(b.planName);
  });

  const byBranch = Array.from(branchMap.values()).sort((a, b) =>
    a.branchName.localeCompare(b.branchName)
  );

  const qualityParts: string[] = [];
  if (excludedMissingStartDateCount > 0) {
    qualityParts.push(
      `${excludedMissingStartDateCount} legacy membership record(s) have no verified join/start date and are excluded from period counts rather than fabricated.`
    );
  }
  if (importedMembershipStarts > 0 || historicalRenewals > 0) {
    qualityParts.push(
      `Imported membership starts (${importedMembershipStarts}) and historical renewals (${historicalRenewals}) are reported separately from verified operational enrollments and renewals.`
    );
  }

  return {
    generatedAt: params.generatedAt,
    period: window.period,
    timeZone: window.timeZone,
    from: window.from,
    to: window.to,
    previousFrom: window.previousFrom,
    previousTo: window.previousTo,
    branchId: params.branchId,
    activity: {
      newEnrollments,
      renewals,
      importedMembershipStarts,
      historicalRenewals,
      cancellations,
      previousNewEnrollments,
      previousRenewals,
      previousImportedMembershipStarts,
      newEnrollmentsDeltaPercent: computeDeltaPercent(
        newEnrollments,
        previousNewEnrollments
      ),
      renewalsDeltaPercent: computeDeltaPercent(renewals, previousRenewals),
    },
    snapshot,
    byPlan,
    byBranch,
    dataQuality: {
      excludedMissingStartDateCount,
      note:
        qualityParts.length > 0
          ? qualityParts.join(' ')
          : 'All membership records in scope have verified operational start dates.',
    },
  };
}
