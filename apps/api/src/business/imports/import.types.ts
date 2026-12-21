export const CORE_IMPORT_TYPES = [
  'branches',
  'customers',
  'historical_payments',
  'opening_balances',
] as const;

export type CoreImportType = (typeof CORE_IMPORT_TYPES)[number];

export const IMPORT_DATE_FORMATS = [
  'YYYY-MM-DD',
  'DD/MM/YYYY',
  'MM/DD/YYYY',
] as const;

export type ImportDateFormat = (typeof IMPORT_DATE_FORMATS)[number];

export const IMPORT_JOB_STATUSES = [
  'validated',
  'processing',
  'completed',
] as const;

export type ImportJobStatus = (typeof IMPORT_JOB_STATUSES)[number];

export const IMPORT_ROW_PREVIEW_STATUSES = [
  'ready',
  'already_imported',
  'failed',
] as const;

export type ImportRowPreviewStatus =
  (typeof IMPORT_ROW_PREVIEW_STATUSES)[number];

export const IMPORT_ROW_OUTCOMES = [
  'imported',
  'already_imported',
  'failed',
] as const;

export type ImportRowOutcome = (typeof IMPORT_ROW_OUTCOMES)[number];

export const SYSTEM_ERROR_METADATA_COLUMNS = [
  '__import_line',
  '__import_error_field',
  '__import_error_code',
  '__import_error_reason',
] as const;

export const MAX_IMPORT_ROWS = 500;
export const MAX_IMPORT_COLUMNS = 50;
export const MAX_IMPORT_CELL_LENGTH = 2000;

export type ImportFieldError = {
  field: string;
  code: string;
  message: string;
};

export type ImportSubmittedRow = {
  sourceLineNumber: number;
  values: Record<string, string>;
};

export type ImportOptions = {
  dateFormat: ImportDateFormat;
  defaultCountryCode?: string | null;
  defaultBranchName?: string | null;
  sourceSystem?: string | null;
};

export type ImportColumnMapping = {
  headers: string[];
  mapping: Record<string, string>;
  excludedColumns: string[];
};

export type ImportFinancialControlTotal = {
  currency: string;
  rowCount: number;
  totalAmountMinor: number;
  receivableMinor: number;
  customerCreditMinor: number;
};

export type ImportRowPreview = {
  sourceLineNumber: number;
  originalValues: Record<string, string>;
  status: ImportRowPreviewStatus;
  rowFingerprint: string | null;
  normalized: Record<string, unknown> | null;
  errors: ImportFieldError[];
  warnings: string[];
};

export type ImportRowResult = {
  sourceLineNumber: number;
  originalValues: Record<string, string>;
  outcome: ImportRowOutcome;
  rowFingerprint: string | null;
  createdIds: Record<string, string>;
  errors: ImportFieldError[];
  warnings: string[];
};

export type ImportSummary = {
  totalRecords: number;
  readyCount: number;
  importedCount: number;
  alreadyImportedCount: number;
  failedCount: number;
  warningCount: number;
};

export type ImportJobRecord = {
  jobId: string;
  tenantId: string;
  importType: string;
  fileName: string;
  fileFingerprint: string;
  headers: string[];
  status: ImportJobStatus;
  options: ImportOptions;
  summary: ImportSummary;
  financialControlTotals: ImportFinancialControlTotal[];
  reason: string | null;
  createdByUid: string;
  executedByUid: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
};

export type DataMovementActivityRecord = {
  eventId: string;
  tenantId: string;
  action: 'import' | 'export';
  actorUid: string;
  actorEmail: string | null;
  datasets: string[];
  format: string | null;
  scope: {
    branchId: string | null;
    dateFrom: string | null;
    dateTo: string | null;
  };
  reason: string;
  fileName: string;
  fileFingerprint: string;
  recordCounts: {
    total: number;
    imported: number;
    alreadyImported: number;
    failed: number;
    exported: number;
  };
  financialControlTotals: ImportFinancialControlTotal[];
  outcome: 'completed' | 'completed_with_errors' | 'failed';
  referenceId: string;
  createdAt: string;
};

export type PlatformTenantBranchOption = {
  branchId: string;
  name: string;
  code: string;
  currency: string;
  status: 'active' | 'archived';
};

export type HistoricalReceiptResolutionStatus =
  'linked' | 'unresolved_orphan_customer' | 'unresolved_quarantined_customer';

export type NormalizedPhotoCrop = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type NormalizedBranchRow = {
  name: string;
  code: string;
  location: string | null;
  managerName: string | null;
  phone: string | null;
  timezone: string;
  currency: string;
  locale: string;
  externalId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type NormalizedCustomerRow = {
  branchName: string;
  branchId: string;
  fullName: string;
  phone: string;
  email: string | null;
  dateJoined: string | null;
  notes: string | null;
  status: 'active' | 'archived';
  externalId: string | null;
  photoCrop: NormalizedPhotoCrop | null;
  legacyHasImage: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  archivedAt: string | null;
};

export type NormalizedHistoricalPaymentRow = {
  branchName: string;
  branchId: string;
  currency: string;
  customerPhone: string | null;
  customerEmail: string | null;
  customerExternalId: string | null;
  customerId: string | null;
  resolutionStatus: HistoricalReceiptResolutionStatus;
  externalId: string | null;
  externalReference: string;
  amountMinor: number;
  amountPaidMinor: number;
  method: 'cash' | 'upi' | 'card' | 'bank_transfer' | 'other';
  paidDate: string;
  paidAt: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  planId: string | null;
  planExternalId: string | null;
  planName: string | null;
  durationMonths: number | null;
  notes: string | null;
  createdAt: string | null;
};

export type NormalizedOpeningBalanceRow = {
  branchName: string;
  branchId: string;
  currency: string;
  customerPhone: string | null;
  customerEmail: string | null;
  customerExternalId: string | null;
  customerId: string;
  balanceType: 'receivable' | 'customer_credit';
  amountMinor: number;
  asOfDate: string;
  reference: string;
  notes: string | null;
};
