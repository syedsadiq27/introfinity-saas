import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateCustomerSelfAccess,
  evaluatePairedDelegation,
  FOUNDATION_PERMISSION_CATALOG,
  getPermissionCatalogResponse,
  PermissionCatalogRegistry,
  scopeCovers,
  validateCustomRolePermissions,
} from '../src/foundation/access-control/access-policy';
import type {
  TenantRecord,
  TenantScope,
  TenantSubscriptionRecord,
} from '../src/foundation/tenants/tenant.types';

const ACTIVE_TENANT: TenantRecord = {
  tenantId: 'ten-alpha',
  name: 'Alpha Fitness',
  slug: 'alpha-fitness',
  status: 'active',
  activeOwnerCount: 1,
  createdByUid: 'admin-1',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const ACTIVE_SUB: TenantSubscriptionRecord = {
  subscriptionId: 'current',
  tenantId: 'ten-alpha',
  planCode: 'pro',
  status: 'active',
  enabledProducts: [],
  effectiveFrom: '2026-01-01T00:00:00.000Z',
  effectiveUntil: null,
  updatedByUid: 'admin-1',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

test('permission catalog rejects unknown, platform, and owner-only permissions for custom roles', () => {
  const catalog = getPermissionCatalogResponse();
  assert.equal(catalog.catalogVersion, 1);
  const transferEntry = catalog.permissions.find(
    (entry) => entry.key === 'tenant:ownership:transfer'
  );
  assert.equal(transferEntry?.delegable, false);

  const valid = validateCustomRolePermissions([
    'tenant:settings:read',
    'tenant:memberships:read',
  ]);
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.normalized, [
    'tenant:memberships:read',
    'tenant:settings:read',
  ]);

  for (const invalidKey of [
    'tenant:ownership:transfer',
    'platform:tenants:create',
    'gym:unknown:action',
  ]) {
    const result = validateCustomRolePermissions([
      'tenant:settings:read',
      invalidKey,
    ]);
    assert.equal(result.valid, false);
    assert.deepEqual(result.invalidKeys, [invalidKey]);
  }
});

test('PermissionCatalogRegistry enforces product entitlements, separation of registered/stored/effective permissions, and freezes after init', () => {
  const registry = new PermissionCatalogRegistry(FOUNDATION_PERMISSION_CATALOG);

  registry.register([
    {
      key: 'tenant:shared:read',
      scope: 'tenant',
      productKey: null,
      delegable: true,
      description: 'Read shared items',
    },
  ]);

  registry.registerProduct('alpha', [
    {
      key: 'alpha:items:read',
      scope: 'tenant',
      delegable: true,
      description: 'Read alpha items',
    },
  ]);

  assert.equal(registry.isRegistered('tenant:shared:read'), true);
  assert.equal(registry.isRegistered('alpha:items:read'), true);
  assert.equal(registry.isRegisteredProductKey('alpha'), true);
  assert.equal(registry.isRegisteredProductKey('unknown'), false);
  assert.equal(registry.getPermissionProductKey('tenant:shared:read'), null);
  assert.equal(registry.getPermissionProductKey('alpha:items:read'), 'alpha');
  assert.equal(registry.getPermissionProductKey('unknown:perm'), undefined);

  assert.equal(registry.isEntitled('tenant:shared:read', []), true);
  assert.equal(registry.isEntitled('alpha:items:read', []), false);
  assert.equal(registry.isEntitled('alpha:items:read', ['alpha']), true);
  assert.equal(registry.isEntitled('unknown:perm', ['alpha']), false);

  assert.equal(registry.isDelegable('alpha:items:read', []), false);
  assert.equal(registry.isDelegable('alpha:items:read', ['alpha']), true);

  assert.equal(
    registry.getOwnerEffectivePermissions([]).includes('tenant:shared:read'),
    true
  );
  assert.equal(
    registry.getOwnerEffectivePermissions([]).includes('alpha:items:read'),
    false
  );
  assert.equal(
    registry
      .getOwnerEffectivePermissions(['alpha'])
      .includes('alpha:items:read'),
    true
  );

  const storedRolePermissions = [
    'tenant:shared:read',
    'alpha:items:read',
    'unknown:stale:perm',
  ];
  assert.deepEqual(
    registry.filterEffectivePermissions(storedRolePermissions, []),
    ['tenant:shared:read']
  );
  assert.deepEqual(
    registry.filterEffectivePermissions(storedRolePermissions, ['alpha']),
    ['alpha:items:read', 'tenant:shared:read']
  );
  assert.deepEqual(
    registry
      .listForProducts([])
      .some((entry) => entry.key === 'alpha:items:read'),
    false
  );
  assert.deepEqual(
    registry
      .listForProducts(['alpha'])
      .some((entry) => entry.key === 'alpha:items:read'),
    true
  );

  assert.throws(
    () =>
      registry.registerProduct('alpha', [
        {
          key: 'beta:mismatch:read',
          scope: 'tenant',
          delegable: true,
          description: 'Mismatched productKey',
        },
      ]),
    /must start with 'alpha:'/
  );

  assert.throws(
    () =>
      registry.register([
        {
          key: 'alpha:items:read',
          scope: 'tenant',
          productKey: 'alpha',
          delegable: true,
          description: 'Duplicate item read',
        },
      ]),
    /Duplicate permission registration/
  );

  assert.throws(
    () =>
      registry.register([
        {
          key: 'platform:tenants:create',
          scope: 'tenant',
          productKey: null,
          delegable: false,
          description: 'Forbidden platform registration',
        },
      ]),
    /Platform permissions cannot be registered/
  );

  registry.freeze();
  assert.equal(registry.isFrozen(), true);
  assert.throws(
    () =>
      registry.register([
        {
          key: 'alpha:items:write',
          scope: 'tenant',
          productKey: 'alpha',
          delegable: true,
          description: 'Late registration',
        },
      ]),
    /frozen/
  );

  assert.equal(
    registry
      .getOwnerEffectivePermissions(['alpha'])
      .some((key) => key.startsWith('platform:')),
    false
  );
});

test('evaluatePairedDelegation enforces paired permission-to-scope associations and blocks cross-branch combinations', async (t) => {
  const multiBranchActor = [
    {
      permissions: ['tenant:settings:read', 'tenant:memberships:invite'],
      scope: { type: 'branches', branchIds: ['branch-a'] } as TenantScope,
    },
    {
      permissions: ['tenant:audit:read', 'tenant:memberships:invite'],
      scope: { type: 'branches', branchIds: ['branch-b'] } as TenantScope,
    },
  ];

  const cases: Array<{
    name: string;
    targetPermissions: string[];
    targetScope: TenantScope;
    expectedAllowed: boolean;
  }> = [
    {
      name: 'allows P1 on branch-a where actor holds (P1, branch-a)',
      targetPermissions: ['tenant:settings:read'],
      targetScope: { type: 'branches', branchIds: ['branch-a'] },
      expectedAllowed: true,
    },
    {
      name: 'denies P1 on branch-b even though actor holds P1 on branch-a and P2 on branch-b',
      targetPermissions: ['tenant:settings:read'],
      targetScope: { type: 'branches', branchIds: ['branch-b'] },
      expectedAllowed: false,
    },
    {
      name: 'denies P1 across [branch-a, branch-b] combined scope',
      targetPermissions: ['tenant:settings:read'],
      targetScope: { type: 'branches', branchIds: ['branch-a', 'branch-b'] },
      expectedAllowed: false,
    },
    {
      name: 'allows shared permission across [branch-a, branch-b] when held on each branch',
      targetPermissions: ['tenant:memberships:invite'],
      targetScope: { type: 'branches', branchIds: ['branch-a', 'branch-b'] },
      expectedAllowed: true,
    },
    {
      name: 'denies expanding branch-scoped actor to tenant-wide scope',
      targetPermissions: ['tenant:memberships:invite'],
      targetScope: { type: 'tenant' },
      expectedAllowed: false,
    },
    {
      name: 'denies unheld permission even on held branch',
      targetPermissions: ['tenant:settings:write'],
      targetScope: { type: 'branches', branchIds: ['branch-a'] },
      expectedAllowed: false,
    },
  ];

  for (const testCase of cases) {
    await t.test(testCase.name, () => {
      const decision = evaluatePairedDelegation({
        actorGrants: multiBranchActor,
        targetPermissions: testCase.targetPermissions,
        targetScope: testCase.targetScope,
      });
      assert.equal(decision.allowed, testCase.expectedAllowed);
    });
  }

  assert.equal(
    scopeCovers({ type: 'tenant' }, { type: 'branches', branchIds: ['b1'] }),
    true
  );
  assert.equal(
    scopeCovers({ type: 'branches', branchIds: ['b1'] }, { type: 'tenant' }),
    false
  );
});

test('evaluateCustomerSelfAccess binds customer access strictly to verifiedUid independently of staff roles', async (t) => {
  const cases = [
    {
      name: 'allows verified own active customer link',
      tenant: ACTIVE_TENANT,
      subscription: ACTIVE_SUB,
      customerLink: {
        customerId: 'cust-1',
        tenantId: 'ten-alpha',
        linkedUid: 'uid-dual',
        status: 'active' as const,
      },
      verifiedUid: 'uid-dual',
      expectedAllowed: true,
      expectedWarning: false,
    },
    {
      name: 'allows own customer link on past_due subscription with warning',
      tenant: ACTIVE_TENANT,
      subscription: { ...ACTIVE_SUB, status: 'past_due' as const },
      customerLink: {
        customerId: 'cust-1',
        tenantId: 'ten-alpha',
        linkedUid: 'uid-dual',
        status: 'active' as const,
      },
      verifiedUid: 'uid-dual',
      expectedAllowed: true,
      expectedWarning: true,
    },
    {
      name: 'denies another customer record (ID substitution)',
      tenant: ACTIVE_TENANT,
      subscription: ACTIVE_SUB,
      customerLink: {
        customerId: 'cust-2',
        tenantId: 'ten-alpha',
        linkedUid: 'uid-other',
        status: 'active' as const,
      },
      verifiedUid: 'uid-dual',
      expectedAllowed: false,
    },
    {
      name: 'denies unlinked customer record',
      tenant: ACTIVE_TENANT,
      subscription: ACTIVE_SUB,
      customerLink: {
        customerId: 'cust-1',
        tenantId: 'ten-alpha',
        linkedUid: 'uid-dual',
        status: 'unlinked' as const,
      },
      verifiedUid: 'uid-dual',
      expectedAllowed: false,
    },
    {
      name: 'denies cross-tenant customer record',
      tenant: ACTIVE_TENANT,
      subscription: ACTIVE_SUB,
      customerLink: {
        customerId: 'cust-b',
        tenantId: 'ten-beta',
        linkedUid: 'uid-dual',
        status: 'active' as const,
      },
      verifiedUid: 'uid-dual',
      expectedAllowed: false,
    },
    {
      name: 'denies customer self-service when tenant is suspended',
      tenant: { ...ACTIVE_TENANT, status: 'suspended' as const },
      subscription: ACTIVE_SUB,
      customerLink: {
        customerId: 'cust-1',
        tenantId: 'ten-alpha',
        linkedUid: 'uid-dual',
        status: 'active' as const,
      },
      verifiedUid: 'uid-dual',
      expectedAllowed: false,
    },
  ];

  for (const testCase of cases) {
    await t.test(testCase.name, () => {
      const decision = evaluateCustomerSelfAccess({
        tenant: testCase.tenant,
        subscription: testCase.subscription,
        customerLink: testCase.customerLink,
        verifiedUid: testCase.verifiedUid,
      });
      assert.equal(decision.allowed, testCase.expectedAllowed);
      if (decision.allowed && testCase.expectedWarning !== undefined) {
        assert.equal(decision.subscriptionWarning, testCase.expectedWarning);
      }
    });
  }
});
