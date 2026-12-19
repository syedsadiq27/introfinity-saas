import {
  FOUNDATION_TENANT_PERMISSIONS,
  OWNER_ROLE_ID,
  PERMISSION_CATALOG_VERSION,
  type TenantPermission,
  type TenantRecord,
  type TenantScope,
  type TenantSubscriptionRecord,
} from '../tenants/tenant.types';

export type PermissionCatalogEntry = {
  key: TenantPermission;
  scope: 'tenant';
  delegable: boolean;
  description: string;
};

export const PROTECTED_OWNER_ONLY_PERMISSIONS = new Set<string>([
  'tenant:ownership:transfer',
]);

export const PERMISSION_CATALOG: readonly PermissionCatalogEntry[] = [
  {
    key: 'tenant:settings:read',
    scope: 'tenant',
    delegable: true,
    description: 'View organization settings',
  },
  {
    key: 'tenant:settings:write',
    scope: 'tenant',
    delegable: true,
    description: 'Update allowlisted organization settings',
  },
  {
    key: 'tenant:roles:read',
    scope: 'tenant',
    delegable: true,
    description: 'View backend permission catalog and tenant roles',
  },
  {
    key: 'tenant:roles:write',
    scope: 'tenant',
    delegable: true,
    description: 'Create, update, or archive custom roles',
  },
  {
    key: 'tenant:memberships:read',
    scope: 'tenant',
    delegable: true,
    description: 'List and view tenant staff memberships within scope',
  },
  {
    key: 'tenant:memberships:invite',
    scope: 'tenant',
    delegable: true,
    description: 'Issue or revoke tenant staff invitations within scope',
  },
  {
    key: 'tenant:memberships:write',
    scope: 'tenant',
    delegable: true,
    description: 'Update staff roles, scopes, or suspend/remove staff',
  },
  {
    key: 'tenant:subscription:read',
    scope: 'tenant',
    delegable: true,
    description: 'View tenant manual SaaS subscription status',
  },
  {
    key: 'tenant:audit:read',
    scope: 'tenant',
    delegable: true,
    description: 'Read bounded tenant audit logs',
  },
  {
    key: 'tenant:ownership:transfer',
    scope: 'tenant',
    delegable: false,
    description: 'Atomically transfer tenant ownership (system owner only)',
  },
];

const DELEGABLE_PERMISSION_SET = new Set<string>(
  PERMISSION_CATALOG.filter((entry) => entry.delegable).map(
    (entry) => entry.key
  )
);

const ALL_TENANT_PERMISSION_SET = new Set<string>(
  FOUNDATION_TENANT_PERMISSIONS
);

export function getPermissionCatalogResponse(): {
  catalogVersion: number;
  permissions: readonly PermissionCatalogEntry[];
} {
  return {
    catalogVersion: PERMISSION_CATALOG_VERSION,
    permissions: PERMISSION_CATALOG,
  };
}

export function validateCustomRolePermissions(permissions: string[]): {
  valid: boolean;
  normalized: TenantPermission[];
  invalidKeys: string[];
} {
  const invalidKeys: string[] = [];
  const validSet = new Set<TenantPermission>();
  for (const key of permissions) {
    if (!DELEGABLE_PERMISSION_SET.has(key)) {
      invalidKeys.push(key);
    } else {
      validSet.add(key as TenantPermission);
    }
  }
  return {
    valid: invalidKeys.length === 0 && validSet.size > 0,
    normalized: [...validSet].sort(),
    invalidKeys,
  };
}

export function isKnownTenantPermission(key: string): key is TenantPermission {
  return ALL_TENANT_PERMISSION_SET.has(key);
}

export function normalizeScope(scope: TenantScope): TenantScope {
  if (scope.type === 'tenant') {
    return { type: 'tenant' };
  }
  const uniqueBranches = [
    ...new Set(scope.branchIds.map((id) => id.trim()).filter(Boolean)),
  ].sort();
  return { type: 'branches', branchIds: uniqueBranches };
}

