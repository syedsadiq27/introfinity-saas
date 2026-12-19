import { z } from 'zod';
import {
  optionalPhoneSchema,
  tenantLocalizationDefaultsSchema,
} from '../branches/branches.schemas';

export const businessSettingsRecordSchema = z.object({
  settingId: z.literal('default'),
  tenantId: z.string(),
  brandTagline: z.string().nullable(),
  supportPhone: z.string().nullable(),
  supportWebsite: z.string().nullable(),
  updatedByUid: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const businessSettingsResponseSchema = z.object({
  settings: businessSettingsRecordSchema,
  tenantDefaults: tenantLocalizationDefaultsSchema,
  subscriptionWarning: z.boolean(),
});

export const patchBusinessSettingsBodySchema = z
  .object({
    brandTagline: z.string().trim().min(1).max(120).nullable().optional(),
    supportPhone: optionalPhoneSchema.nullable().optional(),
    supportWebsite: z
      .string()
      .trim()
      .url()
      .max(200)
      .refine(
        (value) => /^https?:\/\//i.test(value),
        'Website must use http or https'
      )
      .nullable()
      .optional(),
  })
  .strict();
