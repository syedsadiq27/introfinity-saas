import { z } from 'zod';
import {
  importColumnMappingSchema,
  importOptionsSchema,
  importSubmittedRowSchema,
} from '../../business/imports/import.schemas';
import { MAX_IMPORT_ROWS } from '../../business/imports/import.types';
import { GYM_IMPORT_TYPES } from './gym-imports-policy';

export const validateGymImportRequestSchema = z.object({
  importType: z.enum(GYM_IMPORT_TYPES),
  fileName: z.string().trim().min(1).max(200),
  columnMapping: importColumnMappingSchema,
  options: importOptionsSchema,
  rows: z.array(importSubmittedRowSchema).min(1).max(MAX_IMPORT_ROWS),
});
