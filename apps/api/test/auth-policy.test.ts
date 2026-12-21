import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ExecutionContext } from '@nestjs/common';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  RequireFreshAuth,
  RequirePlatformPermission,
} from '../src/foundation/identity/auth.decorators';
import {
  ALLOWED_FUTURE_CLOCK_SKEW_SECONDS,
  evaluatePlatformAccess,
  extractBearerToken,
  FRESH_AUTH_WINDOW_SECONDS,
  isFreshAuth,
  isPlatformMfaRequired,
  isPlatformRoutePath,
} from '../src/foundation/identity/auth-policy';
import type {
  PlatformAdminRecord,
  VerifiedIdentity,
} from '../src/foundation/identity/identity.types';
import { resolveDomainTopology } from '../src/config/domain-policy';
import { createDefaultSecurityEnv } from '../src/config/env';
import { PlatformAuthGuard } from '../src/foundation/identity/platform-auth.guard';
import {
  RequireTenantPermission,
  TenantContextGuard,
} from '../src/foundation/tenants/tenant-context.guard';
import type { IdentityRepository } from '../src/infrastructure/firebase/identity.repository';
import type { TenantRepository } from '../src/infrastructure/firebase/tenant.repository';

const NOW = 1_760_000_000;

const BASE_IDENTITY: VerifiedIdentity = {
  uid: 'syn-platform-admin',
  email: 'admin@synthetic.example',
  emailVerified: true,
  authTime: NOW - 60,
  signInSecondFactor: 'totp',
};

