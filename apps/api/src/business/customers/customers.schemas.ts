import { z } from 'zod';
import {
  cursorPaginationQueryShape,
  pageMetadataSchema,
  resourceIdSchema,
} from '../../common/api-schemas';
import {
  isValidCalendarDateOnly,
  isValidE164Phone,
  isValidPhotoCrop,
} from './customer-policy';
import { CUSTOMER_STATUSES } from './customers.types';

export const e164PhoneInputSchema = z
  .string()
  .trim()
  .min(8)
  .max(32)
  .refine(
    isValidE164Phone,
    'Must be a valid international E.164 phone number (+...)'
  );

export const dateOnlySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be a YYYY-MM-DD calendar date')
  .refine(isValidCalendarDateOnly, 'Must be a valid calendar date');

export const photoCropSchema = z
  .object({
    x: z.number().min(0).max(100),
    y: z.number().min(0).max(100),
    width: z.number().min(1).max(100),
    height: z.number().min(1).max(100),
  })
  .strict()
  .refine(
    isValidPhotoCrop,
    'Photo crop must stay within 0..100 percentage bounds'
  );

export const customerCommunicationPreferencesSchema = z.object({
  whatsappOptIn: z.boolean(),
  whatsappOptOutAt: z.string().nullable(),
  emailOptIn: z.boolean(),
  updatedAt: z.string().nullable(),
});

export const customerCommunicationPreferencesPatchSchema = z
  .object({
    whatsappOptIn: z.boolean().optional(),
    emailOptIn: z.boolean().optional(),
  })
  .strict();

export const customerRecordSchema = z.object({
  customerId: z.string(),
  tenantId: z.string(),
  branchId: z.string(),
  fullName: z.string(),
  phone: z.string(),
  email: z.string().nullable(),
  photoAssetPath: z.string().nullable(),
  photoCrop: photoCropSchema.nullable(),
  dateJoined: z.string(),
  status: z.enum(CUSTOMER_STATUSES),
  communicationPreferences: customerCommunicationPreferencesSchema,
  archivedAt: z.string().nullable(),
  archivedByUid: z.string().nullable(),
  linkedUid: z.string().nullable(),
  linkedAt: z.string().nullable(),
  openReceivableMinor: z.number().int().min(0).nullable().optional(),
  openReceivableCurrency: z.string().nullable().optional(),
  createdByUid: z.string(),
  updatedByUid: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const listCustomersQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  status: z.enum(CUSTOMER_STATUSES).optional(),
  phone: e164PhoneInputSchema.optional(),
  q: z.string().trim().min(1).max(120).optional(),
  includeBalances: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  ...cursorPaginationQueryShape,
});

export const customersSummaryQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
});

export const customersSummaryResponseSchema = z.object({
  summary: z.object({
    activeCount: z.number().int().min(0),
    archivedCount: z.number().int().min(0),
    linkedCount: z.number().int().min(0),
    totalCount: z.number().int().min(0),
  }),
  subscriptionWarning: z.boolean(),
});

export const listCustomersResponseSchema = z.object({
  data: z.array(customerRecordSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});

export const createCustomerBodySchema = z
  .object({
    branchId: resourceIdSchema,
    fullName: z.string().trim().min(2).max(120),
    phone: e164PhoneInputSchema,
    email: z.string().trim().email().max(254).nullable().optional(),
    dateJoined: dateOnlySchema.optional(),
    communicationPreferences:
      customerCommunicationPreferencesPatchSchema.optional(),
  })
  .strict();

export const updateCustomerBodySchema = z
  .object({
    branchId: resourceIdSchema.optional(),
    fullName: z.string().trim().min(2).max(120).optional(),
    phone: e164PhoneInputSchema.optional(),
    email: z.string().trim().email().max(254).nullable().optional(),
    dateJoined: dateOnlySchema.optional(),
    photoCrop: photoCropSchema.nullable().optional(),
    communicationPreferences:
      customerCommunicationPreferencesPatchSchema.optional(),
  })
  .strict();

export const customerResponseSchema = z.object({
  customer: customerRecordSchema,
  tenantName: z.string().nullable().optional(),
  branch: z
    .object({
      branchId: z.string(),
      name: z.string(),
      location: z.string(),
      phone: z.string().nullable(),
    })
    .nullable()
    .optional(),
  subscriptionWarning: z.boolean(),
});

export const createCustomerLinkInvitationBodySchema = z
  .object({
    recipientEmail: z.string().trim().email().max(254),
    expiresInHours: z.number().int().min(1).max(168).optional(),
  })
  .strict();

export const customerLinkInvitationSummarySchema = z.object({
  invitationId: z.string(),
  tenantId: z.string(),
  customerId: z.string(),
  recipientEmail: z.string(),
  status: z.enum(['pending', 'accepted', 'revoked', 'expired']),
  expiresAt: z.string(),
  createdAt: z.string(),
});

export const customerLinkInvitationResponseSchema = z.object({
  invitation: customerLinkInvitationSummarySchema,
  subscriptionWarning: z.boolean(),
});

export const acceptCustomerLinkBodySchema = z
  .object({
    token: z.string().trim().min(16).max(256),
  })
  .strict();

export const acceptCustomerLinkResponseSchema = z.object({
  tenantId: z.string(),
  customer: customerRecordSchema,
});