export function scopeCovers(
  actorScope: TenantScope,
  targetScope: TenantScope
): boolean {
  if (actorScope.type === 'tenant') {
    return true;
  }
  if (targetScope.type === 'tenant') {
    return false;
  }
  if (targetScope.branchIds.length === 0) {
    return false;
  }
  const allowed = new Set(actorScope.branchIds);
  return targetScope.branchIds.every((branchId) => allowed.has(branchId));
}

export type ScopedPermissionGrant = {
  permissions: readonly string[];
  scope: TenantScope;
};

/**
 * Enforces paired permission-to-scope delegation:
 *   ∀ (p, s) ∈ targetGrants: ∃ actorGrant ∈ actorGrants such that
 *     p ∈ actorGrant.permissions ∧ actorGrant.scope covers s.
 *
 * Independent permission-subset and scope-subset checks are strictly avoided
 * so an actor holding (P1 @ BranchA) and (P2 @ BranchB) can never delegate (P1 @ BranchB).
 */
export function evaluatePairedDelegation(params: {
  actorGrants: readonly ScopedPermissionGrant[];
  targetPermissions: readonly string[];
  targetScope: TenantScope;
}): { allowed: true } | { allowed: false; message: string } {
  const { actorGrants, targetPermissions, targetScope } = params;

  if (targetPermissions.length === 0) {
    return {
      allowed: false,
      message: 'Target permission set must not be empty',
    };
  }

  const targetUnits: TenantScope[] =
    targetScope.type === 'tenant'
      ? [{ type: 'tenant' }]
      : targetScope.branchIds.map((branchId) => ({
          type: 'branches',
          branchIds: [branchId],
        }));

  if (targetUnits.length === 0) {
    return {
      allowed: false,
      message: 'Branch-scoped grants must specify at least one branch ID',
    };
  }

  for (const permission of targetPermissions) {
    for (const unit of targetUnits) {
      const held = actorGrants.some(
        (grant) =>
          grant.permissions.includes(permission) &&
          scopeCovers(grant.scope, unit)
      );
      if (!held) {
        return {
          allowed: false,
          message:
            'Delegation denied: actor does not hold all target permission-to-scope pairs',
        };
      }
    }
  }

  return { allowed: true };
}

export function isSystemOwnerRoleId(
  roleId: string,
  isSystem: boolean
): boolean {
  return isSystem || roleId === OWNER_ROLE_ID;
}

export type CustomerLinkRecord = {
  customerId: string;
  tenantId: string;
  linkedUid: string | null;
  status: 'active' | 'unlinked';
};

export type CustomerSelfAccessDecision =
  | { allowed: true; customerId: string; subscriptionWarning: boolean }
  | { allowed: false; code: 'FORBIDDEN'; message: string };

/**
 * Customer-access boundary contract (ADR-014 / ADR-021):
 * Bound strictly to verifiedUid === customer.linkedUid within an active tenant.
 * Completely independent from staff access memberships so both relationships
 * coexist non-exclusively for the same UID without escalating each other.
 */
export function evaluateCustomerSelfAccess(params: {
  tenant: TenantRecord | null;
  subscription: TenantSubscriptionRecord | null;
  customerLink: CustomerLinkRecord | null;
  verifiedUid: string;
}): CustomerSelfAccessDecision {
  const { tenant, subscription, customerLink, verifiedUid } = params;

  if (!tenant || tenant.status !== 'active') {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Customer self-service is unavailable for this tenant',
    };
  }

  if (
    !subscription ||
    subscription.status === 'suspended' ||
    subscription.status === 'canceled'
  ) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Tenant subscription does not permit customer self-service',
    };
  }

  if (
    !customerLink ||
    customerLink.tenantId !== tenant.tenantId ||
    customerLink.status !== 'active' ||
    !customerLink.linkedUid ||
    customerLink.linkedUid !== verifiedUid
  ) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Customer record access denied',
    };
  }

  return {
    allowed: true,
    customerId: customerLink.customerId,
    subscriptionWarning: subscription.status === 'past_due',
  };
}