const BASE_ADMIN: PlatformAdminRecord = {
  uid: 'syn-platform-admin',
  permissions: ['platform:admins:manage', 'platform:tenants:read'],
  status: 'active',
  grantedByUid: 'bootstrap',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

test('extractBearerToken parses only valid Bearer headers', async (t) => {
  const cases: Array<{
    name: string;
    header?: string;
    expected: string | null;
  }> = [
    { name: 'missing header', header: undefined, expected: null },
    { name: 'empty header', header: '', expected: null },
    { name: 'Basic auth rejected', header: 'Basic abc123', expected: null },
    { name: 'Bearer without token', header: 'Bearer ', expected: null },
    {
      name: 'Bearer with trailing garbage',
      header: 'Bearer tok extra',
      expected: null,
    },
    {
      name: 'valid Bearer token',
      header: 'Bearer token.abc',
      expected: 'token.abc',
    },
    {
      name: 'case-insensitive Bearer scheme',
      header: 'bearer token.xyz',
      expected: 'token.xyz',
    },
  ];

  for (const testCase of cases) {
    await t.test(testCase.name, () => {
      assert.equal(extractBearerToken(testCase.header), testCase.expected);
    });
  }
});

test('isFreshAuth enforces now - auth_time <= 300s and rejects invalid or future timestamps beyond tolerance', async (t) => {
  const cases = [
    { name: 'fresh 60s old', authTime: NOW - 60, expected: true },
    {
      name: 'exact 300s boundary allowed',
      authTime: NOW - FRESH_AUTH_WINDOW_SECONDS,
      expected: true,
    },
    {
      name: '301s old denied',
      authTime: NOW - FRESH_AUTH_WINDOW_SECONDS - 1,
      expected: false,
    },
    { name: 'missing auth_time (0) denied', authTime: 0, expected: false },
    { name: 'negative auth_time denied', authTime: -10, expected: false },
    { name: 'NaN auth_time denied', authTime: Number.NaN, expected: false },
    {
      name: 'Infinity auth_time denied',
      authTime: Number.POSITIVE_INFINITY,
      expected: false,
    },
    {
      name: 'exact +30s future skew tolerance allowed',
      authTime: NOW + ALLOWED_FUTURE_CLOCK_SKEW_SECONDS,
      expected: true,
    },
    {
      name: '+31s future skew denied',
      authTime: NOW + ALLOWED_FUTURE_CLOCK_SKEW_SECONDS + 1,
      expected: false,
    },
    {
      name: 'far future auth_time denied',
      authTime: NOW + 3600,
      expected: false,
    },
  ];

  for (const testCase of cases) {
    await t.test(testCase.name, () => {
      assert.equal(isFreshAuth(testCase.authTime, NOW), testCase.expected);
    });
  }
});

test('isPlatformMfaRequired enables MFA in staging and production only', () => {
  assert.equal(isPlatformMfaRequired('local'), false);
  assert.equal(isPlatformMfaRequired('test'), false);
  assert.equal(isPlatformMfaRequired('staging'), true);
  assert.equal(isPlatformMfaRequired('production'), true);
});

test('PlatformAuthGuard fails closed on /v1/platform/* routes missing authorization metadata', async () => {
  assert.equal(isPlatformRoutePath('/v1/platform'), true);
  assert.equal(isPlatformRoutePath('/v1/platform/tenants'), true);
  assert.equal(isPlatformRoutePath('/v1/me'), false);
  assert.equal(isPlatformRoutePath('/v1/platform-public'), false);

  const guard = new PlatformAuthGuard(
    new Reflector(),
    {
      appEnv: 'test',
      port: 3001,
      corsOrigins: [],
      domainConfig: resolveDomainTopology(),
      ...createDefaultSecurityEnv('test'),
      firebaseProjectId: 'demo-fast-and-fit',
      firestoreEmulatorHost: '127.0.0.1:8080',
      firebaseAuthEmulatorHost: '127.0.0.1:9099',
      firebaseStorageEmulatorHost: '127.0.0.1:9199',
    },
    {
      getPlatformAdmin: async () => null,
    } as unknown as IdentityRepository
  );

  class UnannotatedPlatformController {
    handle() {}
  }

  const fakeContext = {
    getHandler: () => UnannotatedPlatformController.prototype.handle,
    getClass: () => UnannotatedPlatformController,
    switchToHttp: () => ({
      getRequest: () => ({
        baseUrl: '',
        path: '/v1/platform/unannotated',
        identity: BASE_IDENTITY,
      }),
    }),
  } as unknown as ExecutionContext;

  await assert.rejects(
    () => guard.canActivate(fakeContext),
    (err: unknown) =>
      err instanceof ForbiddenException &&
      (err.getResponse() as { code?: string }).code === 'FORBIDDEN'
  );
});

test('PlatformAuthGuard and TenantContextGuard enforce FRESH_AUTH_REQUIRED and fail-closed tenant routing', async () => {
  const staleIdentity: VerifiedIdentity = {
    ...BASE_IDENTITY,
    authTime: Math.floor(Date.now() / 1000) - FRESH_AUTH_WINDOW_SECONDS - 60,
  };

  const platformGuard = new PlatformAuthGuard(
    new Reflector(),
    {
      appEnv: 'test',
      port: 3001,
      corsOrigins: [],
      domainConfig: resolveDomainTopology(),
      ...createDefaultSecurityEnv('test'),
      firebaseProjectId: 'demo-fast-and-fit',
      firestoreEmulatorHost: '127.0.0.1:8080',
      firebaseAuthEmulatorHost: '127.0.0.1:9099',
      firebaseStorageEmulatorHost: '127.0.0.1:9199',
    },
    {
      getPlatformAdmin: async () => BASE_ADMIN,
    } as unknown as IdentityRepository
  );

  class FreshPlatformController {
    @RequirePlatformPermission('platform:admins:manage')
    @RequireFreshAuth()
    mutate() {}
  }

  const platformCtx = {
    getHandler: () => FreshPlatformController.prototype.mutate,
    getClass: () => FreshPlatformController,
    switchToHttp: () => ({
      getRequest: () => ({
        baseUrl: '',
        path: '/v1/platform/admins',
        identity: staleIdentity,
      }),
    }),
  } as unknown as ExecutionContext;

  await assert.rejects(
    () => platformGuard.canActivate(platformCtx),
    (err: unknown) =>
      err instanceof ForbiddenException &&
      (err.getResponse() as { code?: string }).code === 'FRESH_AUTH_REQUIRED'
  );

  const tenantGuard = new TenantContextGuard(new Reflector(), {
    loadTenantContext: async () => ({
      tenant: {
        tenantId: 'ten-1',
        slug: 'ten-1',
        name: 'Ten 1',
        status: 'active',
        activeOwnerCount: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        createdByUid: 'syn-admin',
      },
      subscription: {
        planCode: 'standard',
        status: 'active',
        updatedAt: '2026-01-01T00:00:00.000Z',
        updatedByUid: 'syn-admin',
      },
      membership: {
        uid: staleIdentity.uid,
        tenantId: 'ten-1',
        roleId: 'owner',
        status: 'active',
        scope: { type: 'tenant', branchIds: [] },
        invitedByUid: 'syn-admin',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      role: {
        roleId: 'owner',
        tenantId: 'ten-1',
        name: 'Owner',
        description: 'Owner',
        permissions: ['tenant:ownership:transfer'],
        isSystem: true,
        status: 'active',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        createdByUid: 'system',
      },
    }),
  } as unknown as TenantRepository);

  class UnannotatedTenantController {
    handle() {}
  }

  const unannotatedTenantCtx = {
    getHandler: () => UnannotatedTenantController.prototype.handle,
    getClass: () => UnannotatedTenantController,
    switchToHttp: () => ({
      getRequest: () => ({
        baseUrl: '',
        path: '/v1/tenants/ten-1/unannotated',
        params: { tenantId: 'ten-1' },
        identity: BASE_IDENTITY,
      }),
    }),
  } as unknown as ExecutionContext;

  await assert.rejects(
    () => tenantGuard.canActivate(unannotatedTenantCtx),
    (err: unknown) =>
      err instanceof ForbiddenException &&
      (err.getResponse() as { code?: string }).code === 'FORBIDDEN'
  );

  class FreshTenantOwnerController {
    @RequireTenantPermission('tenant:ownership:transfer')
    @RequireFreshAuth()
    transfer() {}
  }

  const freshTenantCtx = {
    getHandler: () => FreshTenantOwnerController.prototype.transfer,
    getClass: () => FreshTenantOwnerController,
    switchToHttp: () => ({
      getRequest: () => ({
        baseUrl: '',
        path: '/v1/tenants/ten-1/ownership/transfer',
        params: { tenantId: 'ten-1' },
        identity: staleIdentity,
      }),
    }),
  } as unknown as ExecutionContext;

  await assert.rejects(
    () => tenantGuard.canActivate(freshTenantCtx),
    (err: unknown) =>
      err instanceof ForbiddenException &&
      (err.getResponse() as { code?: string }).code === 'FRESH_AUTH_REQUIRED'
  );
});

test('evaluatePlatformAccess enforces permissions, TOTP MFA, and freshness', async (t) => {
  const cases: Array<{
    name: string;
    identity: VerifiedIdentity;
    admin: PlatformAdminRecord | null;
    requireMfa: boolean;
    requireFreshAuth: boolean;
    expectedAllowed: boolean;
    expectedCode?: string;
  }> = [
    {
      name: 'denies non-admin user',
      identity: BASE_IDENTITY,
      admin: null,
      requireMfa: true,
      requireFreshAuth: true,
      expectedAllowed: false,
      expectedCode: 'FORBIDDEN',
    },
    {
      name: 'denies revoked platform admin',
      identity: BASE_IDENTITY,
      admin: { ...BASE_ADMIN, status: 'revoked' },
      requireMfa: true,
      requireFreshAuth: false,
      expectedAllowed: false,
      expectedCode: 'FORBIDDEN',
    },
    {
      name: 'denies admin lacking required permission',
      identity: BASE_IDENTITY,
      admin: { ...BASE_ADMIN, permissions: ['platform:tenants:read'] },
      requireMfa: false,
      requireFreshAuth: false,
      expectedAllowed: false,
      expectedCode: 'FORBIDDEN',
    },
    {
      name: 'denies missing MFA when MFA required',
      identity: { ...BASE_IDENTITY, signInSecondFactor: null },
      admin: BASE_ADMIN,
      requireMfa: true,
      requireFreshAuth: false,
      expectedAllowed: false,
      expectedCode: 'MFA_REQUIRED',
    },
    {
      name: 'denies non-TOTP second factor when MFA required',
      identity: { ...BASE_IDENTITY, signInSecondFactor: 'phone' },
      admin: BASE_ADMIN,
      requireMfa: true,
      requireFreshAuth: false,
      expectedAllowed: false,
      expectedCode: 'MFA_REQUIRED',
    },
    {
      name: 'denies stale auth_time (> 300s) when fresh auth required',
      identity: { ...BASE_IDENTITY, authTime: NOW - 301 },
      admin: BASE_ADMIN,
      requireMfa: true,
      requireFreshAuth: true,
      expectedAllowed: false,
      expectedCode: 'FRESH_AUTH_REQUIRED',
    },
    {
      name: 'allows active admin with TOTP MFA and fresh auth',
      identity: BASE_IDENTITY,
      admin: BASE_ADMIN,
      requireMfa: true,
      requireFreshAuth: true,
      expectedAllowed: true,
    },
  ];

  for (const testCase of cases) {
    await t.test(testCase.name, () => {
      const decision = evaluatePlatformAccess({
        identity: testCase.identity,
        admin: testCase.admin,
        requiredPermissions: ['platform:admins:manage'],
        requireMfa: testCase.requireMfa,
        requireFreshAuth: testCase.requireFreshAuth,
        nowSeconds: NOW,
      });
      assert.equal(decision.allowed, testCase.expectedAllowed);
      if (!decision.allowed) {
        assert.equal(decision.code, testCase.expectedCode);
      }
    });
  }
});
