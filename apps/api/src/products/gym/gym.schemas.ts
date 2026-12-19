import { z } from 'zod';
import { tenantLocalizationDefaultsSchema } from '../../business/branches/branches.schemas';

export const gymReceiptSettingsSchema = z.object({
  prefix: z.string(),
  footerNote: z.string().nullable(),
});

export const gymSettingsRecordSchema = z.object({
  settingId: z.literal('default'),
  tenantId: z.string(),
  receipt: gymReceiptSettingsSchema,
  updatedByUid: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const gymSettingsResponseSchema = z.object({
  settings: gymSettingsRecordSchema,
  tenantDefaults: tenantLocalizationDefaultsSchema,
  subscriptionWarning: z.boolean(),
});

export const patchGymSettingsBodySchema = z
  .object({
    receipt: z
      .object({
        prefix: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z0-9]{2,8}$/)
          .optional(),
        footerNote: z.string().trim().min(1).max(240).nullable().optional(),
      })
      .strict(),
  })
  .strict();
