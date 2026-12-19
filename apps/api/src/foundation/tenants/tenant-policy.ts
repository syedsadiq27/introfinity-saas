import { createHash } from 'node:crypto';
import {
  OWNER_ROLE_ID,
  type SubscriptionStatus,
  type TenantMembershipRecord,
  type TenantPermission,
  type TenantRecord,
  type TenantRoleRecord,
  type TenantStatus,
  type TenantSubscriptionRecord,
} from './tenant.types';

export type LifecycleTransitionResult =
  { valid: true } | { valid: false; message: string };

const ALLOWED_LIFECYCLE_TRANSITIONS: Record<TenantStatus, TenantStatus[]> = {
  pending: ['archived'],
  active: ['suspended', 'archived'],
  suspended: ['active', 'archived'],
  archived: ['active'],
};

export function validateTenantLifecycleTransition(
  from: TenantStatus,
  to: TenantStatus,
  reason?: string,
  activeOwnerCount?: number
): LifecycleTransitionResult {
  if (from === to) {
    return { valid: false, message: `Tenant is already in '${to}' status` };
  }
  const allowedTargets = ALLOWED_LIFECYCLE_TRANSITIONS[from];
  if (!allowedTargets.includes(to)) {
    return {
      valid: false,
      message: `Cannot transition tenant from '${from}' to '${to}'`,
    };
  }
  if (from === 'archived' && to === 'active' && !reason?.trim()) {
    return {
      valid: false,
      message: 'Reactivating an archived tenant requires an explicit reason',
    };
  }
  // Never allow transitioning a tenant into 'active' without at least one active owner.
  if (
    to === 'active' &&
    activeOwnerCount !== undefined &&
    activeOwnerCount < 1
  ) {
    return {
      valid: false,
      message: 'Cannot activate or reactivate a tenant with no active owner',
    };
  }
  return { valid: true };
}

export type TenantAccessDecision =
  | { allowed: true; subscriptionWarning: boolean }
  | {
      allowed: false;
      code: 'FORBIDDEN' | 'PRODUCT_ENTITLEMENT_REQUIRED';
      message: string;
    };

function isSystemOwnerRole(role: TenantRoleRecord): boolean {
  return role.isSystem && role.roleId === OWNER_ROLE_ID;
}

export type TenantPermissionLookup = {
  isRegistered: (permission: string) => boolean;
  getProductKey: (permission: string) => string | null | undefined;
  getOwnerEffectivePermissions: (
    enabledProducts: readonly string[]
  ) => readonly string[];
};

export function computeEffectivePermissions(params: {
  role: TenantRoleRecord;
  enabledProducts: readonly string[];
  permissionLookup?: TenantPermissionLookup;
}): string[] {
  const { role, enabledProducts, permissionLookup } = params;
  if (isSystemOwnerRole(role)) {
    return permissionLookup
      ? [...permissionLookup.getOwnerEffectivePermissions(enabledProducts)]
      : [...role.permissions];
  }
  if (!permissionLookup) {
    return [...role.permissions];
  }
  return role.permissions.filter((permission) => {
    if (!permissionLookup.isRegistered(permission)) {
      return false;
    }
    const productKey = permissionLookup.getProductKey(permission);
    if (productKey === null || productKey === undefined) {
      return true;
    }
    return enabledProducts.includes(productKey);
  });
}

export function computeCallerEnabledProducts(params: {
  role: TenantRoleRecord;
  enabledProducts: readonly string[];
  effectivePermissions: readonly string[];
  permissionLookup: TenantPermissionLookup;
}): string[] {
  const { role, enabledProducts, effectivePermissions, permissionLookup } =
    params;
  if (isSystemOwnerRole(role)) {
    return [...enabledProducts];
  }
  const relevantProducts = new Set<string>();
  for (const permission of effectivePermissions) {
    const productKey = permissionLookup.getProductKey(permission);
    if (productKey && enabledProducts.includes(productKey)) {
      relevantProducts.add(productKey);
    }
  }
  return enabledProducts.filter((product) => relevantProducts.has(product));
}

export function evaluateTenantAccess(params: {
  tenant: TenantRecord | null;
  subscription: TenantSubscriptionRecord | null;
  membership: TenantMembershipRecord | null;
  role: TenantRoleRecord | null;
  requiredPermission?: TenantPermission;
  permissionLookup?: TenantPermissionLookup;
  allowOwnerWhenSuspendedOrCanceled?: boolean;
}): TenantAccessDecision {
  const {
    tenant,
    subscription,
    membership,
    role,
    requiredPermission,
    permissionLookup,
    allowOwnerWhenSuspendedOrCanceled = false,
  } = params;

  if (requiredPermission && requiredPermission.startsWith('platform:')) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Insufficient tenant permissions',
    };
  }

  if (
    !tenant ||
    !membership ||
    membership.status !== 'active' ||
    !role ||
    role.status !== 'active'
  ) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Tenant access denied',
    };
  }

  const ownerExceptionAllowed =
    allowOwnerWhenSuspendedOrCanceled && isSystemOwnerRole(role);

  if (tenant.status === 'pending' || tenant.status === 'archived') {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Tenant is not active',
    };
  }
  if (tenant.status === 'suspended' && !ownerExceptionAllowed) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Tenant is suspended',
    };
  }

  const subStatus: SubscriptionStatus | null = subscription?.status ?? null;
  let subscriptionWarning = false;

  if (!subStatus || subStatus === 'suspended' || subStatus === 'canceled') {
    if (!ownerExceptionAllowed) {
      return {
        allowed: false,
        code: 'FORBIDDEN',
        message: 'Tenant subscription does not permit this operation',
      };
    }
  } else if (subStatus === 'past_due') {
    subscriptionWarning = true;
  }

  if (!requiredPermission) {
    return { allowed: true, subscriptionWarning };
  }

  const enabledProducts = subscription?.enabledProducts ?? [];
  if (permissionLookup) {
    if (!permissionLookup.isRegistered(requiredPermission)) {
      return {
        allowed: false,
        code: 'FORBIDDEN',
        message: 'Unknown tenant permission',
      };
    }
    const productKey = permissionLookup.getProductKey(requiredPermission);
    if (
      productKey !== null &&
      productKey !== undefined &&
      !enabledProducts.includes(productKey)
    ) {
      return {
        allowed: false,
        code: 'PRODUCT_ENTITLEMENT_REQUIRED',
        message: 'Product is not enabled for this tenant',
      };
    }
  }

  const effectivePermissions = computeEffectivePermissions({
    role,
    enabledProducts,
    permissionLookup,
  });

  if (!effectivePermissions.includes(requiredPermission)) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Insufficient tenant permissions',
    };
  }

  return { allowed: true, subscriptionWarning };
}

export function isTenantRoutePath(path: string): boolean {
  return /^\/v1\/tenants(?:\/|$)/.test(path);
}

export function hashInvitationToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = canonicalize(entry);
      }
    }
    return sorted;
  }
  return value;
}

export function computeCanonicalRequestHash(payload: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalize(payload)))
    .digest('hex');
}

export function computeIdempotencyScopeHash(params: {
  actorUid: string;
  routeKey: string;
  scopeId: string;
  idempotencyKey: string;
}): string {
  return createHash('sha256')
    .update(
      `${params.actorUid}\n${params.routeKey}\n${params.scopeId}\n${params.idempotencyKey}`
    )
    .digest('hex');
}
