import { z } from 'zod';
import {
  cursorPaginationQueryShape,
  pageMetadataSchema,
  resourceIdSchema,
} from '../../common/api-schemas';
import {
  isValidIsoCurrency,
  isValidLocale,
  isValidTimeZone,
} from '../../common/localization';
import { isValidTenantSlug } from '../../config/domain-policy';
import { isRegisteredProductKey } from '../access-control/access-policy';
import { SUBSCRIPTION_STATUSES, TENANT_STATUSES } from './tenant.types';

export const enabledProductsSchema = z
  .array(
    z
      .string()
      .trim()
      .toLowerCase()
      .min(2)
      .max(32)
      .regex(/^[a-z][a-z0-9_-]{1,31}$/)
      .refine(
        isRegisteredProductKey,
        'Contains an unknown or unregistered product key'
      )
  )
  .max(20);

export const ianaTimezoneSchema = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .refine(isValidTimeZone, 'Must be a valid IANA timezone');

export const isoCurrencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/)
  .refine(isValidIsoCurrency, 'Must be a supported ISO-4217 currency code');

export const bcp47LocaleSchema = z
  .string()
  .trim()
  .min(2)
  .max(32)
  .refine(isValidLocale, 'Must be a valid BCP-47 locale');

export const countryCallingCodeSchema = z
  .string()
  .trim()
  .regex(
    /^\+[1-9]\d{0,3}$/,
    'Must be an international calling code like +1, +91, or +971'
  );

export const tenantScopeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('tenant') }).strict(),
  z
    .object({
      type: z.literal('branches'),
      branchIds: z.array(resourceIdSchema).min(1).max(50),
    })
    .strict(),
]);

export const tenantSubscriptionSchema = z.object({
  subscriptionId: z.literal('current'),
  tenantId: z.string(),
  planCode: z.string(),
  status: z.enum(SUBSCRIPTION_STATUSES),
  enabledProducts: z.array(z.string()),
  effectiveFrom: z.string(),
  effectiveUntil: z.string().nullable(),
  updatedByUid: z.string(),
  updatedAt: z.string(),
});

export const tenantRecordSchema = z.object({
  tenantId: z.string(),
  name: z.string(),
  slug: z.string(),
  status: z.enum(TENANT_STATUSES),
  activeOwnerCount: z.number().int().min(0),
  createdByUid: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  subscription: tenantSubscriptionSchema.nullable().optional(),
});

export const tenantSettingsSchema = z.object({
  settingId: z.literal('general'),
  tenantId: z.string(),
  displayName: z.string(),
  timezone: z.string(),
  currency: z.string(),
  locale: z.string(),
  defaultCountryCallingCode: z.string().nullable().optional(),
  updatedByUid: z.string(),
  updatedAt: z.string(),
});

export const tenantRoleSchema = z.object({
  roleId: z.string(),
  tenantId: z.string(),
  name: z.string(),
  isSystem: z.boolean(),
  permissions: z.array(z.string()),
  catalogVersion: z.number().int(),
  status: z.enum(['active', 'archived']),
});

export const tenantMembershipSchema = z.object({
  uid: z.string(),
  tenantId: z.string(),
  roleId: z.string(),
  status: z.enum(['active', 'suspended', 'removed']),
  scope: tenantScopeSchema,
  invitedByUid: z.string().nullable(),
  displayName: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ownerInvitationSummarySchema = z.object({
  invitationId: z.string(),
  tenantId: z.string(),
  kind: z.enum([
    'owner_bootstrap',
    'owner_recovery',
    'staff',
    'ownership_transfer',
  ]),
  recipientEmail: z.string(),
  roleId: z.string(),
  scope: tenantScopeSchema.optional(),
  status: z.enum(['pending', 'accepted', 'revoked', 'expired']),
  expiresAt: z.string(),
  createdAt: z.string(),
});

export const auditLogRecordSchema = z.object({
  eventId: z.string(),
  actorUid: z.string(),
  actorDisplayName: z.string().nullable().optional(),
  actorEmail: z.string().nullable().optional(),
  action: z.string(),
  targetType: z.string(),
  targetId: z.string(),
  tenantId: z.string().nullable(),
  tenantName: z.string().nullable().optional(),
  requestId: z.string(),
  metadata: z.record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean(), z.null()])
  ),
  createdAt: z.string(),
});

export const listTenantsQuerySchema = z.object({
  status: z.enum(TENANT_STATUSES).optional(),
  subscriptionStatus: z.enum(SUBSCRIPTION_STATUSES).optional(),
  planCode: z.string().trim().min(1).max(64).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  ...cursorPaginationQueryShape,
});

export const listTenantsResponseSchema = z.object({
  data: z.array(tenantRecordSchema),
  page: pageMetadataSchema,
});

export const provisionTenantBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(2)
      .max(63)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .refine((value) => isValidTenantSlug(value), {
        message: 'Tenant slug is reserved and cannot be used',
      }),
    ownerEmail: z.string().trim().email().max(254),
    timezone: ianaTimezoneSchema.default('UTC'),
    currency: isoCurrencySchema.default('USD'),
    locale: bcp47LocaleSchema.default('en-US'),
    planCode: z.string().trim().min(1).max(64).default('starter'),
    subscriptionStatus: z.enum(['trial', 'active']).default('trial'),
    enabledProducts: enabledProductsSchema.default([]),
  })
  .strict();

export const provisionTenantResponseSchema = z.object({
  tenant: tenantRecordSchema,
  settings: tenantSettingsSchema,
  subscription: tenantSubscriptionSchema,
  invitation: ownerInvitationSummarySchema,
});

export const platformTenantSummaryResponseSchema = z.object({
  tenant: tenantRecordSchema,
  settings: tenantSettingsSchema.nullable(),
  subscription: tenantSubscriptionSchema.nullable(),
});

