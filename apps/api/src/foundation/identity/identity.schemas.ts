import { z } from 'zod';
import {
  cursorPaginationQueryShape,
  pageMetadataSchema,
  resourceIdSchema,
} from '../../common/api-schemas';
import { PLATFORM_PERMISSIONS } from './identity.types';

export const userProfileSchema = z.object({
  uid: z.string(),
  email: z.string().nullable(),
  displayName: z.string().nullable(),
  status: z.enum(['active', 'disabled']),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const tenantDiscoverySchema = z.object({
  tenantId: z.string(),
  staff: z
    .object({
      status: z.enum(['active', 'suspended', 'removed']),
      roleId: z.string(),
    })
    .nullable(),
  customer: z
    .object({
      customerId: z.string(),
      status: z.enum(['active', 'unlinked']),
    })
    .nullable(),
  updatedAt: z.string(),
});

export const platformAdminSchema = z.object({
  uid: z.string(),
  permissions: z.array(z.enum(PLATFORM_PERMISSIONS)),
  status: z.enum(['active', 'revoked']),
  grantedByUid: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const meResponseSchema = z.object({
  profile: userProfileSchema,
  tenants: z.array(tenantDiscoverySchema),
});

export const updateMeBodySchema = z
  .object({
    displayName: z.string().trim().min(1).max(120).nullable(),
  })
  .strict();

export const updateMeResponseSchema = z.object({
  profile: userProfileSchema,
});

export const listAdminsQuerySchema = z.object({
  ...cursorPaginationQueryShape,
});

export const listAdminsResponseSchema = z.object({
  data: z.array(platformAdminSchema),
  page: pageMetadataSchema,
});

export const grantAdminBodySchema = z
  .object({
    uid: resourceIdSchema,
    permissions: z.array(z.enum(PLATFORM_PERMISSIONS)).min(1),
  })
  .strict();

export const platformAdminResponseSchema = z.object({
  admin: platformAdminSchema,
});
