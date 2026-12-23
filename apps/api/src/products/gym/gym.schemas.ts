import { z } from 'zod';
import {
  invoiceRecordSchema,
  paymentRecordSchema,
  taxComponentInputSchema,
  taxComponentSnapshotSchema,
} from '../../business/billing/billing.schemas';
import {
  CATALOG_ITEM_APPLICATIONS,
  CATALOG_ITEM_TYPES,
} from '../../business/catalog/catalog.types';
import {
  PAYMENT_METHODS,
  TAX_MODES,
} from '../../business/billing/billing.types';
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
  MEMBERSHIP_ACTIVATION_BASES,
  MEMBERSHIP_CORRECTION_IMPACT_DECISIONS,
  MEMBERSHIP_EVENT_KINDS,
  MEMBERSHIP_RENEWAL_MODES,
  STANDALONE_ACTIVATION_CLASSIFICATIONS,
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

export const gymReminderSettingsSchema = z.object({
  enabled: z.boolean(),
  offsetsDays: z.array(z.number().int().min(-60).max(60)),
  automatedDispatchEnabled: z.boolean(),
});

export const gymSettingsRecordSchema = z.object({
  settingId: z.literal('default'),
  tenantId: z.string(),
  receipt: gymReceiptSettingsSchema,
  reminders: gymReminderSettingsSchema,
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
      .strict()
      .optional(),
    reminders: z
      .object({
        enabled: z.boolean().optional(),
        offsetsDays: z
          .array(z.number().int().min(-60).max(60))
          .min(1)
          .max(10)
          .optional(),
        automatedDispatchEnabled: z.boolean().optional(),
      })
      .strict()
      .optional(),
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
  customerFullName: z.string().nullable().optional(),
  customerPhone: z.string().nullable().optional(),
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

export const MEMBERSHIP_EXPIRY_WINDOWS = [
  'today',
  'tomorrow',
  '7d',
  '30d',
  'this_month',
] as const;

export const listGymMembershipsQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  customerId: resourceIdSchema.optional(),
  customerIds: z.string().trim().min(1).max(2000).optional(),
  planId: resourceIdSchema.optional(),
  q: z.string().trim().min(1).max(120).optional(),
  status: z.enum(STORED_MEMBERSHIP_STATUSES).optional(),
  effectiveStatus: z.enum(EFFECTIVE_MEMBERSHIP_STATUSES).optional(),
  expiringWithinDays: z.coerce.number().int().min(0).max(365).optional(),
  expiryWindow: z.enum(MEMBERSHIP_EXPIRY_WINDOWS).optional(),
  ...cursorPaginationQueryShape,
});

export const gymMembershipsSummaryQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
});

export const gymMembershipsSummaryResponseSchema = z.object({
  summary: z.object({
    activeCount: z.number().int().min(0),
    expiringIn7DaysCount: z.number().int().min(0),
    expiringIn30DaysCount: z.number().int().min(0),
    scheduledCount: z.number().int().min(0),
    expiredCount: z.number().int().min(0),
    archivedCount: z.number().int().min(0),
    canceledCount: z.number().int().min(0),
    totalCount: z.number().int().min(0),
  }),
  subscriptionWarning: z.boolean(),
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
    reason: z.string().trim().min(3).max(300).optional(),
    classification: z.enum(STANDALONE_ACTIVATION_CLASSIFICATIONS).optional(),
  })
  .strict();