export const lifecycleBodySchema = z
  .object({
    status: z.enum(['active', 'suspended', 'archived']),
    reason: z.string().trim().min(1).max(240).optional(),
  })
  .strict();

export const tenantRecordResponseSchema = z.object({
  tenant: tenantRecordSchema,
});

export const subscriptionBodySchema = z
  .object({
    planCode: z.string().trim().min(1).max(64),
    status: z.enum(SUBSCRIPTION_STATUSES),
    enabledProducts: enabledProductsSchema.optional(),
    effectiveUntil: z.string().datetime().nullable().optional(),
  })
  .strict();

export const subscriptionResponseSchema = z.object({
  subscription: tenantSubscriptionSchema,
});

export const ownerInvitationBodySchema = z
  .object({
    kind: z.enum(['owner_bootstrap', 'owner_recovery']),
    recipientEmail: z.string().trim().email().max(254),
    verificationNote: z.string().trim().min(1).max(240).nullable().optional(),
  })
  .strict();

export const invitationResponseSchema = z.object({
  invitation: ownerInvitationSummarySchema,
});

export const listPlatformAuditQuerySchema = z.object({
  tenantId: z.string().trim().min(1).max(128).optional(),
  actorUid: z.string().trim().min(1).max(128).optional(),
  action: z.string().trim().min(1).max(128).optional(),
  from: z.string().trim().min(10).max(40).optional(),
  to: z.string().trim().min(10).max(40).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  ...cursorPaginationQueryShape,
});

export const listSubscriptionHistoryQuerySchema = z.object({
  ...cursorPaginationQueryShape,
});

export const listOwnerInvitationsResponseSchema = z.object({
  data: z.array(ownerInvitationSummarySchema),
});

export const platformOverviewResponseSchema = z.object({
  generatedAt: z.string(),
  tenantCounts: z.object({
    total: z.number().int().min(0),
    active: z.number().int().min(0),
    pending: z.number().int().min(0),
    suspended: z.number().int().min(0),
    archived: z.number().int().min(0),
  }),
  subscriptionCounts: z.object({
    trial: z.number().int().min(0),
    active: z.number().int().min(0),
    past_due: z.number().int().min(0),
    suspended: z.number().int().min(0),
    canceled: z.number().int().min(0),
    missing: z.number().int().min(0),
  }),
  upcomingExpirations: z.array(
    z.object({
      tenantId: z.string(),
      tenantName: z.string(),
      tenantSlug: z.string(),
      tenantStatus: z.enum(TENANT_STATUSES),
      planCode: z.string(),
      subscriptionStatus: z.enum(SUBSCRIPTION_STATUSES),
      effectiveUntil: z.string(),
      daysRemaining: z.number().int(),
    })
  ),
  productAdoption: z.array(
    z.object({
      productKey: z.string(),
      label: z.string(),
      enabledTenantCount: z.number().int().min(0),
      activeTenantCount: z.number().int().min(0),
    })
  ),
});

export const listAuditLogsResponseSchema = z.object({
  data: z.array(auditLogRecordSchema),
  page: pageMetadataSchema,
});

export const acceptInvitationBodySchema = z
  .object({
    token: z.string().trim().min(16).max(512),
  })
  .strict();

export const acceptInvitationResponseSchema = z.object({
  tenantId: z.string(),
  tenantStatus: z.enum(TENANT_STATUSES),
  membership: tenantMembershipSchema,
});

export const tenantOverviewResponseSchema = z.object({
  tenant: tenantRecordSchema,
  settings: tenantSettingsSchema.nullable(),
  subscriptionWarning: z.boolean(),
});

export const tenantWorkspaceBranchOptionSchema = z.object({
  branchId: z.string(),
  name: z.string(),
  currency: z.string(),
  defaultCountryCallingCode: z.string().nullable().optional(),
});

export const tenantWorkspaceContextResponseSchema = z.object({
  tenant: z.object({
    tenantId: z.string(),
    name: z.string(),
    slug: z.string(),
    status: z.enum(TENANT_STATUSES),
    defaultCountryCallingCode: z.string().nullable().optional(),
  }),
  enabledProducts: z.array(z.string()),
  membership: z.object({
    roleId: z.string(),
    isOwner: z.boolean(),
    scope: tenantScopeSchema,
    effectivePermissions: z.array(z.string()),
  }),
  authorizedBranches: z.array(tenantWorkspaceBranchOptionSchema),
  subscriptionWarning: z.boolean(),
});

export const patchTenantSettingsBodySchema = z
  .object({
    displayName: z.string().trim().min(2).max(120).optional(),
    timezone: ianaTimezoneSchema.optional(),
    currency: isoCurrencySchema.optional(),
    locale: bcp47LocaleSchema.optional(),
    defaultCountryCallingCode: countryCallingCodeSchema.nullable().optional(),
  })
  .strict();

export const updateTenantSettingsResponseSchema = z.object({
  settings: tenantSettingsSchema,
  subscriptionWarning: z.boolean(),
});

export const tenantSubscriptionOverviewResponseSchema = z.object({
  tenantStatus: z.enum(TENANT_STATUSES),
  subscription: tenantSubscriptionSchema.nullable(),
  subscriptionWarning: z.boolean(),
});

export const listTenantAuditQuerySchema = z.object({
  action: z.string().trim().min(1).max(128).optional(),
  actorUid: z.string().trim().min(1).max(128).optional(),
  from: z.string().trim().min(10).max(40).optional(),
  to: z.string().trim().min(10).max(40).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  ...cursorPaginationQueryShape,
});

export const listTenantAuditResponseSchema = z.object({
  data: z.array(auditLogRecordSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});
