import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import { apiErrorEnvelopeSchema } from '../src/common/api-schemas';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
import {
  acceptInvitationResponseSchema,
  listAuditLogsResponseSchema,
  listTenantAuditResponseSchema,
  listTenantsResponseSchema,
  platformTenantSummaryResponseSchema,
  provisionTenantResponseSchema,
  subscriptionResponseSchema,
  tenantOverviewResponseSchema,
  tenantRecordResponseSchema,
  tenantSubscriptionOverviewResponseSchema,
} from '../src/foundation/tenants/tenant.schemas';
import { computeIdempotencyScopeHash } from '../src/foundation/tenants/tenant-policy';
import { InvitationRepository } from '../src/infrastructure/firebase/invitation.repository';
import { TenantRepository } from '../src/infrastructure/firebase/tenant.repository';
import { LocalNotificationAdapter } from '../src/infrastructure/notifications/notification.adapter';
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

test('Phase 3 tenant provisioning, idempotency, owner invite acceptance, lifecycle, subscription precedence, and discovery', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'phase3-test-helper';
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
    await adminAuth.createUser({
      uid: 'syn-new-owner',
      email: 'new-owner@synthetic.example',
      emailVerified: true,
      password: SYNTHETIC_PASSWORD,
    });
    await adminAuth.createUser({
      uid: 'syn-unverified-user',
      email: 'unverified@synthetic.example',
      emailVerified: false,
      password: SYNTHETIC_PASSWORD,
    });
    await adminAuth.createUser({
      uid: 'syn-recovery-owner',
      email: 'recovery-owner@synthetic.example',
      emailVerified: true,
      password: SYNTHETIC_PASSWORD,
    });

    const adminToken = await signIn('admin@synthetic.example');
    const ownerAToken = await signIn('owner-a@synthetic.example');
    const newOwnerToken = await signIn('new-owner@synthetic.example');
    const unverifiedToken = await signIn('unverified@synthetic.example');
    const recoveryOwnerToken = await signIn('recovery-owner@synthetic.example');

    let provisionedTenantId = '';
    let bootstrapRawToken = '';

    await t.test(
      'tenant provisioning requires platform authorization, enforces idempotency, and never leaks raw tokens in API responses',
      async () => {
        await request(app.getHttpServer())
          .post('/v1/platform/tenants')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'prov-non-admin-1')
          .send({
            name: 'Unauthorized Org',
            slug: 'unauth-org',
            ownerEmail: 'new-owner@synthetic.example',
          })
          .expect(403);

        const payload = {
          name: 'Apex Strength Studio',
          slug: 'apex-strength',
          ownerEmail: 'new-owner@synthetic.example',
          timezone: 'Asia/Kolkata',
          currency: 'INR',
          locale: 'en-IN',
          planCode: 'pro',
          subscriptionStatus: 'trial',
        };

        const created = await request(app.getHttpServer())
          .post('/v1/platform/tenants')
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'prov-apex-1')
          .send(payload)
          .expect(201);

        provisionedTenantId = created.body.tenant.tenantId;
        assert.equal(created.body.tenant.status, 'pending');
        assert.equal(created.body.tenant.activeOwnerCount, 0);
        assert.equal(created.body.subscription.status, 'trial');
        assert.equal(created.body.invitation.kind, 'owner_bootstrap');
        assert.equal(created.body.invitation.rawToken, undefined);

        const sentFirst = notifications.getSentInvitations()[0];
        assert.ok(sentFirst);
        assert.equal(notifications.getSentInvitations().length, 1);
        bootstrapRawToken = sentFirst.rawToken;
        assert.ok(bootstrapRawToken.length >= 32);
        assert.equal(
          JSON.stringify(created.body).includes(bootstrapRawToken),
          false
        );

        // Exact retry with same Idempotency-Key replays stored response and does not re-dispatch.
        const replay = await request(app.getHttpServer())
          .post('/v1/platform/tenants')
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'prov-apex-1')
          .send(payload)
          .expect(201);
        assert.equal(replay.body.tenant.tenantId, provisionedTenantId);
        assert.equal(
          replay.body.invitation.invitationId,
          created.body.invitation.invitationId
        );
        assert.equal(notifications.getSentInvitations().length, 1);

        // Same Idempotency-Key with different payload is rejected.
        const conflict = await request(app.getHttpServer())
          .post('/v1/platform/tenants')
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'prov-apex-1')
          .send({ ...payload, name: 'Tampered Name' })
          .expect(409);
        assert.equal(conflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

        // Duplicate slug with a new key fails cleanly without leaving an ownerless active tenant.
        await request(app.getHttpServer())
          .post('/v1/platform/tenants')
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'prov-apex-dup-slug')
          .send(payload)
          .expect(409);

        // Protected system owner role exists inside the provisioned tenant.
        const ownerRoleSnap = await adminDb
          .doc(`tenants/${provisionedTenantId}/roles/owner`)
          .get();
        assert.equal(ownerRoleSnap.exists, true);
        assert.equal(ownerRoleSnap.get('isSystem'), true);
      }
    );

    await t.test(
      'uninvited or unverified users cannot claim pending tenant; verified owner activates tenant and replay is denied',
      async () => {
        // Pending tenant rejects ordinary tenant operations.
        await request(app.getHttpServer())
          .get(`/v1/tenants/${provisionedTenantId}`)
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .expect(403);

        // Wrong recipient cannot claim.
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'accept-wrong-user')
          .send({ token: bootstrapRawToken })
          .expect(403);

        // Unverified email cannot claim.
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${unverifiedToken}`)
          .set('Idempotency-Key', 'accept-unverified')
          .send({ token: bootstrapRawToken })
          .expect(403);

        // Intended verified owner claims invitation concurrently; exactly one acceptance takes effect.
        const [acceptA, acceptB] = await Promise.all([
          request(app.getHttpServer())
            .post('/v1/invitations/accept')
            .set('Authorization', `Bearer ${newOwnerToken}`)
            .set('Idempotency-Key', 'accept-owner-concurrent-1')
            .send({ token: bootstrapRawToken }),
          request(app.getHttpServer())
            .post('/v1/invitations/accept')
            .set('Authorization', `Bearer ${newOwnerToken}`)
            .set('Idempotency-Key', 'accept-owner-concurrent-2')
            .send({ token: bootstrapRawToken }),
        ]);
        const concurrentStatuses = [acceptA.status, acceptB.status].sort();
        assert.deepEqual(concurrentStatuses, [200, 403]);

        const winner = acceptA.status === 200 ? acceptA : acceptB;
        const winnerKey =
          acceptA.status === 200
            ? 'accept-owner-concurrent-1'
            : 'accept-owner-concurrent-2';
        assert.equal(winner.body.tenantId, provisionedTenantId);
        assert.equal(winner.body.tenantStatus, 'active');
        assert.equal(winner.body.membership.roleId, 'owner');
        assert.equal(winner.body.membership.status, 'active');

        // Verify exactly 1 owner membership, 1 acceptance audit event, and activeOwnerCount === 1.
        const tenantDocAfterAccept = await adminDb
          .doc(`tenants/${provisionedTenantId}`)
          .get();
        assert.equal(tenantDocAfterAccept.get('activeOwnerCount'), 1);
        const ownerMembershipsAfterAccept = await adminDb
          .collection(`tenants/${provisionedTenantId}/memberships`)
          .where('roleId', '==', 'owner')
          .where('status', '==', 'active')
          .get();
        assert.equal(ownerMembershipsAfterAccept.size, 1);
        const acceptAudits = await adminDb
          .collection(`tenants/${provisionedTenantId}/auditLogs`)
          .where('action', '==', 'invitation.accepted')
          .get();
        assert.equal(acceptAudits.size, 1);

        // Retrying with winner's same Idempotency-Key replays safely without duplicating effects.
        const acceptReplay = await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .set('Idempotency-Key', winnerKey)
          .send({ token: bootstrapRawToken })
          .expect(200);
        assert.equal(acceptReplay.body.tenantId, provisionedTenantId);

        // Replaying consumed token with a new Idempotency-Key is denied.
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .set('Idempotency-Key', 'accept-owner-replay-new-key')
          .send({ token: bootstrapRawToken })
          .expect(403);

        // Discovery index via /v1/me lists the newly activated tenant.
        const meRes = await request(app.getHttpServer())
          .get('/v1/me')
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .expect(200);
        assert.ok(
          meRes.body.tenants.some(
            (entry: { tenantId: string; staff: { roleId: string } | null }) =>
              entry.tenantId === provisionedTenantId &&
              entry.staff?.roleId === 'owner'
          )
        );
      }
    );

    await t.test(
      'tenant context enforces settings allowlist, anti-enumeration, and discovery-index non-authority',
      async () => {
        const readRes = await request(app.getHttpServer())
          .get(`/v1/tenants/${provisionedTenantId}`)
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .expect(200);
        assert.equal(readRes.body.tenant.status, 'active');
        assert.equal(readRes.body.settings.currency, 'INR');
        assert.equal(readRes.body.subscriptionWarning, false);

        const patched = await request(app.getHttpServer())
          .patch(`/v1/tenants/${provisionedTenantId}`)
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .send({ displayName: 'Apex Strength HQ', currency: 'USD' })
          .expect(200);
        assert.equal(patched.body.settings.displayName, 'Apex Strength HQ');
        assert.equal(patched.body.settings.currency, 'USD');

        // Privileged or unknown fields rejected.
        await request(app.getHttpServer())
          .patch(`/v1/tenants/${provisionedTenantId}`)
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .send({ status: 'archived', displayName: 'Tamper' })
          .expect(400);

        // Cross-tenant and non-existent tenant requests both return uniform 403.
        await request(app.getHttpServer())
          .get(`/v1/tenants/${provisionedTenantId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(403);
        await request(app.getHttpServer())
          .get('/v1/tenants/does-not-exist-tenant')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(403);

        // Even if discovery reverse index is tampered, lack of authoritative membership denies access.
        await adminDb
          .doc(
            `users/syn-tenant-a-owner/tenantMemberships/${provisionedTenantId}`
          )
          .set({
            tenantId: provisionedTenantId,
            staff: { status: 'active', roleId: 'owner' },
            customer: null,
            updatedAt: Timestamp.now(),
          });
        await request(app.getHttpServer())
          .get(`/v1/tenants/${provisionedTenantId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(403);
      }
    );

    await t.test(
      'subscription and tenant lifecycle precedence enforce warnings, denials, and owner resolution exceptions',
      async () => {
        // Subscription past_due allows operations with subscriptionWarning: true.
        await request(app.getHttpServer())
          .put(`/v1/platform/tenants/${provisionedTenantId}/subscription`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ planCode: 'pro', status: 'past_due' })
          .expect(200);

        const pastDueRead = await request(app.getHttpServer())
          .get(`/v1/tenants/${provisionedTenantId}`)
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .expect(200);
        assert.equal(pastDueRead.body.subscriptionWarning, true);

        // Suspended subscription denies ordinary reads, allows owner subscription read.
        await request(app.getHttpServer())
          .put(`/v1/platform/tenants/${provisionedTenantId}/subscription`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ planCode: 'pro', status: 'suspended' })
          .expect(200);

        await request(app.getHttpServer())
          .get(`/v1/tenants/${provisionedTenantId}`)
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .expect(403);

        const ownerSubRead = await request(app.getHttpServer())
          .get(`/v1/tenants/${provisionedTenantId}/subscription`)
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .expect(200);
        assert.equal(ownerSubRead.body.subscription.status, 'suspended');

        // Restore active subscription, then suspend tenant lifecycle.
        const subUpdateRes = await request(app.getHttpServer())
          .put(`/v1/platform/tenants/${provisionedTenantId}/subscription`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ planCode: 'pro', status: 'active' })
          .expect(200);
        subscriptionResponseSchema.parse(subUpdateRes.body);

        const suspendRes = await request(app.getHttpServer())
          .post(`/v1/platform/tenants/${provisionedTenantId}/lifecycle`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'suspended', reason: 'Manual review' })
          .expect(200);
        tenantRecordResponseSchema.parse(suspendRes.body);

        await request(app.getHttpServer())
          .get(`/v1/tenants/${provisionedTenantId}`)
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .expect(403);

        const suspendedSubRes = await request(app.getHttpServer())
          .get(`/v1/tenants/${provisionedTenantId}/subscription`)
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .expect(200);
        tenantSubscriptionOverviewResponseSchema.parse(suspendedSubRes.body);

        // Archive tenant: denies ALL tenant routes including subscription read.
        await request(app.getHttpServer())
          .post(`/v1/platform/tenants/${provisionedTenantId}/lifecycle`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'archived', reason: 'Tenant offboarded' })
          .expect(200);

        await request(app.getHttpServer())
          .get(`/v1/tenants/${provisionedTenantId}/subscription`)
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .expect(403);

        // Reactivating archived tenant requires an explicit reason.
        const reactivateErr = await request(app.getHttpServer())
          .post(`/v1/platform/tenants/${provisionedTenantId}/lifecycle`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'active' })
          .expect(409);
        apiErrorEnvelopeSchema.parse(reactivateErr.body);

        await request(app.getHttpServer())
          .post(`/v1/platform/tenants/${provisionedTenantId}/lifecycle`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'active', reason: 'Owner confirmed reactivation' })
          .expect(200);

        const overviewRes = await request(app.getHttpServer())
          .get(`/v1/tenants/${provisionedTenantId}`)
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .expect(200);
        tenantOverviewResponseSchema.parse(overviewRes.body);
      }
    );

    await t.test(
      'canceling pending tenant revokes pending invite, expired invites are rejected, and audited owner recovery preserves customer discovery',
      async () => {
        // Provision a second pending tenant and archive it immediately -> bootstrap token revoked.
        const pendingRes = await request(app.getHttpServer())
          .post('/v1/platform/tenants')
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'prov-cancel-1')
          .send({
            name: 'Cancelled Gym',
            slug: 'cancelled-gym',
            ownerEmail: 'new-owner@synthetic.example',
          })
          .expect(201);
        const cancelledTenantId = pendingRes.body.tenant.tenantId;
        const sentCancelled = notifications.getSentInvitations().at(-1);
        assert.ok(sentCancelled);
        const cancelledToken = sentCancelled.rawToken;

        await request(app.getHttpServer())
          .post(`/v1/platform/tenants/${cancelledTenantId}/lifecycle`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'archived', reason: 'Cancelled before activation' })
          .expect(200);

        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .set('Idempotency-Key', 'accept-cancelled')
          .send({ token: cancelledToken })
          .expect(403);

        // Expired bootstrap invitation is also rejected without activating the tenant.
        const expiringRes = await request(app.getHttpServer())
          .post('/v1/platform/tenants')
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'prov-expiring-1')
          .send({
            name: 'Expiring Gym',
            slug: 'expiring-gym',
            ownerEmail: 'new-owner@synthetic.example',
          })
          .expect(201);
        const sentExpiring = notifications.getSentInvitations().at(-1);
        assert.ok(sentExpiring);
        await adminDb
          .doc(
            `tenants/${expiringRes.body.tenant.tenantId}/invitations/${expiringRes.body.invitation.invitationId}`
          )
          .update({ expiresAt: Timestamp.fromMillis(Date.now() - 60_000) });

        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .set('Idempotency-Key', 'accept-expired')
          .send({ token: sentExpiring.rawToken })
          .expect(403);

        const expiredTenantSnap = await adminDb
          .doc(`tenants/${expiringRes.body.tenant.tenantId}`)
          .get();
        assert.equal(expiredTenantSnap.get('status'), 'pending');

        // Reactivating an ownerless archived tenant must never produce an active ownerless tenant.
        await request(app.getHttpServer())
          .post(`/v1/platform/tenants/${cancelledTenantId}/lifecycle`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'active', reason: 'Attempt to activate ownerless' })
          .expect(409);

        // Notification failure on provisioning leaves no duplicates on retry and recovers cleanly via reissue.
        const originalSend = notifications.sendInvitation.bind(notifications);
        let failedTokenCaptured = '';
        notifications.sendInvitation = async (msg) => {
          failedTokenCaptured = msg.rawToken;
          throw new Error('Simulated provider outage');
        };
        const failedProv = await request(app.getHttpServer())
          .post('/v1/platform/tenants')
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'prov-notify-fail-1')
          .send({
            name: 'Notify Retry Gym',
            slug: 'notify-retry-gym',
            ownerEmail: 'new-owner@synthetic.example',
          })
          .expect(500);
        assert.equal(
          JSON.stringify(failedProv.body).includes(failedTokenCaptured),
          false
        );
        notifications.sendInvitation = originalSend;

        // Retrying with the same Idempotency-Key returns the single created tenant without creating duplicates.
        const retryProv = await request(app.getHttpServer())
          .post('/v1/platform/tenants')
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'prov-notify-fail-1')
          .send({
            name: 'Notify Retry Gym',
            slug: 'notify-retry-gym',
            ownerEmail: 'new-owner@synthetic.example',
          })
          .expect(201);
        const retryTenantId = retryProv.body.tenant.tenantId;
        assert.equal(retryProv.body.tenant.status, 'pending');
        assert.equal(
          JSON.stringify(retryProv.body).includes(failedTokenCaptured),
          false
        );

        // Reissuing the owner bootstrap invitation invalidates the prior undelivered token and delivers a fresh one.
        await request(app.getHttpServer())
          .post(`/v1/platform/tenants/${retryTenantId}/invitations/owner`)
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'reissue-notify-fail-1')
          .send({
            kind: 'owner_bootstrap',
            recipientEmail: 'new-owner@synthetic.example',
          })
          .expect(201);
        const reissuedToken = notifications
          .getSentInvitations()
          .at(-1)?.rawToken;
        assert.ok(reissuedToken);
        assert.notEqual(reissuedToken, failedTokenCaptured);

        // Previous token invalidated; reissued token activates tenant cleanly.
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .set('Idempotency-Key', 'accept-old-reissued')
          .send({ token: failedTokenCaptured })
          .expect(403);
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${newOwnerToken}`)
          .set('Idempotency-Key', 'accept-new-reissued')
          .send({ token: reissuedToken })
          .expect(200);

        // Owner recovery is denied while an active owner exists (cannot bypass ownership transfer).
        await request(app.getHttpServer())
          .post(`/v1/platform/tenants/${provisionedTenantId}/invitations/owner`)
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'recover-while-owner-active')
          .send({
            kind: 'owner_recovery',
            recipientEmail: 'recovery-owner@synthetic.example',
            verificationNote: 'Ticket #400 should be blocked',
          })
          .expect(409);

        // Simulate lockout (no active owner exists) and verify concurrent recovery requests cannot produce extra owners.
        await adminDb
          .doc(`tenants/${provisionedTenantId}/memberships/syn-new-owner`)
          .update({ status: 'suspended' });
        await adminDb
          .doc(`tenants/${provisionedTenantId}`)
          .update({ activeOwnerCount: 0 });

        // Pre-seed a customer discovery link on syn-recovery-owner to verify ADR-021 non-exclusive preservation.
        await adminDb
          .doc(
            `users/syn-recovery-owner/tenantMemberships/${provisionedTenantId}`
          )
          .set({
            tenantId: provisionedTenantId,
            staff: null,
            customer: { customerId: 'cust-preexisting-1', status: 'active' },
            updatedAt: Timestamp.now(),
          });

        // Owner recovery without verificationNote rejected.
        await request(app.getHttpServer())
          .post(`/v1/platform/tenants/${provisionedTenantId}/invitations/owner`)
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'recover-no-note')
          .send({
            kind: 'owner_recovery',
            recipientEmail: 'recovery-owner@synthetic.example',
          })
          .expect(400);

        // Two concurrent recovery requests must serialize so at most one recovery owner can be accepted.
        const beforeRecoveryCount = notifications.getSentInvitations().length;
        const [recIssueA, recIssueB] = await Promise.all([
          request(app.getHttpServer())
            .post(
              `/v1/platform/tenants/${provisionedTenantId}/invitations/owner`
            )
            .set('Authorization', `Bearer ${adminToken}`)
            .set('Idempotency-Key', 'recover-concurrent-1')
            .send({
              kind: 'owner_recovery',
              recipientEmail: 'recovery-owner@synthetic.example',
              verificationNote: 'Ticket #401 identity verified out-of-band',
            }),
          request(app.getHttpServer())
            .post(
              `/v1/platform/tenants/${provisionedTenantId}/invitations/owner`
            )
            .set('Authorization', `Bearer ${adminToken}`)
            .set('Idempotency-Key', 'recover-concurrent-2')
            .send({
              kind: 'owner_recovery',
              recipientEmail: 'recovery-owner@synthetic.example',
              verificationNote: 'Ticket #402 identity verified out-of-band',
            }),
        ]);
        assert.equal(recIssueA.status, 201);
        assert.equal(recIssueB.status, 201);

        const recoveryTokens = notifications
          .getSentInvitations()
          .slice(beforeRecoveryCount)
          .map((item) => item.rawToken);
        assert.equal(recoveryTokens.length, 2);

        const [recAcceptA, recAcceptB] = await Promise.all([
          request(app.getHttpServer())
            .post('/v1/invitations/accept')
            .set('Authorization', `Bearer ${recoveryOwnerToken}`)
            .set('Idempotency-Key', 'accept-recovery-concurrent-1')
            .send({ token: recoveryTokens[0] }),
          request(app.getHttpServer())
            .post('/v1/invitations/accept')
            .set('Authorization', `Bearer ${recoveryOwnerToken}`)
            .set('Idempotency-Key', 'accept-recovery-concurrent-2')
            .send({ token: recoveryTokens[1] }),
        ]);
        assert.deepEqual(
          [recAcceptA.status, recAcceptB.status].sort(),
          [200, 403]
        );
        const winningRecovery =
          recAcceptA.status === 200 ? recAcceptA : recAcceptB;
        acceptInvitationResponseSchema.parse(winningRecovery.body);

        const tenantAfterRecovery = await adminDb
          .doc(`tenants/${provisionedTenantId}`)
          .get();
        assert.equal(tenantAfterRecovery.get('activeOwnerCount'), 1);

        const recoveryDiscovery = await adminDb
          .doc(
            `users/syn-recovery-owner/tenantMemberships/${provisionedTenantId}`
          )
          .get();
        assert.deepEqual(recoveryDiscovery.get('staff'), {
          status: 'active',
          roleId: 'owner',
        });
        assert.deepEqual(recoveryDiscovery.get('customer'), {
          customerId: 'cust-preexisting-1',
          status: 'active',
        });

        // Platform list and audit endpoints return bounded results matching OpenAPI response schemas.
        const tenantList = await request(app.getHttpServer())
          .get('/v1/platform/tenants?limit=10')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        listTenantsResponseSchema.parse(tenantList.body);
        assert.ok(tenantList.body.data.length >= 2);

        const tenantSummary = await request(app.getHttpServer())
          .get(`/v1/platform/tenants/${provisionedTenantId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        platformTenantSummaryResponseSchema.parse(tenantSummary.body);

        const platformAudit = await request(app.getHttpServer())
          .get(`/v1/platform/audit?tenantId=${provisionedTenantId}&limit=20`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        listAuditLogsResponseSchema.parse(platformAudit.body);
        assert.ok(platformAudit.body.data.length >= 4);

        const tenantAudit = await request(app.getHttpServer())
          .get(`/v1/tenants/${provisionedTenantId}/audit?limit=20`)
          .set('Authorization', `Bearer ${recoveryOwnerToken}`)
          .expect(200);
        listTenantAuditResponseSchema.parse(tenantAudit.body);
        assert.ok(tenantAudit.body.data.length >= 4);
      }
    );

    await t.test(
      'platform tenant mutations revalidate actor status inside transactions, enforce idempotency expiration and conflicts, check token revocation, paginate cursors, and enforce multi-instance invitation rate limits',
      async () => {
        const tenantRepo = app.get(TenantRepository);
        const invitationRepo = app.get(InvitationRepository);

        const assertForbidden = async (fn: () => Promise<unknown>) => {
          await assert.rejects(
            fn,
            (err: unknown) =>
              typeof err === 'object' &&
              err !== null &&
              'getStatus' in err &&
              (err as { getStatus: () => number }).getStatus() === 403
          );
        };

        await assertForbidden(() =>
          tenantRepo.provisionTenant({
            name: 'Unauthorized Gym',
            slug: 'unauth-gym-check',
            ownerEmail: 'unauth-owner@synthetic.example',
            timezone: 'UTC',
            currency: 'USD',
            locale: 'en-US',
            planCode: 'starter',
            subscriptionStatus: 'trial',
            actorUid: 'syn-non-platform-actor',
            requestId: 'req-stale-prov',
            idempotencyKey: 'idem-stale-prov',
          })
        );
        await assertForbidden(() =>
          tenantRepo.transitionTenantLifecycle({
            tenantId: provisionedTenantId,
            targetStatus: 'suspended',
            reason: 'stale actor',
            actorUid: 'syn-non-platform-actor',
            requestId: 'req-stale-life',
          })
        );
        await assertForbidden(() =>
          tenantRepo.setTenantSubscription({
            tenantId: provisionedTenantId,
            planCode: 'pro',
            status: 'active',
            actorUid: 'syn-non-platform-actor',
            requestId: 'req-stale-sub',
          })
        );
        await assertForbidden(() =>
          invitationRepo.issueOwnerInvitation({
            tenantId: provisionedTenantId,
            kind: 'owner_recovery',
            recipientEmail: 'recover@synthetic.example',
            verificationNote: 'ticket-1',
            actorUid: 'syn-non-platform-actor',
            requestId: 'req-stale-invite',
            idempotencyKey: 'idem-stale-invite',
          })
        );

        // Application-level idempotency expiration: an expired key may be reused with a new payload.
        const expKey = 'prov-expiring-key-5a';
        const firstExpRes = await request(app.getHttpServer())
          .post('/v1/platform/tenants')
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', expKey)
          .send({
            name: 'Expiry Test Gym 1',
            slug: 'expiry-test-gym-1',
            ownerEmail: 'exp1@synthetic.example',
          })
          .expect(201);

        const scopeHash = computeIdempotencyScopeHash({
          actorUid: 'syn-platform-admin',
          routeKey: 'POST:/v1/platform/tenants',
          scopeId: 'platform',
          idempotencyKey: expKey,
        });
        await adminDb.doc(`idempotencyKeys/${scopeHash}`).update({
          expiresAt: Timestamp.fromMillis(Date.now() - 10_000),
        });

        const secondExpRes = await request(app.getHttpServer())
          .post('/v1/platform/tenants')
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', expKey)
          .send({
            name: 'Expiry Test Gym 2',
            slug: 'expiry-test-gym-2',
            ownerEmail: 'exp2@synthetic.example',
          })
          .expect(201);
        provisionTenantResponseSchema.parse(secondExpRes.body);
        assert.notEqual(
          secondExpRes.body.tenant.tenantId,
          firstExpRes.body.tenant.tenantId
        );

        // POST /v1/invitations/accept enforces live Firebase token revocation checks.
        await adminAuth.createUser({
          uid: 'syn-revoked-invitee',
          email: 'revoked-invitee@synthetic.example',
          emailVerified: true,
          password: SYNTHETIC_PASSWORD,
        });
        const revokedInviteeToken = await signIn(
          'revoked-invitee@synthetic.example'
        );
        await new Promise((resolve) => setTimeout(resolve, 1100));
        await adminAuth.revokeRefreshTokens('syn-revoked-invitee');

        const revokedRes = await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${revokedInviteeToken}`)
          .set('Idempotency-Key', 'accept-revoked-token')
          .send({ token: '0123456789abcdef0123456789abcdef' })
          .expect(401);
        assert.equal(revokedRes.body.error.code, 'UNAUTHENTICATED');

        // Multi-instance-safe Firestore rate limiting across two separate Nest app instances.
        await adminAuth.createUser({
          uid: 'syn-ratelimit-user',
          email: 'ratelimit@synthetic.example',
          emailVerified: true,
          password: SYNTHETIC_PASSWORD,
        });
        const rateLimitToken = await signIn('ratelimit@synthetic.example');
        const secondApp = await createApp(env);
        await secondApp.init();
        try {
          for (let i = 0; i < 10; i++) {
            await request(app.getHttpServer())
              .post('/v1/invitations/accept')
              .set('Authorization', `Bearer ${rateLimitToken}`)
              .set('Idempotency-Key', `rl-a-${i}`)
              .send({ token: '0123456789abcdef0123456789abcdef' })
              .expect(403);
          }
          for (let i = 0; i < 10; i++) {
            await request(secondApp.getHttpServer())
              .post('/v1/invitations/accept')
              .set('Authorization', `Bearer ${rateLimitToken}`)
              .set('Idempotency-Key', `rl-b-${i}`)
              .send({ token: '0123456789abcdef0123456789abcdef' })
              .expect(403);
          }
          const limitedRes = await request(secondApp.getHttpServer())
            .post('/v1/invitations/accept')
            .set('Authorization', `Bearer ${rateLimitToken}`)
            .set('Idempotency-Key', 'rl-exceeded')
            .send({ token: '0123456789abcdef0123456789abcdef' })
            .expect(429);
          assert.equal(limitedRes.body.error.code, 'RATE_LIMITED');
        } finally {
          await secondApp.close();
        }

        // 409 IDEMPOTENCY_CONFLICT on /invitations/owner and /invitations/accept.
        const pendingConflictTenantId = secondExpRes.body.tenant
          .tenantId as string;
        await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/${pendingConflictTenantId}/invitations/owner`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'reissue-conflict-key')
          .send({
            kind: 'owner_bootstrap',
            recipientEmail: 'owner-conflict-a@synthetic.example',
          })
          .expect(201);
        const reissueConflict = await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/${pendingConflictTenantId}/invitations/owner`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'reissue-conflict-key')
          .send({
            kind: 'owner_bootstrap',
            recipientEmail: 'owner-conflict-b@synthetic.example',
          })
          .expect(409);
        assert.equal(reissueConflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

        await adminAuth.createUser({
          uid: 'syn-accept-conflict-owner',
          email: 'owner-conflict-a@synthetic.example',
          emailVerified: true,
          password: SYNTHETIC_PASSWORD,
        });
        const conflictOwnerToken = await signIn(
          'owner-conflict-a@synthetic.example'
        );
        const conflictInvite = notifications.getSentInvitations().at(-1);
        assert.ok(conflictInvite);
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${conflictOwnerToken}`)
          .set('Idempotency-Key', 'accept-conflict-key')
          .send({ token: conflictInvite.rawToken })
          .expect(200);
        const acceptConflict = await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${conflictOwnerToken}`)
          .set('Idempotency-Key', 'accept-conflict-key')
          .send({ token: 'fedcba9876543210fedcba9876543210' })
          .expect(409);
        assert.equal(acceptConflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

        // Cursor pagination across platform tenants, platform audit, and tenant audit.
        const tenantPage1 = await request(app.getHttpServer())
          .get('/v1/platform/tenants?limit=1')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        assert.equal(tenantPage1.body.data.length, 1);
        assert.ok(typeof tenantPage1.body.page.nextCursor === 'string');
        const tenantPage2 = await request(app.getHttpServer())
          .get(
            `/v1/platform/tenants?limit=1&cursor=${tenantPage1.body.page.nextCursor}`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        assert.equal(tenantPage2.body.data.length, 1);
        assert.notEqual(
          tenantPage2.body.data[0].tenantId,
          tenantPage1.body.data[0].tenantId
        );
        await request(app.getHttpServer())
          .get('/v1/platform/tenants?limit=1&cursor=missing-tenant-cursor')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(400);

        const pAuditPage1 = await request(app.getHttpServer())
          .get('/v1/platform/audit?limit=1')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        assert.equal(pAuditPage1.body.data.length, 1);
        assert.ok(typeof pAuditPage1.body.page.nextCursor === 'string');
        const pAuditPage2 = await request(app.getHttpServer())
          .get(
            `/v1/platform/audit?limit=1&cursor=${pAuditPage1.body.page.nextCursor}`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        assert.notEqual(
          pAuditPage2.body.data[0].eventId,
          pAuditPage1.body.data[0].eventId
        );

        const tAuditPage1 = await request(app.getHttpServer())
          .get(`/v1/tenants/${provisionedTenantId}/audit?limit=1`)
          .set('Authorization', `Bearer ${recoveryOwnerToken}`)
          .expect(200);
        assert.equal(tAuditPage1.body.data.length, 1);
        assert.ok(typeof tAuditPage1.body.page.nextCursor === 'string');
        const tAuditPage2 = await request(app.getHttpServer())
          .get(
            `/v1/tenants/${provisionedTenantId}/audit?limit=1&cursor=${tAuditPage1.body.page.nextCursor}`
          )
          .set('Authorization', `Bearer ${recoveryOwnerToken}`)
          .expect(200);
        assert.notEqual(
          tAuditPage2.body.data[0].eventId,
          tAuditPage1.body.data[0].eventId
        );
        await request(app.getHttpServer())
          .get(`/v1/tenants/${provisionedTenantId}/audit?limit=101`)
          .set('Authorization', `Bearer ${recoveryOwnerToken}`)
          .expect(400);
      }
    );
  } finally {
    await app.close();
    await adminDb.terminate().catch(() => undefined);
    await deleteApp(helperApp).catch(() => undefined);
  }
});
