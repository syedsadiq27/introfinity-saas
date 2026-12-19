import { z } from 'zod';
import {
  cursorPaginationQueryShape,
  pageMetadataSchema,
  resourceIdSchema,
} from '../../common/api-schemas';
import {
  ownerInvitationSummarySchema,
  tenantMembershipSchema,
  tenantRoleSchema,
  tenantScopeSchema,
} from '../tenants/tenant.schemas';

export const permissionCatalogEntrySchema = z.object({
  key: z.string(),
  scope: z.literal('tenant'),
  productKey: z.string().nullable(),
  delegable: z.boolean(),
  description: z.string(),
});

export const permissionCatalogResponseSchema = z.object({
  catalogVersion: z.number().int(),
  permissions: z.array(permissionCatalogEntrySchema),
});

export const listRolesQuerySchema = z.object({
  status: z.enum(['active', 'archived']).optional(),
  ...cursorPaginationQueryShape,
});

export const listRolesResponseSchema = z.object({
  data: z.array(tenantRoleSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});

export const createRoleBodySchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    permissions: z.array(z.string().trim().min(1)).min(1).max(50),
  })
  .strict();

export const updateRoleBodySchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    permissions: z.array(z.string().trim().min(1)).min(1).max(50).optional(),
  })
  .strict();

export const roleResponseSchema = z.object({
  role: tenantRoleSchema,
});

export const listMembershipsQuerySchema = z.object({
  status: z.enum(['active', 'suspended', 'removed']).optional(),
  ...cursorPaginationQueryShape,
});

export const listMembershipsResponseSchema = z.object({
  data: z.array(tenantMembershipSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});

export const updateMembershipBodySchema = z
  .object({
    roleId: resourceIdSchema.optional(),
    scope: tenantScopeSchema.optional(),
    status: z.enum(['active', 'suspended']).optional(),
  })
  .strict();

export const membershipResponseSchema = z.object({
  membership: tenantMembershipSchema,
});

export const transferOwnershipBodySchema = z
  .object({
    toUid: resourceIdSchema,
    demoteCurrentOwnerToRoleId: resourceIdSchema.optional(),
  })
  .strict();

export const listInvitationsQuerySchema = z.object({
  status: z.enum(['pending', 'accepted', 'revoked', 'expired']).optional(),
  ...cursorPaginationQueryShape,
});

export const listInvitationsResponseSchema = z.object({
  data: z.array(ownerInvitationSummarySchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});

export const createStaffInvitationBodySchema = z
  .object({
    recipientEmail: z.string().trim().email().max(254),
    roleId: resourceIdSchema,
    scope: tenantScopeSchema,
  })
  .strict();
