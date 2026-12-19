import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import {
  branchResponseSchema,
  listBranchesResponseSchema,
} from '../src/business/branches/branches.schemas';
import { businessSettingsResponseSchema } from '../src/business/settings/business-settings.schemas';
import { apiErrorEnvelopeSchema } from '../src/common/api-schemas';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
import {
  permissionCatalogResponseSchema,
  roleResponseSchema,
} from '../src/foundation/access-control/access-control.schemas';
import {
  isPermissionCatalogFrozen,
  registerTenantPermissions,
} from '../src/foundation/access-control/access-policy';
import { LocalNotificationAdapter } from '../src/infrastructure/notifications/notification.adapter';
import { gymSettingsResponseSchema } from '../src/products/gym/gym.schemas';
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

test('Phase 6A product entitlements, shared branches, shared business settings, and gym receipt settings', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'phase6a-test-helper';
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
  const notifications = app.get(LocalNotificationAdapter);

  try {
    await Promise.all([
      adminAuth.createUser({
        uid: 'syn-branch-mgr-a',
        email: 'branch-mgr-a@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
      adminAuth.createUser({
        uid: 'syn-branch-mgr-b',
        email: 'branch-mgr-b@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
      adminAuth.createUser({
        uid: 'syn-revoked-branch-actor',
        email: 'revoked-branch-actor@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
      adminAuth.createUser({
        uid: 'syn-gym-staff-active',
        email: 'gym-staff-active@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
      adminAuth.createUser({
        uid: 'syn-gym-staff-stale',
        email: 'gym-staff-stale@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
      adminAuth.createUser({
        uid: 'syn-gym-staff-suspendable',
        email: 'gym-staff-suspendable@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
    ]);

    const platformAdminToken = await signIn('admin@synthetic.example');
    const alphaOwnerToken = await signIn('owner-a@synthetic.example');
    const betaOwnerToken = await signIn('owner-b@synthetic.example');
    const mgrAToken = await signIn('branch-mgr-a@synthetic.example');
    const mgrBToken = await signIn('branch-mgr-b@synthetic.example');
    const gymStaffActiveToken = await signIn(
      'gym-staff-active@synthetic.example'
    );
    const gymStaffStaleToken = await signIn(
      'gym-staff-stale@synthetic.example'
    );
    const gymStaffSuspendableToken = await signIn(
      'gym-staff-suspendable@synthetic.example'
    );

    let branchAId = '';
    let branchBId = '';
    let branchMgrRoleId = '';

    await t.test(
      'missing product entitlements fail closed for gym routes while shared branches and business settings remain independent',
      async () => {
        assert.equal(isPermissionCatalogFrozen(), true);
        assert.throws(
          () =>
            registerTenantPermissions([
              {
                key: 'gym:late:write',
                scope: 'tenant',
                productKey: 'gym',
                delegable: true,
                description: 'Late registration must fail after freeze',
              },
            ]),
          /frozen/
        );

        const catalogWithoutGym = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/permissions')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(200);
        permissionCatalogResponseSchema.parse(catalogWithoutGym.body);
        const keysWithoutGym = (
          catalogWithoutGym.body.permissions as Array<{
            key: string;
            productKey: string | null;
          }>
        ).map((entry) => entry.key);
        assert.ok(keysWithoutGym.includes('tenant:branches:read'));
        assert.ok(keysWithoutGym.includes('tenant:branches:write'));
        assert.equal(keysWithoutGym.includes('gym:settings:read'), false);
        assert.equal(keysWithoutGym.includes('gym:settings:write'), false);
        assert.equal(
          keysWithoutGym.some((key) => key.startsWith('platform:')),
          false
        );

        const deniedGymGet = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/gym/settings')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(403);
        apiErrorEnvelopeSchema.parse(deniedGymGet.body);
        assert.equal(
          deniedGymGet.body.error.code,
          'PRODUCT_ENTITLEMENT_REQUIRED'
        );

        const deniedGymPatch = await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/gym/settings')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({ receipt: { prefix: 'BLK' } })
          .expect(403);
        assert.equal(
          deniedGymPatch.body.error.code,
          'PRODUCT_ENTITLEMENT_REQUIRED'
        );

        const deniedGymRole = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({
            name: 'Unentitled Gym Role',
            permissions: ['gym:settings:read'],
          })
          .expect(403);
        assert.equal(
          deniedGymRole.body.error.code,
          'PRODUCT_ENTITLEMENT_REQUIRED'
        );

        const unknownProductSub = await request(app.getHttpServer())
          .put('/v1/platform/tenants/ten-alpha/subscription')
          .set('Authorization', `Bearer ${platformAdminToken}`)
          .send({
            planCode: 'pro',
            status: 'active',
            enabledProducts: ['nonexistent-product'],
          })
          .expect(400);
        apiErrorEnvelopeSchema.parse(unknownProductSub.body);

        const roleRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({
            name: 'Branch Operations Manager',
            permissions: [
              'tenant:branches:read',
              'tenant:branches:write',
              'tenant:settings:read',
              'tenant:settings:write',
              'tenant:memberships:invite',
            ],
          })
          .expect(201);
        roleResponseSchema.parse(roleRes.body);
        branchMgrRoleId = roleRes.body.role.roleId as string;

        const settingsOnlyRole = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({
            name: 'Foundation Reader Only',
            permissions: ['tenant:settings:read'],
          })
          .expect(201);
        assert.deepEqual(settingsOnlyRole.body.role.permissions, [
          'tenant:settings:read',
        ]);
      }
    );

    await t.test(
      'shared branch creation resolves and freezes tenant localization defaults independently of gym entitlement, enforces idempotency and transactional code uniqueness, and rejects client storage paths',
      async () => {
        await adminDb.doc('tenants/ten-alpha/settings/general').set({
          settingId: 'general',
          tenantId: 'ten-alpha',
          displayName: 'Alpha Athletics',
          timezone: 'UTC',
          currency: 'USD',
          locale: 'en-US',
          updatedByUid: 'syn-platform-admin',
          updatedAt: Timestamp.now(),
        });
        await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({
            timezone: 'Asia/Kolkata',
            currency: 'INR',
            locale: 'en-IN',
          })
          .expect(200);

        const badLogo = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/branches')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'branch-bad-logo')
          .send({
            name: 'Bad Logo Branch',
            location: 'Main Rd',
            logoAssetPath: 'tenants/other/steal.png',
          })
          .expect(400);
        apiErrorEnvelopeSchema.parse(badLogo.body);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/branches')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'branch-bad-currency')
          .send({
            name: 'Bad Currency',
            location: 'Main Rd',
            currency: 'ZZZ',
          })
          .expect(400);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/branches')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'branch-bad-tz')
          .send({
            name: 'Bad TZ',
            location: 'Main Rd',
            timezone: 'Not/A_Zone',
          })
          .expect(400);

        const createARes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/branches')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'create-branch-a-1')
          .send({
            name: 'Indiranagar HQ',
            code: 'IND-HQ',
            location: '100 Feet Road, Indiranagar',
            phone: '+91 80 1234 5678',
          })
          .expect(201);
        branchResponseSchema.parse(createARes.body);
        branchAId = createARes.body.branch.branchId as string;
        assert.equal(createARes.body.branch.code, 'ind-hq');
        assert.equal(createARes.body.branch.managerName, null);
        assert.equal(createARes.body.branch.logoAssetPath, null);
        assert.equal(createARes.body.branch.timezone, 'Asia/Kolkata');
        assert.equal(createARes.body.branch.currency, 'INR');
        assert.equal(createARes.body.branch.locale, 'en-IN');
        assert.equal(createARes.body.branch.status, 'active');

        const replayARes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/branches')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'create-branch-a-1')
          .send({
            name: 'Indiranagar HQ',
            code: 'IND-HQ',
            location: '100 Feet Road, Indiranagar',
            phone: '+91 80 1234 5678',
          })
          .expect(201);
        assert.equal(replayARes.body.branch.branchId, branchAId);

        const conflictIdem = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/branches')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'create-branch-a-1')
          .send({
            name: 'Different Name',
            code: 'ind-hq',
            location: '100 Feet Road',
          })
          .expect(409);
        assert.equal(conflictIdem.body.error.code, 'IDEMPOTENCY_CONFLICT');

        const dupCode = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/branches')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'create-branch-dup-code')
          .send({
            name: 'Duplicate Code Branch',
            code: 'ind-hq',
            location: 'Somewhere Else',
          })
          .expect(409);
        assert.equal(dupCode.body.error.code, 'CONFLICT');

        await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({
            timezone: 'America/New_York',
            currency: 'USD',
            locale: 'en-US',
          })
          .expect(200);

        const branchAAfterDefaultChange = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/branches/${branchAId}`)
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(200);
        assert.equal(
          branchAAfterDefaultChange.body.branch.timezone,
          'Asia/Kolkata'
        );
        assert.equal(branchAAfterDefaultChange.body.branch.currency, 'INR');
        assert.equal(branchAAfterDefaultChange.body.branch.locale, 'en-IN');

        const createBRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/branches')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'create-branch-b-1')
          .send({
            name: 'Kuwait City Flagship',
            code: 'kwt-01',
            location: 'Salmiya Block 4',
            managerName: 'Tariq Al-Mansoor',
            timezone: 'Asia/Kuwait',
            currency: 'KWD',
            locale: 'en-KW',
          })
          .expect(201);
        branchResponseSchema.parse(createBRes.body);
        branchBId = createBRes.body.branch.branchId as string;
        assert.equal(createBRes.body.branch.currency, 'KWD');
        assert.equal(createBRes.body.branch.managerName, 'Tariq Al-Mansoor');

        const [race1, race2] = await Promise.all([
          request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/branches')
            .set('Authorization', `Bearer ${alphaOwnerToken}`)
            .set('Idempotency-Key', 'race-code-1')
            .send({
              name: 'Tokyo Studio',
              code: 'tyo-01',
              location: 'Shibuya',
              timezone: 'Asia/Tokyo',
              currency: 'JPY',
              locale: 'ja-JP',
            }),
          request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/branches')
            .set('Authorization', `Bearer ${alphaOwnerToken}`)
            .set('Idempotency-Key', 'race-code-2')
            .send({
              name: 'Tokyo Studio Clone',
              code: 'tyo-01',
              location: 'Shinjuku',
              timezone: 'Asia/Tokyo',
              currency: 'JPY',
              locale: 'ja-JP',
            }),
        ]);
        const raceStatuses = [race1.status, race2.status].sort((a, b) => a - b);
        assert.deepEqual(raceStatuses, [201, 409]);
      }
    );

    await t.test(
      'branch-scoped staff enforces branch isolation, operational vs restricted field updates, paired delegation, and cross-tenant denial',
      async () => {
        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'invite-mgr-a')
          .send({
            recipientEmail: 'branch-mgr-a@synthetic.example',
            roleId: branchMgrRoleId,
            scope: { type: 'branches', branchIds: [branchAId] },
          })
          .expect(201);
        const mgrAInvite = notifications.getSentInvitations().at(-1);
        assert.ok(mgrAInvite);
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .set('Idempotency-Key', 'accept-mgr-a')
          .send({ token: mgrAInvite.rawToken })
          .expect(200);

        const mgrAList = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/branches?limit=10')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .expect(200);
        listBranchesResponseSchema.parse(mgrAList.body);
        assert.equal(mgrAList.body.data.length, 1);
        assert.equal(mgrAList.body.data[0].branchId, branchAId);
        assert.equal(mgrAList.body.page.nextCursor, null);

        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/branches?limit=10&cursor=${branchBId}`)
          .set('Authorization', `Bearer ${mgrAToken}`)
          .expect(400);

        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/branches/${branchBId}`)
          .set('Authorization', `Bearer ${mgrAToken}`)
          .expect(403);
        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/branches/does-not-exist-branch')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/branches')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .set('Idempotency-Key', 'mgr-a-create-denied')
          .send({ name: 'Rogue Branch', location: 'Nowhere' })
          .expect(403);

        const mgrAUpdateOk = await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/branches/${branchAId}`)
          .set('Authorization', `Bearer ${mgrAToken}`)
          .send({
            name: 'Indiranagar Main Club',
            location: '100 Feet Road, HAL 2nd Stage',
            managerName: 'Priya Nair',
            phone: '+91 80 9999 0000',
            locale: 'en-GB',
          })
          .expect(200);
        branchResponseSchema.parse(mgrAUpdateOk.body);
        assert.equal(mgrAUpdateOk.body.branch.name, 'Indiranagar Main Club');
        assert.equal(mgrAUpdateOk.body.branch.managerName, 'Priya Nair');
        assert.equal(mgrAUpdateOk.body.branch.locale, 'en-GB');

        for (const forbiddenPatch of [
          { currency: 'USD' },
          { timezone: 'UTC' },
          { code: 'ind-renamed' },
        ]) {
          await request(app.getHttpServer())
            .patch(`/v1/tenants/ten-alpha/branches/${branchAId}`)
            .set('Authorization', `Bearer ${mgrAToken}`)
            .send(forbiddenPatch)
            .expect(403);
        }

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/branches/${branchBId}`)
          .set('Authorization', `Bearer ${mgrAToken}`)
          .send({ name: 'Tampered' })
          .expect(403);
        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/branches/${branchAId}/archive`)
          .set('Authorization', `Bearer ${mgrAToken}`)
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .set('Idempotency-Key', 'mgr-a-delegate-b-denied')
          .send({
            recipientEmail: 'branch-mgr-b@synthetic.example',
            roleId: branchMgrRoleId,
            scope: { type: 'branches', branchIds: [branchBId] },
          })
          .expect(403);

        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/branches/${branchAId}`)
          .set('Authorization', `Bearer ${betaOwnerToken}`)
          .expect(403);
        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/branches/${branchAId}`)
          .set('Authorization', `Bearer ${betaOwnerToken}`)
          .send({ name: 'Cross Tenant Attack' })
          .expect(403);

        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/branches')
          .set('Authorization', `Bearer ${mgrBToken}`)
          .expect(403);
      }
    );

    await t.test(
      'tenant-wide owner can update restricted branch fields, swap codes atomically, paginate, and archive/reactivate with historical reads',
      async () => {
        const swapRes = await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/branches/${branchAId}`)
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({
            code: 'blr-ind',
            currency: 'AED',
            timezone: 'Asia/Dubai',
          })
          .expect(200);
        assert.equal(swapRes.body.branch.code, 'blr-ind');
        assert.equal(swapRes.body.branch.currency, 'AED');
        assert.equal(swapRes.body.branch.timezone, 'Asia/Dubai');

        const reuseRes = await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/branches/${branchBId}`)
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({ code: 'ind-hq' })
          .expect(200);
        assert.equal(reuseRes.body.branch.code, 'ind-hq');

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/branches/${branchBId}`)
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({ code: 'blr-ind' })
          .expect(409);

        const page1 = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/branches?limit=1')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(200);
        listBranchesResponseSchema.parse(page1.body);
        assert.equal(page1.body.data.length, 1);
        assert.ok(typeof page1.body.page.nextCursor === 'string');

        const page2 = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/branches?limit=1&cursor=${page1.body.page.nextCursor}`
          )
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(200);
        assert.equal(page2.body.data.length, 1);
        assert.notEqual(
          page2.body.data[0].branchId,
          page1.body.data[0].branchId
        );

        const archiveRes = await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/branches/${branchAId}/archive`)
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(200);
        branchResponseSchema.parse(archiveRes.body);
        assert.equal(archiveRes.body.branch.status, 'archived');

        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/branches/${branchAId}/archive`)
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(409);

        const archivedRead = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/branches/${branchAId}`)
          .set('Authorization', `Bearer ${mgrAToken}`)
          .expect(200);
        assert.equal(archivedRead.body.branch.status, 'archived');

        const archivedList = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/branches?status=archived&limit=10')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(200);
        assert.equal(archivedList.body.data.length, 1);
        assert.equal(archivedList.body.data[0].branchId, branchAId);

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/branches/${branchAId}`)
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({ name: 'Should Fail While Archived' })
          .expect(409);

        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/branches/${branchAId}/reactivate`)
          .set('Authorization', `Bearer ${mgrAToken}`)
          .expect(403);

        const reactivateRes = await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/branches/${branchAId}/reactivate`)
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(200);
        assert.equal(reactivateRes.body.branch.status, 'active');

        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/branches/${branchAId}/reactivate`)
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(409);

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/branches/${branchAId}`)
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({ name: 'Indiranagar Reopened' })
          .expect(200);
      }
    );

    await t.test(
      'shared business settings work independently of gym entitlement with zero writes on GET and tenant-wide PATCH',
      async () => {
        const businessSettingsRef = adminDb.doc(
          'tenants/ten-alpha/businessSettings/default'
        );
        assert.equal((await businessSettingsRef.get()).exists, false);

        const getDefaultRes = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/business/settings')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .expect(200);
        businessSettingsResponseSchema.parse(getDefaultRes.body);
        assert.equal(getDefaultRes.body.settings.brandTagline, null);
        assert.equal(getDefaultRes.body.settings.supportPhone, null);
        assert.equal(getDefaultRes.body.settings.supportWebsite, null);
        assert.equal(getDefaultRes.body.settings.updatedAt, null);
        assert.equal(getDefaultRes.body.tenantDefaults.currency, 'USD');
        assert.equal((await businessSettingsRef.get()).exists, false);

        await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/business/settings')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .send({ brandTagline: 'Branch Denied' })
          .expect(403);
        assert.equal((await businessSettingsRef.get()).exists, false);

        await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/business/settings')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({})
          .expect(400);

        const patchBusinessRes = await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/business/settings')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({
            brandTagline: 'Train consistently',
            supportPhone: '+91 80 5555 1212',
            supportWebsite: 'https://alpha-business.synthetic.example',
          })
          .expect(200);
        businessSettingsResponseSchema.parse(patchBusinessRes.body);
        assert.equal(
          patchBusinessRes.body.settings.brandTagline,
          'Train consistently'
        );
        assert.equal(
          patchBusinessRes.body.settings.supportPhone,
          '+91 80 5555 1212'
        );
        assert.equal(
          patchBusinessRes.body.settings.supportWebsite,
          'https://alpha-business.synthetic.example'
        );
        assert.equal((await businessSettingsRef.get()).exists, true);
      }
    );

    await t.test(
      'enabling, disabling, and re-enabling gym product entitlement enforces transactional revocation, preserves data, keeps security ops unblocked, and permanently invalidates stale pre-disablement invitations',
      async () => {
        const enableRes = await request(app.getHttpServer())
          .put('/v1/platform/tenants/ten-alpha/subscription')
          .set('Authorization', `Bearer ${platformAdminToken}`)
          .send({
            planCode: 'pro',
            status: 'active',
            enabledProducts: ['gym'],
          })
          .expect(200);
        assert.deepEqual(enableRes.body.subscription.enabledProducts, ['gym']);

        const catalogWithGym = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/permissions')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(200);
        permissionCatalogResponseSchema.parse(catalogWithGym.body);
        const gymPermEntry = (
          catalogWithGym.body.permissions as Array<{
            key: string;
            productKey: string | null;
          }>
        ).find((entry) => entry.key === 'gym:settings:read');
        assert.equal(gymPermEntry?.productKey, 'gym');

        const gymSettingsRef = adminDb.doc(
          'tenants/ten-alpha/gymSettings/default'
        );
        assert.equal((await gymSettingsRef.get()).exists, false);

        const getGymDefault = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/gym/settings')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(200);
        gymSettingsResponseSchema.parse(getGymDefault.body);
        assert.equal(getGymDefault.body.settings.receipt.prefix, 'RCP');
        assert.equal(getGymDefault.body.settings.receipt.footerNote, null);
        assert.equal(getGymDefault.body.settings.updatedAt, null);
        assert.equal((await gymSettingsRef.get()).exists, false);

        await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/gym/settings')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({ receipt: {} })
          .expect(400);

        const patchGymRes = await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/gym/settings')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({
            receipt: {
              prefix: 'FNF',
              footerNote: 'Thank you for training with us.',
            },
          })
          .expect(200);
        gymSettingsResponseSchema.parse(patchGymRes.body);
        assert.equal(patchGymRes.body.settings.receipt.prefix, 'FNF');
        assert.equal(
          patchGymRes.body.settings.receipt.footerNote,
          'Thank you for training with us.'
        );
        assert.equal((await gymSettingsRef.get()).exists, true);

        const gymRoleRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({
            name: 'Gym Desk Specialist',
            permissions: ['gym:settings:read', 'tenant:branches:read'],
          })
          .expect(201);
        const gymRoleId = gymRoleRes.body.role.roleId as string;

        const gymOnlyArchivableRoleRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({
            name: 'Gym Only Disposable Role',
            permissions: ['gym:settings:read'],
          })
          .expect(201);
        const gymOnlyArchivableRoleId = gymOnlyArchivableRoleRes.body.role
          .roleId as string;

        const gymCleanupRoleRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({
            name: 'Gym Cleanup Role',
            permissions: ['gym:settings:read', 'tenant:branches:read'],
          })
          .expect(201);
        const gymCleanupRoleId = gymCleanupRoleRes.body.role.roleId as string;

        const gymWriterRoleRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({
            name: 'Gym Settings Writer',
            permissions: ['gym:settings:read', 'gym:settings:write'],
          })
          .expect(201);
        const gymWriterRoleId = gymWriterRoleRes.body.role.roleId as string;

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'invite-gym-staff-active')
          .send({
            recipientEmail: 'gym-staff-active@synthetic.example',
            roleId: gymRoleId,
            scope: { type: 'tenant' },
          })
          .expect(201);
        const activeGymInvite = notifications.getSentInvitations().at(-1);
        assert.ok(activeGymInvite);
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${gymStaffActiveToken}`)
          .set('Idempotency-Key', 'accept-gym-staff-active')
          .send({ token: activeGymInvite.rawToken })
          .expect(200);

        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/gym/settings')
          .set('Authorization', `Bearer ${gymStaffActiveToken}`)
          .expect(200);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'invite-gym-staff-suspendable')
          .send({
            recipientEmail: 'gym-staff-suspendable@synthetic.example',
            roleId: gymWriterRoleId,
            scope: { type: 'branches', branchIds: [branchAId] },
          })
          .expect(201);
        const suspendableInvite = notifications.getSentInvitations().at(-1);
        assert.ok(suspendableInvite);
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${gymStaffSuspendableToken}`)
          .set('Idempotency-Key', 'accept-gym-staff-suspendable')
          .send({ token: suspendableInvite.rawToken })
          .expect(200);

        await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/gym/settings')
          .set('Authorization', `Bearer ${gymStaffSuspendableToken}`)
          .send({ receipt: { prefix: 'BRN' } })
          .expect(403);

        const staleInviteCreateRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'invite-gym-staff-stale')
          .send({
            recipientEmail: 'gym-staff-stale@synthetic.example',
            roleId: gymRoleId,
            scope: { type: 'tenant' },
          })
          .expect(201);
        const staleInvitationId = staleInviteCreateRes.body.invitation
          .invitationId as string;
        const staleInvite = notifications.getSentInvitations().at(-1);
        assert.ok(staleInvite);

        const revocableWhileDisabledRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'invite-gym-staff-revoke-disabled')
          .send({
            recipientEmail: 'gym-revoke-disabled@synthetic.example',
            roleId: gymRoleId,
            scope: { type: 'tenant' },
          })
          .expect(201);
        const revocableWhileDisabledId = revocableWhileDisabledRes.body
          .invitation.invitationId as string;

        const disableRes = await request(app.getHttpServer())
          .put('/v1/platform/tenants/ten-alpha/subscription')
          .set('Authorization', `Bearer ${platformAdminToken}`)
          .send({
            planCode: 'pro',
            status: 'active',
            enabledProducts: [],
          })
          .expect(200);
        assert.deepEqual(disableRes.body.subscription.enabledProducts, []);

        const ownerBlockedAfterDisable = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/gym/settings')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(403);
        assert.equal(
          ownerBlockedAfterDisable.body.error.code,
          'PRODUCT_ENTITLEMENT_REQUIRED'
        );

        const staffBlockedAfterDisable = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/gym/settings')
          .set('Authorization', `Bearer ${gymStaffActiveToken}`)
          .expect(403);
        assert.equal(
          staffBlockedAfterDisable.body.error.code,
          'PRODUCT_ENTITLEMENT_REQUIRED'
        );

        assert.equal((await gymSettingsRef.get()).exists, true);
        const preservedRoleSnap = await adminDb
          .doc(`tenants/ten-alpha/roles/${gymRoleId}`)
          .get();
        assert.deepEqual(preservedRoleSnap.get('permissions'), [
          'gym:settings:read',
          'tenant:branches:read',
        ]);

        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/branches?limit=10')
          .set('Authorization', `Bearer ${gymStaffActiveToken}`)
          .expect(200);
        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/business/settings')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(200);

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/roles/${gymCleanupRoleId}`)
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({ name: 'Gym Cleanup Renamed' })
          .expect(200);

        const cleanedRoleRes = await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/roles/${gymCleanupRoleId}`)
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({ permissions: ['tenant:branches:read'] })
          .expect(200);
        assert.deepEqual(cleanedRoleRes.body.role.permissions, [
          'tenant:branches:read',
        ]);

        await request(app.getHttpServer())
          .delete(`/v1/tenants/ten-alpha/roles/${gymOnlyArchivableRoleId}`)
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(200);

        const suspendRes = await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/memberships/syn-gym-staff-suspendable')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({ status: 'suspended' })
          .expect(200);
        assert.equal(suspendRes.body.membership.status, 'suspended');

        const reactivateBlocked = await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/memberships/syn-gym-staff-suspendable')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({ status: 'active' })
          .expect(403);
        assert.equal(
          reactivateBlocked.body.error.code,
          'PRODUCT_ENTITLEMENT_REQUIRED'
        );

        const removeRes = await request(app.getHttpServer())
          .delete('/v1/tenants/ten-alpha/memberships/syn-gym-staff-suspendable')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(200);
        assert.equal(removeRes.body.membership.status, 'removed');

        const acceptWhileDisabled = await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${gymStaffStaleToken}`)
          .set('Idempotency-Key', 'accept-stale-while-disabled')
          .send({ token: staleInvite.rawToken })
          .expect(403);
        assert.equal(acceptWhileDisabled.body.error.code, 'INVITATION_INVALID');

        const inviteBlockedWhileDisabled = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'invite-blocked-while-disabled')
          .send({
            recipientEmail: 'new-gym-hire@synthetic.example',
            roleId: gymRoleId,
            scope: { type: 'tenant' },
          })
          .expect(403);
        assert.equal(
          inviteBlockedWhileDisabled.body.error.code,
          'PRODUCT_ENTITLEMENT_REQUIRED'
        );

        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/invitations/${revocableWhileDisabledId}/revoke`
          )
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(200);

        const reEnableRes = await request(app.getHttpServer())
          .put('/v1/platform/tenants/ten-alpha/subscription')
          .set('Authorization', `Bearer ${platformAdminToken}`)
          .send({
            planCode: 'pro',
            status: 'active',
            enabledProducts: ['gym'],
          })
          .expect(200);
        assert.deepEqual(reEnableRes.body.subscription.enabledProducts, [
          'gym',
        ]);

        const restoredGymRead = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/gym/settings')
          .set('Authorization', `Bearer ${gymStaffActiveToken}`)
          .expect(200);
        assert.equal(restoredGymRead.body.settings.receipt.prefix, 'FNF');

        const staleAfterReEnable = await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${gymStaffStaleToken}`)
          .set('Idempotency-Key', 'accept-stale-after-reenable')
          .send({ token: staleInvite.rawToken })
          .expect(403);
        assert.equal(staleAfterReEnable.body.error.code, 'INVITATION_INVALID');

        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/invitations/${staleInvitationId}/revoke`)
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .expect(200);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'invite-gym-staff-fresh')
          .send({
            recipientEmail: 'gym-staff-stale@synthetic.example',
            roleId: gymRoleId,
            scope: { type: 'tenant' },
          })
          .expect(201);
        const freshInvite = notifications.getSentInvitations().at(-1);
        assert.ok(freshInvite);
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${gymStaffStaleToken}`)
          .set('Idempotency-Key', 'accept-gym-staff-fresh')
          .send({ token: freshInvite.rawToken })
          .expect(200);

        const freshGymRead = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/gym/settings')
          .set('Authorization', `Bearer ${gymStaffStaleToken}`)
          .expect(200);
        assert.equal(freshGymRead.body.settings.receipt.prefix, 'FNF');

        const revokedRoleRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .send({
            name: 'Revocation Test Full Operator',
            permissions: [
              'tenant:branches:write',
              'tenant:settings:write',
              'gym:settings:write',
            ],
          })
          .expect(201);
        const revokedRoleId = revokedRoleRes.body.role.roleId as string;

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${alphaOwnerToken}`)
          .set('Idempotency-Key', 'invite-revoked-branch-actor')
          .send({
            recipientEmail: 'revoked-branch-actor@synthetic.example',
            roleId: revokedRoleId,
            scope: { type: 'tenant' },
          })
          .expect(201);
        const revInvite = notifications.getSentInvitations().at(-1);
        assert.ok(revInvite);
        const revokedToken = await signIn(
          'revoked-branch-actor@synthetic.example'
        );
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${revokedToken}`)
          .set('Idempotency-Key', 'accept-revoked-branch-actor')
          .send({ token: revInvite.rawToken })
          .expect(200);

        await new Promise((r) => setTimeout(r, 1100));
        await adminAuth.revokeRefreshTokens('syn-revoked-branch-actor');

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/branches')
          .set('Authorization', `Bearer ${revokedToken}`)
          .set('Idempotency-Key', 'revoked-create-branch')
          .send({ name: 'Revoked Branch', location: 'Blocked' })
          .expect(401);

        await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/business/settings')
          .set('Authorization', `Bearer ${revokedToken}`)
          .send({ brandTagline: 'Blocked' })
          .expect(401);

        await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/gym/settings')
          .set('Authorization', `Bearer ${revokedToken}`)
          .send({ receipt: { prefix: 'REV' } })
          .expect(401);
      }
    );
  } finally {
    await app.close();
    await deleteApp(helperApp);
  }
});
