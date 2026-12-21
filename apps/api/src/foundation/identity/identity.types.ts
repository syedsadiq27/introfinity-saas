import type { RequestWithContext } from '../../common/request-context.middleware';

export const PLATFORM_PERMISSIONS = [
  'platform:tenants:read',
  'platform:tenants:create',
  'platform:tenants:lifecycle',
  'platform:tenants:recover_owner',
  'platform:subscriptions:write',
  'platform:admins:manage',
  'platform:audit:read',
  'platform:data:import',
  'platform:data:export',
  'platform:inquiries:read',
  'platform:inquiries:write',
] as const;

export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

export type PlatformPermissionCatalogEntry = {
  key: PlatformPermission;
  label: string;
  description: string;
};

export const PLATFORM_PERMISSION_CATALOG: readonly PlatformPermissionCatalogEntry[] =
  Object.freeze([
    {
      key: 'platform:tenants:read',
      label: 'View Tenants & Subscriptions',
      description:
        'Browse tenant directory, status overview, subscriptions, and owner invitations',
    },
    {
      key: 'platform:tenants:create',
      label: 'Onboard Tenants',
      description:
        'Create new tenants and reissue initial owner onboarding invitations',
    },
    {
      key: 'platform:tenants:lifecycle',
      label: 'Manage Tenant Lifecycle',
      description: 'Suspend, reactivate, and archive tenants with audit reason',
    },
    {
      key: 'platform:tenants:recover_owner',
      label: 'Owner Account Recovery',
      description:
        'Issue audited owner recovery invitations with verification evidence',
    },
    {
      key: 'platform:subscriptions:write',
      label: 'Manage Subscriptions & Products',
      description:
        'Update subscription plans, validity dates, and enabled product modules',
    },
    {
      key: 'platform:admins:manage',
      label: 'Manage Platform Operators',
      description:
        'Grant, update, and revoke platform operator access with last-manager protection',
    },
    {
      key: 'platform:audit:read',
      label: 'View Platform Audit History',
      description:
        'Search and inspect redacted administrative activity across the platform',
    },
    {
      key: 'platform:data:import',
      label: 'Tenant Data Import',
      description:
        'Validate and execute audited bulk business and financial data imports for a selected tenant',
    },
    {
      key: 'platform:data:export',
      label: 'Tenant Data Export',
      description:
        'Generate audited CSV, Excel, and ZIP data portability exports for a selected tenant',
    },
    {
      key: 'platform:inquiries:read',
      label: 'View Onboarding Inquiries',
      description:
        'Inspect SaaS website demo requests and platform onboarding inquiries',
    },
    {
      key: 'platform:inquiries:write',
      label: 'Manage Onboarding Inquiries',
      description:
        'Update status and operator notes for SaaS onboarding and demo requests',
    },
  ]);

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
  tenantSlug?: string | null;
  tenantName?: string | null;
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
  email?: string | null;
  displayName?: string | null;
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
