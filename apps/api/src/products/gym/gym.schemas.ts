import { z } from 'zod';
import { tenantLocalizationDefaultsSchema } from '../../business/branches/branches.schemas';
import { isValidCalendarDateOnly } from '../../business/customers/customer-policy';
import { e164PhoneInputSchema } from '../../business/customers/customers.schemas';
import {
  cursorPaginationQueryShape,
  pageMetadataSchema,
  resourceIdSchema,
} from '../../common/api-schemas';
import {
  EFFECTIVE_MEMBERSHIP_STATUSES,
  GYM_PLAN_STATUSES,
  MEMBERSHIP_EVENT_KINDS,
  MEMBERSHIP_RENEWAL_MODES,
  STORED_MEMBERSHIP_STATUSES,
} from './gym.types';

const calendarDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format')
  .refine(isValidCalendarDateOnly, 'Date must be a valid calendar date');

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

export const gymPlanRecordSchema = z.object({
  planId: z.string(),
  tenantId: z.string(),
  branchId: z.string().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  category: z.string().nullable(),
  durationMonths: z.number().int().min(1).max(120),
  priceMinor: z.number().int().min(0),
  currency: z.string(),
  features: z.array(z.string()),
  status: z.enum(GYM_PLAN_STATUSES),
  archivedAt: z.string().nullable(),
  archivedByUid: z.string().nullable(),
  createdByUid: z.string(),
  updatedByUid: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const listGymPlansQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  status: z.enum(GYM_PLAN_STATUSES).optional(),
  ...cursorPaginationQueryShape,
});

export const listGymPlansResponseSchema = z.object({
  data: z.array(gymPlanRecordSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});

export const gymPlanResponseSchema = z.object({
  plan: gymPlanRecordSchema,
  subscriptionWarning: z.boolean(),
});

const planFeatureSchema = z.string().trim().min(1).max(120);

export const createGymPlanBodySchema = z
  .object({
    branchId: resourceIdSchema.nullable().optional(),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().min(1).max(500).nullable().optional(),
    category: z.string().trim().min(1).max(80).nullable().optional(),
    durationMonths: z.number().int().min(1).max(120),
    priceMinor: z.number().int().min(0).max(1_000_000_000),
    features: z.array(planFeatureSchema).max(25).optional(),
  })
  .strict();

export const updateGymPlanBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().min(1).max(500).nullable().optional(),
    category: z.string().trim().min(1).max(80).nullable().optional(),
    durationMonths: z.number().int().min(1).max(120).optional(),
    priceMinor: z.number().int().min(0).max(1_000_000_000).optional(),
    features: z.array(planFeatureSchema).max(25).optional(),
  })
  .strict();

export const gymMembershipPlanSnapshotSchema = z.object({
  planId: z.string(),
  name: z.string(),
  category: z.string().nullable(),
  durationMonths: z.number().int().min(1).max(120),
  priceMinor: z.number().int().min(0),
  currency: z.string(),
  features: z.array(z.string()),
  capturedAt: z.string(),
});

export const gymMembershipRecordSchema = z.object({
  membershipId: z.string(),
  tenantId: z.string(),
  customerId: z.string(),
  branchId: z.string(),
  branchTimeZone: z.string(),
  planId: z.string(),
  planSnapshot: gymMembershipPlanSnapshotSchema,
  status: z.enum(STORED_MEMBERSHIP_STATUSES),
  effectiveStatus: z.enum(EFFECTIVE_MEMBERSHIP_STATUSES),
  startDate: z.string(),
  endDate: z.string(),
  daysRemaining: z.number().int().min(0),
  renewalCount: z.number().int().min(0),
  canceledAt: z.string().nullable(),
  canceledByUid: z.string().nullable(),
  cancelReason: z.string().nullable(),
  createdByUid: z.string(),
  updatedByUid: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const listGymMembershipsQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  customerId: resourceIdSchema.optional(),
  status: z.enum(STORED_MEMBERSHIP_STATUSES).optional(),
  ...cursorPaginationQueryShape,
});

export const listGymMembershipsResponseSchema = z.object({
  data: z.array(gymMembershipRecordSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});

export const gymMembershipResponseSchema = z.object({
  membership: gymMembershipRecordSchema,
  subscriptionWarning: z.boolean(),
});

export const enrollGymMembershipBodySchema = z
  .object({
    customerId: resourceIdSchema,
    planId: resourceIdSchema,
    startDate: calendarDateSchema.optional(),
  })
  .strict();

export const renewGymMembershipBodySchema = z
  .object({
    planId: resourceIdSchema.optional(),
    mode: z.enum(MEMBERSHIP_RENEWAL_MODES).optional(),
    reason: z.string().trim().min(1).max(300).optional(),
    expectedRenewalCount: z.number().int().min(0).optional(),
  })
  .strict();

export const cancelGymMembershipBodySchema = z
  .object({
    reason: z.string().trim().min(1).max(300).nullable().optional(),
  })
  .strict();

export const gymMembershipHistoryEventSchema = z.object({
  eventId: z.string(),
  membershipId: z.string(),
  tenantId: z.string(),
  customerId: z.string(),
  branchId: z.string(),
  sequence: z.number().int().min(1),
  kind: z.enum(MEMBERSHIP_EVENT_KINDS),
  planSnapshot: gymMembershipPlanSnapshotSchema.nullable(),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  previousEndDate: z.string().nullable(),
  reason: z.string().nullable(),
  actorUid: z.string(),
  createdAt: z.string(),
});

export const listGymMembershipHistoryQuerySchema = z.object({
  ...cursorPaginationQueryShape,
});

export const listGymMembershipHistoryResponseSchema = z.object({
  data: z.array(gymMembershipHistoryEventSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});
