import type { components } from '@saas/api-client';
import { IMPORT_BATCH_SIZE } from './spreadsheet';

type ValidateImportResponse = components['schemas']['ValidateImportResponse'];
type ExecuteImportResponse = components['schemas']['ExecuteImportResponse'];
type ImportFinancialControlTotal =
  ValidateImportResponse['job']['financialControlTotals'][number];

export type BatchedValidationResult = {
  batches: ValidateImportResponse[];
  batchCount: number;
  batchJobIds: string[];
  headers: string[];
  fileFingerprints: string[];
  summary: ValidateImportResponse['job']['summary'];
  financialControlTotals: ImportFinancialControlTotal[];
  columnErrors: ValidateImportResponse['columnErrors'];
  rows: ValidateImportResponse['rows'];
};

export type BatchedExecutionResult = {
  batches: ExecuteImportResponse[];
  batchCount: number;
  batchJobIds: string[];
  headers: string[];
  status: 'completed' | 'completed_with_errors' | 'failed';
  summary: ExecuteImportResponse['job']['summary'];
  rows: ExecuteImportResponse['rows'];
};

export function chunkImportRows<T>(
  rows: readonly T[],
  batchSize = IMPORT_BATCH_SIZE
): T[][] {
  if (rows.length === 0) {
    return [];
  }
  const safeBatchSize = Math.max(1, Math.floor(batchSize));
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += safeBatchSize) {
    chunks.push(rows.slice(i, i + safeBatchSize));
  }
  return chunks;
}

export function buildBatchIdempotencyKey(
  baseKey: string,
  batchIndex: number
): string {
  return `${baseKey}-b${batchIndex + 1}`;
}

export function mergeValidationBatches(
  batches: readonly ValidateImportResponse[]
): BatchedValidationResult {
  const summary: ValidateImportResponse['job']['summary'] = {
    totalRecords: 0,
    readyCount: 0,
    importedCount: 0,
    alreadyImportedCount: 0,
    failedCount: 0,
    warningCount: 0,
  };
  const totalsByCurrency = new Map<string, ImportFinancialControlTotal>();
  const columnErrors: ValidateImportResponse['columnErrors'] = [];
  const seenColumnErrorKeys = new Set<string>();
  const rows: ValidateImportResponse['rows'] = [];

  for (const batch of batches) {
    summary.totalRecords += batch.job.summary.totalRecords;
    summary.readyCount += batch.job.summary.readyCount;
    summary.importedCount += batch.job.summary.importedCount;
    summary.alreadyImportedCount += batch.job.summary.alreadyImportedCount;
    summary.failedCount += batch.job.summary.failedCount;
    summary.warningCount += batch.job.summary.warningCount;

    for (const total of batch.job.financialControlTotals) {
      const existing = totalsByCurrency.get(total.currency) ?? {
        currency: total.currency,
        rowCount: 0,
        totalAmountMinor: 0,
        receivableMinor: 0,
        customerCreditMinor: 0,
      };
      existing.rowCount += total.rowCount;
      existing.totalAmountMinor += total.totalAmountMinor;
      existing.receivableMinor += total.receivableMinor;
      existing.customerCreditMinor += total.customerCreditMinor;
      totalsByCurrency.set(total.currency, existing);
    }

    for (const err of batch.columnErrors) {
      const key = `${err.field}:${err.code}:${err.message}`;
      if (!seenColumnErrorKeys.has(key)) {
        seenColumnErrorKeys.add(key);
        columnErrors.push(err);
      }
    }

    rows.push(...batch.rows);
  }

  rows.sort((a, b) => a.sourceLineNumber - b.sourceLineNumber);

  return {
    batches: [...batches],
    batchCount: batches.length,
    batchJobIds: batches.map((b) => b.job.jobId),
    headers: batches[0]?.job.headers ?? [],
    fileFingerprints: batches.map((b) => b.job.fileFingerprint),
    summary,
    financialControlTotals: Array.from(totalsByCurrency.values()).sort((a, b) =>
      a.currency.localeCompare(b.currency)
    ),
    columnErrors,
    rows,
  };
}

export function mergeExecutionBatches(
  batches: readonly ExecuteImportResponse[]
): BatchedExecutionResult {
  const summary: ExecuteImportResponse['job']['summary'] = {
    totalRecords: 0,
    readyCount: 0,
    importedCount: 0,
    alreadyImportedCount: 0,
    failedCount: 0,
    warningCount: 0,
  };
  const rows: ExecuteImportResponse['rows'] = [];

  for (const batch of batches) {
    summary.totalRecords += batch.job.summary.totalRecords;
    summary.readyCount += batch.job.summary.readyCount;
    summary.importedCount += batch.job.summary.importedCount;
    summary.alreadyImportedCount += batch.job.summary.alreadyImportedCount;
    summary.failedCount += batch.job.summary.failedCount;
    summary.warningCount += batch.job.summary.warningCount;
    rows.push(...batch.rows);
  }

  rows.sort((a, b) => a.sourceLineNumber - b.sourceLineNumber);

  let status: BatchedExecutionResult['status'] = 'completed';
  if (summary.failedCount > 0) {
    status =
      summary.importedCount > 0 || summary.alreadyImportedCount > 0
        ? 'completed_with_errors'
        : 'failed';
  }

  return {
    batches: [...batches],
    batchCount: batches.length,
    batchJobIds: batches.map((b) => b.job.jobId),
    headers: batches[0]?.job.headers ?? [],
    status,
    summary,
    rows,
  };
}
