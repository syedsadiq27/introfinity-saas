import { z } from 'zod';
import { EXPORT_FORMATS } from './export.types';

export const exportFinancialControlTotalSchema = z.object({
  currency: z.string(),
  metric: z.string(),
  recordCount: z.number().int().nonnegative(),
  totalMinor: z.number().int(),
});

const ymdDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be a valid YYYY-MM-DD date');

export const exportDatasetDescriptorSchema = z.object({
  key: z.string(),
  label: z.string(),
  description: z.string(),
  productKey: z.string().nullable(),
  tableNames: z.array(z.string()),
});

export const listExportDatasetsResponseSchema = z.object({
  tenantId: z.string(),
  enabledProducts: z.array(z.string()),
  datasets: z.array(exportDatasetDescriptorSchema),
});

export const previewPlatformExportRequestSchema = z
  .object({
    datasets: z.array(z.string().min(1).max(80)).min(1).max(20),
    branchId: z.string().min(1).max(128).nullable().optional(),
    dateFrom: ymdDateSchema.nullable().optional(),
    dateTo: ymdDateSchema.nullable().optional(),
  })
  .refine(
    (data) => !data.dateFrom || !data.dateTo || data.dateFrom <= data.dateTo,
    {
      message: 'dateFrom must be on or before dateTo.',
      path: ['dateTo'],
    }
  );

export const previewPlatformExportResponseSchema = z.object({
  tenantId: z.string(),
  branchId: z.string().nullable(),
  dateFrom: z.string().nullable(),
  dateTo: z.string().nullable(),
  datasets: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      recordCount: z.number().int().nonnegative(),
      tableNames: z.array(z.string()),
      financialControlTotals: z.array(exportFinancialControlTotalSchema),
    })
  ),
  totalRecords: z.number().int().nonnegative(),
  financialControlTotals: z.array(exportFinancialControlTotalSchema),
});

export const createPlatformExportRequestSchema = z
  .object({
    datasets: z.array(z.string().min(1).max(80)).min(1).max(20),
    format: z.enum(EXPORT_FORMATS),
    tableName: z.string().min(1).max(80).nullable().optional(),
    branchId: z.string().min(1).max(128).nullable().optional(),
    dateFrom: ymdDateSchema.nullable().optional(),
    dateTo: ymdDateSchema.nullable().optional(),
    reason: z
      .string()
      .trim()
      .min(
        5,
        'An offline request reference or reason (min 5 chars) is required'
      )
      .max(500),
  })
  .refine(
    (data) => !data.dateFrom || !data.dateTo || data.dateFrom <= data.dateTo,
    {
      message: 'dateFrom must be on or before dateTo.',
      path: ['dateTo'],
    }
  );

export const createPlatformExportResponseSchema = z.object({
  exportId: z.string(),
  tenantId: z.string(),
  format: z.enum(EXPORT_FORMATS),
  fileName: z.string(),
  contentType: z.string(),
  byteLength: z.number().int().nonnegative(),
  fileFingerprint: z.string(),
  datasets: z.array(z.string()),
  branchId: z.string().nullable(),
  dateFrom: z.string().nullable(),
  dateTo: z.string().nullable(),
  reason: z.string(),
  totalRecords: z.number().int().nonnegative(),
  financialControlTotals: z.array(exportFinancialControlTotalSchema),
  createdAt: z.string(),
  expiresAt: z.string(),
  downloadPath: z.string(),
});
