import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Storage } from '@google-cloud/storage';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import request from 'supertest';
import {
  acceptCustomerLinkResponseSchema,
  customerLinkInvitationResponseSchema,
  customerResponseSchema,
  listCustomersResponseSchema,
} from '../src/business/customers/customers.schemas';
import { apiErrorEnvelopeSchema } from '../src/common/api-schemas';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
import { LocalNotificationAdapter } from '../src/infrastructure/notifications/notification.adapter';
import { gymCustomerProfileResponseSchema } from '../src/products/gym/gym.schemas';
import { seedSyntheticEmulator, SYNTHETIC_PASSWORD } from './seed';

const PROJECT_ID = 'demo-fast-and-fit';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';

const SAMPLE_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02,
  0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
]);

const SAMPLE_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01,
  0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

const SAMPLE_WEBP_BYTES = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x1a, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP'),
  Buffer.from('VP8 '),
  Buffer.from([0x0e, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
]);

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

test('Phase 6B customer management, private photo storage, verified portal coexistence, and gym customer profiles', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'phase6b-test-helper';
  const helperApp =
    getApps().find((candidate) => candidate.name === helperAppName) ??
    initializeApp(
      {
        projectId: PROJECT_ID,
        storageBucket: `${PROJECT_ID}.appspot.com`,
      },
      helperAppName
    );
  const adminAuth = getAuth(helperApp);
  const adminDb = getFirestore(helperApp);

  const env = parseEnv({
    APP_ENV: 'test',
    PORT: '3001',
    CORS_ORIGINS: 'http://localhost:3000',
    FIREBASE_PROJECT_ID: PROJECT_ID,
    FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST,
    STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST,
  });

  const adminBucket = new Storage({
    projectId: PROJECT_ID,
    apiEndpoint: `http://${env.storage.emulatorHost}`,
  }).bucket(env.storage.mediaBucket);

  const app = await createApp(env);
  await app.init();
  const notifications = app.get(LocalNotificationAdapter);

  try {
    await Promise.all([
      adminAuth.createUser({
        uid: 'syn-cust-branch-a-staff',
        email: 'cust-staff-a@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
      adminAuth.createUser({
        uid: 'syn-cust-portal-only',
        email: 'portal-customer@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
      adminAuth.createUser({
        uid: 'syn-cust-unverified',
        email: 'unverified-customer@synthetic.example',
        emailVerified: false,
        password: SYNTHETIC_PASSWORD,
      }),
      adminAuth.createUser({
        uid: 'syn-cust-other-email',
        email: 'wrong-email@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
    ]);

    const adminToken = await signIn('admin@synthetic.example');
    const ownerAToken = await signIn('owner-a@synthetic.example');
    const ownerBToken = await signIn('owner-b@synthetic.example');
    const staffAToken = await signIn('cust-staff-a@synthetic.example');
    const portalOnlyToken = await signIn('portal-customer@synthetic.example');
    const unverifiedToken = await signIn(
      'unverified-customer@synthetic.example'
    );
    const wrongEmailToken = await signIn('wrong-email@synthetic.example');
    const dualToken = await signIn('dual@synthetic.example');

    const branchARes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/branches')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6b-br-a')
      .send({
        name: 'Downtown Studio',
        code: 'dtn',
        location: 'Downtown Boulevard 10',
        timezone: 'Asia/Dubai',
      })
      .expect(201);
    const branchAId = branchARes.body.branch.branchId as string;

    const branchBRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/branches')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6b-br-b')
      .send({
        name: 'Westside Club',
        code: 'wst',
        location: 'Westside Avenue 22',
        timezone: 'America/New_York',
      })
      .expect(201);
    const branchBId = branchBRes.body.branch.branchId as string;

    const branchArchivedRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/branches')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6b-br-arch')
      .send({
        name: 'Old Annex',
        code: 'old',
        location: 'Old Road 5',
      })
      .expect(201);
    const archivedBranchId = branchArchivedRes.body.branch.branchId as string;
    await request(app.getHttpServer())
      .post(`/v1/tenants/ten-alpha/branches/${archivedBranchId}/archive`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .put('/v1/platform/tenants/ten-alpha/subscription')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        planCode: 'gym-pro',
        status: 'active',
        enabledProducts: ['gym'],
        effectiveUntil: null,
      })
      .expect(200);

    const roleRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/roles')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({
        name: 'Branch Front Desk',
        permissions: [
          'tenant:settings:read',
          'tenant:branches:read',
          'tenant:customers:read',
          'tenant:customers:write',
          'gym:customers:read',
          'gym:customers:write',
        ],
      })
      .expect(201);
    const frontDeskRoleId = roleRes.body.role.roleId as string;

    notifications.clear();
    await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/invitations')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6b-inv-staff-a')
      .send({
        recipientEmail: 'cust-staff-a@synthetic.example',
        roleId: frontDeskRoleId,
        scope: { type: 'branches', branchIds: [branchAId] },
      })
      .expect(201);
    const staffATokenInvite = notifications.getSentInvitations()[0]?.rawToken;
    assert.ok(staffATokenInvite);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${staffAToken}`)
      .set('Idempotency-Key', 'p6b-acc-staff-a')
      .send({ token: staffATokenInvite })
      .expect(200);

    notifications.clear();
    await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/invitations')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6b-inv-dual-staff')
      .send({
        recipientEmail: 'dual@synthetic.example',
        roleId: frontDeskRoleId,
        scope: { type: 'branches', branchIds: [branchAId] },
      })
      .expect(201);
    const dualStaffInviteToken =
      notifications.getSentInvitations()[0]?.rawToken;
    assert.ok(dualStaffInviteToken);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${dualToken}`)
      .set('Idempotency-Key', 'p6b-acc-dual-staff')
      .send({ token: dualStaffInviteToken })
      .expect(200);

    let customerAId = '';
    let customerBId = '';
    let customerDualId = '';

    await t.test(
      'customer CRUD, idempotency, international E.164 normalization, branch-timezone dateJoined, filtering, and cursor pagination',
      async () => {
        const invalidPhone = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-cust-bad-phone')
          .send({
            branchId: branchAId,
            fullName: 'Invalid Phone',
            phone: '9876543210',
          })
          .expect(400);
        apiErrorEnvelopeSchema.parse(invalidPhone.body);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-cust-archived-br')
          .send({
            branchId: archivedBranchId,
            fullName: 'Archived Branch Reject',
            phone: '+1 415-555-0100',
          })
          .expect(409);

        const createA = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-cust-a-1')
          .send({
            branchId: branchAId,
            fullName: 'Amina Al Mansoori',
            phone: '+971 (50) 555-0101',
            email: 'Portal-Customer@Synthetic.Example',
          })
          .expect(201);
        customerResponseSchema.parse(createA.body);
        customerAId = createA.body.customer.customerId;
        assert.equal(createA.body.customer.phone, '+971505550101');
        assert.equal(
          createA.body.customer.email,
          'portal-customer@synthetic.example'
        );
        assert.match(createA.body.customer.dateJoined, /^\d{4}-\d{2}-\d{2}$/);
        assert.equal(createA.body.customer.photoCrop, null);
        assert.equal(createA.body.customer.photoAssetPath, null);

        const replayA = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-cust-a-1')
          .send({
            branchId: branchAId,
            fullName: 'Amina Al Mansoori',
            phone: '+971 (50) 555-0101',
            email: 'Portal-Customer@Synthetic.Example',
          })
          .expect(201);
        assert.equal(replayA.body.customer.customerId, customerAId);

        const createB = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-cust-b-1')
          .send({
            branchId: branchBId,
            fullName: 'Kenji Sato',
            phone: '+81 3-5555-0199',
            dateJoined: '2026-03-01',
          })
          .expect(201);
        customerBId = createB.body.customer.customerId;
        assert.equal(createB.body.customer.phone, '+81355550199');
        assert.equal(createB.body.customer.dateJoined, '2026-03-01');

        const createDual = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-cust-dual-1')
          .send({
            branchId: branchAId,
            fullName: 'Dual Coexistence Person',
            phone: '+1 212-555-0144',
            email: 'dual@synthetic.example',
          })
          .expect(201);
        customerDualId = createDual.body.customer.customerId;

        const page1 = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers?limit=2')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        listCustomersResponseSchema.parse(page1.body);
        assert.equal(page1.body.data.length, 2);
        assert.ok(page1.body.page.nextCursor);

        const page2 = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/customers?limit=2&cursor=${encodeURIComponent(page1.body.page.nextCursor)}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(page2.body.data.length, 1);
        assert.equal(page2.body.page.nextCursor, null);

        const phoneFilter = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/customers?phone=${encodeURIComponent('+971 50 555 0101')}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(phoneFilter.body.data.length, 1);
        assert.equal(phoneFilter.body.data[0].customerId, customerAId);
      }
    );

    await t.test(
      'branch-scoped isolation, cross-branch transfer authorization, and cross-tenant isolation',
      async () => {
        const staffList = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(200);
        assert.equal(staffList.body.data.length, 2);
        for (const item of staffList.body.data) {
          assert.equal(item.branchId, branchAId);
        }

        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/customers?branchId=${branchBId}`)
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(403);

        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/customers/${customerBId}`)
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(403);

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/customers/${customerAId}`)
          .set('Authorization', `Bearer ${staffAToken}`)
          .send({ branchId: branchBId })
          .expect(403);

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/customers/${customerAId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({ branchId: archivedBranchId })
          .expect(409);

        const transferred = await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/customers/${customerBId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({
            branchId: branchAId,
            photoCrop: { x: 10, y: 10, width: 80, height: 80 },
          })
          .expect(200);
        assert.equal(transferred.body.customer.branchId, branchAId);
        assert.deepEqual(transferred.body.customer.photoCrop, {
          x: 10,
          y: 10,
          width: 80,
          height: 80,
        });

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/customers/${customerBId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({ branchId: branchBId })
          .expect(200);

        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/customers/${customerAId}`)
          .set('Authorization', `Bearer ${ownerBToken}`)
          .expect(403);
      }
    );

    await t.test(
      'soft-delete archive, historical read, mutation lock, restore, and non-PII audit logs',
      async () => {
        const archived = await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/customers/${customerBId}/archive`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(archived.body.customer.status, 'archived');
        assert.ok(archived.body.customer.archivedAt);
        assert.equal(
          archived.body.customer.archivedByUid,
          'syn-tenant-a-owner'
        );

        const historicalGet = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/customers/${customerBId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(historicalGet.body.customer.status, 'archived');

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/customers/${customerBId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({ fullName: 'Blocked While Archived' })
          .expect(409);

        const restored = await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/customers/${customerBId}/restore`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(restored.body.customer.status, 'active');
        assert.equal(restored.body.customer.archivedAt, null);
        assert.equal(restored.body.customer.archivedByUid, null);

        const auditSnap = await adminDb
          .collection('tenants/ten-alpha/auditLogs')
          .get();
        const customerAudits = auditSnap.docs
          .map((doc) => doc.data())
          .filter((entry) => entry.targetType === 'customer');
        assert.ok(customerAudits.length >= 5);
        for (const entry of customerAudits) {
          const serialized = JSON.stringify(entry.metadata ?? {});
          assert.doesNotMatch(serialized, /Amina|Kenji|\+971|\+81|@synthetic/);
        }
      }
    );

    await t.test(
      'private storage photo upload, magic-byte validation, crop reset, authorized download, and cleanup',
      async () => {
        await request(app.getHttpServer())
          .put(`/v1/tenants/ten-alpha/customers/${customerAId}/photo`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Content-Type', 'image/svg+xml')
          .send(Buffer.from('<svg></svg>'))
          .expect(400);

        await request(app.getHttpServer())
          .put(`/v1/tenants/ten-alpha/customers/${customerAId}/photo`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Content-Type', 'image/jpeg')
          .send(SAMPLE_PNG_BYTES)
          .expect(400);

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/customers/${customerAId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({ photoCrop: { x: 15, y: 15, width: 70, height: 70 } })
          .expect(200);

        const uploadPng = await request(app.getHttpServer())
          .put(`/v1/tenants/ten-alpha/customers/${customerAId}/photo`)
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Content-Type', 'image/png')
          .send(SAMPLE_PNG_BYTES)
          .expect(200);
        customerResponseSchema.parse(uploadPng.body);
        const firstAssetPath = uploadPng.body.customer.photoAssetPath as string;
        assert.match(
          firstAssetPath,
          new RegExp(
            `^tenants/ten-alpha/customers/${customerAId}/photos/.+\\.png$`
          )
        );
        assert.deepEqual(uploadPng.body.customer.photoCrop, {
          x: 0,
          y: 0,
          width: 100,
          height: 100,
        });

        const downloadPng = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/customers/${customerAId}/photo`)
          .set('Authorization', `Bearer ${staffAToken}`)
          .buffer(true)
          .parse((res, cb) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => chunks.push(chunk));
            res.on('end', () => cb(null, Buffer.concat(chunks)));
          })
          .expect(200);
        assert.equal(downloadPng.headers['content-type'], 'image/png');
        assert.equal(downloadPng.headers['cache-control'], 'private, no-store');
        assert.equal(downloadPng.headers['x-content-type-options'], 'nosniff');
        assert.deepEqual(downloadPng.body, SAMPLE_PNG_BYTES);

        const uploadWebp = await request(app.getHttpServer())
          .put(`/v1/tenants/ten-alpha/customers/${customerAId}/photo`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Content-Type', 'image/webp')
          .send(SAMPLE_WEBP_BYTES)
          .expect(200);
        const secondAssetPath = uploadWebp.body.customer
          .photoAssetPath as string;
        assert.notEqual(secondAssetPath, firstAssetPath);
        const [oldExists] = await adminBucket.file(firstAssetPath).exists();
        assert.equal(oldExists, false);

        await request(app.getHttpServer())
          .put(`/v1/tenants/ten-alpha/customers/${customerBId}/photo`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Content-Type', 'image/jpeg')
          .send(SAMPLE_JPEG_BYTES)
          .expect(200);

        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/customers/${customerBId}/photo`)
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(403);
      }
    );

    await t.test(
      'verified customer identity linking, strict self-service isolation, and staff + customer coexistence',
      async () => {
        notifications.clear();
        const inviteA = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/customers/${customerAId}/link-invitation`
          )
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'p6b-link-inv-a')
          .send({ recipientEmail: 'portal-customer@synthetic.example' })
          .expect(201);
        customerLinkInvitationResponseSchema.parse(inviteA.body);
        assert.equal(
          (inviteA.body as Record<string, unknown>).token,
          undefined
        );

        const linkNoticeA = notifications
          .getSentInvitations()
          .find((item) => item.kind === 'customer_link');
        assert.ok(linkNoticeA?.rawToken);

        await request(app.getHttpServer())
          .post('/v1/customer-links/accept')
          .set('Authorization', `Bearer ${unverifiedToken}`)
          .set('Idempotency-Key', 'p6b-link-unverified')
          .send({ token: linkNoticeA.rawToken })
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/customer-links/accept')
          .set('Authorization', `Bearer ${wrongEmailToken}`)
          .set('Idempotency-Key', 'p6b-link-wrong-email')
          .send({ token: linkNoticeA.rawToken })
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/customer-links/accept')
          .set('Authorization', `Bearer ${portalOnlyToken}`)
          .set('Idempotency-Key', 'p6b-link-bad-tok')
          .send({ token: 'nonexistent-token-1234567890' })
          .expect(403);

        const acceptA = await request(app.getHttpServer())
          .post('/v1/customer-links/accept')
          .set('Authorization', `Bearer ${portalOnlyToken}`)
          .set('Idempotency-Key', 'p6b-link-acc-a')
          .send({ token: linkNoticeA.rawToken })
          .expect(200);
        acceptCustomerLinkResponseSchema.parse(acceptA.body);
        assert.equal(acceptA.body.tenantId, 'ten-alpha');
        assert.equal(acceptA.body.customer.customerId, customerAId);
        assert.equal(acceptA.body.customer.linkedUid, 'syn-cust-portal-only');

        const acceptReplay = await request(app.getHttpServer())
          .post('/v1/customer-links/accept')
          .set('Authorization', `Bearer ${portalOnlyToken}`)
          .set('Idempotency-Key', 'p6b-link-acc-a')
          .send({ token: linkNoticeA.rawToken })
          .expect(200);
        assert.equal(acceptReplay.body.customer.customerId, customerAId);

        await request(app.getHttpServer())
          .post('/v1/customer-links/accept')
          .set('Authorization', `Bearer ${portalOnlyToken}`)
          .set('Idempotency-Key', 'p6b-link-acc-a-reuse')
          .send({ token: linkNoticeA.rawToken })
          .expect(403);

        const selfMe = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers/me')
          .set('Authorization', `Bearer ${portalOnlyToken}`)
          .expect(200);
        customerResponseSchema.parse(selfMe.body);
        assert.equal(selfMe.body.customer.customerId, customerAId);

        const selfPhoto = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers/me/photo')
          .set('Authorization', `Bearer ${portalOnlyToken}`)
          .buffer(true)
          .parse((res, cb) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => chunks.push(chunk));
            res.on('end', () => cb(null, Buffer.concat(chunks)));
          })
          .expect(200);
        assert.equal(selfPhoto.headers['content-type'], 'image/webp');
        assert.deepEqual(selfPhoto.body, SAMPLE_WEBP_BYTES);

        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${portalOnlyToken}`)
          .expect(403);
        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/customers/${customerBId}`)
          .set('Authorization', `Bearer ${portalOnlyToken}`)
          .expect(403);
        await request(app.getHttpServer())
          .get('/v1/tenants/ten-beta/customers/me')
          .set('Authorization', `Bearer ${portalOnlyToken}`)
          .expect(403);

        const portalDiscovery = await request(app.getHttpServer())
          .get('/v1/me')
          .set('Authorization', `Bearer ${portalOnlyToken}`)
          .expect(200);
        const alphaDisc = portalDiscovery.body.tenants.find(
          (entry: { tenantId: string }) => entry.tenantId === 'ten-alpha'
        );
        assert.ok(alphaDisc);
        assert.equal(alphaDisc.staff, null);
        assert.deepEqual(alphaDisc.customer, {
          status: 'active',
          customerId: customerAId,
        });

        notifications.clear();
        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/customers/${customerBId}/link-invitation`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-link-second-same-uid')
          .send({ recipientEmail: 'portal-customer@synthetic.example' })
          .expect(201);
        const secondLinkToken = notifications.getSentInvitations()[0]?.rawToken;
        assert.ok(secondLinkToken);
        await request(app.getHttpServer())
          .post('/v1/customer-links/accept')
          .set('Authorization', `Bearer ${portalOnlyToken}`)
          .set('Idempotency-Key', 'p6b-link-second-same-uid-acc')
          .send({ token: secondLinkToken })
          .expect(409);

        notifications.clear();
        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/customers/${customerDualId}/link-invitation`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-link-dual')
          .send({ recipientEmail: 'dual@synthetic.example' })
          .expect(201);
        const dualLinkToken = notifications.getSentInvitations()[0]?.rawToken;
        assert.ok(dualLinkToken);
        await request(app.getHttpServer())
          .post('/v1/customer-links/accept')
          .set('Authorization', `Bearer ${dualToken}`)
          .set('Idempotency-Key', 'p6b-link-dual-acc')
          .send({ token: dualLinkToken })
          .expect(200);

        const dualDiscovery = await request(app.getHttpServer())
          .get('/v1/me')
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(200);
        const dualAlpha = dualDiscovery.body.tenants.find(
          (entry: { tenantId: string }) => entry.tenantId === 'ten-alpha'
        );
        assert.ok(dualAlpha.staff);
        assert.equal(dualAlpha.staff.status, 'active');
        assert.deepEqual(dualAlpha.customer, {
          status: 'active',
          customerId: customerDualId,
        });

        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(200);
        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers/me')
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(200);

        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/customers/${customerDualId}/archive`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers/me')
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(403);
        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(200);

        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/customers/${customerDualId}/restore`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers/me')
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(200);

        await request(app.getHttpServer())
          .delete(`/v1/tenants/ten-alpha/customers/${customerDualId}/link`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers/me')
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(403);
        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(200);

        notifications.clear();
        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/customers/${customerDualId}/link-invitation`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-relink-dual')
          .send({ recipientEmail: 'dual@synthetic.example' })
          .expect(201);
        await request(app.getHttpServer())
          .post('/v1/customer-links/accept')
          .set('Authorization', `Bearer ${dualToken}`)
          .set('Idempotency-Key', 'p6b-relink-dual-acc')
          .send({ token: notifications.getSentInvitations()[0]?.rawToken })
          .expect(200);

        await request(app.getHttpServer())
          .delete('/v1/tenants/ten-alpha/memberships/syn-dual-user')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(403);
        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers/me')
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(200);

        const dualAfterStaffRemoval = await request(app.getHttpServer())
          .get('/v1/me')
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(200);
        const dualAfterEntry = dualAfterStaffRemoval.body.tenants.find(
          (entry: { tenantId: string }) => entry.tenantId === 'ten-alpha'
        );
        assert.equal(dualAfterEntry.staff.status, 'removed');
        assert.deepEqual(dualAfterEntry.customer, {
          status: 'active',
          customerId: customerDualId,
        });
      }
    );

    await t.test(
      'gym-specific customer profile entitlement gating, zero-write GET, branch scope, preservation across disablement, and revocation check',
      async () => {
        await request(app.getHttpServer())
          .put('/v1/platform/tenants/ten-alpha/subscription')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            planCode: 'starter',
            status: 'active',
            enabledProducts: [],
            effectiveUntil: null,
          })
          .expect(200);

        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/customers/${customerAId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);

        const disabledRes = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/gym/customers/${customerAId}/profile`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(403);
        assert.equal(
          disabledRes.body.error.code,
          'PRODUCT_ENTITLEMENT_REQUIRED'
        );

        await request(app.getHttpServer())
          .put('/v1/platform/tenants/ten-alpha/subscription')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            planCode: 'gym-pro',
            status: 'active',
            enabledProducts: ['gym'],
            effectiveUntil: null,
          })
          .expect(200);

        const defaultProfile = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/gym/customers/${customerAId}/profile`)
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(200);
        gymCustomerProfileResponseSchema.parse(defaultProfile.body);
        assert.equal(defaultProfile.body.profile.memberCode, null);
        assert.equal(defaultProfile.body.profile.branchId, branchAId);

        const beforeWriteDoc = await adminDb
          .doc(`tenants/ten-alpha/gymCustomerProfiles/${customerAId}`)
          .get();
        assert.equal(beforeWriteDoc.exists, false);

        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/gym/customers/${customerBId}/profile`)
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(403);

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/gym/customers/${customerAId}/profile`)
          .set('Authorization', `Bearer ${staffAToken}`)
          .send({ healthNotes: 'Unauthorized health note attempt' })
          .expect(403);

        const staffUpdatedProfile = await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/gym/customers/${customerAId}/profile`)
          .set('Authorization', `Bearer ${staffAToken}`)
          .send({
            memberCode: 'gym-1001',
            emergencyContactName: 'Tariq Al Mansoori',
            emergencyContactPhone: '+971 50 555 0199',
            fitnessGoal: '10k run prep',
          })
          .expect(200);
        gymCustomerProfileResponseSchema.parse(staffUpdatedProfile.body);
        assert.equal(staffUpdatedProfile.body.profile.memberCode, 'GYM-1001');
        assert.equal(
          staffUpdatedProfile.body.profile.emergencyContactPhone,
          '+971505550199'
        );
        assert.equal(staffUpdatedProfile.body.profile.healthNotes, null);

        const ownerHealthUpdate = await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/gym/customers/${customerAId}/profile`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({ healthNotes: 'Mild knee recovery' })
          .expect(200);
        assert.equal(
          ownerHealthUpdate.body.profile.healthNotes,
          'Mild knee recovery'
        );

        const staffReadRedacted = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/gym/customers/${customerAId}/profile`)
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(200);
        assert.equal(staffReadRedacted.body.profile.memberCode, 'GYM-1001');
        assert.equal(staffReadRedacted.body.profile.healthNotes, null);

        const generalList = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.doesNotMatch(
          JSON.stringify(generalList.body),
          /healthNotes|Mild knee recovery/
        );

        const gymAuditSnap = await adminDb
          .collection('tenants/ten-alpha/auditLogs')
          .where('action', '==', 'gym_customer_profile.updated')
          .get();
        assert.equal(gymAuditSnap.size, 2);
        for (const auditDoc of gymAuditSnap.docs) {
          const gymAuditSerialized = JSON.stringify(
            auditDoc.data().metadata ?? {}
          );
          assert.doesNotMatch(
            gymAuditSerialized,
            /Tariq|knee|971505550199|10k/
          );
        }

        await request(app.getHttpServer())
          .put('/v1/platform/tenants/ten-alpha/subscription')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            planCode: 'starter',
            status: 'active',
            enabledProducts: [],
            effectiveUntil: null,
          })
          .expect(200);
        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/gym/customers/${customerAId}/profile`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(403);

        await request(app.getHttpServer())
          .put('/v1/platform/tenants/ten-alpha/subscription')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            planCode: 'gym-pro',
            status: 'active',
            enabledProducts: ['gym'],
            effectiveUntil: null,
          })
          .expect(200);
        const preservedProfile = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/gym/customers/${customerAId}/profile`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(preservedProfile.body.profile.memberCode, 'GYM-1001');

        await adminAuth.revokeRefreshTokens('syn-cust-branch-a-staff');
        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/gym/customers/${customerAId}/profile`)
          .set('Authorization', `Bearer ${staffAToken}`)
          .send({ fitnessGoal: 'Should fail after revocation' })
          .expect(401);
      }
    );

    await t.test(
      'customer link invitation invalidation on replacement, contact changes, archival, concurrent linking, and photo failure preservation with orphan cleanup',
      async () => {
        await adminAuth.createUser({
          uid: 'syn-cust-race-user',
          email: 'race-customer@synthetic.example',
          emailVerified: true,
          password: SYNTHETIC_PASSWORD,
        });
        const raceToken = await signIn('race-customer@synthetic.example');

        const raceCust1Res = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-race-c1')
          .send({
            branchId: branchAId,
            fullName: 'Race Customer One',
            phone: '+1 415-555-0181',
            email: 'race-customer@synthetic.example',
          })
          .expect(201);
        const raceCust1Id = raceCust1Res.body.customer.customerId as string;

        const raceCust2Res = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-race-c2')
          .send({
            branchId: branchAId,
            fullName: 'Race Customer Two',
            phone: '+1 415-555-0182',
            email: 'race-customer@synthetic.example',
          })
          .expect(201);
        const raceCust2Id = raceCust2Res.body.customer.customerId as string;

        notifications.clear();
        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/customers/${raceCust1Id}/link-invitation`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-inv-replace-1')
          .send({ recipientEmail: 'race-customer@synthetic.example' })
          .expect(201);
        const replacedToken = notifications.getSentInvitations()[0]?.rawToken;
        assert.ok(replacedToken);

        notifications.clear();
        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/customers/${raceCust1Id}/link-invitation`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-inv-replace-2')
          .send({ recipientEmail: 'race-customer@synthetic.example' })
          .expect(201);
        const contactInvalidatedToken =
          notifications.getSentInvitations()[0]?.rawToken;
        assert.ok(contactInvalidatedToken);

        await request(app.getHttpServer())
          .post('/v1/customer-links/accept')
          .set('Authorization', `Bearer ${raceToken}`)
          .set('Idempotency-Key', 'p6b-acc-replaced')
          .send({ token: replacedToken })
          .expect(403);

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/customers/${raceCust1Id}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({ phone: '+1 415-555-0191' })
          .expect(200);

        await request(app.getHttpServer())
          .post('/v1/customer-links/accept')
          .set('Authorization', `Bearer ${raceToken}`)
          .set('Idempotency-Key', 'p6b-acc-after-contact')
          .send({ token: contactInvalidatedToken })
          .expect(403);

        notifications.clear();
        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/customers/${raceCust1Id}/link-invitation`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-inv-before-archive')
          .send({ recipientEmail: 'race-customer@synthetic.example' })
          .expect(201);
        const preArchiveToken = notifications.getSentInvitations()[0]?.rawToken;
        assert.ok(preArchiveToken);

        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/customers/${raceCust1Id}/archive`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/customers/${raceCust1Id}/restore`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);

        await request(app.getHttpServer())
          .post('/v1/customer-links/accept')
          .set('Authorization', `Bearer ${raceToken}`)
          .set('Idempotency-Key', 'p6b-acc-pre-archive')
          .send({ token: preArchiveToken })
          .expect(403);

        notifications.clear();
        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/customers/${raceCust1Id}/link-invitation`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-inv-race-1')
          .send({ recipientEmail: 'race-customer@synthetic.example' })
          .expect(201);
        const raceTok1 = notifications.getSentInvitations()[0]?.rawToken;
        assert.ok(raceTok1);

        notifications.clear();
        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/customers/${raceCust2Id}/link-invitation`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6b-inv-race-2')
          .send({ recipientEmail: 'race-customer@synthetic.example' })
          .expect(201);
        const raceTok2 = notifications.getSentInvitations()[0]?.rawToken;
        assert.ok(raceTok2);

        const [raceRes1, raceRes2] = await Promise.all([
          request(app.getHttpServer())
            .post('/v1/customer-links/accept')
            .set('Authorization', `Bearer ${raceToken}`)
            .set('Idempotency-Key', 'p6b-race-acc-1')
            .send({ token: raceTok1 }),
          request(app.getHttpServer())
            .post('/v1/customer-links/accept')
            .set('Authorization', `Bearer ${raceToken}`)
            .set('Idempotency-Key', 'p6b-race-acc-2')
            .send({ token: raceTok2 }),
        ]);

        const statuses = [raceRes1.status, raceRes2.status].sort(
          (a, b) => a - b
        );
        assert.deepEqual(statuses, [200, 409]);

        const uidLinkSnap = await adminDb
          .doc('tenants/ten-alpha/customerLinksByUid/syn-cust-race-user')
          .get();
        assert.equal(uidLinkSnap.exists, true);
        const winningCustomerId = uidLinkSnap.get('customerId') as string;
        const losingCustomerId =
          winningCustomerId === raceCust1Id ? raceCust2Id : raceCust1Id;
        const [winSnap, loseSnap] = await Promise.all([
          adminDb.doc(`tenants/ten-alpha/customers/${winningCustomerId}`).get(),
          adminDb.doc(`tenants/ten-alpha/customers/${losingCustomerId}`).get(),
        ]);
        assert.equal(winSnap.get('linkedUid'), 'syn-cust-race-user');
        assert.equal(loseSnap.get('linkedUid'), null);

        const validUpload = await request(app.getHttpServer())
          .put(`/v1/tenants/ten-alpha/customers/${raceCust1Id}/photo`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Content-Type', 'image/png')
          .send(SAMPLE_PNG_BYTES)
          .expect(200);
        const validAssetPath = validUpload.body.customer
          .photoAssetPath as string;

        await request(app.getHttpServer())
          .put(`/v1/tenants/ten-alpha/customers/${raceCust1Id}/photo`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Content-Type', 'image/jpeg')
          .send(SAMPLE_PNG_BYTES)
          .expect(400);

        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/customers/${raceCust1Id}/archive`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        await request(app.getHttpServer())
          .put(`/v1/tenants/ten-alpha/customers/${raceCust1Id}/photo`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Content-Type', 'image/jpeg')
          .send(SAMPLE_JPEG_BYTES)
          .expect(409);

        const [storedFiles] = await adminBucket.getFiles({
          prefix: `tenants/ten-alpha/customers/${raceCust1Id}/photos/`,
        });
        assert.equal(storedFiles.length, 1);
        assert.equal(storedFiles[0]?.name, validAssetPath);

        const preservedPhoto = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/customers/${raceCust1Id}/photo`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .buffer(true)
          .parse((res, cb) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => chunks.push(chunk));
            res.on('end', () => cb(null, Buffer.concat(chunks)));
          })
          .expect(200);
        assert.deepEqual(preservedPhoto.body, SAMPLE_PNG_BYTES);
      }
    );

    await t.test(
      'server-side customer search (name, phone digits, email) and pagination-independent summary enforce branch scope',
      async () => {
        const searchCustRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p7b-search-cust-1')
          .send({
            branchId: branchAId,
            fullName: 'Zainab Al-Mansoor',
            phone: '+971 50 777 8899',
            email: 'zainab.mansoor@example.com',
          })
          .expect(201);
        const searchCustId = searchCustRes.body.customer.customerId as string;

        const byName = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers?q=mansoor')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.ok(
          byName.body.data.some(
            (c: { customerId: string }) => c.customerId === searchCustId
          )
        );

        const byPhoneDigits = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers?q=7778899')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(byPhoneDigits.body.data.length, 1);
        assert.equal(byPhoneDigits.body.data[0].customerId, searchCustId);

        const byEmail = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers?q=zainab.mansoor')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(byEmail.body.data.length, 1);
        assert.equal(byEmail.body.data[0].customerId, searchCustId);

        const summaryRes = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/customers/summary?branchId=${branchAId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.ok(summaryRes.body.summary.activeCount >= 1);
        assert.equal(
          summaryRes.body.summary.totalCount,
          summaryRes.body.summary.activeCount +
            summaryRes.body.summary.archivedCount
        );
      }
    );
  } finally {
    await app.close();
    await deleteApp(helperApp);
  }
});
