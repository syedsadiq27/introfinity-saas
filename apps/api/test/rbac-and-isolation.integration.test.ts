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
  listInvitationsResponseSchema,
  listMembershipsResponseSchema,
  listRolesResponseSchema,
  membershipResponseSchema,
  permissionCatalogResponseSchema,
  roleResponseSchema,
} from '../src/foundation/access-control/access-control.schemas';
import { acceptInvitationResponseSchema } from '../src/foundation/tenants/tenant.schemas';
import type { TenantRequestContext } from '../src/foundation/tenants/tenant.types';
import { AccessControlRepository } from '../src/infrastructure/firebase/access-control.repository';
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

test('Phase 4 custom RBAC, paired permission-to-scope delegation, staff invitations, isolation, and owner concurrency', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'phase4-test-helper';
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
        uid: 'syn-mgr-branch-a',
        email: 'mgr-a@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
      adminAuth.createUser({
        uid: 'syn-staff-branch-a',
        email: 'staff-a@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
      adminAuth.createUser({
        uid: 'syn-staff-branch-b',
        email: 'staff-b@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
      adminAuth.createUser({
        uid: 'syn-invitee-1',
        email: 'invitee-1@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
      adminAuth.createUser({
        uid: 'syn-invitee-2',
        email: 'invitee-2@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
    ]);

    const ownerAToken = await signIn('owner-a@synthetic.example');
    const ownerBToken = await signIn('owner-b@synthetic.example');
    const mgrAToken = await signIn('mgr-a@synthetic.example');
    const staffAToken = await signIn('staff-a@synthetic.example');
    const staffBToken = await signIn('staff-b@synthetic.example');
    const invitee1Token = await signIn('invitee-1@synthetic.example');
    const invitee2Token = await signIn('invitee-2@synthetic.example');

    let branchManagerRoleId = '';
    let cashierRoleId = '';
    let unusedRoleId = '';

    await t.test(
      'cross-tenant reads, writes, and ID substitution are denied with uniform 403',
      async () => {
        const tenantBProtectedPaths = [
          () =>
            request(app.getHttpServer()).get(
              '/v1/tenants/ten-beta/permissions'
            ),
          () => request(app.getHttpServer()).get('/v1/tenants/ten-beta/roles'),
          () =>
            request(app.getHttpServer())
              .post('/v1/tenants/ten-beta/roles')
              .send({
                name: 'Injected',
                permissions: ['tenant:settings:read'],
              }),
          () =>
            request(app.getHttpServer()).get(
              '/v1/tenants/ten-beta/memberships'
            ),
          () =>
            request(app.getHttpServer()).get(
              '/v1/tenants/ten-beta/invitations'
            ),
          () =>
            request(app.getHttpServer())
              .post('/v1/tenants/ten-beta/ownership/transfer')
              .send({ toUid: 'syn-tenant-a-owner' }),
        ];

        for (const buildRequest of tenantBProtectedPaths) {
          await buildRequest()
            .set('Authorization', `Bearer ${ownerAToken}`)
            .expect(403);
        }

        // Create a role in Tenant B, then verify Tenant A owner cannot substitute its ID on Tenant A.
        const betaRole = await request(app.getHttpServer())
          .post('/v1/tenants/ten-beta/roles')
          .set('Authorization', `Bearer ${ownerBToken}`)
          .send({ name: 'Beta Desk', permissions: ['tenant:settings:read'] })
          .expect(201);

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/roles/${betaRole.body.role.roleId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({ name: 'Cross-Tenant Tamper' })
          .expect(404);
      }
    );

    await t.test(
      'custom role catalog validation, system owner immutability, no self-role tampering, and cross-scope edit denial',
      async () => {
        const catalogRes = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/permissions')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(catalogRes.body.catalogVersion, 1);

        // Unknown, platform, and protected owner permissions rejected.
        for (const badPerm of [
          'tenant:ownership:transfer',
          'platform:tenants:create',
          'gym:invented:perm',
        ]) {
          await request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/roles')
            .set('Authorization', `Bearer ${ownerAToken}`)
            .send({ name: 'Bad Role', permissions: [badPerm] })
            .expect(400);
        }

        // Owner creates valid custom roles.
        const mgrRoleRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({
            name: 'Branch Manager',
            permissions: [
              'tenant:settings:read',
              'tenant:roles:read',
              'tenant:roles:write',
              'tenant:memberships:read',
              'tenant:memberships:invite',
              'tenant:memberships:write',
            ],
          })
          .expect(201);
        branchManagerRoleId = mgrRoleRes.body.role.roleId;

        const cashierRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({
            name: 'Branch Cashier',
            permissions: ['tenant:settings:read'],
          })
          .expect(201);
        cashierRoleId = cashierRes.body.role.roleId;

        const unusedRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({
            name: 'Temporary Auditor',
            permissions: ['tenant:audit:read'],
          })
          .expect(201);
        unusedRoleId = unusedRes.body.role.roleId;

        // System owner role is immutable and cannot be archived.
        await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/roles/owner')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({ name: 'Hijacked Owner' })
          .expect(403);
        await request(app.getHttpServer())
          .delete('/v1/tenants/ten-alpha/roles/owner')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(403);

        // Assign Branch Manager on branch-a and Cashiers on branch-a and branch-b via owner-created staff invites.
        const setupInvites: Array<{
          email: string;
          token: string;
          roleId: string;
          branchId: string;
          key: string;
        }> = [
          {
            email: 'mgr-a@synthetic.example',
            token: mgrAToken,
            roleId: branchManagerRoleId,
            branchId: 'branch-a',
            key: 'setup-mgr-a',
          },
          {
            email: 'staff-a@synthetic.example',
            token: staffAToken,
            roleId: cashierRoleId,
            branchId: 'branch-a',
            key: 'setup-staff-a',
          },
          {
            email: 'staff-b@synthetic.example',
            token: staffBToken,
            roleId: cashierRoleId,
            branchId: 'branch-b',
            key: 'setup-staff-b',
          },
        ];

        for (const setup of setupInvites) {
          await request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/invitations')
            .set('Authorization', `Bearer ${ownerAToken}`)
            .set('Idempotency-Key', setup.key)
            .send({
              recipientEmail: setup.email,
              roleId: setup.roleId,
              scope: { type: 'branches', branchIds: [setup.branchId] },
            })
            .expect(201);
          const sent = notifications.getSentInvitations().at(-1);
          assert.ok(sent);
          await request(app.getHttpServer())
            .post('/v1/invitations/accept')
            .set('Authorization', `Bearer ${setup.token}`)
            .set('Idempotency-Key', `accept-${setup.key}`)
            .send({ token: sent.rawToken })
            .expect(200);
        }

        // Branch Manager cannot edit their OWN assigned role (prevents self-escalation).
        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/roles/${branchManagerRoleId}`)
          .set('Authorization', `Bearer ${mgrAToken}`)
          .send({
            permissions: ['tenant:settings:read', 'tenant:settings:write'],
          })
          .expect(403);

        // Branch Manager (branch-a) cannot create a role with unheld permissions (tenant:settings:write).
        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .send({
            name: 'Escalated Role',
            permissions: ['tenant:settings:write'],
          })
          .expect(403);

        // Branch Manager (branch-a) cannot edit cashierRoleId because it is also assigned to staff-b on branch-b.
        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/roles/${cashierRoleId}`)
          .set('Authorization', `Bearer ${mgrAToken}`)
          .send({
            permissions: ['tenant:settings:read', 'tenant:memberships:read'],
          })
          .expect(403);

        // Branch Manager cannot archive an unused role containing permissions they do not hold.
        await request(app.getHttpServer())
          .delete(`/v1/tenants/ten-alpha/roles/${unusedRoleId}`)
          .set('Authorization', `Bearer ${mgrAToken}`)
          .expect(403);

        // Cannot archive a role assigned to active staff; unused role archives cleanly.
        await request(app.getHttpServer())
          .delete(`/v1/tenants/ten-alpha/roles/${cashierRoleId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(409);

        await request(app.getHttpServer())
          .delete(`/v1/tenants/ten-alpha/roles/${unusedRoleId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
      }
    );

    await t.test(
      'branch-scoped staff delegation, visibility, invitation revocation, acceptance-time recheck, and customer coexistence',
      async () => {
        // Branch Manager (branch-a) listing memberships sees only branch-a staff (never owner or branch-b staff).
        const mgrMemberships = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/memberships')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .expect(200);
        const visibleUids = mgrMemberships.body.data.map(
          (m: { uid: string }) => m.uid
        );
        assert.ok(visibleUids.includes('syn-staff-branch-a'));
        assert.equal(visibleUids.includes('syn-staff-branch-b'), false);
        assert.equal(visibleUids.includes('syn-tenant-a-owner'), false);

        // Branch Manager cannot invite for branch-b, tenant-wide scope, or owner role.
        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .set('Idempotency-Key', 'mgr-bad-branch-b')
          .send({
            recipientEmail: 'invitee-1@synthetic.example',
            roleId: cashierRoleId,
            scope: { type: 'branches', branchIds: ['branch-b'] },
          })
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .set('Idempotency-Key', 'mgr-bad-tenant-scope')
          .send({
            recipientEmail: 'invitee-1@synthetic.example',
            roleId: cashierRoleId,
            scope: { type: 'tenant' },
          })
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .set('Idempotency-Key', 'mgr-bad-owner-role')
          .send({
            recipientEmail: 'invitee-1@synthetic.example',
            roleId: 'owner',
            scope: { type: 'branches', branchIds: ['branch-a'] },
          })
          .expect(403);

        // Branch Manager cannot mutate or remove out-of-scope staff-b or owner.
        await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/memberships/syn-staff-branch-b')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .send({ status: 'suspended' })
          .expect(403);
        await request(app.getHttpServer())
          .delete('/v1/tenants/ten-alpha/memberships/syn-tenant-a-owner')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .expect(403);

        // Acceptance-time recheck: Branch Manager issues a valid branch-a invite, then gets suspended by owner.
        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .set('Idempotency-Key', 'mgr-recheck-invite-1')
          .send({
            recipientEmail: 'invitee-1@synthetic.example',
            roleId: cashierRoleId,
            scope: { type: 'branches', branchIds: ['branch-a'] },
          })
          .expect(201);
        const recheckToken = notifications
          .getSentInvitations()
          .at(-1)?.rawToken;
        assert.ok(recheckToken);

        await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/memberships/syn-mgr-branch-a')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({ status: 'suspended' })
          .expect(200);

        // Suspended manager immediately loses access, and their pending invite fails acceptance recheck!
        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/memberships')
          .set('Authorization', `Bearer ${mgrAToken}`)
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${invitee1Token}`)
          .set('Idempotency-Key', 'accept-after-inviter-suspended')
          .send({ token: recheckToken })
          .expect(403);

        // Owner creates a revocable invite; deterministic duplicate-invitation policy rejects a second pending invite
        // for the same email until the first is revoked, while same Idempotency-Key replays safely.
        const beforeDupCount = notifications.getSentInvitations().length;
        const revocableRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'owner-revocable-invite')
          .send({
            recipientEmail: 'invitee-2@synthetic.example',
            roleId: cashierRoleId,
            scope: { type: 'branches', branchIds: ['branch-a'] },
          })
          .expect(201);
        const revokedRawToken = notifications
          .getSentInvitations()
          .at(-1)?.rawToken;
        assert.ok(revokedRawToken);

        const replayInviteRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'owner-revocable-invite')
          .send({
            recipientEmail: 'invitee-2@synthetic.example',
            roleId: cashierRoleId,
            scope: { type: 'branches', branchIds: ['branch-a'] },
          })
          .expect(201);
        assert.equal(
          replayInviteRes.body.invitation.invitationId,
          revocableRes.body.invitation.invitationId
        );
        assert.equal(
          notifications.getSentInvitations().length,
          beforeDupCount + 1
        );

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'owner-duplicate-pending-invite')
          .send({
            recipientEmail: 'invitee-2@synthetic.example',
            roleId: cashierRoleId,
            scope: { type: 'branches', branchIds: ['branch-a'] },
          })
          .expect(409);

        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/invitations/${revocableRes.body.invitation.invitationId}/revoke`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);

        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${invitee2Token}`)
          .set('Idempotency-Key', 'accept-revoked-staff')
          .send({ token: revokedRawToken })
          .expect(403);

        // Staff acceptance preserves pre-existing customer discovery link (ADR-021), and replay is denied.
        await adminDb
          .doc('users/syn-invitee-2/tenantMemberships/ten-alpha')
          .set({
            tenantId: 'ten-alpha',
            staff: null,
            customer: { customerId: 'cust-inv2', status: 'active' },
            updatedAt: Timestamp.now(),
          });

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'owner-valid-invite-2')
          .send({
            recipientEmail: 'invitee-2@synthetic.example',
            roleId: cashierRoleId,
            scope: { type: 'branches', branchIds: ['branch-a'] },
          })
          .expect(201);
        const validRawToken = notifications
          .getSentInvitations()
          .at(-1)?.rawToken;
        assert.ok(validRawToken);

        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${invitee2Token}`)
          .set('Idempotency-Key', 'accept-valid-staff-2')
          .send({ token: validRawToken })
          .expect(200);

        // Replay with a new key denied.
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${invitee2Token}`)
          .set('Idempotency-Key', 'replay-valid-staff-2')
          .send({ token: validRawToken })
          .expect(403);

        const inv2Discovery = await adminDb
          .doc('users/syn-invitee-2/tenantMemberships/ten-alpha')
          .get();
        assert.deepEqual(inv2Discovery.get('staff'), {
          status: 'active',
          roleId: cashierRoleId,
        });
        assert.deepEqual(inv2Discovery.get('customer'), {
          customerId: 'cust-inv2',
          status: 'active',
        });

        // Accepting a staff invitation must never overwrite an existing active membership,
        // suspended membership, or tenant ownership.
        const overwriteCases = [
          {
            label: 'active-staff',
            email: 'staff-a@synthetic.example',
            token: staffAToken,
            uid: 'syn-staff-branch-a',
            expectedRoleId: cashierRoleId,
            expectedStatus: 'active',
            inviteRoleId: branchManagerRoleId,
          },
          {
            label: 'suspended-staff',
            email: 'mgr-a@synthetic.example',
            token: mgrAToken,
            uid: 'syn-mgr-branch-a',
            expectedRoleId: branchManagerRoleId,
            expectedStatus: 'suspended',
            inviteRoleId: cashierRoleId,
          },
          {
            label: 'existing-owner',
            email: 'owner-a@synthetic.example',
            token: ownerAToken,
            uid: 'syn-tenant-a-owner',
            expectedRoleId: 'owner',
            expectedStatus: 'active',
            inviteRoleId: cashierRoleId,
          },
        ];

        for (const testCase of overwriteCases) {
          await request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/invitations')
            .set('Authorization', `Bearer ${ownerAToken}`)
            .set('Idempotency-Key', `overwrite-check-${testCase.label}`)
            .send({
              recipientEmail: testCase.email,
              roleId: testCase.inviteRoleId,
              scope: { type: 'branches', branchIds: ['branch-a'] },
            })
            .expect(201);
          const sentOverwrite = notifications.getSentInvitations().at(-1);
          assert.ok(sentOverwrite);

          await request(app.getHttpServer())
            .post('/v1/invitations/accept')
            .set('Authorization', `Bearer ${testCase.token}`)
            .set('Idempotency-Key', `accept-overwrite-${testCase.label}`)
            .send({ token: sentOverwrite.rawToken })
            .expect(409);

          const memberSnap = await adminDb
            .doc(`tenants/ten-alpha/memberships/${testCase.uid}`)
            .get();
          assert.equal(memberSnap.get('roleId'), testCase.expectedRoleId);
          assert.equal(memberSnap.get('status'), testCase.expectedStatus);
        }
      }
    );

    await t.test(
      'transactional authorization revalidates live authoritative state against stale guard context',
      async () => {
        const accessControlRepo = app.get(AccessControlRepository);
        const invitationRepo = app.get(InvitationRepository);
        const tenantRepo = app.get(TenantRepository);

        // Reactivate mgr-a briefly to capture a valid pre-transaction TenantRequestContext.
        await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/memberships/syn-mgr-branch-a')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({ status: 'active' })
          .expect(200);

        const loaded = await tenantRepo.loadTenantContext(
          'ten-alpha',
          'syn-mgr-branch-a'
        );
        assert.ok(loaded.tenant && loaded.membership && loaded.role);
        const staleCtx: TenantRequestContext = {
          tenant: loaded.tenant,
          subscription: loaded.subscription,
          membership: loaded.membership,
          role: loaded.role,
          subscriptionWarning: false,
        };

        // Concurrently suspend mgr-a in Firestore AFTER guard context was loaded.
        await adminDb
          .doc('tenants/ten-alpha/memberships/syn-mgr-branch-a')
          .update({ status: 'suspended' });

        await assert.rejects(
          () =>
            accessControlRepo.createCustomRole({
              ctx: staleCtx,
              name: 'Stale Bypass Role',
              permissions: ['tenant:settings:read'],
              actorUid: 'syn-mgr-branch-a',
              requestId: 'req-stale-1',
            }),
          (error: unknown) =>
            typeof error === 'object' &&
            error !== null &&
            'getStatus' in error &&
            (error as { getStatus: () => number }).getStatus() === 403
        );

        await assert.rejects(
          () =>
            invitationRepo.createStaffInvitation({
              ctx: staleCtx,
              recipientEmail: 'stale-check@synthetic.example',
              roleId: cashierRoleId,
              scope: { type: 'branches', branchIds: ['branch-a'] },
              actorUid: 'syn-mgr-branch-a',
              requestId: 'req-stale-2',
              idempotencyKey: 'stale-invite-bypass',
            }),
          (error: unknown) =>
            typeof error === 'object' &&
            error !== null &&
            'getStatus' in error &&
            (error as { getStatus: () => number }).getStatus() === 403
        );

        // Reactivate mgr-a, then revoke tenant:roles:write and tenant:settings:write from their role concurrently.
        await adminDb
          .doc('tenants/ten-alpha/memberships/syn-mgr-branch-a')
          .update({ status: 'active' });
        await adminDb
          .doc(`tenants/ten-alpha/roles/${branchManagerRoleId}`)
          .update({ permissions: ['tenant:settings:read'] });

        await assert.rejects(
          () =>
            accessControlRepo.updateMembership({
              ctx: staleCtx,
              targetUid: 'syn-staff-branch-a',
              status: 'suspended',
              actorUid: 'syn-mgr-branch-a',
              requestId: 'req-stale-3',
            }),
          (error: unknown) =>
            typeof error === 'object' &&
            error !== null &&
            'getStatus' in error &&
            (error as { getStatus: () => number }).getStatus() === 403
        );

        await assert.rejects(
          () =>
            tenantRepo.updateTenantSettings({
              tenantId: 'ten-alpha',
              patch: { displayName: 'Stale Settings Bypass' },
              actorUid: 'syn-mgr-branch-a',
              requestId: 'req-stale-4',
            }),
          (error: unknown) =>
            typeof error === 'object' &&
            error !== null &&
            'getStatus' in error &&
            (error as { getStatus: () => number }).getStatus() === 403
        );
      }
    );

    await t.test(
      'last-owner removal is blocked, ownership transfer requires explicit recipient acceptance with revalidation, and replay/conflicts are denied',
      async () => {
        // Non-owner cannot transfer ownership.
        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/ownership/transfer')
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'non-owner-transfer')
          .send({ toUid: 'syn-staff-branch-a' })
          .expect(403);

        // Silent promotion to owner via PATCH /memberships/:uid is prohibited.
        await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/memberships/syn-staff-branch-a')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({ roleId: 'owner', scope: { type: 'tenant' } })
          .expect(403);

        // Last active owner cannot remove themselves.
        await request(app.getHttpServer())
          .delete('/v1/tenants/ten-alpha/memberships/syn-tenant-a-owner')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(409);

        // Concurrent ownership transfer initiations from the sole owner to two different staff members:
        // exactly one pending transfer is created (201), the conflicting attempt fails (409),
        // and the existing owner is preserved until explicit recipient acceptance.
        const beforeTransferNotifs = notifications.getSentInvitations().length;
        const [transferA, transferB] = await Promise.all([
          request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/ownership/transfer')
            .set('Authorization', `Bearer ${ownerAToken}`)
            .set('Idempotency-Key', 'transfer-concurrent-a')
            .send({
              toUid: 'syn-staff-branch-a',
              demoteCurrentOwnerToRoleId: cashierRoleId,
            }),
          request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/ownership/transfer')
            .set('Authorization', `Bearer ${ownerAToken}`)
            .set('Idempotency-Key', 'transfer-concurrent-b')
            .send({
              toUid: 'syn-staff-branch-b',
              demoteCurrentOwnerToRoleId: cashierRoleId,
            }),
        ]);

        assert.deepEqual(
          [transferA.status, transferB.status].sort(),
          [201, 409]
        );

        const winningInit = transferA.status === 201 ? transferA : transferB;
        const winningTargetUid =
          transferA.status === 201
            ? 'syn-staff-branch-a'
            : 'syn-staff-branch-b';
        const winningTargetToken =
          winningTargetUid === 'syn-staff-branch-a' ? staffAToken : staffBToken;
        const losingTargetToken =
          winningTargetUid === 'syn-staff-branch-a' ? staffBToken : staffAToken;

        assert.equal(winningInit.body.invitation.kind, 'ownership_transfer');
        assert.equal(winningInit.body.invitation.rawToken, undefined);
        assert.equal(
          notifications.getSentInvitations().length,
          beforeTransferNotifs + 1
        );
        const firstTransferToken = notifications
          .getSentInvitations()
          .at(-1)?.rawToken;
        assert.ok(firstTransferToken);
        assert.equal(
          JSON.stringify(winningInit.body).includes(firstTransferToken),
          false
        );

        // Existing owner is preserved intact prior to acceptance.
        const preAcceptOwnerSnap = await adminDb
          .doc('tenants/ten-alpha/memberships/syn-tenant-a-owner')
          .get();
        assert.equal(preAcceptOwnerSnap.get('roleId'), 'owner');
        assert.equal(preAcceptOwnerSnap.get('status'), 'active');
        const preAcceptRecipientSnap = await adminDb
          .doc(`tenants/ten-alpha/memberships/${winningTargetUid}`)
          .get();
        assert.equal(preAcceptRecipientSnap.get('roleId'), cashierRoleId);

        // Wrong recipient cannot accept the transfer token.
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${losingTargetToken}`)
          .set('Idempotency-Key', 'accept-transfer-wrong-user')
          .send({ token: firstTransferToken })
          .expect(403);

        // Acceptance revalidates recipient status: suspending recipient blocks acceptance and preserves owner.
        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/memberships/${winningTargetUid}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({ status: 'suspended' })
          .expect(200);

        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${winningTargetToken}`)
          .set('Idempotency-Key', 'accept-transfer-while-suspended')
          .send({ token: firstTransferToken })
          .expect(403);

        const ownerStillActive = await adminDb
          .doc('tenants/ten-alpha/memberships/syn-tenant-a-owner')
          .get();
        assert.equal(ownerStillActive.get('roleId'), 'owner');
        assert.equal(ownerStillActive.get('status'), 'active');

        // Reactivate recipient, verify non-owner cannot revoke transfer, then owner revokes it.
        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/memberships/${winningTargetUid}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({ status: 'active' })
          .expect(200);

        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/invitations/${winningInit.body.invitation.invitationId}/revoke`
          )
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(403);

        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/invitations/${winningInit.body.invitation.invitationId}/revoke`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);

        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${winningTargetToken}`)
          .set('Idempotency-Key', 'accept-revoked-transfer')
          .send({ token: firstTransferToken })
          .expect(403);

        // Pre-seed independent customer discovery entries on both owner and recipient (ADR-021).
        await adminDb
          .doc('users/syn-tenant-a-owner/tenantMemberships/ten-alpha')
          .update({
            customer: { customerId: 'cust-old-owner', status: 'active' },
          });
        await adminDb
          .doc('users/syn-staff-branch-a/tenantMemberships/ten-alpha')
          .update({
            customer: { customerId: 'cust-new-owner', status: 'active' },
          });

        // Owner initiates a fresh transfer to syn-staff-branch-a and recipient accepts atomically.
        const finalInit = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/ownership/transfer')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'transfer-final-accept')
          .send({
            toUid: 'syn-staff-branch-a',
            demoteCurrentOwnerToRoleId: cashierRoleId,
          })
          .expect(201);
        assert.equal(finalInit.body.invitation.status, 'pending');
        const finalTransferToken = notifications
          .getSentInvitations()
          .at(-1)?.rawToken;
        assert.ok(finalTransferToken);

        const acceptedRes = await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'accept-final-transfer-1')
          .send({ token: finalTransferToken })
          .expect(200);
        acceptInvitationResponseSchema.parse(acceptedRes.body);
        assert.equal(acceptedRes.body.membership.roleId, 'owner');
        assert.deepEqual(acceptedRes.body.membership.scope, { type: 'tenant' });

        // Replay with same Idempotency-Key returns 200; replay with new key is denied (403).
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'accept-final-transfer-1')
          .send({ token: finalTransferToken })
          .expect(200);
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'accept-final-transfer-replay')
          .send({ token: finalTransferToken })
          .expect(403);

        const tenantSnap = await adminDb.doc('tenants/ten-alpha').get();
        assert.equal(tenantSnap.get('activeOwnerCount'), 1);

        const activeOwnersSnap = await adminDb
          .collection('tenants/ten-alpha/memberships')
          .where('roleId', '==', 'owner')
          .where('status', '==', 'active')
          .get();
        assert.equal(activeOwnersSnap.size, 1);
        assert.equal(activeOwnersSnap.docs[0]?.id, 'syn-staff-branch-a');

        // Independent customer relationships preserved on both parties.
        const oldOwnerDiscovery = await adminDb
          .doc('users/syn-tenant-a-owner/tenantMemberships/ten-alpha')
          .get();
        assert.deepEqual(oldOwnerDiscovery.get('staff'), {
          status: 'active',
          roleId: cashierRoleId,
        });
        assert.deepEqual(oldOwnerDiscovery.get('customer'), {
          customerId: 'cust-old-owner',
          status: 'active',
        });
        const newOwnerDiscovery = await adminDb
          .doc('users/syn-staff-branch-a/tenantMemberships/ten-alpha')
          .get();
        assert.deepEqual(newOwnerDiscovery.get('staff'), {
          status: 'active',
          roleId: 'owner',
        });
        assert.deepEqual(newOwnerDiscovery.get('customer'), {
          customerId: 'cust-new-owner',
          status: 'active',
        });

        // Former owner is now demoted to cashierRoleId and can no longer transfer ownership.
        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/ownership/transfer')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'former-owner-transfer')
          .send({ toUid: 'syn-staff-branch-b' })
          .expect(403);

        // New owner has full system owner access and can read audit logs including ownership.transferred.
        const auditRes = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/audit?action=ownership.transferred')
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(200);
        assert.equal(auditRes.body.data.length, 1);
      }
    );

    await t.test(
      'scope-aware pagination hides out-of-scope cursors, non-owners cannot view owner invitations, duplicate removals conflict, and token revocation is enforced on RBAC mutations',
      async () => {
        // Seed a non-owner tenant-scoped inviter and an owner_recovery/ownership_transfer invitation record.
        const inviteVisRoleRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${staffAToken}`)
          .send({
            name: 'Staff Inviter Visibility Check',
            permissions: [
              'tenant:memberships:read',
              'tenant:memberships:invite',
              'tenant:roles:read',
            ],
          })
          .expect(201);
        const inviteVisRoleId = inviteVisRoleRes.body.role.roleId as string;

        await adminDb.doc('tenants/ten-alpha/memberships/syn-vis-staff').set({
          uid: 'syn-vis-staff',
          tenantId: 'ten-alpha',
          roleId: inviteVisRoleId,
          status: 'active',
          scope: { type: 'tenant' },
          invitedByUid: 'syn-staff-branch-a',
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        });
        await adminAuth.createUser({
          uid: 'syn-vis-staff',
          email: 'vis-staff@synthetic.example',
          emailVerified: true,
          password: SYNTHETIC_PASSWORD,
        });
        const visStaffToken = await signIn('vis-staff@synthetic.example');

        // Non-owner with tenant:memberships:invite must NOT see owner-level invitations.
        const nonOwnerInvRes = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/invitations?limit=50')
          .set('Authorization', `Bearer ${visStaffToken}`)
          .expect(200);
        assert.ok(
          (
            nonOwnerInvRes.body.data as Array<{
              kind: string;
              invitationId: string;
            }>
          ).every((inv) => inv.kind === 'staff'),
          'Non-owner staff must only see staff invitations'
        );

        const ownerInvRes = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/invitations?limit=50')
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(200);
        const transferInv = (
          ownerInvRes.body.data as Array<{ kind: string; invitationId: string }>
        ).find((inv) => inv.kind === 'ownership_transfer');
        assert.ok(
          transferInv,
          'Owner should see ownership_transfer invitations'
        );

        // Non-owner supplying an owner invitation ID as pagination cursor is rejected (400).
        await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/invitations?limit=5&cursor=${transferInv.invitationId}`
          )
          .set('Authorization', `Bearer ${visStaffToken}`)
          .expect(400);

        // Branch-scoped manager pagination: traverse pages cleanly without leaking foreign UIDs in nextCursor.
        await adminDb
          .doc('tenants/ten-alpha/memberships/syn-mgr-branch-a')
          .update({
            status: 'active',
            roleId: inviteVisRoleId,
            scope: { type: 'branches', branchIds: ['branch-a'] },
          });
        await adminDb
          .doc('tenants/ten-alpha/memberships/syn-branch-a-extra')
          .set({
            uid: 'syn-branch-a-extra',
            tenantId: 'ten-alpha',
            roleId: cashierRoleId,
            status: 'active',
            scope: { type: 'branches', branchIds: ['branch-a'] },
            invitedByUid: 'syn-staff-branch-a',
            createdAt: Timestamp.fromMillis(Date.now() - 5000),
            updatedAt: Timestamp.now(),
          });

        const collectedUids: string[] = [];
        let cursor: string | null = null;
        for (let page = 0; page < 10; page++) {
          const url = cursor
            ? `/v1/tenants/ten-alpha/memberships?limit=1&cursor=${cursor}`
            : '/v1/tenants/ten-alpha/memberships?limit=1';
          const pageRes = await request(app.getHttpServer())
            .get(url)
            .set('Authorization', `Bearer ${mgrAToken}`)
            .expect(200);
          for (const item of pageRes.body.data as Array<{ uid: string }>) {
            collectedUids.push(item.uid);
          }
          if (pageRes.body.page.nextCursor) {
            assert.notEqual(pageRes.body.page.nextCursor, 'syn-staff-branch-b');
            assert.notEqual(pageRes.body.page.nextCursor, 'syn-staff-branch-a');
          }
          cursor = pageRes.body.page.nextCursor as string | null;
          if (!cursor) {
            break;
          }
        }
        assert.equal(cursor, null);
        assert.ok(collectedUids.includes('syn-mgr-branch-a'));
        assert.ok(collectedUids.includes('syn-branch-a-extra'));
        assert.ok(!collectedUids.includes('syn-staff-branch-b'));

        // Supplying an out-of-scope member UID as cursor is rejected (400).
        await request(app.getHttpServer())
          .get(
            '/v1/tenants/ten-alpha/memberships?limit=5&cursor=syn-staff-branch-b'
          )
          .set('Authorization', `Bearer ${mgrAToken}`)
          .expect(400);

        // Duplicate membership removal returns 409 and emits only one membership.removed audit event.
        await request(app.getHttpServer())
          .delete('/v1/tenants/ten-alpha/memberships/syn-branch-a-extra')
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(200);
        await request(app.getHttpServer())
          .delete('/v1/tenants/ten-alpha/memberships/syn-branch-a-extra')
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(409);

        const removalAudits = await adminDb
          .collection('tenants/ten-alpha/auditLogs')
          .where('action', '==', 'membership.removed')
          .get();
        const extraRemovals = removalAudits.docs.filter(
          (doc) => doc.get('targetId') === 'syn-branch-a-extra'
        );
        assert.equal(extraRemovals.length, 1);

        // Sensitive tenant RBAC mutations enforce live token revocation checks.
        await adminAuth.createUser({
          uid: 'syn-revoked-role-editor',
          email: 'revoked-role-editor@synthetic.example',
          emailVerified: true,
          password: SYNTHETIC_PASSWORD,
        });
        await adminDb
          .doc('tenants/ten-alpha/memberships/syn-revoked-role-editor')
          .set({
            uid: 'syn-revoked-role-editor',
            tenantId: 'ten-alpha',
            roleId: 'owner',
            status: 'active',
            scope: { type: 'tenant' },
            invitedByUid: 'syn-staff-branch-a',
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now(),
          });
        const revokedEditorToken = await signIn(
          'revoked-role-editor@synthetic.example'
        );
        await new Promise((resolve) => setTimeout(resolve, 1100));
        await adminAuth.revokeRefreshTokens('syn-revoked-role-editor');

        const revokedRoleRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${revokedEditorToken}`)
          .send({
            name: 'Should Not Create',
            permissions: ['tenant:settings:read'],
          })
          .expect(401);
        assert.equal(revokedRoleRes.body.error.code, 'UNAUTHENTICATED');

        // Reconcile artificially drifted activeOwnerCount from authoritative activeOwnersSnap.
        await adminDb.doc('tenants/ten-alpha').update({ activeOwnerCount: 99 });
        await request(app.getHttpServer())
          .delete('/v1/tenants/ten-alpha/memberships/syn-revoked-role-editor')
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(200);
        const reconciledTenant = await adminDb.doc('tenants/ten-alpha').get();
        assert.equal(reconciledTenant.get('activeOwnerCount'), 1);

        // Runtime contract checks against OpenAPI Zod response schemas.
        const catalogRes = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/permissions')
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(200);
        permissionCatalogResponseSchema.parse(catalogRes.body);

        const rolesListRes = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/roles?limit=10')
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(200);
        listRolesResponseSchema.parse(rolesListRes.body);

        const membershipsListRes = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/memberships?limit=10')
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(200);
        listMembershipsResponseSchema.parse(membershipsListRes.body);

        listInvitationsResponseSchema.parse(ownerInvRes.body);
        roleResponseSchema.parse(inviteVisRoleRes.body);
        apiErrorEnvelopeSchema.parse(revokedRoleRes.body);

        const patchMembershipRes = await request(app.getHttpServer())
          .patch('/v1/tenants/ten-alpha/memberships/syn-vis-staff')
          .set('Authorization', `Bearer ${staffAToken}`)
          .send({ status: 'suspended' })
          .expect(200);
        membershipResponseSchema.parse(patchMembershipRes.body);

        // Cursor pagination on GET /v1/tenants/:tenantId/roles.
        const rolePage1 = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/roles?limit=1')
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(200);
        assert.equal(rolePage1.body.data.length, 1);
        assert.ok(typeof rolePage1.body.page.nextCursor === 'string');
        const rolePage2 = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/roles?limit=1&cursor=${rolePage1.body.page.nextCursor}`
          )
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(200);
        assert.notEqual(
          rolePage2.body.data[0].roleId,
          rolePage1.body.data[0].roleId
        );
        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/roles?limit=5&cursor=missing-role-cursor')
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(400);

        // 409 IDEMPOTENCY_CONFLICT on staff invitation and ownership transfer.
        const staffInvRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'staff-inv-conflict-key')
          .send({
            recipientEmail: 'lazy-expiry-staff@synthetic.example',
            roleId: cashierRoleId,
            scope: { type: 'branches', branchIds: ['branch-a'] },
          })
          .expect(201);
        const staffInvConflict = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'staff-inv-conflict-key')
          .send({
            recipientEmail: 'other-email@synthetic.example',
            roleId: cashierRoleId,
            scope: { type: 'branches', branchIds: ['branch-a'] },
          })
          .expect(409);
        assert.equal(staffInvConflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

        // Expired pending staff invitation lazy-expiry allows clean re-issuance.
        const firstLazyId = staffInvRes.body.invitation.invitationId as string;
        await adminDb
          .doc(`tenants/ten-alpha/invitations/${firstLazyId}`)
          .update({ expiresAt: Timestamp.fromMillis(Date.now() - 60_000) });

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'staff-inv-reissue-after-expiry')
          .send({
            recipientEmail: 'lazy-expiry-staff@synthetic.example',
            roleId: cashierRoleId,
            scope: { type: 'branches', branchIds: ['branch-a'] },
          })
          .expect(201);
        const expiredOldSnap = await adminDb
          .doc(`tenants/ten-alpha/invitations/${firstLazyId}`)
          .get();
        assert.equal(expiredOldSnap.get('status'), 'expired');

        // Re-inviting a previously removed staff member reactivates staff while preserving customer discovery.
        await adminAuth.createUser({
          uid: 'syn-reinvite-removed',
          email: 'reinvite-removed@synthetic.example',
          emailVerified: true,
          password: SYNTHETIC_PASSWORD,
        });
        await adminDb
          .doc('tenants/ten-alpha/memberships/syn-reinvite-removed')
          .set({
            uid: 'syn-reinvite-removed',
            tenantId: 'ten-alpha',
            roleId: cashierRoleId,
            status: 'removed',
            scope: { type: 'branches', branchIds: ['branch-a'] },
            invitedByUid: 'syn-staff-branch-a',
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now(),
          });
        await adminDb
          .doc('users/syn-reinvite-removed/tenantMemberships/ten-alpha')
          .set({
            tenantId: 'ten-alpha',
            staff: { status: 'removed', roleId: cashierRoleId },
            customer: { customerId: 'cust-reinvite-1', status: 'active' },
            updatedAt: Timestamp.now(),
          });
        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'reinvite-removed-key')
          .send({
            recipientEmail: 'reinvite-removed@synthetic.example',
            roleId: cashierRoleId,
            scope: { type: 'branches', branchIds: ['branch-a'] },
          })
          .expect(201);
        const reinviteSent = notifications.getSentInvitations().at(-1);
        assert.ok(reinviteSent);
        const reinviteToken = await signIn(
          'reinvite-removed@synthetic.example'
        );
        const reinviteAccept = await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${reinviteToken}`)
          .set('Idempotency-Key', 'reinvite-removed-accept')
          .send({ token: reinviteSent.rawToken })
          .expect(200);
        assert.equal(reinviteAccept.body.membership.status, 'active');
        const reinviteDiscovery = await adminDb
          .doc('users/syn-reinvite-removed/tenantMemberships/ten-alpha')
          .get();
        assert.deepEqual(reinviteDiscovery.get('customer'), {
          customerId: 'cust-reinvite-1',
          status: 'active',
        });

        // Ownership transfer: IDEMPOTENCY_CONFLICT and fallback-role archival rejection at acceptance.
        const fallbackRoleRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${staffAToken}`)
          .send({
            name: 'Temporary Fallback Role',
            permissions: ['tenant:settings:read'],
          })
          .expect(201);
        const fallbackRoleId = fallbackRoleRes.body.role.roleId as string;

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/ownership/transfer')
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'transfer-conflict-key')
          .send({
            toUid: 'syn-staff-branch-b',
            demoteCurrentOwnerToRoleId: fallbackRoleId,
          })
          .expect(201);
        const transferToken = notifications
          .getSentInvitations()
          .at(-1)?.rawToken;
        assert.ok(transferToken);

        const transferConflict = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/ownership/transfer')
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'transfer-conflict-key')
          .send({ toUid: 'syn-reinvite-removed' })
          .expect(409);
        assert.equal(transferConflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

        // Archive the fallback role before acceptance -> acceptance must fail closed (403).
        await request(app.getHttpServer())
          .delete(`/v1/tenants/ten-alpha/roles/${fallbackRoleId}`)
          .set('Authorization', `Bearer ${staffAToken}`)
          .expect(200);
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${staffBToken}`)
          .set('Idempotency-Key', 'accept-archived-fallback')
          .send({ token: transferToken })
          .expect(403);
      }
    );
  } finally {
    await app.close();
    await adminDb.terminate().catch(() => undefined);
    await deleteApp(helperApp).catch(() => undefined);
  }
});
