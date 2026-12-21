import { z } from 'zod';
import { resourceIdSchema } from '../../common/api-schemas';
import { REPORT_PERIODS } from '../../business/billing/billing-reporting.types';

const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD');

export const gymMembershipAnalyticsQuerySchema = z
  .object({
    period: z.enum(REPORT_PERIODS).default('monthly'),
    from: dateOnlySchema.optional(),
    to: dateOnlySchema.optional(),
    branchId: resourceIdSchema.optional(),
  })
  .strict();

export const gymMembershipSnapshotMetricsSchema = z.object({
  totalCount: z.number().int().min(0),
  activeCount: z.number().int().min(0),
  scheduledCount: z.number().int().min(0),
  expiredCount: z.number().int().min(0),
  archivedCount: z.number().int().min(0),
  canceledCount: z.number().int().min(0),
  expiringTodayCount: z.number().int().min(0),
  expiringIn7DaysCount: z.number().int().min(0),
  expiringIn30DaysCount: z.number().int().min(0),
});

export const gymMembershipPlanBreakdownSchema = z.object({
  planId: z.string(),
  planName: z.string(),
  branchId: z.string().nullable(),
  branchName: z.string().nullable(),
  currency: z.string(),
  durationMonths: z.number().int().min(1),
  activeCount: z.number().int().min(0),
  expiringIn7DaysCount: z.number().int().min(0),
  expiringIn30DaysCount: z.number().int().min(0),
  expiredCount: z.number().int().min(0),
  totalCount: z.number().int().min(0),
  newEnrollmentsInPeriod: z.number().int().min(0),
  renewalsInPeriod: z.number().int().min(0),
  importedStartsInPeriod: z.number().int().min(0),
});

export const gymMembershipBranchBreakdownSchema = z.object({
  branchId: z.string(),
  branchName: z.string(),
  branchCode: z.string().nullable(),
  timezone: z.string(),
  activeCount: z.number().int().min(0),
  scheduledCount: z.number().int().min(0),
  expiredCount: z.number().int().min(0),
  archivedCount: z.number().int().min(0),
  canceledCount: z.number().int().min(0),
  expiringTodayCount: z.number().int().min(0),
  expiringIn7DaysCount: z.number().int().min(0),
  expiringIn30DaysCount: z.number().int().min(0),
  totalCount: z.number().int().min(0),
  newEnrollmentsInPeriod: z.number().int().min(0),
  renewalsInPeriod: z.number().int().min(0),
  importedStartsInPeriod: z.number().int().min(0),
});

export const gymMembershipAnalyticsResponseSchema = z.object({
  generatedAt: z.string().datetime(),
  period: z.enum(REPORT_PERIODS),
  timeZone: z.string(),
  from: dateOnlySchema,
  to: dateOnlySchema,
  previousFrom: dateOnlySchema,
  previousTo: dateOnlySchema,
  branchId: z.string().nullable(),
  activity: z.object({
    newEnrollments: z.number().int().min(0),
    renewals: z.number().int().min(0),
    importedMembershipStarts: z.number().int().min(0),
    historicalRenewals: z.number().int().min(0),
    cancellations: z.number().int().min(0),
    previousNewEnrollments: z.number().int().min(0),
    previousRenewals: z.number().int().min(0),
    previousImportedMembershipStarts: z.number().int().min(0),
    newEnrollmentsDeltaPercent: z.number().nullable(),
    renewalsDeltaPercent: z.number().nullable(),
  }),
  snapshot: gymMembershipSnapshotMetricsSchema,
  byPlan: z.array(gymMembershipPlanBreakdownSchema),
  byBranch: z.array(gymMembershipBranchBreakdownSchema),
  dataQuality: z.object({
    excludedMissingStartDateCount: z.number().int().min(0),
    note: z.string(),
  }),
});
