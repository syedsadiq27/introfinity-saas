import {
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
  productKey: string | null;
  delegable: boolean;
  description: string;
};

export const FOUNDATION_PERMISSION_CATALOG: readonly PermissionCatalogEntry[] =
  Object.freeze([
    {
      key: 'tenant:settings:read',
      scope: 'tenant',
      productKey: null,
      delegable: true,
      description: 'View organization settings',
    },
    {
      key: 'tenant:settings:write',
      scope: 'tenant',
      productKey: null,
      delegable: true,
      description: 'Update allowlisted organization settings',
    },
    {
      key: 'tenant:roles:read',
      scope: 'tenant',
      productKey: null,
      delegable: true,
      description: 'View backend permission catalog and tenant roles',
    },
    {
      key: 'tenant:roles:write',
      scope: 'tenant',
      productKey: null,
      delegable: true,
      description: 'Create, update, or archive custom roles',
    },
    {
      key: 'tenant:memberships:read',
      scope: 'tenant',
      productKey: null,
      delegable: true,
      description: 'List and view tenant staff memberships within scope',
    },
    {
      key: 'tenant:memberships:invite',
      scope: 'tenant',
      productKey: null,
      delegable: true,
      description: 'Issue or revoke tenant staff invitations within scope',
    },
    {
      key: 'tenant:memberships:write',
      scope: 'tenant',
      productKey: null,
      delegable: true,
      description: 'Update staff roles, scopes, or suspend/remove staff',
    },
    {
      key: 'tenant:subscription:read',
      scope: 'tenant',
      productKey: null,
      delegable: true,
      description: 'View tenant manual SaaS subscription status',
    },
    {
      key: 'tenant:audit:read',
      scope: 'tenant',
      productKey: null,
      delegable: true,
      description: 'Read bounded tenant audit logs',
    },
    {
      key: 'tenant:ownership:transfer',
      scope: 'tenant',
      productKey: null,
      delegable: false,
      description: 'Atomically transfer tenant ownership (system owner only)',
    },
  ]);