export const renewGymMembershipBodySchema = z
  .object({
    planId: resourceIdSchema.optional(),
    mode: z.enum(MEMBERSHIP_RENEWAL_MODES).optional(),
    reason: z.string().trim().min(1).max(300).optional(),
    expectedRenewalCount: z.number().int().min(0).optional(),
    classification: z.enum(STANDALONE_ACTIVATION_CLASSIFICATIONS).optional(),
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

export const gymBillingInitialPaymentInputSchema = z
  .object({
    amountMinor: z.number().int().min(1).max(1_000_000_000),
    method: z.enum(PAYMENT_METHODS),
    providerScope: z
      .string()
      .trim()
      .min(2)
      .max(64)
      .regex(/^[a-zA-Z0-9._:-]+$/)
      .optional(),
    externalTransactionId: z.string().trim().min(1).max(160).optional(),
    gatewayConfirmed: z.boolean().optional(),
  })
  .strict();

export const gymCheckoutCatalogItemInputSchema = z
  .object({
    itemId: resourceIdSchema,
    quantity: z.number().int().min(1).max(99).default(1),
  })
  .strict();

const gymBillingOptionsShape = {
  effectiveDate: calendarDateSchema.optional(),
  backdateReason: z.string().trim().min(3).max(300).optional(),
  taxMode: z.enum(TAX_MODES).optional(),
  taxComponents: z.array(taxComponentInputSchema).max(6).optional(),
  discountMinor: z.number().int().min(0).max(1_000_000_000).optional(),
  discountReason: z.string().trim().min(3).max(300).optional(),
  complimentary: z.boolean().optional(),
  complimentaryReason: z.string().trim().min(3).max(300).optional(),
  unpaidActivationReason: z.string().trim().min(3).max(300).optional(),
  initialPayment: gymBillingInitialPaymentInputSchema.optional(),
  additionalCatalogItems: z
    .array(gymCheckoutCatalogItemInputSchema)
    .max(25)
    .optional(),
  waivedCatalogItemIds: z.array(resourceIdSchema).max(25).optional(),
};

export const enrollAndBillGymMembershipBodySchema = z
  .object({
    customerId: resourceIdSchema,
    planId: resourceIdSchema,
    startDate: calendarDateSchema.optional(),
    ...gymBillingOptionsShape,
  })
  .strict();

export const renewAndBillGymMembershipBodySchema = z
  .object({
    planId: resourceIdSchema.optional(),
    mode: z.enum(MEMBERSHIP_RENEWAL_MODES).optional(),
    reason: z.string().trim().min(1).max(300).optional(),
    expectedRenewalCount: z.number().int().min(0).optional(),
    ...gymBillingOptionsShape,
  })
  .strict();

export const gymMembershipBilledResponseSchema = z.object({
  membership: gymMembershipRecordSchema,
  invoice: invoiceRecordSchema,
  payment: paymentRecordSchema.nullable(),
  activationBasis: z.enum(MEMBERSHIP_ACTIVATION_BASES),
  subscriptionWarning: z.boolean(),
});

export const gymMembershipCorrectionImpactBodySchema = z
  .object({
    decision: z.enum(MEMBERSHIP_CORRECTION_IMPACT_DECISIONS),
    reason: z.string().trim().min(3).max(300),
    invoiceId: resourceIdSchema.optional(),
    paymentId: resourceIdSchema.optional(),
    creditNoteId: resourceIdSchema.optional(),
    refundId: resourceIdSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      Boolean(
        value.invoiceId ||
        value.paymentId ||
        value.creditNoteId ||
        value.refundId
      ),
    'At least one financial correction reference (invoiceId, paymentId, creditNoteId, or refundId) is required'
  );

export const gymMembershipCorrectionImpactResponseSchema = z.object({
  membership: gymMembershipRecordSchema,
  decision: z.enum(MEMBERSHIP_CORRECTION_IMPACT_DECISIONS),
  historyEvent: gymMembershipHistoryEventSchema,
  subscriptionWarning: z.boolean(),
});

export const gymMembershipCheckoutPreviewBodySchema = z
  .object({
    mode: z.enum(['enroll', 'renew']),
    customerId: resourceIdSchema.optional(),
    membershipId: resourceIdSchema.optional(),
    planId: resourceIdSchema.optional(),
    startDate: calendarDateSchema.optional(),
    renewalMode: z.enum(MEMBERSHIP_RENEWAL_MODES).optional(),
    effectiveDate: calendarDateSchema.optional(),
    taxMode: z.enum(TAX_MODES).optional(),
    taxComponents: z.array(taxComponentInputSchema).max(6).optional(),
    discountMinor: z.number().int().min(0).max(1_000_000_000).optional(),
    complimentary: z.boolean().optional(),
    initialPaymentAmountMinor: z
      .number()
      .int()
      .min(0)
      .max(1_000_000_000)
      .optional(),
    additionalCatalogItems: z
      .array(gymCheckoutCatalogItemInputSchema)
      .max(25)
      .optional(),
    waivedCatalogItemIds: z.array(resourceIdSchema).max(25).optional(),
  })
  .strict();

export const gymMembershipCheckoutPreviewResponseSchema = z.object({
  preview: z.object({
    mode: z.enum(['enroll', 'renew']),
    branchId: z.string(),
    branchTimeZone: z.string(),
    currency: z.string(),
    isFirstEnrollment: z.boolean(),
    plan: z.object({
      planId: z.string(),
      name: z.string(),
      durationMonths: z.number().int().min(1),
      priceMinor: z.number().int().min(0),
    }),
    period: z.object({
      startDate: z.string(),
      endDate: z.string(),
      forfeitedDays: z.number().int().min(0),
    }),
    lineItems: z.array(
      z.object({
        description: z.string(),
        quantity: z.number().int().min(1),
        unitPriceMinor: z.number().int().min(0),
        discountMinor: z.number().int().min(0),
        taxMinor: z.number().int().min(0),
        totalMinor: z.number().int().min(0),
        source: z.enum(['membership_plan', 'catalog_auto', 'catalog_manual']),
        catalogItemId: z.string().nullable(),
        itemType: z.enum(CATALOG_ITEM_TYPES).nullable(),
        mandatory: z.boolean(),
      })
    ),
    automaticCatalogItems: z.array(
      z.object({
        itemId: z.string(),
        name: z.string(),
        itemType: z.enum(CATALOG_ITEM_TYPES),
        priceMinor: z.number().int().min(0),
        taxRateBps: z.number().int().min(0).max(10_000).nullable(),
        taxName: z.string().nullable(),
        application: z.enum(CATALOG_ITEM_APPLICATIONS),
        mandatory: z.boolean(),
        included: z.boolean(),
      })
    ),
    pricing: z.object({
      subtotalMinor: z.number().int().min(0),
      discountMinor: z.number().int().min(0),
      taxableMinor: z.number().int().min(0),
      taxTotalMinor: z.number().int().min(0),
      taxMode: z.enum(TAX_MODES),
      taxSummary: z.array(taxComponentSnapshotSchema),
      totalMinor: z.number().int().min(0),
      payableMinor: z.number().int().min(0),
      initialPaymentMinor: z.number().int().min(0),
      remainingBalanceMinor: z.number().int().min(0),
      overpaymentCreditMinor: z.number().int().min(0),
    }),
    customerCreditBalanceMinor: z.number().int().min(0),
    eligibility: z.object({
      allowed: z.boolean(),
      warnings: z.array(z.string()),
    }),
  }),
  subscriptionWarning: z.boolean(),
});
