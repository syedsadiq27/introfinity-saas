import assert from 'node:assert/strict';
import test from 'node:test';
import { ServiceUnavailableException } from '@nestjs/common';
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
  computeCanonicalRequestHash,
  evaluateTenantAccess,
  hashInvitationToken,
  isTenantRoutePath,
  validateTenantLifecycleTransition,
} from '../src/foundation/tenants/tenant-policy';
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

test('LocalNotificationAdapter fails closed in staging and production', async () => {
  const adapter = new LocalNotificationAdapter({
    appEnv: 'production',
    port: 3001,
    corsOrigins: [],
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
