import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import request from 'supertest';
import { apiErrorEnvelopeSchema } from '../src/common/api-schemas';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
import {
  listAdminsResponseSchema,
  meResponseSchema,
  platformAdminResponseSchema,
  updateMeResponseSchema,
} from '../src/foundation/identity/identity.schemas';
import { IdentityRepository } from '../src/infrastructure/firebase/identity.repository';
import { seedSyntheticEmulator, SYNTHETIC_PASSWORD } from './seed';

const PROJECT_ID = 'demo-fast-and-fit';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';

async function signIn(
  email: string,
  password = SYNTHETIC_PASSWORD
): Promise<string> {
  const res = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    }
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { idToken: string };
  return body.idToken;
}

function buildUnsignedExpiredJwt(): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'none', typ: 'JWT' })
  ).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      aud: PROJECT_ID,
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      sub: 'syn-platform-admin',
      user_id: 'syn-platform-admin',
      iat: 1_500_000_000,
      exp: 1_500_000_060,
      auth_time: 1_500_000_000,
    })
  ).toString('base64url');
  return `${header}.${payload}.`;
}

test('Phase 2 global identity, profile allowlist, platform authorization, revocation, and CORS', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'phase2-test-helper';
  const helperApp =
    getApps().find((candidate) => candidate.name === helperAppName) ??
    initializeApp({ projectId: PROJECT_ID }, helperAppName);
  const adminAuth = getAuth(helperApp);
  const adminDb = getFirestore(helperApp);

  const env = parseEnv({
    APP_ENV: 'test',
    PORT: '3001',
    CORS_ORIGINS: 'http://localhost:3000',
    FIREBASE_PROJECT_ID: PROJECT_ID,
    FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST,
    FIREBASE_STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST,
  });

  const app = await createApp(env);
  await app.init();

  try {
    const adminToken = await signIn('admin@synthetic.example');
    const ownerToken = await signIn('owner-a@synthetic.example');
    const dualToken = await signIn('dual@synthetic.example');

    const unauthenticatedCases: Array<{
      name: string;
      header?: string;
    }> = [
      { name: 'missing Authorization header', header: undefined },
      { name: 'non-Bearer scheme', header: 'Basic dXNlcjpwYXNz' },
      { name: 'malformed Bearer token', header: 'Bearer not-a-jwt' },
      {
        name: 'expired JWT',
        header: `Bearer ${buildUnsignedExpiredJwt()}`,
      },
    ];

    for (const testCase of unauthenticatedCases) {
      await t.test(`GET /v1/me rejects ${testCase.name} with 401`, async () => {
        const req = request(app.getHttpServer()).get('/v1/me');
        if (testCase.header) {
          req.set('Authorization', testCase.header);
        }
        const res = await req.expect(401);
        assert.equal(res.body.error.code, 'UNAUTHENTICATED');
        assert.equal(res.headers['set-cookie'], undefined);
      });
    }

    await t.test(
      'GET /v1/me bootstraps profile for first-login user and preserves coexisting staff+customer discovery',
      async () => {
        await adminAuth.createUser({
          uid: 'syn-first-login',
          email: 'first@synthetic.example',
          emailVerified: true,
          password: SYNTHETIC_PASSWORD,
        });
        const firstToken = await signIn('first@synthetic.example');

        const bootstrapRes = await request(app.getHttpServer())
          .get('/v1/me')
          .set('Authorization', `Bearer ${firstToken}`)
          .expect(200);
        assert.equal(bootstrapRes.body.profile.uid, 'syn-first-login');
        assert.equal(
          bootstrapRes.body.profile.email,
          'first@synthetic.example'
        );
        assert.equal(bootstrapRes.body.profile.status, 'active');
        assert.deepEqual(bootstrapRes.body.tenants, []);

        const dualRes = await request(app.getHttpServer())
          .get('/v1/me')
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(200);
        assert.equal(dualRes.body.profile.uid, 'syn-dual-user');
        assert.equal(dualRes.body.tenants.length, 1);
        assert.deepEqual(dualRes.body.tenants[0].staff, {
          status: 'active',
          roleId: 'front-desk',
        });
        assert.deepEqual(dualRes.body.tenants[0].customer, {
          customerId: 'cust-alpha-1',
          status: 'active',
        });
      }
    );

    await t.test(
      'PATCH /v1/me updates allowlisted displayName and rejects caller-supplied UID/status/role',
      async () => {
        const updated = await request(app.getHttpServer())
          .patch('/v1/me')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ displayName: 'Updated Owner A' })
          .expect(200);
        assert.equal(updated.body.profile.uid, 'syn-tenant-a-owner');
        assert.equal(updated.body.profile.displayName, 'Updated Owner A');

        const forbiddenPayloads = [
          { uid: 'syn-platform-admin', displayName: 'Hijack' },
          { status: 'disabled', displayName: 'Tamper' },
          { permissions: ['platform:admins:manage'], displayName: 'Escalate' },
        ];
        for (const payload of forbiddenPayloads) {
          const res = await request(app.getHttpServer())
            .patch('/v1/me')
            .set('Authorization', `Bearer ${ownerToken}`)
            .send(payload)
            .expect(400);
          assert.equal(res.body.error.code, 'VALIDATION_ERROR');
        }
      }
    );

    await t.test(
      'disabled Firestore application profile is denied with 403 ACCOUNT_DISABLED',
      async () => {
        await adminDb
          .doc('users/syn-tenant-b-owner')
          .update({ status: 'disabled' });
        const disabledToken = await signIn('owner-b@synthetic.example');

        const res = await request(app.getHttpServer())
          .get('/v1/me')
          .set('Authorization', `Bearer ${disabledToken}`)
          .expect(403);
        assert.equal(res.body.error.code, 'ACCOUNT_DISABLED');
      }
    );

    await t.test(
      'platform routes deny non-admins, allow authorized admin lifecycle with audit logs, and block self-revocation',
      async () => {
        await request(app.getHttpServer())
          .get('/v1/platform/admins')
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/platform/admins')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({
            uid: 'syn-tenant-a-owner',
            permissions: ['platform:admins:manage'],
          })
          .expect(403);

        const listRes = await request(app.getHttpServer())
          .get('/v1/platform/admins?limit=10')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        assert.equal(listRes.body.data.length, 1);
        assert.equal(listRes.body.data[0].uid, 'syn-platform-admin');

        await request(app.getHttpServer())
          .post('/v1/platform/admins')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            uid: 'syn-tenant-a-owner',
            permissions: ['platform:unknown:perm'],
          })
          .expect(400);

        const granted = await request(app.getHttpServer())
          .post('/v1/platform/admins')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            uid: 'syn-tenant-a-owner',
            permissions: ['platform:tenants:read'],
          })
          .expect(201);
        assert.equal(granted.body.admin.status, 'active');

        await request(app.getHttpServer())
          .post('/v1/platform/admins')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            uid: 'syn-platform-admin',
            permissions: ['platform:admins:manage', 'platform:tenants:create'],
          })
          .expect(403);

        await request(app.getHttpServer())
          .delete('/v1/platform/admins/syn-platform-admin')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(409);

        const revoked = await request(app.getHttpServer())
          .delete('/v1/platform/admins/syn-tenant-a-owner')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        assert.equal(revoked.body.admin.status, 'revoked');

        const staleOwnerRes = await request(app.getHttpServer())
          .get('/v1/platform/admins')
          .set('Authorization', `Bearer ${ownerToken}`);
        assert.ok(staleOwnerRes.status === 401 || staleOwnerRes.status === 403);

        const freshOwnerToken = await signIn('owner-a@synthetic.example');
        await request(app.getHttpServer())
          .get('/v1/platform/admins')
          .set('Authorization', `Bearer ${freshOwnerToken}`)
          .expect(403);

        const auditSnap = await adminDb.collection('platformAuditLogs').get();
        assert.ok(auditSnap.size >= 2);
      }
    );

    await t.test(
      'last-manager protection survives demotion updates and concurrent mutual demotions',
      async () => {
        await adminAuth.createUser({
          uid: 'syn-second-manager',
          email: 'manager2@synthetic.example',
          emailVerified: true,
          password: SYNTHETIC_PASSWORD,
        });
        await request(app.getHttpServer())
          .post('/v1/platform/admins')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            uid: 'syn-second-manager',
            permissions: ['platform:admins:manage'],
          })
          .expect(201);

        const manager2Token = await signIn('manager2@synthetic.example');

        // Two managers concurrently trying to demote each other must preserve at least one manager.
        const [resA, resB] = await Promise.all([
          request(app.getHttpServer())
            .post('/v1/platform/admins')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
              uid: 'syn-second-manager',
              permissions: ['platform:tenants:read'],
            }),
          request(app.getHttpServer())
            .post('/v1/platform/admins')
            .set('Authorization', `Bearer ${manager2Token}`)
            .send({
              uid: 'syn-platform-admin',
              permissions: ['platform:tenants:read'],
            }),
        ]);

        const statuses = [resA.status, resB.status].sort();
        assert.deepEqual(statuses, [201, 403]);

        // Restore syn-platform-admin as active manager for subsequent subtests.
        const activeAdmins = await adminDb
          .collection('platformAdmins')
          .where('status', '==', 'active')
          .get();
        const activeManagers = activeAdmins.docs.filter((doc) => {
          const perms = doc.get('permissions');
          return (
            Array.isArray(perms) && perms.includes('platform:admins:manage')
          );
        });
        assert.equal(activeManagers.length, 1);

        await adminDb.doc('platformAdmins/syn-platform-admin').update({
          permissions: [
            'platform:admins:manage',
            'platform:tenants:read',
            'platform:tenants:create',
            'platform:tenants:lifecycle',
            'platform:tenants:recover_owner',
            'platform:subscriptions:write',
            'platform:audit:read',
          ],
          status: 'active',
        });
        await adminDb
          .doc('platformAdmins/syn-second-manager')
          .update({ status: 'revoked' });
      }
    );

    await t.test(
      'revoked and disabled Firebase Auth users are rejected on platform routes (checkRevoked: true)',
      async () => {
        await adminAuth.createUser({
          uid: 'syn-temp-admin',
          email: 'temp-admin@synthetic.example',
          emailVerified: true,
          password: SYNTHETIC_PASSWORD,
        });
        await request(app.getHttpServer())
          .post('/v1/platform/admins')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            uid: 'syn-temp-admin',
            permissions: ['platform:admins:manage'],
          })
          .expect(201);

        const tempToken = await signIn('temp-admin@synthetic.example');
        await request(app.getHttpServer())
          .get('/v1/platform/admins')
          .set('Authorization', `Bearer ${tempToken}`)
          .expect(200);

        // Firebase revocation timestamps use 1-second granularity; advance clock past token auth_time.
        await new Promise((resolve) => setTimeout(resolve, 1100));
        await adminAuth.revokeRefreshTokens('syn-temp-admin');

        const afterRevoke = await request(app.getHttpServer())
          .get('/v1/platform/admins')
          .set('Authorization', `Bearer ${tempToken}`)
          .expect(401);
        assert.equal(afterRevoke.body.error.code, 'UNAUTHENTICATED');

        const freshToken = await signIn('temp-admin@synthetic.example');
        await adminAuth.updateUser('syn-temp-admin', { disabled: true });

        const afterDisable = await request(app.getHttpServer())
          .get('/v1/platform/admins')
          .set('Authorization', `Bearer ${freshToken}`)
          .expect(401);
        assert.equal(afterDisable.body.error.code, 'UNAUTHENTICATED');
      }
    );

    await t.test(
      'CORS preflight matches Bearer transport for trusted vs untrusted origins',
      async () => {
        const trusted = await request(app.getHttpServer())
          .options('/v1/me')
          .set('Origin', 'http://localhost:3000')
          .set('Access-Control-Request-Method', 'PATCH')
          .set('Access-Control-Request-Headers', 'Authorization,Content-Type')
          .expect(204);
        assert.equal(
          trusted.headers['access-control-allow-origin'],
          'http://localhost:3000'
        );
        assert.match(
          trusted.headers['access-control-allow-headers'] ?? '',
          /Authorization/i
        );
        assert.equal(trusted.headers['set-cookie'], undefined);

        const untrusted = await request(app.getHttpServer())
          .options('/v1/me')
          .set('Origin', 'https://evil.example')
          .set('Access-Control-Request-Method', 'PATCH')
          .set('Access-Control-Request-Headers', 'Authorization,Content-Type');
        assert.equal(
          untrusted.headers['access-control-allow-origin'],
          undefined
        );
      }
    );

    await t.test(
      'platform admin mutations revalidate actor status and permissions inside the transaction',
      async () => {
        const identityRepo = app.get(IdentityRepository);
        await assert.rejects(
          () =>
            identityRepo.upsertPlatformAdmin({
              uid: 'syn-tenant-a-owner',
              permissions: ['platform:tenants:read'],
              actorUid: 'syn-revoked-non-admin',
              requestId: 'req-stale-platform-upsert',
            }),
          (err: unknown) =>
            typeof err === 'object' &&
            err !== null &&
            'getStatus' in err &&
            (err as { getStatus: () => number }).getStatus() === 403
        );
        await assert.rejects(
          () =>
            identityRepo.revokePlatformAdmin({
              uid: 'syn-platform-admin',
              actorUid: 'syn-revoked-non-admin',
              requestId: 'req-stale-platform-revoke',
            }),
          (err: unknown) =>
            typeof err === 'object' &&
            err !== null &&
            'getStatus' in err &&
            (err as { getStatus: () => number }).getStatus() === 403
        );
        const meRes = await request(app.getHttpServer())
          .get('/v1/me')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        meResponseSchema.parse(meRes.body);

        const patchMeRes = await request(app.getHttpServer())
          .patch('/v1/me')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ displayName: 'Verified Admin' })
          .expect(200);
        updateMeResponseSchema.parse(patchMeRes.body);

        const adminsListRes = await request(app.getHttpServer())
          .get('/v1/platform/admins?limit=10')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        listAdminsResponseSchema.parse(adminsListRes.body);

        const errRes = await request(app.getHttpServer())
          .delete('/v1/platform/admins/syn-platform-admin')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(409);
        apiErrorEnvelopeSchema.parse(errRes.body);

        const grantRes = await request(app.getHttpServer())
          .post('/v1/platform/admins')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            uid: 'syn-contract-admin-check',
            permissions: ['platform:tenants:read'],
          })
          .expect(201);
        platformAdminResponseSchema.parse(grantRes.body);

        const revokeRes = await request(app.getHttpServer())
          .delete('/v1/platform/admins/syn-contract-admin-check')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        platformAdminResponseSchema.parse(revokeRes.body);

        // End-to-end cursor pagination on GET /v1/platform/admins.
        const adminPage1 = await request(app.getHttpServer())
          .get('/v1/platform/admins?limit=1')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        assert.equal(adminPage1.body.data.length, 1);
        assert.ok(typeof adminPage1.body.page.nextCursor === 'string');

        const adminPage2 = await request(app.getHttpServer())
          .get(
            `/v1/platform/admins?limit=1&cursor=${adminPage1.body.page.nextCursor}`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        assert.equal(adminPage2.body.data.length, 1);
        assert.notEqual(
          adminPage2.body.data[0].uid,
          adminPage1.body.data[0].uid
        );

        await request(app.getHttpServer())
          .get('/v1/platform/admins?limit=5&cursor=nonexistent-cursor-id')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(400);

        await request(app.getHttpServer())
          .get('/v1/platform/admins?limit=101')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(400);
      }
    );
  } finally {
    await app.close();
    await adminDb.terminate().catch(() => undefined);
    await deleteApp(helperApp).catch(() => undefined);
  }
});
