import type { ReportPeriod } from '../../business/billing/billing-reporting.types';

export type GymMembershipSnapshotMetrics = {
  totalCount: number;
  activeCount: number;
  scheduledCount: number;
  expiredCount: number;
  archivedCount: number;
  canceledCount: number;
  expiringTodayCount: number;
  expiringIn7DaysCount: number;
  expiringIn30DaysCount: number;
};

export type GymMembershipPlanBreakdown = {
  planId: string;
  planName: string;
  branchId: string | null;
  branchName: string | null;
  currency: string;
  durationMonths: number;
  activeCount: number;
  expiringIn7DaysCount: number;
  expiringIn30DaysCount: number;
  expiredCount: number;
  totalCount: number;
  newEnrollmentsInPeriod: number;
  renewalsInPeriod: number;
  importedStartsInPeriod: number;
};

export type GymMembershipBranchBreakdown = {
  branchId: string;
  branchName: string;
  branchCode: string | null;
  timezone: string;
  activeCount: number;
  scheduledCount: number;
  expiredCount: number;
  archivedCount: number;
  canceledCount: number;
  expiringTodayCount: number;
  expiringIn7DaysCount: number;
  expiringIn30DaysCount: number;
  totalCount: number;
  newEnrollmentsInPeriod: number;
  renewalsInPeriod: number;
  importedStartsInPeriod: number;
};

export type GymMembershipAnalyticsResponse = {
  generatedAt: string;
  period: ReportPeriod;
  timeZone: string;
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  branchId: string | null;
  activity: {
    newEnrollments: number;
    renewals: number;
    importedMembershipStarts: number;
    historicalRenewals: number;
    cancellations: number;
    previousNewEnrollments: number;
    previousRenewals: number;
    previousImportedMembershipStarts: number;
    newEnrollmentsDeltaPercent: number | null;
    renewalsDeltaPercent: number | null;
  };
  snapshot: GymMembershipSnapshotMetrics;
  byPlan: GymMembershipPlanBreakdown[];
  byBranch: GymMembershipBranchBreakdown[];
  dataQuality: {
    excludedMissingStartDateCount: number;
    note: string;
  };
};