const PERMISSION_KEY_PATTERN =
  /^[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$/;
const PRODUCT_KEY_PATTERN = /^[a-z][a-z0-9_-]{1,31}$/;
const RESERVED_PRODUCT_KEYS = new Set(['platform', 'tenant']);

export class PermissionCatalogRegistry {
  private readonly entries = new Map<string, PermissionCatalogEntry>();
  private readonly productKeys = new Set<string>();
  private frozen = false;
  private cachedEntries: readonly PermissionCatalogEntry[] = [];
  private cachedProductKeys: readonly string[] = [];

  constructor(initialEntries: readonly PermissionCatalogEntry[]) {
    this.register(initialEntries);
  }

  register(entries: readonly PermissionCatalogEntry[]): void {
    if (this.frozen) {
      throw new Error(
        'Permission catalog is frozen and cannot accept additional registrations'
      );
    }

    for (const entry of entries) {
      if (entry.scope !== 'tenant') {
        throw new Error(
          `Only tenant-scoped permissions may be registered in tenant catalog: ${entry.key}`
        );
      }
      if (entry.key.startsWith('platform:')) {
        throw new Error(
          `Platform permissions cannot be registered in tenant catalog: ${entry.key}`
        );
      }
      if (!PERMISSION_KEY_PATTERN.test(entry.key)) {
        throw new Error(`Invalid permission key format: ${entry.key}`);
      }
      if (entry.productKey === null) {
        if (!entry.key.startsWith('tenant:')) {
          throw new Error(
            `Shared tenant permissions (productKey: null) must use the 'tenant:' prefix: ${entry.key}`
          );
        }
      } else {
        if (
          !PRODUCT_KEY_PATTERN.test(entry.productKey) ||
          RESERVED_PRODUCT_KEYS.has(entry.productKey)
        ) {
          throw new Error(`Invalid product key: ${entry.productKey}`);
        }
        if (!entry.key.startsWith(`${entry.productKey}:`)) {
          throw new Error(
            `Product permission '${entry.key}' must start with '${entry.productKey}:'`
          );
        }
      }
      if (this.entries.has(entry.key)) {
        throw new Error(`Duplicate permission registration: ${entry.key}`);
      }
      this.entries.set(entry.key, Object.freeze({ ...entry }));
      if (entry.productKey !== null) {
        this.productKeys.add(entry.productKey);
      }
    }

    this.rebuildCaches();
  }

  registerProduct(
    productKey: string,
    entries: readonly Omit<PermissionCatalogEntry, 'productKey'>[]
  ): void {
    if (
      !PRODUCT_KEY_PATTERN.test(productKey) ||
      RESERVED_PRODUCT_KEYS.has(productKey)
    ) {
      throw new Error(`Invalid product key: ${productKey}`);
    }
    this.register(
      entries.map((entry) => ({
        ...entry,
        productKey,
      }))
    );
  }

  freeze(): void {
    if (this.frozen) {
      return;
    }
    this.frozen = true;
    this.rebuildCaches();
  }

  isFrozen(): boolean {
    return this.frozen;
  }

  list(): readonly PermissionCatalogEntry[] {
    return this.cachedEntries;
  }

  listForProducts(
    enabledProducts: readonly string[]
  ): readonly PermissionCatalogEntry[] {
    const enabled = new Set(enabledProducts);
    return this.cachedEntries.filter(
      (entry) => entry.productKey === null || enabled.has(entry.productKey)
    );
  }

  getRegisteredProductKeys(): readonly string[] {
    return this.cachedProductKeys;
  }

  isRegisteredProductKey(productKey: string): boolean {
    return this.productKeys.has(productKey);
  }

  getPermissionProductKey(key: string): string | null | undefined {
    const entry = this.entries.get(key);
    return entry ? entry.productKey : undefined;
  }

  isRegistered(key: string): boolean {
    return this.entries.has(key);
  }

  isEntitled(key: string, enabledProducts: readonly string[]): boolean {
    const entry = this.entries.get(key);
    if (!entry) {
      return false;
    }
    return (
      entry.productKey === null || enabledProducts.includes(entry.productKey)
    );
  }

  isDelegable(key: string, enabledProducts?: readonly string[]): boolean {
    const entry = this.entries.get(key);
    if (!entry || !entry.delegable) {
      return false;
    }
    if (entry.productKey === null) {
      return true;
    }
    return enabledProducts ? enabledProducts.includes(entry.productKey) : false;
  }

  getOwnerEffectivePermissions(
    enabledProducts: readonly string[]
  ): readonly TenantPermission[] {
    return this.listForProducts(enabledProducts).map((entry) => entry.key);
  }

  filterEffectivePermissions(
    storedPermissions: readonly string[],
    enabledProducts: readonly string[]
  ): TenantPermission[] {
    const enabled = new Set(enabledProducts);
    const result = new Set<TenantPermission>();
    for (const key of storedPermissions) {
      const entry = this.entries.get(key);
      if (
        entry &&
        (entry.productKey === null || enabled.has(entry.productKey))
      ) {
        result.add(entry.key);
      }
    }
    return [...result].sort();
  }

  getRequiredProducts(permissions: readonly string[]): string[] {
    const products = new Set<string>();
    for (const key of permissions) {
      const entry = this.entries.get(key);
      if (entry && entry.productKey !== null) {
        products.add(entry.productKey);
      }
    }
    return [...products].sort();
  }

  private rebuildCaches(): void {
    this.cachedEntries = Object.freeze([...this.entries.values()]);
    this.cachedProductKeys = Object.freeze([...this.productKeys].sort());
  }
}

const defaultPermissionCatalog = new PermissionCatalogRegistry(
  FOUNDATION_PERMISSION_CATALOG
);

export function registerTenantPermissions(
  entries: readonly PermissionCatalogEntry[]
): void {
  defaultPermissionCatalog.register(entries);
}

export function registerProductPermissions(
  productKey: string,
  entries: readonly Omit<PermissionCatalogEntry, 'productKey'>[]
): void {
  defaultPermissionCatalog.registerProduct(productKey, entries);
}

export function freezePermissionCatalog(): void {
  defaultPermissionCatalog.freeze();
}

export function isPermissionCatalogFrozen(): boolean {
  return defaultPermissionCatalog.isFrozen();
}

export function getRegisteredProductKeys(): readonly string[] {
  return defaultPermissionCatalog.getRegisteredProductKeys();
}

export function isRegisteredProductKey(productKey: string): boolean {
  return defaultPermissionCatalog.isRegisteredProductKey(productKey);
}

export function isRegisteredTenantPermission(key: string): boolean {
  return defaultPermissionCatalog.isRegistered(key);
}

export function getPermissionProductKey(
  key: string
): string | null | undefined {
  return defaultPermissionCatalog.getPermissionProductKey(key);
}

export function isPermissionEntitled(
  key: string,
  enabledProducts: readonly string[]
): boolean {
  return defaultPermissionCatalog.isEntitled(key, enabledProducts);
}

export function getRequiredProductsForPermissions(
  permissions: readonly string[]
): string[] {
  return defaultPermissionCatalog.getRequiredProducts(permissions);
}

export function getOwnerEffectivePermissions(
  enabledProducts: readonly string[] = []
): readonly TenantPermission[] {
  return defaultPermissionCatalog.getOwnerEffectivePermissions(enabledProducts);
}

export function getEffectiveRolePermissions(
  role: {
    roleId: string;
    isSystem: boolean;
    permissions: readonly string[];
  },
  enabledProducts: readonly string[] = []
): readonly string[] {
  if (isSystemOwnerRoleId(role.roleId, role.isSystem)) {
    return defaultPermissionCatalog.getOwnerEffectivePermissions(
      enabledProducts
    );
  }
  return defaultPermissionCatalog.filterEffectivePermissions(
    role.permissions,
    enabledProducts
  );
}

export function getPermissionCatalogResponse(
  enabledProducts: readonly string[] = []
): {
  catalogVersion: number;
  permissions: readonly PermissionCatalogEntry[];
} {
  return {
    catalogVersion: PERMISSION_CATALOG_VERSION,
    permissions: defaultPermissionCatalog.listForProducts(enabledProducts),
  };
}

export function validateCustomRolePermissions(
  permissions: string[],
  enabledProducts: readonly string[] = []
): {
  valid: boolean;
  normalized: TenantPermission[];
  invalidKeys: string[];
  unentitledKeys: string[];
} {
  const invalidKeys: string[] = [];
  const unentitledKeys: string[] = [];
  const validSet = new Set<TenantPermission>();
  for (const key of permissions) {
    if (!defaultPermissionCatalog.isRegistered(key)) {
      invalidKeys.push(key);
      continue;
    }
    const productKey = defaultPermissionCatalog.getPermissionProductKey(key);
    const allRegisteredProducts =
      defaultPermissionCatalog.getRegisteredProductKeys();
    if (!defaultPermissionCatalog.isDelegable(key, allRegisteredProducts)) {
      invalidKeys.push(key);
      continue;
    }
    if (
      productKey !== null &&
      productKey !== undefined &&
      !enabledProducts.includes(productKey)
    ) {
      unentitledKeys.push(key);
      continue;
    }
    validSet.add(key as TenantPermission);
  }
  return {
    valid:
      invalidKeys.length === 0 &&
      unentitledKeys.length === 0 &&
      validSet.size > 0,
    normalized: [...validSet].sort(),
    invalidKeys,
    unentitledKeys,
  };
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
