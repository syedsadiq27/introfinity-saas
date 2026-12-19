import type { RequestWithContext } from '../../common/request-context.middleware';

export const PLATFORM_PERMISSIONS = [
  'platform:tenants:read',
  'platform:tenants:create',
  'platform:tenants:lifecycle',
  'platform:tenants:recover_owner',
  'platform:subscriptions:write',
  'platform:admins:manage',
  'platform:audit:read',
] as const;

export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

export type VerifiedIdentity = {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  authTime: number;
  signInSecondFactor: string | null;
};

export type UserProfileRecord = {
  uid: string;
  email: string | null;
  displayName: string | null;
  status: 'active' | 'disabled';
  createdAt: string;
  updatedAt: string;
};

export type TenantDiscoveryRecord = {
  tenantId: string;
  staff: {
    status: 'active' | 'suspended' | 'removed';
    roleId: string;
  } | null;
  customer: {
    customerId: string;
    status: 'active' | 'unlinked';
  } | null;
  updatedAt: string;
};

export type PlatformAdminRecord = {
  uid: string;
  permissions: PlatformPermission[];
  status: 'active' | 'revoked';
  grantedByUid: string;
  createdAt: string;
  updatedAt: string;
};

export type AuthenticatedRequest = RequestWithContext & {
  identity?: VerifiedIdentity;
  platformAdmin?: PlatformAdminRecord;
};
