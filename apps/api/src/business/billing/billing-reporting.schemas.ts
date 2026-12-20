import { z } from 'zod';
import { resourceIdSchema } from '../../common/api-schemas';
import { COLLECTION_SOURCES, REPORT_PERIODS } from './billing-reporting.types';
import { PAYMENT_METHODS } from './billing.types';

const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD');

const booleanQuerySchema = z.preprocess((value) => {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') {
      return true;
    }
    if (normalized === 'false' || normalized === '0') {
      return false;
    }
  }
  return value;
}, z.boolean());

export const financialReportQuerySchema = z
  .object({
    period: z.enum(REPORT_PERIODS).default('monthly'),
    from: dateOnlySchema.optional(),
    to: dateOnlySchema.optional(),
    branchId: resourceIdSchema.optional(),
    includeHistorical: booleanQuerySchema.default(true),
  })
  .strict();

export const pdfDocumentQuerySchema = z
  .object({
    download: booleanQuerySchema.default(false),
  })
  .strict();

export const financialPeriodSnapshotSchema = z.object({
  invoicedMinor: z.number().int(),
  taxableInvoicedMinor: z.number().int(),
  discountsMinor: z.number().int(),
  taxesMinor: z.number().int(),
  creditNotesMinor: z.number().int(),
  creditNotesNetMinor: z.number().int(),
  netBilledRevenueMinor: z.number().int(),
  recognizedEarnedRevenueMinor: z.number().int(),
  operationalCollectionsMinor: z.number().int(),
  historicalCollectionsMinor: z.number().int(),
  grossCollectionsMinor: z.number().int(),
  refundsMinor: z.number().int(),
  netCollectionsMinor: z.number().int(),
  invoiceCount: z.number().int().min(0),
  operationalPaymentCount: z.number().int().min(0),
  historicalReceiptCount: z.number().int().min(0),
  refundCount: z.number().int().min(0),
});

export const financialPeriodDeltasSchema = z.object({
  netCollectionsDeltaMinor: z.number().int(),
  netCollectionsDeltaPercent: z.number().nullable(),
  grossCollectionsDeltaMinor: z.number().int(),
  grossCollectionsDeltaPercent: z.number().nullable(),
  invoicedDeltaMinor: z.number().int(),
  invoicedDeltaPercent: z.number().nullable(),
  recognizedEarnedRevenueDeltaMinor: z.number().int(),
  recognizedEarnedRevenueDeltaPercent: z.number().nullable(),
});

export const financialCurrencySummarySchema = z.object({
  currency: z.string(),
  current: financialPeriodSnapshotSchema,
  previous: financialPeriodSnapshotSchema,
  deltas: financialPeriodDeltasSchema,
  outstandingDuesMinor: z.number().int().min(0),
  openInvoiceCount: z.number().int().min(0),
  collectionSources: z.array(
    z.object({
      source: z.enum(COLLECTION_SOURCES),
      amountMinor: z.number().int().min(0),
      count: z.number().int().min(0),
    })
  ),
});

export const financialPaymentMethodBreakdownSchema = z.object({
  currency: z.string(),
  method: z.enum(PAYMENT_METHODS),
  operationalMinor: z.number().int().min(0),
  operationalCount: z.number().int().min(0),
  historicalMinor: z.number().int().min(0),
  historicalCount: z.number().int().min(0),
  totalMinor: z.number().int().min(0),
  totalCount: z.number().int().min(0),
});

export const financialBranchComparisonSchema = z.object({
  branchId: z.string(),
  branchName: z.string(),
  branchCode: z.string().nullable(),
  currency: z.string(),
  timezone: z.string(),
  invoicedMinor: z.number().int(),
  discountsMinor: z.number().int(),
  taxesMinor: z.number().int(),
  recognizedEarnedRevenueMinor: z.number().int(),
  operationalCollectionsMinor: z.number().int(),
  historicalCollectionsMinor: z.number().int(),
  grossCollectionsMinor: z.number().int(),
  refundsMinor: z.number().int(),
  netCollectionsMinor: z.number().int(),
  previousNetCollectionsMinor: z.number().int(),
  netCollectionsDeltaPercent: z.number().nullable(),
  outstandingDuesMinor: z.number().int().min(0),
  openInvoiceCount: z.number().int().min(0),
});

export const financialTrendPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  currency: z.string(),
  operationalCollectionsMinor: z.number().int(),
  historicalCollectionsMinor: z.number().int(),
  grossCollectionsMinor: z.number().int(),
  refundsMinor: z.number().int(),
  netCollectionsMinor: z.number().int(),
  invoicedMinor: z.number().int(),
});

export const financialReportResponseSchema = z.object({
  generatedAt: z.string().datetime(),
  period: z.enum(REPORT_PERIODS),
  timeZone: z.string(),
  from: dateOnlySchema,
  to: dateOnlySchema,
  previousFrom: dateOnlySchema,
  previousTo: dateOnlySchema,
  branchId: z.string().nullable(),
  includeHistorical: z.boolean(),
  bucketGranularity: z.enum(['day', 'month']),
  currencies: z.array(z.string()),
  byCurrency: z.array(financialCurrencySummarySchema),
  paymentMethods: z.array(financialPaymentMethodBreakdownSchema),
  byBranch: z.array(financialBranchComparisonSchema),
  trend: z.array(financialTrendPointSchema),
  notes: z.object({
    collectionsVsEarnedRevenue: z.string(),
    historicalReceiptsSource: z.string(),
  }),
});
