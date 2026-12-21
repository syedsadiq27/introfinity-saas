import assert from 'node:assert/strict';
import test from 'node:test';
import { ServiceUnavailableException } from '@nestjs/common';
import {
  computePlatformOverview,
  formatProductKeyLabel,
} from '../src/foundation/tenants/platform-overview-policy';
import {
  FOUNDATION_TENANT_PERMISSIONS,
  OWNER_ROLE_ID,
  type SubscriptionStatus,
  type TenantMembershipRecord,
  type TenantRecord,
  type TenantRoleRecord,
  type TenantStatus,
  type TenantSubscriptionRecord,
} from '../src/foundation/tenants/tenant.types';
import {
  computeCallerEnabledProducts,
  computeCanonicalRequestHash,
  computeEffectivePermissions,
  evaluateTenantAccess,
  hashInvitationToken,
  isTenantRoutePath,
  validateTenantLifecycleTransition,
} from '../src/foundation/tenants/tenant-policy';
import { resolveDomainTopology } from '../src/config/domain-policy';
import { createDefaultSecurityEnv } from '../src/config/env';
import { LocalNotificationAdapter } from '../src/infrastructure/notifications/notification.adapter';

const BASE_TENANT: TenantRecord = {
  tenantId: 'ten-1',
  name: 'Alpha Gym',
  slug: 'alpha-gym',
  status: 'active',
  activeOwnerCount: 1,
  createdByUid: 'admin-1',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const BASE_SUB: TenantSubscriptionRecord = {
  subscriptionId: 'current',
  tenantId: 'ten-1',
  planCode: 'starter',
  status: 'active',
  enabledProducts: [],
  effectiveFrom: '2026-01-01T00:00:00.000Z',
  effectiveUntil: null,
  updatedByUid: 'admin-1',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const BASE_MEMBERSHIP: TenantMembershipRecord = {
  uid: 'owner-1',
  tenantId: 'ten-1',
  roleId: OWNER_ROLE_ID,
  status: 'active',
  scope: { type: 'tenant' },
  invitedByUid: 'admin-1',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const OWNER_ROLE: TenantRoleRecord = {
  roleId: OWNER_ROLE_ID,
  tenantId: 'ten-1',
  name: 'Owner',
  isSystem: true,
  permissions: [...FOUNDATION_TENANT_PERMISSIONS],
  catalogVersion: 1,
  status: 'active',
};

const STAFF_ROLE: TenantRoleRecord = {
  roleId: 'front-desk',
  tenantId: 'ten-1',
  name: 'Front Desk',
  isSystem: false,
  permissions: ['tenant:settings:read', 'tenant:subscription:read'],
  catalogVersion: 1,
  status: 'active',
};

test('validateTenantLifecycleTransition enforces approved state transitions', async (t) => {
  const cases: Array<{
    name: string;
    from: TenantStatus;
    to: TenantStatus;
    reason?: string;
    activeOwnerCount?: number;
    valid: boolean;
  }> = [
    {
      name: 'pending -> archived allowed',
      from: 'pending',
      to: 'archived',
      valid: true,
    },
    {
      name: 'pending -> active rejected via lifecycle endpoint',
      from: 'pending',
      to: 'active',
      valid: false,
    },
    {
      name: 'pending -> suspended rejected',
      from: 'pending',
      to: 'suspended',
      valid: false,
    },
    {
      name: 'active -> suspended allowed',
      from: 'active',
      to: 'suspended',
      valid: true,
    },
    {
      name: 'suspended -> active allowed',
      from: 'suspended',
      to: 'active',
      valid: true,
    },
    {
      name: 'active -> archived allowed',
      from: 'active',
      to: 'archived',
      valid: true,
    },
    {
      name: 'archived -> active without reason rejected',
      from: 'archived',
      to: 'active',
      valid: false,
    },
    {
      name: 'archived -> active with reason and active owner allowed',
      from: 'archived',
      to: 'active',
      reason: 'Owner requested audited reactivation',
      activeOwnerCount: 1,
      valid: true,
    },
    {
      name: 'archived -> active with zero active owners rejected',
      from: 'archived',
      to: 'active',
      reason: 'Ownerless reactivation attempt',
      activeOwnerCount: 0,
      valid: false,
    },
    {
      name: 'suspended -> active with zero active owners rejected',
      from: 'suspended',
      to: 'active',
      activeOwnerCount: 0,
      valid: false,
    },
    {
      name: 'no-op active -> active rejected',
      from: 'active',
      to: 'active',
      valid: false,
    },
  ];

  for (const testCase of cases) {
    await t.test(testCase.name, () => {
      const result = validateTenantLifecycleTransition(
        testCase.from,
        testCase.to,
        testCase.reason,
        testCase.activeOwnerCount
      );
      assert.equal(result.valid, testCase.valid);
    });
  }
});

test('evaluateTenantAccess enforces tenant lifecycle and subscription precedence', async (t) => {
  const cases: Array<{
    name: string;
    tenantStatus?: TenantStatus | null;
    subStatus?: SubscriptionStatus | null;
    membershipStatus?: TenantMembershipRecord['status'] | null;
    role?: TenantRoleRecord | null;
    allowOwnerException?: boolean;
    expectedAllowed: boolean;
    expectedWarning?: boolean;
  }> = [
    {
      name: 'denies non-existent tenant with FORBIDDEN (anti-enumeration)',
      tenantStatus: null,
      subStatus: 'active',
      membershipStatus: 'active',
      role: OWNER_ROLE,
      expectedAllowed: false,
    },
    {
      name: 'denies missing membership',
      tenantStatus: 'active',
      subStatus: 'active',
      membershipStatus: null,
      role: OWNER_ROLE,
      expectedAllowed: false,
    },
    {
      name: 'denies suspended membership',
      tenantStatus: 'active',
      subStatus: 'active',
      membershipStatus: 'suspended',
      role: OWNER_ROLE,
      expectedAllowed: false,
    },
    {
      name: 'denies pending tenant even for owner',
      tenantStatus: 'pending',
      subStatus: 'trial',
      membershipStatus: 'active',
      role: OWNER_ROLE,
      allowOwnerException: true,
      expectedAllowed: false,
    },
    {
      name: 'denies archived tenant even for owner',
      tenantStatus: 'archived',
      subStatus: 'active',
      membershipStatus: 'active',
      role: OWNER_ROLE,
      allowOwnerException: true,
      expectedAllowed: false,
    },
    {
      name: 'denies suspended tenant on ordinary route',
      tenantStatus: 'suspended',
      subStatus: 'active',
      membershipStatus: 'active',
      role: OWNER_ROLE,
      allowOwnerException: false,
      expectedAllowed: false,
    },
    {
      name: 'allows owner subscription read on suspended tenant',
      tenantStatus: 'suspended',
      subStatus: 'suspended',
      membershipStatus: 'active',
      role: OWNER_ROLE,
      allowOwnerException: true,
      expectedAllowed: true,
      expectedWarning: false,
    },
    {
      name: 'denies non-owner staff on suspended tenant subscription read',
      tenantStatus: 'suspended',
      subStatus: 'suspended',
      membershipStatus: 'active',
      role: STAFF_ROLE,
      allowOwnerException: true,
      expectedAllowed: false,
    },
    {
      name: 'allows active tenant with past_due subscription and sets warning',
      tenantStatus: 'active',
      subStatus: 'past_due',
      membershipStatus: 'active',
      role: OWNER_ROLE,
      expectedAllowed: true,
      expectedWarning: true,
    },
    {
      name: 'denies canceled subscription on ordinary route',
      tenantStatus: 'active',
      subStatus: 'canceled',
      membershipStatus: 'active',
      role: OWNER_ROLE,
      allowOwnerException: false,
      expectedAllowed: false,
    },
    {
      name: 'allows owner subscription read on canceled subscription',
      tenantStatus: 'active',
      subStatus: 'canceled',
      membershipStatus: 'active',
      role: OWNER_ROLE,
      allowOwnerException: true,
      expectedAllowed: true,
      expectedWarning: false,
    },
  ];

  for (const testCase of cases) {
    await t.test(testCase.name, () => {
      const decision = evaluateTenantAccess({
        tenant:
          testCase.tenantStatus === null
            ? null
            : { ...BASE_TENANT, status: testCase.tenantStatus ?? 'active' },
        subscription:
          testCase.subStatus === null
            ? null
            : { ...BASE_SUB, status: testCase.subStatus ?? 'active' },
        membership:
          testCase.membershipStatus === null
            ? null
            : {
                ...BASE_MEMBERSHIP,
                status: testCase.membershipStatus ?? 'active',
              },
        role: testCase.role ?? OWNER_ROLE,
        requiredPermission: 'tenant:subscription:read',
        allowOwnerWhenSuspendedOrCanceled: testCase.allowOwnerException,
      });
      assert.equal(decision.allowed, testCase.expectedAllowed);
      if (decision.allowed && testCase.expectedWarning !== undefined) {
        assert.equal(decision.subscriptionWarning, testCase.expectedWarning);
      }
    });
  }
});

test('canonical request hash is key-order independent and token hash is SHA-256 hex', () => {
  const hashA = computeCanonicalRequestHash({
    b: 2,
    a: { z: 'x', y: 'w' },
  });
  const hashB = computeCanonicalRequestHash({
    a: { y: 'w', z: 'x' },
    b: 2,
  });
  assert.equal(hashA, hashB);
  assert.match(hashInvitationToken('raw-secret-token'), /^[a-f0-9]{64}$/);
});

test('isTenantRoutePath matches /v1/tenants routes strictly', () => {
  assert.equal(isTenantRoutePath('/v1/tenants'), true);
  assert.equal(isTenantRoutePath('/v1/tenants/ten-1'), true);
  assert.equal(isTenantRoutePath('/v1/tenants/ten-1/roles'), true);
  assert.equal(isTenantRoutePath('/v1/tenant'), false);
  assert.equal(isTenantRoutePath('/v1/platform/tenants'), false);
  assert.equal(isTenantRoutePath('/v1/invitations/accept'), false);
});

test('evaluateTenantAccess enforces 4-layer product entitlements, fail-closed unknown permissions, and never grants platform permissions', () => {
  const registeredProductMap = new Map<string, string | null>([
    ...FOUNDATION_TENANT_PERMISSIONS.map(
      (p) => [p, null] as [string, string | null]
    ),
    ['tenant:branches:read', null],
    ['product:settings:read', 'product'],
  ]);
  const permissionLookup = {
    isRegistered: (permission: string) => registeredProductMap.has(permission),
    getProductKey: (permission: string) => registeredProductMap.get(permission),
    getOwnerEffectivePermissions: (enabledProducts: readonly string[]) =>
      [...registeredProductMap.entries()]
        .filter(
          ([, productKey]) =>
            productKey === null || enabledProducts.includes(productKey)
        )
        .map(([key]) => key),
  };

  const sharedOwnerDecision = evaluateTenantAccess({
    tenant: BASE_TENANT,
    subscription: { ...BASE_SUB, enabledProducts: [] },
    membership: BASE_MEMBERSHIP,
    role: OWNER_ROLE,
    requiredPermission: 'tenant:branches:read',
    permissionLookup,
  });
  assert.equal(sharedOwnerDecision.allowed, true);

  const disabledProductOwnerDecision = evaluateTenantAccess({
    tenant: BASE_TENANT,
    subscription: { ...BASE_SUB, enabledProducts: [] },
    membership: BASE_MEMBERSHIP,
    role: OWNER_ROLE,
    requiredPermission: 'product:settings:read',
    permissionLookup,
  });
  assert.equal(disabledProductOwnerDecision.allowed, false);
  if (!disabledProductOwnerDecision.allowed) {
    assert.equal(
      disabledProductOwnerDecision.code,
      'PRODUCT_ENTITLEMENT_REQUIRED'
    );
  }

  const productStaffRole: TenantRoleRecord = {
    ...STAFF_ROLE,
    permissions: ['tenant:settings:read', 'product:settings:read'],
  };
  const disabledProductStaffDecision = evaluateTenantAccess({
    tenant: BASE_TENANT,
    subscription: { ...BASE_SUB, enabledProducts: [] },
    membership: { ...BASE_MEMBERSHIP, roleId: productStaffRole.roleId },
    role: productStaffRole,
    requiredPermission: 'product:settings:read',
    permissionLookup,
  });
  assert.equal(disabledProductStaffDecision.allowed, false);
  if (!disabledProductStaffDecision.allowed) {
    assert.equal(
      disabledProductStaffDecision.code,
      'PRODUCT_ENTITLEMENT_REQUIRED'
    );
  }

  const enabledProductOwnerDecision = evaluateTenantAccess({
    tenant: BASE_TENANT,
    subscription: { ...BASE_SUB, enabledProducts: ['product'] },
    membership: BASE_MEMBERSHIP,
    role: OWNER_ROLE,
    requiredPermission: 'product:settings:read',
    permissionLookup,
  });
  assert.equal(enabledProductOwnerDecision.allowed, true);

  const enabledProductStaffDecision = evaluateTenantAccess({
    tenant: BASE_TENANT,
    subscription: { ...BASE_SUB, enabledProducts: ['product'] },
    membership: { ...BASE_MEMBERSHIP, roleId: productStaffRole.roleId },
    role: productStaffRole,
    requiredPermission: 'product:settings:read',
    permissionLookup,
  });
  assert.equal(enabledProductStaffDecision.allowed, true);

  const staffWithoutStoredPermDecision = evaluateTenantAccess({
    tenant: BASE_TENANT,
    subscription: { ...BASE_SUB, enabledProducts: ['product'] },
    membership: { ...BASE_MEMBERSHIP, roleId: STAFF_ROLE.roleId },
    role: STAFF_ROLE,
    requiredPermission: 'product:settings:read',
    permissionLookup,
  });
  assert.equal(staffWithoutStoredPermDecision.allowed, false);

  const unknownPermDecision = evaluateTenantAccess({
    tenant: BASE_TENANT,
    subscription: { ...BASE_SUB, enabledProducts: ['product'] },
    membership: BASE_MEMBERSHIP,
    role: OWNER_ROLE,
    requiredPermission: 'unregistered:action:read',
    permissionLookup,
  });
  assert.equal(unknownPermDecision.allowed, false);

  const platformDecision = evaluateTenantAccess({
    tenant: BASE_TENANT,
    subscription: { ...BASE_SUB, enabledProducts: ['product'] },
    membership: BASE_MEMBERSHIP,
    role: OWNER_ROLE,
    requiredPermission: 'platform:tenants:create',
    permissionLookup,
  });
  assert.equal(platformDecision.allowed, false);
});

test('workspace context policy filters effective permissions and caller-relevant products while enforcing lifecycle and membership checks', () => {
  const permissionLookup = {
    isRegistered: (p: string) =>
      p === 'tenant:customers:read' ||
      p === 'gym:plans:read' ||
      p === 'spa:bookings:read',
    getProductKey: (p: string) => {
      if (p.startsWith('gym:')) {
        return 'gym';
      }
      if (p.startsWith('spa:')) {
        return 'spa';
      }
      return null;
    },
    getOwnerEffectivePermissions: (enabled: readonly string[]) => [
      'tenant:customers:read',
      ...(enabled.includes('gym') ? ['gym:plans:read'] : []),
      ...(enabled.includes('spa') ? ['spa:bookings:read'] : []),
    ],
  };

  const frontDeskRole: TenantRoleRecord = {
    roleId: 'role-fd',
    tenantId: 'ten-1',
    name: 'Front Desk',
    isSystem: false,
    permissions: [
      'tenant:customers:read',
      'gym:plans:read',
      'spa:bookings:read',
      'unknown:perm:read',
    ],
    catalogVersion: 1,
    status: 'active',
  };

  const allowed = evaluateTenantAccess({
    tenant: BASE_TENANT,
    subscription: { ...BASE_SUB, enabledProducts: ['gym'] },
    membership: { ...BASE_MEMBERSHIP, roleId: 'role-fd' },
    role: frontDeskRole,
    permissionLookup,
  });
  assert.deepEqual(allowed, { allowed: true, subscriptionWarning: false });

  const deniedSuspended = evaluateTenantAccess({
    tenant: { ...BASE_TENANT, status: 'suspended' },
    subscription: { ...BASE_SUB, enabledProducts: ['gym'] },
    membership: { ...BASE_MEMBERSHIP, roleId: 'role-fd' },
    role: frontDeskRole,
    permissionLookup,
  });
  assert.equal(deniedSuspended.allowed, false);

  const effective = computeEffectivePermissions({
    role: frontDeskRole,
    enabledProducts: ['gym'],
    permissionLookup,
  });
  assert.deepEqual(effective, ['tenant:customers:read', 'gym:plans:read']);

  const callerProducts = computeCallerEnabledProducts({
    role: frontDeskRole,
    enabledProducts: ['gym', 'spa'],
    effectivePermissions: effective,
    permissionLookup,
  });
  assert.deepEqual(callerProducts, ['gym']);
});

test('LocalNotificationAdapter fails closed in staging and production', async () => {
  const adapter = new LocalNotificationAdapter({
    appEnv: 'production',
    port: 3001,
    corsOrigins: [],
    domainConfig: resolveDomainTopology(),
    ...createDefaultSecurityEnv('production'),
    firebaseProjectId: 'real-prod-id',
  });

  await assert.rejects(
    () =>
      adapter.sendInvitation({
        recipientEmail: 'owner@example.com',
        tenantId: 'ten-1',
        tenantName: 'Alpha',
        invitationId: 'inv-1',
        kind: 'owner_bootstrap',
        rawToken: 'secret-token-value',
        expiresAt: '2026-12-31T00:00:00.000Z',
      }),
    (err: unknown) => err instanceof ServiceUnavailableException
  );
});

test('computePlatformOverview aggregates tenant statuses, subscriptions, upcoming expirations, and product-independent adoption', () => {
  const now = new Date('2026-12-20T00:00:00.000Z');
  const summary = computePlatformOverview({
    now,
    registeredProductKeys: ['alpha_suite', 'beta_tools'],
    entries: [
      {
        tenant: { ...BASE_TENANT, tenantId: 't-1', status: 'active' },
        subscription: {
          subscriptionId: 'current',
          tenantId: 't-1',
          planCode: 'pro',
          status: 'active',
          enabledProducts: ['alpha_suite'],
          effectiveFrom: '2026-01-01T00:00:00.000Z',
          effectiveUntil: '2026-12-28T00:00:00.000Z',
          updatedByUid: 'admin-1',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      },
      {
        tenant: {
          ...BASE_TENANT,
          tenantId: 't-2',
          name: 'Pending Org',
          slug: 'pending-org',
          status: 'pending',
        },
        subscription: {
          subscriptionId: 'current',
          tenantId: 't-2',
          planCode: 'starter',
          status: 'trial',
          enabledProducts: ['alpha_suite', 'beta_tools'],
          effectiveFrom: '2026-12-01T00:00:00.000Z',
          effectiveUntil: '2027-03-01T00:00:00.000Z',
          updatedByUid: 'admin-1',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      },
      {
        tenant: {
          ...BASE_TENANT,
          tenantId: 't-3',
          name: 'Archived Org',
          slug: 'archived-org',
          status: 'archived',
        },
        subscription: {
          subscriptionId: 'current',
          tenantId: 't-3',
          planCode: 'starter',
          status: 'canceled',
          enabledProducts: ['alpha_suite'],
          effectiveFrom: '2025-01-01T00:00:00.000Z',
          effectiveUntil: '2026-12-21T00:00:00.000Z',
          updatedByUid: 'admin-1',
          updatedAt: '2025-01-01T00:00:00.000Z',
        },
      },
    ],
  });

  assert.deepEqual(summary.tenantCounts, {
    total: 3,
    active: 1,
    pending: 1,
    suspended: 0,
    archived: 1,
  });
  assert.deepEqual(summary.subscriptionCounts, {
    trial: 1,
    active: 1,
    past_due: 0,
    suspended: 0,
    canceled: 1,
    missing: 0,
  });
  assert.equal(summary.upcomingExpirations.length, 1);
  assert.equal(summary.upcomingExpirations[0]?.tenantId, 't-1');
  assert.equal(summary.upcomingExpirations[0]?.daysRemaining, 8);
  assert.deepEqual(summary.productAdoption, [
    {
      productKey: 'alpha_suite',
      label: formatProductKeyLabel('alpha_suite'),
      enabledTenantCount: 2,
      activeTenantCount: 1,
    },
    {
      productKey: 'beta_tools',
      label: formatProductKeyLabel('beta_tools'),
      enabledTenantCount: 1,
      activeTenantCount: 0,
    },
  ]);
});
