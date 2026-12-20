import { z } from 'zod';
import {
  CORE_IMPORT_TYPES,
  IMPORT_DATE_FORMATS,
  IMPORT_JOB_STATUSES,
  IMPORT_ROW_OUTCOMES,
  IMPORT_ROW_PREVIEW_STATUSES,
  MAX_IMPORT_CELL_LENGTH,
  MAX_IMPORT_COLUMNS,
  MAX_IMPORT_ROWS,
} from './import.types';

export const importFieldErrorSchema = z.object({
  field: z.string(),
  code: z.string(),
  message: z.string(),
});

export const importSubmittedRowSchema = z.object({
  sourceLineNumber: z.number().int().min(1),
  values: z.record(z.string().max(120), z.string().max(MAX_IMPORT_CELL_LENGTH)),
});

export const importOptionsSchema = z.object({
  dateFormat: z.enum(IMPORT_DATE_FORMATS),
  defaultCountryCode: z.string().trim().max(8).nullable().optional(),
  defaultBranchName: z.string().trim().max(120).nullable().optional(),
});

export const importColumnMappingSchema = z.object({
  headers: z
    .array(z.string().trim().min(1).max(120))
    .min(1)
    .max(MAX_IMPORT_COLUMNS),
  mapping: z.record(z.string(), z.string()),
  excludedColumns: z.array(z.string()).default([]),
});

export const validateCoreImportRequestSchema = z.object({
  importType: z.enum(CORE_IMPORT_TYPES),
  fileName: z.string().trim().min(1).max(200),
  columnMapping: importColumnMappingSchema,
  options: importOptionsSchema,
  rows: z.array(importSubmittedRowSchema).min(1).max(MAX_IMPORT_ROWS),
});

export const importSummarySchema = z.object({
  totalRecords: z.number().int().min(0),
  readyCount: z.number().int().min(0),
  importedCount: z.number().int().min(0),
  alreadyImportedCount: z.number().int().min(0),
  failedCount: z.number().int().min(0),
  warningCount: z.number().int().min(0),
});

export const importRowPreviewSchema = z.object({
  sourceLineNumber: z.number().int().min(1),
  originalValues: z.record(z.string(), z.string()),
  status: z.enum(IMPORT_ROW_PREVIEW_STATUSES),
  rowFingerprint: z.string().nullable(),
  normalized: z.record(z.string(), z.unknown()).nullable(),
  errors: z.array(importFieldErrorSchema),
  warnings: z.array(z.string()),
});

export const importRowResultSchema = z.object({
  sourceLineNumber: z.number().int().min(1),
  originalValues: z.record(z.string(), z.string()),
  outcome: z.enum(IMPORT_ROW_OUTCOMES),
  rowFingerprint: z.string().nullable(),
  createdIds: z.record(z.string(), z.string()),
  errors: z.array(importFieldErrorSchema),
  warnings: z.array(z.string()),
});

export const importJobRecordSchema = z.object({
  jobId: z.string(),
  tenantId: z.string(),
  importType: z.string(),
  fileName: z.string(),
  headers: z.array(z.string()),
  status: z.enum(IMPORT_JOB_STATUSES),
  options: importOptionsSchema,
  summary: importSummarySchema,
  requiresOwnerApproval: z.boolean(),
  approvedByUid: z.string().nullable(),
  approvedAt: z.string().nullable(),
  approvalReason: z.string().nullable(),
  createdByUid: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().nullable(),
});

export const validateImportResponseSchema = z.object({
  job: importJobRecordSchema,
  columnErrors: z.array(importFieldErrorSchema),
  rows: z.array(importRowPreviewSchema),
});

export const executeImportRequestSchema = z.object({
  proceedWithValidRows: z.boolean().default(true),
});

export const executeImportResponseSchema = z.object({
  job: importJobRecordSchema,
  rows: z.array(importRowResultSchema),
});

export const approveOpeningBalanceImportRequestSchema = z.object({
  confirmApproval: z.literal(true),
  approvalReason: z.string().trim().min(5).max(500),
});

export const listImportJobsQuerySchema = z.object({
  importType: z.string().trim().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().trim().max(128).optional(),
});

export const listImportJobsResponseSchema = z.object({
  data: z.array(importJobRecordSchema),
  page: z.object({
    limit: z.number().int(),
    nextCursor: z.string().nullable(),
  }),
});

export const getImportJobResponseSchema = z.object({
  job: importJobRecordSchema,
  rows: z.array(importRowResultSchema),
  previewRows: z.array(importRowPreviewSchema),
});
