import { z } from 'zod';
import { tenantLocalizationDefaultsSchema } from '../../business/branches/branches.schemas';
import { e164PhoneInputSchema } from '../../business/customers/customers.schemas';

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

export const gymCustomerProfileRecordSchema = z.object({
  customerId: z.string(),
  tenantId: z.string(),
  branchId: z.string(),
  memberCode: z.string().nullable(),
  emergencyContactName: z.string().nullable(),
  emergencyContactPhone: z.string().nullable(),
  healthNotes: z.string().nullable(),
  fitnessGoal: z.string().nullable(),
  updatedByUid: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const gymCustomerProfileResponseSchema = z.object({
  profile: gymCustomerProfileRecordSchema,
  subscriptionWarning: z.boolean(),
});

export const patchGymCustomerProfileBodySchema = z
  .object({
    memberCode: z
      .string()
      .trim()
      .toUpperCase()
      .min(2)
      .max(32)
      .regex(/^[A-Z0-9_-]+$/)
      .nullable()
      .optional(),
    emergencyContactName: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .nullable()
      .optional(),
    emergencyContactPhone: e164PhoneInputSchema.nullable().optional(),
    healthNotes: z.string().trim().min(1).max(500).nullable().optional(),
    fitnessGoal: z.string().trim().min(1).max(160).nullable().optional(),
  })
  .strict();
