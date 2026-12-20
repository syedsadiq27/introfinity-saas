import type { PaymentMethod } from './billing.types';

export const REPORT_PERIODS = ['daily', 'weekly', 'monthly', 'custom'] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export const COLLECTION_SOURCES = ['operational', 'historical_legacy'] as const;
export type CollectionSource = (typeof COLLECTION_SOURCES)[number];

export type ResolvedReportWindow = {
  period: ReportPeriod;
  timeZone: string;
  from: string;
  to: string;
  days: number;
  previousFrom: string;
  previousTo: string;
  bucketGranularity: 'day' | 'month';
};

export type FinancialPeriodSnapshot = {
  invoicedMinor: number;
  taxableInvoicedMinor: number;
  discountsMinor: number;
  taxesMinor: number;
  creditNotesMinor: number;
  creditNotesNetMinor: number;
  netBilledRevenueMinor: number;
  recognizedEarnedRevenueMinor: number;
  operationalCollectionsMinor: number;
  historicalCollectionsMinor: number;
  grossCollectionsMinor: number;
  refundsMinor: number;
  netCollectionsMinor: number;
  invoiceCount: number;
  operationalPaymentCount: number;
  historicalReceiptCount: number;
  refundCount: number;
};

export type FinancialPeriodDeltas = {
  netCollectionsDeltaMinor: number;
  netCollectionsDeltaPercent: number | null;
  grossCollectionsDeltaMinor: number;
  grossCollectionsDeltaPercent: number | null;
  invoicedDeltaMinor: number;
  invoicedDeltaPercent: number | null;
  recognizedEarnedRevenueDeltaMinor: number;
  recognizedEarnedRevenueDeltaPercent: number | null;
};

export type FinancialCurrencySummary = {
  currency: string;
  current: FinancialPeriodSnapshot;
  previous: FinancialPeriodSnapshot;
  deltas: FinancialPeriodDeltas;
  outstandingDuesMinor: number;
  openInvoiceCount: number;
  collectionSources: Array<{
    source: CollectionSource;
    amountMinor: number;
    count: number;
  }>;
};

export type FinancialPaymentMethodBreakdown = {
  currency: string;
  method: PaymentMethod;
  operationalMinor: number;
  operationalCount: number;
  historicalMinor: number;
  historicalCount: number;
  totalMinor: number;
  totalCount: number;
};

export type FinancialBranchComparison = {
  branchId: string;
  branchName: string;
  branchCode: string | null;
  currency: string;
  timezone: string;
  invoicedMinor: number;
  discountsMinor: number;
  taxesMinor: number;
  recognizedEarnedRevenueMinor: number;
  operationalCollectionsMinor: number;
  historicalCollectionsMinor: number;
  grossCollectionsMinor: number;
  refundsMinor: number;
  netCollectionsMinor: number;
  previousNetCollectionsMinor: number;
  netCollectionsDeltaPercent: number | null;
  outstandingDuesMinor: number;
  openInvoiceCount: number;
};

export type FinancialTrendPoint = {
  bucket: string;
  label: string;
  currency: string;
  operationalCollectionsMinor: number;
  historicalCollectionsMinor: number;
  grossCollectionsMinor: number;
  refundsMinor: number;
  netCollectionsMinor: number;
  invoicedMinor: number;
};

export type FinancialReportResponse = {
  generatedAt: string;
  period: ReportPeriod;
  timeZone: string;
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  branchId: string | null;
  includeHistorical: boolean;
  bucketGranularity: 'day' | 'month';
  currencies: string[];
  byCurrency: FinancialCurrencySummary[];
  paymentMethods: FinancialPaymentMethodBreakdown[];
  byBranch: FinancialBranchComparison[];
  trend: FinancialTrendPoint[];
  notes: {
    collectionsVsEarnedRevenue: string;
    historicalReceiptsSource: string;
  };
};
