import { z } from 'zod';
import {
  cursorPaginationQueryShape,
  pageMetadataSchema,
} from '../../common/api-schemas';
import {
  bcp47LocaleSchema,
  countryCallingCodeSchema,
  ianaTimezoneSchema,
  isoCurrencySchema,
} from '../../foundation/tenants/tenant.schemas';
import { BRANCH_STATUSES } from './branches.types';

const branchCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(32)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const optionalPhoneSchema = z
  .string()
  .trim()
  .min(4)
  .max(32)
  .regex(/^[+0-9()\-\s]+$/);

export const branchRecordSchema = z.object({
  branchId: z.string(),
  tenantId: z.string(),
  name: z.string(),
  code: z.string().nullable(),
  location: z.string(),
  managerName: z.string().nullable(),
  phone: z.string().nullable(),
  timezone: z.string(),
  currency: z.string(),
  locale: z.string(),
  defaultCountryCallingCode: z.string().nullable().optional(),
  logoAssetPath: z.string().nullable(),
  status: z.enum(BRANCH_STATUSES),
  createdByUid: z.string(),
  updatedByUid: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const listBranchesQuerySchema = z.object({
  status: z.enum(BRANCH_STATUSES).optional(),
  ...cursorPaginationQueryShape,
});

export const listBranchesResponseSchema = z.object({
  data: z.array(branchRecordSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});

export const createBranchBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    code: branchCodeSchema.nullable().optional(),
    location: z.string().trim().min(1).max(240),
    managerName: z.string().trim().min(1).max(120).nullable().optional(),
    phone: optionalPhoneSchema.nullable().optional(),
    timezone: ianaTimezoneSchema.optional(),
    currency: isoCurrencySchema.optional(),
    locale: bcp47LocaleSchema.optional(),
    defaultCountryCallingCode: countryCallingCodeSchema.nullable().optional(),
  })
  .strict();

export const updateBranchBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    code: branchCodeSchema.nullable().optional(),
    location: z.string().trim().min(1).max(240).optional(),
    managerName: z.string().trim().min(1).max(120).nullable().optional(),
    phone: optionalPhoneSchema.nullable().optional(),
    timezone: ianaTimezoneSchema.optional(),
    currency: isoCurrencySchema.optional(),
    locale: bcp47LocaleSchema.optional(),
    defaultCountryCallingCode: countryCallingCodeSchema.nullable().optional(),
  })
  .strict();

export const branchResponseSchema = z.object({
  branch: branchRecordSchema,
  subscriptionWarning: z.boolean(),
});

export const tenantLocalizationDefaultsSchema = z.object({
  timezone: z.string(),
  currency: z.string(),
  locale: z.string(),
});
