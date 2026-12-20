import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import request from 'supertest';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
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

test('Phase 7C platform admin APIs: session context, overview, tenant search, subscription history, owner invitations, filtered audit, and restricted operator isolation', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'phase7c-test-helper';
  const helperApp =
    getApps().find((candidate) => candidate.name === helperAppName) ??
    initializeApp({ projectId: PROJECT_ID }, helperAppName);
  const adminAuth = getAuth(helperApp);

  const env = parseEnv({
    APP_ENV: 'test',
    PORT: '3001',
    CORS_ORIGINS: 'http://localhost:3003',
    FIREBASE_PROJECT_ID: PROJECT_ID,
    FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST,
    FIREBASE_STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST,
  });

  const app = await createApp(env);
  await app.init();

  t.after(async () => {
    await app.close();
    await deleteApp(helperApp);
  });

  const adminToken = await signIn('admin@synthetic.example');
  const tenantOwnerToken = await signIn('owner-a@synthetic.example');

  const readonlyEmail = `readonly-op-${randomUUID().slice(0, 6)}@synthetic.example`;
  const readonlyUser = await adminAuth.createUser({
    email: readonlyEmail,
    password: SYNTHETIC_PASSWORD,
    displayName: 'Readonly Platform Operator',
    emailVerified: true,
  });
  const readonlyToken = await signIn(readonlyEmail);

  await t.test(
    'GET /v1/platform/me returns operator permissions and registered products dynamically, and rejects non-operators',
    async () => {
      const denied = await request(app.getHttpServer())
        .get('/v1/platform/me')
        .set('Authorization', `Bearer ${tenantOwnerToken}`);
      assert.equal(denied.status, 403);

      const me = await request(app.getHttpServer())
        .get('/v1/platform/me')
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(me.status, 200);
      assert.equal(me.body.operator.uid, 'syn-platform-admin');
      assert.ok(
        me.body.operator.permissions.includes('platform:admins:manage')
      );
      assert.ok(
        me.body.registeredProducts.some(
          (product: { key: string }) => product.key === 'gym'
        )
      );
      assert.ok(me.body.availablePermissions.length >= 7);
    }
  );

  let createdTenantId = '';

  await t.test(
    'provision tenant, search directory, update subscription, inspect overview, owner invitations, and subscription history',
    async () => {
      const slug = `syn-orbit-${randomUUID().slice(0, 6)}`;
      const provision = await request(app.getHttpServer())
        .post('/v1/platform/tenants')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          name: 'Orbit Athletics Synthetic',
          slug,
          ownerEmail: 'orbit-owner@synthetic.example',
          timezone: 'Asia/Dubai',
          currency: 'AED',
          locale: 'en-AE',
          planCode: 'growth',
          subscriptionStatus: 'trial',
          enabledProducts: ['gym'],
        });
      assert.equal(provision.status, 201);
      createdTenantId = provision.body.tenant.tenantId as string;

      const soonExpiry = new Date(
        Date.now() + 10 * 24 * 60 * 60 * 1000
      ).toISOString();
      const subUpdate = await request(app.getHttpServer())
        .put(`/v1/platform/tenants/${createdTenantId}/subscription`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          planCode: 'pro',
          status: 'active',
          enabledProducts: ['gym'],
          effectiveUntil: soonExpiry,
        });
      assert.equal(subUpdate.status, 200);

      const searchHit = await request(app.getHttpServer())
        .get('/v1/platform/tenants')
        .query({ search: slug, limit: '10' })
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(searchHit.status, 200);
      assert.equal(searchHit.body.data.length, 1);
      assert.equal(searchHit.body.data[0].tenantId, createdTenantId);

      const overview = await request(app.getHttpServer())
        .get('/v1/platform/overview')
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(overview.status, 200);
      assert.ok(overview.body.tenantCounts.total >= 3);
      assert.ok(overview.body.tenantCounts.pending >= 1);
      assert.ok(
        overview.body.upcomingExpirations.some(
          (entry: { tenantId: string }) => entry.tenantId === createdTenantId
        )
      );
      assert.ok(
        overview.body.productAdoption.some(
          (entry: { productKey: string; enabledTenantCount: number }) =>
            entry.productKey === 'gym' && entry.enabledTenantCount >= 1
        )
      );

      const ownerInvites = await request(app.getHttpServer())
        .get(`/v1/platform/tenants/${createdTenantId}/owner-invitations`)
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(ownerInvites.status, 200);
      assert.equal(ownerInvites.body.data.length, 1);
      assert.equal(ownerInvites.body.data[0].kind, 'owner_bootstrap');

      const subHistory = await request(app.getHttpServer())
        .get(`/v1/platform/tenants/${createdTenantId}/subscription-history`)
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(subHistory.status, 200);
      assert.ok(
        subHistory.body.data.some(
          (entry: { action: string }) => entry.action === 'subscription.updated'
        )
      );
    }
  );

  await t.test(
    'grant restricted operator by email, verify enriched admin list, filtered audit, and strict permission boundaries',
    async () => {
      const grantByEmail = await request(app.getHttpServer())
        .post('/v1/platform/admins')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          email: readonlyEmail,
          permissions: ['platform:tenants:read'],
        });
      assert.equal(grantByEmail.status, 201);
      assert.equal(grantByEmail.body.admin.uid, readonlyUser.uid);

      const adminList = await request(app.getHttpServer())
        .get('/v1/platform/admins')
        .query({ limit: '20' })
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(adminList.status, 200);
      const found = (
        adminList.body.data as Array<{
          uid: string;
          email?: string | null;
        }>
      ).find((entry) => entry.uid === readonlyUser.uid);
      assert.ok(found);
      assert.equal(found.email, readonlyEmail);

      const restrictedMe = await request(app.getHttpServer())
        .get('/v1/platform/me')
        .set('Authorization', `Bearer ${readonlyToken}`);
      assert.equal(restrictedMe.status, 200);
      assert.deepEqual(restrictedMe.body.operator.permissions, [
        'platform:tenants:read',
      ]);

      const allowedOverview = await request(app.getHttpServer())
        .get('/v1/platform/overview')
        .set('Authorization', `Bearer ${readonlyToken}`);
      assert.equal(allowedOverview.status, 200);

      const deniedAudit = await request(app.getHttpServer())
        .get('/v1/platform/audit')
        .set('Authorization', `Bearer ${readonlyToken}`);
      assert.equal(deniedAudit.status, 403);

      const deniedAdmins = await request(app.getHttpServer())
        .get('/v1/platform/admins')
        .set('Authorization', `Bearer ${readonlyToken}`);
      assert.equal(deniedAdmins.status, 403);

      const deniedSubWrite = await request(app.getHttpServer())
        .put(`/v1/platform/tenants/${createdTenantId}/subscription`)
        .set('Authorization', `Bearer ${readonlyToken}`)
        .send({ planCode: 'pro', status: 'active' });
      assert.equal(deniedSubWrite.status, 403);

      const deniedCustomers = await request(app.getHttpServer())
        .get('/v1/tenants/ten-alpha/customers')
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(deniedCustomers.status, 403);

      const filteredAudit = await request(app.getHttpServer())
        .get('/v1/platform/audit')
        .query({
          tenantId: createdTenantId,
          actorUid: 'syn-platform-admin',
          action: 'subscription.updated',
          limit: '20',
        })
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(filteredAudit.status, 200);
      assert.ok(filteredAudit.body.data.length >= 1);
      assert.ok(
        (
          filteredAudit.body.data as Array<{
            tenantId: string | null;
            action: string;
            actorUid: string;
          }>
        ).every(
          (row) =>
            row.tenantId === createdTenantId &&
            row.action === 'subscription.updated' &&
            row.actorUid === 'syn-platform-admin'
        )
      );
    }
  );
});
