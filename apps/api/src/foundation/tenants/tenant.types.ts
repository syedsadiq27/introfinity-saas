import type { AuthenticatedRequest } from '../identity/identity.types';

export const TENANT_STATUSES = [
  'pending',
  'active',
  'suspended',
  'archived',
] as const;

export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const SUBSCRIPTION_STATUSES = [
  'trial',
  'active',
  'past_due',
  'suspended',
  'canceled',
] as const;

export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const FOUNDATION_TENANT_PERMISSIONS = [
  'tenant:settings:read',
  'tenant:settings:write',
  'tenant:roles:read',
  'tenant:roles:write',
  'tenant:memberships:read',
  'tenant:memberships:invite',
  'tenant:memberships:write',
  'tenant:subscription:read',
  'tenant:audit:read',
  'tenant:ownership:transfer',
] as const;

export type FoundationTenantPermission =
  (typeof FOUNDATION_TENANT_PERMISSIONS)[number];

export type TenantPermission = FoundationTenantPermission | (string & {});

export const OWNER_ROLE_ID = 'owner';
export const PERMISSION_CATALOG_VERSION = 1;

export type TenantScope =
  { type: 'tenant' } | { type: 'branches'; branchIds: string[] };

export type TenantRecord = {
  tenantId: string;
  name: string;
  slug: string;
  status: TenantStatus;
  activeOwnerCount: number;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
  subscription?: TenantSubscriptionRecord | null;
};

export type TenantSettingsRecord = {
  settingId: string;
  tenantId: string;
  displayName: string;
  timezone: string;
  currency: string;
  locale: string;
  defaultCountryCallingCode?: string | null;
  updatedByUid: string;
  updatedAt: string;
};

export type TenantSubscriptionRecord = {
  subscriptionId: string;
  tenantId: string;
  planCode: string;
  status: SubscriptionStatus;
  enabledProducts: string[];
  effectiveFrom: string;
  effectiveUntil: string | null;
  updatedByUid: string;
  updatedAt: string;
};

export type TenantRoleRecord = {
  roleId: string;
  tenantId: string;
  name: string;
  isSystem: boolean;
  permissions: string[];
  catalogVersion: number;
  status: 'active' | 'archived';
};

export type TenantMembershipRecord = {
  uid: string;
  tenantId: string;
  roleId: string;
  status: 'active' | 'suspended' | 'removed';
  scope: TenantScope;
  invitedByUid: string | null;
  displayName?: string | null;
  email?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type OwnerInvitationSummary = {
  invitationId: string;
  tenantId: string;
  kind: 'owner_bootstrap' | 'owner_recovery' | 'staff' | 'ownership_transfer';
  recipientEmail: string;
  roleId: string;
  scope?: TenantScope;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expiresAt: string;
  createdAt: string;
};

export type AuditLogRecord = {
  eventId: string;
  actorUid: string;
  actorDisplayName?: string | null;
  actorEmail?: string | null;
  action: string;
  targetType: string;
  targetId: string;
  tenantId: string | null;
  tenantName?: string | null;
  requestId: string;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: string;
};

export type TenantRequestContext = {
  tenant: TenantRecord;
  subscription: TenantSubscriptionRecord | null;
  membership: TenantMembershipRecord;
  role: TenantRoleRecord;
  subscriptionWarning: boolean;
};

export type CustomerSelfContext = {
  tenant: TenantRecord;
  subscription: TenantSubscriptionRecord | null;
  customerId: string;
  subscriptionWarning: boolean;
};

export type TenantAuthenticatedRequest = AuthenticatedRequest & {
  tenantContext?: TenantRequestContext;
  customerSelfContext?: CustomerSelfContext;
};
