export interface ExportFinancialControlTotal {
  currency: string;
  metric: string;
  recordCount: number;
  totalMinor: number;
}

export const CORE_EXPORT_DATASET_KEYS = [
  'branches_and_settings',
  'customers',
  'invoices_and_allocations',
  'payments_and_historical_receipts',
  'credit_notes_refunds_opening_balances',
  'customer_account_balances',
] as const;

export type CoreExportDatasetKey = (typeof CORE_EXPORT_DATASET_KEYS)[number];

export const EXPORT_FORMATS = ['csv', 'xlsx', 'zip'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export interface ExportDatasetDescriptor {
  key: string;
  label: string;
  description: string;
  productKey: string | null;
  tableNames: string[];
}

export interface ExportDatasetTable {
  tableName: string;
  sheetName: string;
  headers: string[];
  rows: string[][];
}

export interface ExportDatasetExtractResult {
  key: string;
  label: string;
  recordCount: number;
  financialControlTotals: ExportFinancialControlTotal[];
  tables: ExportDatasetTable[];
}

export interface ExportDatasetFilter {
  tenantId: string;
  branchId?: string | null;
  dateFrom?: string | null;
  dateTo?: string | null;
}

export interface ProductExportDatasetProvider {
  readonly productKey: string;
  readonly descriptors: ExportDatasetDescriptor[];
  extractDataset(
    datasetKey: string,
    filter: ExportDatasetFilter
  ): Promise<ExportDatasetExtractResult>;
}

export interface PlatformExportPreviewDataset {
  key: string;
  label: string;
  recordCount: number;
  tableNames: string[];
  financialControlTotals: ExportFinancialControlTotal[];
}

export interface PlatformExportPreviewResult {
  tenantId: string;
  branchId: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  datasets: PlatformExportPreviewDataset[];
  totalRecords: number;
  financialControlTotals: ExportFinancialControlTotal[];
}

export interface PlatformExportArtifactMetadata {
  exportId: string;
  tenantId: string;
  format: ExportFormat;
  fileName: string;
  contentType: string;
  byteLength: number;
  fileFingerprint: string;
  datasets: string[];
  branchId: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  reason: string;
  totalRecords: number;
  financialControlTotals: ExportFinancialControlTotal[];
  createdAt: string;
  expiresAt: string;
  downloadPath: string;
}
