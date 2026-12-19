import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import request from 'supertest';
import { todayInTimeZone } from '../src/business/branches/branch-policy';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
import { LocalNotificationAdapter } from '../src/infrastructure/notifications/notification.adapter';
import { addCalendarMonths } from '../src/products/gym/gym-membership-policy';
import {
  gymMembershipResponseSchema,
  gymPlanResponseSchema,
  listGymMembershipHistoryResponseSchema,
  listGymMembershipsResponseSchema,
  listGymPlansResponseSchema,
} from '../src/products/gym/gym.schemas';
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

test('Phase 6C gym membership plans, enrollments, immutable snapshots, renewals, timezone expiration, and history', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'phase6c-test-helper';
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
        uid: 'syn-p6c-staff-dubai',
        email: 'staff-dubai@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
      adminAuth.createUser({
        uid: 'syn-p6c-portal-member',
        email: 'member-dubai@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
    ]);

    const adminToken = await signIn('admin@synthetic.example');
    const ownerAToken = await signIn('owner-a@synthetic.example');
    const ownerBToken = await signIn('owner-b@synthetic.example');
    const staffDubaiToken = await signIn('staff-dubai@synthetic.example');
    const portalMemberToken = await signIn('member-dubai@synthetic.example');

    await adminDb.doc('tenants/ten-alpha/settings/general').set({
      settingId: 'general',
      tenantId: 'ten-alpha',
      displayName: 'Alpha Fitness',
      timezone: 'Asia/Dubai',
      currency: 'AED',
      locale: 'en-AE',
      updatedByUid: 'syn-owner-a',
      updatedAt: new Date(),
    });

    const dubaiBranchRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/branches')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6c-br-dubai')
      .send({
        name: 'Dubai Marina Gym',
        code: 'dxb',
        location: 'Marina Walk 1',
        timezone: 'Asia/Dubai',
        currency: 'AED',
      })
      .expect(201);
    const dubaiBranchId = dubaiBranchRes.body.branch.branchId as string;

    const tokyoBranchRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/branches')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6c-br-tokyo')
      .send({
        name: 'Shibuya Studio',
        code: 'tyo',
        location: 'Shibuya Crossing 8',
        timezone: 'Asia/Tokyo',
        currency: 'JPY',
      })
      .expect(201);
    const tokyoBranchId = tokyoBranchRes.body.branch.branchId as string;

    const custDubaiRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/customers')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6c-cust-dxb')
      .send({
        branchId: dubaiBranchId,
        fullName: 'Layla Hassan',
        phone: '+971 50 555 0201',
        email: 'member-dubai@synthetic.example',
      })
      .expect(201);
    const custDubaiId = custDubaiRes.body.customer.customerId as string;

    const custTokyoRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/customers')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6c-cust-tyo')
      .send({
        branchId: tokyoBranchId,
        fullName: 'Haruto Tanaka',
        phone: '+81 90 5555 0202',
      })
      .expect(201);
    const custTokyoId = custTokyoRes.body.customer.customerId as string;

    notifications.clear();
    await request(app.getHttpServer())
      .post(`/v1/tenants/ten-alpha/customers/${custDubaiId}/link-invitation`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6c-link-inv-dxb')
      .send({ recipientEmail: 'member-dubai@synthetic.example' })
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/customer-links/accept')
      .set('Authorization', `Bearer ${portalMemberToken}`)
      .set('Idempotency-Key', 'p6c-link-acc-dxb')
      .send({ token: notifications.getSentInvitations()[0]?.rawToken })
      .expect(200);

    let dubaiMonthlyPlanId = '';
    let dubaiQuarterlyPlanId = '';
    let tenantWideAedPlanId = '';
    let tokyoPlanId = '';
    let membershipDubaiId = '';
    let dubaiManagerRoleId = '';

    await t.test(
      'gym plan entitlement gating, creation, currency resolution, branch scope, idempotency, and lifecycle',
      async () => {
        const gated = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/gym/plans')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(403);
        assert.equal(gated.body.error.code, 'PRODUCT_ENTITLEMENT_REQUIRED');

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
            name: 'Dubai Gym Manager',
            permissions: [
              'tenant:customers:read',
              'gym:plans:read',
              'gym:plans:write',
              'gym:memberships:read',
              'gym:memberships:write',
            ],
          })
          .expect(201);
        dubaiManagerRoleId = roleRes.body.role.roleId as string;
        notifications.clear();
        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/invitations')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6c-inv-staff-dxb')
          .send({
            recipientEmail: 'staff-dubai@synthetic.example',
            roleId: roleRes.body.role.roleId,
            scope: { type: 'branches', branchIds: [dubaiBranchId] },
          })
          .expect(201);
        await request(app.getHttpServer())
          .post('/v1/invitations/accept')
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-acc-staff-dxb')
          .send({ token: notifications.getSentInvitations()[0]?.rawToken })
          .expect(200);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/plans')
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-plan-wide-denied')
          .send({
            branchId: null,
            name: 'Unauthorized Wide Plan',
            durationMonths: 1,
            priceMinor: 25000,
          })
          .expect(403);

        const createDubaiPlan = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/plans')
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-plan-dxb-1m')
          .send({
            branchId: dubaiBranchId,
            name: 'Dubai Monthly Classic',
            category: 'Strength',
            durationMonths: 1,
            priceMinor: 29900,
            features: ['Gym floor', 'Locker'],
          })
          .expect(201);
        gymPlanResponseSchema.parse(createDubaiPlan.body);
        dubaiMonthlyPlanId = createDubaiPlan.body.plan.planId;
        assert.equal(createDubaiPlan.body.plan.currency, 'AED');
        assert.equal(createDubaiPlan.body.plan.priceMinor, 29900);

        const replayDubaiPlan = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/plans')
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-plan-dxb-1m')
          .send({
            branchId: dubaiBranchId,
            name: 'Dubai Monthly Classic',
            category: 'Strength',
            durationMonths: 1,
            priceMinor: 29900,
            features: ['Gym floor', 'Locker'],
          })
          .expect(201);
        assert.equal(replayDubaiPlan.body.plan.planId, dubaiMonthlyPlanId);

        const createQuarterly = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/plans')
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-plan-dxb-3m')
          .send({
            branchId: dubaiBranchId,
            name: 'Dubai Quarterly Pro',
            category: 'All Access',
            durationMonths: 3,
            priceMinor: 79900,
            features: ['Gym floor', 'Sauna', 'Classes'],
          })
          .expect(201);
        dubaiQuarterlyPlanId = createQuarterly.body.plan.planId;

        const createTenantWide = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/plans')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6c-plan-wide-aed')
          .send({
            branchId: null,
            name: 'UAE All-Club Pass',
            durationMonths: 6,
            priceMinor: 150000,
            features: ['Multi-branch UAE access'],
          })
          .expect(201);
        tenantWideAedPlanId = createTenantWide.body.plan.planId;
        assert.equal(createTenantWide.body.plan.branchId, null);
        assert.equal(createTenantWide.body.plan.currency, 'AED');

        const createTokyo = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/plans')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6c-plan-tyo-1m')
          .send({
            branchId: tokyoBranchId,
            name: 'Tokyo Standard',
            durationMonths: 1,
            priceMinor: 12000,
            features: ['Shibuya floor'],
          })
          .expect(201);
        tokyoPlanId = createTokyo.body.plan.planId;
        assert.equal(createTokyo.body.plan.currency, 'JPY');

        const staffList = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/gym/plans')
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .expect(200);
        listGymPlansResponseSchema.parse(staffList.body);
        const visibleIds = staffList.body.data.map(
          (p: { planId: string }) => p.planId
        );
        assert.equal(visibleIds.includes(dubaiMonthlyPlanId), true);
        assert.equal(visibleIds.includes(tenantWideAedPlanId), true);
        assert.equal(visibleIds.includes(tokyoPlanId), false);

        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/gym/plans/${tokyoPlanId}`)
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .expect(403);

        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/gym/plans/${tokyoPlanId}/archive`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/gym/plans/${tokyoPlanId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({ priceMinor: 13000 })
          .expect(409);
        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/gym/plans/${tokyoPlanId}/reactivate`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
      }
    );

    await t.test(
      'enrollment, currency/branch guards, immutable plan/price snapshots across edits and archive, and double-enrollment conflict',
      async () => {
        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6c-enr-wrong-branch')
          .send({
            customerId: custTokyoId,
            planId: dubaiMonthlyPlanId,
          })
          .expect(409);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6c-enr-wrong-currency')
          .send({
            customerId: custTokyoId,
            planId: tenantWideAedPlanId,
          })
          .expect(409);

        const dubaiToday = todayInTimeZone('Asia/Dubai');
        const expectedEnd = addCalendarMonths(dubaiToday, 1);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships')
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-enr-dxb-bypass-denied')
          .send({
            customerId: custDubaiId,
            planId: dubaiMonthlyPlanId,
            reason: 'Unauthorized unpaid bypass attempt',
          })
          .expect(403);

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/roles/${dubaiManagerRoleId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({
            permissions: [
              'tenant:customers:read',
              'gym:plans:read',
              'gym:plans:write',
              'gym:memberships:read',
              'gym:memberships:write',
              'gym:memberships:activate_unpaid',
              'gym:memberships:grant_complimentary',
            ],
          })
          .expect(200);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships')
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-enr-dxb-no-reason')
          .send({
            customerId: custDubaiId,
            planId: dubaiMonthlyPlanId,
          })
          .expect(400);

        const enrollRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships')
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-enr-dxb-1')
          .send({
            customerId: custDubaiId,
            planId: dubaiMonthlyPlanId,
            reason: 'Authorized corporate net-15 unpaid enrollment',
          })
          .expect(201);
        gymMembershipResponseSchema.parse(enrollRes.body);
        membershipDubaiId = enrollRes.body.membership.membershipId;
        assert.equal(enrollRes.body.membership.startDate, dubaiToday);
        assert.equal(enrollRes.body.membership.endDate, expectedEnd);
        assert.equal(enrollRes.body.membership.effectiveStatus, 'active');
        assert.equal(
          enrollRes.body.membership.planSnapshot.name,
          'Dubai Monthly Classic'
        );
        assert.equal(enrollRes.body.membership.planSnapshot.priceMinor, 29900);
        assert.equal(enrollRes.body.membership.planSnapshot.currency, 'AED');

        const replayEnroll = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships')
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-enr-dxb-1')
          .send({
            customerId: custDubaiId,
            planId: dubaiMonthlyPlanId,
            reason: 'Authorized corporate net-15 unpaid enrollment',
          })
          .expect(201);
        assert.equal(
          replayEnroll.body.membership.membershipId,
          membershipDubaiId
        );

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships')
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-enr-dxb-overlap')
          .send({
            customerId: custDubaiId,
            planId: dubaiQuarterlyPlanId,
            reason: 'Overlap check with authorized reason',
          })
          .expect(409);

        await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/gym/plans/${dubaiMonthlyPlanId}`)
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .send({
            name: 'Dubai Monthly Premium Renamed',
            priceMinor: 45000,
            durationMonths: 2,
          })
          .expect(200);
        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/gym/plans/${dubaiMonthlyPlanId}/archive`)
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .expect(200);

        const afterPlanMutation = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/gym/memberships/${membershipDubaiId}`)
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .expect(200);
        assert.equal(
          afterPlanMutation.body.membership.planSnapshot.name,
          'Dubai Monthly Classic'
        );
        assert.equal(
          afterPlanMutation.body.membership.planSnapshot.priceMinor,
          29900
        );
        assert.equal(
          afterPlanMutation.body.membership.planSnapshot.durationMonths,
          1
        );

        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/memberships/${membershipDubaiId}/renew`
          )
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-ren-archived-plan')
          .send({ planId: dubaiMonthlyPlanId })
          .expect(409);
      }
    );

    await t.test(
      'renewal chaining, expired membership reactivation, cancellation, history events, customer self-service, and isolation',
      async () => {
        const beforeRenew = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/gym/memberships/${membershipDubaiId}`)
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .expect(200);
        const prevEnd = beforeRenew.body.membership.endDate as string;
        const chainedEnd = addCalendarMonths(prevEnd, 3);

        const renewExtend = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/memberships/${membershipDubaiId}/renew`
          )
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-ren-dxb-q3')
          .send({
            planId: dubaiQuarterlyPlanId,
            mode: 'extend',
            reason: 'Authorized corporate renewal net-15',
          })
          .expect(200);
        gymMembershipResponseSchema.parse(renewExtend.body);
        assert.equal(renewExtend.body.membership.endDate, chainedEnd);
        assert.equal(renewExtend.body.membership.renewalCount, 1);
        assert.equal(
          renewExtend.body.membership.planSnapshot.name,
          'Dubai Quarterly Pro'
        );
        assert.equal(
          renewExtend.body.membership.planSnapshot.priceMinor,
          79900
        );

        const tokyoExpiredEnroll = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6c-enr-tyo-past')
          .send({
            customerId: custTokyoId,
            planId: tokyoPlanId,
            startDate: '2025-01-15',
            classification: 'migrated',
            reason: 'Historical migration record',
          })
          .expect(201);
        const tokyoMembershipId = tokyoExpiredEnroll.body.membership
          .membershipId as string;
        assert.equal(
          tokyoExpiredEnroll.body.membership.effectiveStatus,
          'expired'
        );
        assert.equal(tokyoExpiredEnroll.body.membership.daysRemaining, 0);

        const tokyoInvoicesAfterMigration = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/invoices?customerId=${custTokyoId}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(tokyoInvoicesAfterMigration.body.data.length, 0);

        const dubaiInvoicesAfterUnpaid = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/invoices?customerId=${custDubaiId}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(dubaiInvoicesAfterUnpaid.body.data.length, 2);
        const dubaiReceivableSum = (
          dubaiInvoicesAfterUnpaid.body.data as Array<{
            balanceDueMinor: number;
            sourceRef: { resourceId: string } | null;
          }>
        ).reduce((sum, inv) => sum + inv.balanceDueMinor, 0);
        assert.equal(dubaiReceivableSum, 29900 + 79900);
        const dubaiSourceIds = new Set(
          (
            dubaiInvoicesAfterUnpaid.body.data as Array<{
              sourceRef: { resourceId: string } | null;
            }>
          ).map((inv) => inv.sourceRef?.resourceId)
        );
        assert.equal(dubaiSourceIds.has(`${membershipDubaiId}_cycle_0`), true);
        assert.equal(dubaiSourceIds.has(`${membershipDubaiId}_cycle_1`), true);

        const tokyoToday = todayInTimeZone('Asia/Tokyo');
        const tokyoRenewed = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/memberships/${tokyoMembershipId}/renew`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6c-ren-tyo-reactivate')
          .send({ mode: 'extend', reason: 'Authorized owner reactivation' })
          .expect(200);
        assert.equal(tokyoRenewed.body.membership.effectiveStatus, 'active');
        assert.equal(
          tokyoRenewed.body.membership.endDate,
          addCalendarMonths(tokyoToday, 1)
        );

        const tokyoInvoicesAfterRenewal = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/invoices?customerId=${custTokyoId}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(tokyoInvoicesAfterRenewal.body.data.length, 1);
        assert.equal(
          tokyoInvoicesAfterRenewal.body.data[0].balanceDueMinor,
          12000
        );
        assert.equal(
          tokyoInvoicesAfterRenewal.body.data[0].sourceRef.resourceId,
          `${tokyoMembershipId}_cycle_1`
        );

        const compCustomerRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6c-cust-comp')
          .send({
            branchId: dubaiBranchId,
            fullName: 'Layla Al-Harbi',
            phone: '+971 50 555 0388',
          })
          .expect(201);
        const compCustomerId = compCustomerRes.body.customer
          .customerId as string;

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships')
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-enr-comp-paid-plan')
          .send({
            customerId: compCustomerId,
            planId: dubaiQuarterlyPlanId,
            classification: 'complimentary',
            reason: 'VIP founder complimentary pass',
          })
          .expect(201);

        const compInvoices = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/invoices?customerId=${compCustomerId}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(compInvoices.body.data.length, 0);

        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/gym/memberships/${tokyoMembershipId}`)
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .expect(403);
        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/gym/memberships/${membershipDubaiId}`)
          .set('Authorization', `Bearer ${ownerBToken}`)
          .expect(403);

        const canceled = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/memberships/${membershipDubaiId}/cancel`
          )
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .send({ reason: 'Member relocated temporarily' })
          .expect(200);
        assert.equal(canceled.body.membership.effectiveStatus, 'canceled');
        assert.equal(
          canceled.body.membership.cancelReason,
          'Member relocated temporarily'
        );

        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/memberships/${membershipDubaiId}/renew`
          )
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-ren-canceled-denied')
          .send({ planId: dubaiQuarterlyPlanId })
          .expect(409);

        const historyRes = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/gym/memberships/${membershipDubaiId}/history`
          )
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .expect(200);
        listGymMembershipHistoryResponseSchema.parse(historyRes.body);
        assert.equal(historyRes.body.data.length, 3);
        assert.equal(historyRes.body.data[0].kind, 'enrolled');
        assert.equal(
          historyRes.body.data[0].planSnapshot.name,
          'Dubai Monthly Classic'
        );
        assert.equal(historyRes.body.data[0].planSnapshot.priceMinor, 29900);
        assert.equal(historyRes.body.data[1].kind, 'renewed');
        assert.equal(
          historyRes.body.data[1].planSnapshot.name,
          'Dubai Quarterly Pro'
        );
        assert.equal(historyRes.body.data[1].planSnapshot.priceMinor, 79900);
        assert.equal(historyRes.body.data[1].previousEndDate, prevEnd);
        assert.equal(historyRes.body.data[2].kind, 'canceled');

        const futureEnroll = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships')
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-enr-dxb-future')
          .send({
            customerId: custDubaiId,
            planId: tenantWideAedPlanId,
            startDate: addCalendarMonths(todayInTimeZone('Asia/Dubai'), 1),
            reason: 'Scheduled future start approved by manager',
          })
          .expect(201);
        assert.equal(futureEnroll.body.membership.effectiveStatus, 'scheduled');

        const selfMemberships = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/gym/customers/me/memberships')
          .set('Authorization', `Bearer ${portalMemberToken}`)
          .expect(200);
        listGymMembershipsResponseSchema.parse(selfMemberships.body);
        assert.equal(selfMemberships.body.data.length, 2);
        for (const item of selfMemberships.body.data) {
          assert.equal(item.customerId, custDubaiId);
        }

        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/gym/memberships')
          .set('Authorization', `Bearer ${portalMemberToken}`)
          .expect(403);

        const auditSnap = await adminDb
          .collection('tenants/ten-alpha/auditLogs')
          .get();
        const actions = new Set(auditSnap.docs.map((doc) => doc.get('action')));
        assert.equal(actions.has('gym_plan.created'), true);
        assert.equal(actions.has('gym_plan.updated'), true);
        assert.equal(actions.has('gym_plan.archived'), true);
        assert.equal(actions.has('gym_plan.reactivated'), true);
        assert.equal(actions.has('gym_membership.enrolled'), true);
        assert.equal(actions.has('gym_membership.renewed'), true);
        assert.equal(actions.has('gym_membership.canceled'), true);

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
        const selfDisabled = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/gym/customers/me/memberships')
          .set('Authorization', `Bearer ${portalMemberToken}`)
          .expect(403);
        assert.equal(
          selfDisabled.body.error.code,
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

        const custRaceRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6c-cust-race')
          .send({
            branchId: dubaiBranchId,
            fullName: 'Omar Al-Mansoor',
            phone: '+971 50 555 0299',
          })
          .expect(201);
        const custRaceId = custRaceRes.body.customer.customerId as string;

        const [raceEnrollA, raceEnrollB] = await Promise.all([
          request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/gym/memberships')
            .set('Authorization', `Bearer ${staffDubaiToken}`)
            .set('Idempotency-Key', 'p6c-race-enr-a')
            .send({
              customerId: custRaceId,
              planId: dubaiQuarterlyPlanId,
              reason: 'Authorized corporate race enrollment A',
            }),
          request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/gym/memberships')
            .set('Authorization', `Bearer ${staffDubaiToken}`)
            .set('Idempotency-Key', 'p6c-race-enr-b')
            .send({
              customerId: custRaceId,
              planId: dubaiQuarterlyPlanId,
              reason: 'Authorized corporate race enrollment B',
            }),
        ]);
        assert.deepEqual(
          [raceEnrollA.status, raceEnrollB.status].sort((a, b) => a - b),
          [201, 409]
        );
        const winnerEnrollment =
          raceEnrollA.status === 201
            ? raceEnrollA.body.membership
            : raceEnrollB.body.membership;
        const raceMembershipId = winnerEnrollment.membershipId as string;
        const initialRaceEnd = winnerEnrollment.endDate as string;

        const raceSnap = await adminDb
          .collection('tenants/ten-alpha/gymMemberships')
          .where('customerId', '==', custRaceId)
          .get();
        assert.equal(raceSnap.size, 1);

        const [sameKeyRenewA, sameKeyRenewB] = await Promise.all([
          request(app.getHttpServer())
            .post(
              `/v1/tenants/ten-alpha/gym/memberships/${raceMembershipId}/renew`
            )
            .set('Authorization', `Bearer ${staffDubaiToken}`)
            .set('Idempotency-Key', 'p6c-race-ren-same')
            .send({
              planId: dubaiQuarterlyPlanId,
              mode: 'extend',
              reason: 'Authorized corporate renewal',
            }),
          request(app.getHttpServer())
            .post(
              `/v1/tenants/ten-alpha/gym/memberships/${raceMembershipId}/renew`
            )
            .set('Authorization', `Bearer ${staffDubaiToken}`)
            .set('Idempotency-Key', 'p6c-race-ren-same')
            .send({
              planId: dubaiQuarterlyPlanId,
              mode: 'extend',
              reason: 'Authorized corporate renewal',
            }),
        ]);
        assert.equal(sameKeyRenewA.status, 200);
        assert.equal(sameKeyRenewB.status, 200);
        assert.equal(sameKeyRenewA.body.membership.renewalCount, 1);
        assert.equal(sameKeyRenewB.body.membership.renewalCount, 1);
        assert.equal(
          sameKeyRenewA.body.membership.endDate,
          addCalendarMonths(initialRaceEnd, 3)
        );

        const [occRenewA, occRenewB] = await Promise.all([
          request(app.getHttpServer())
            .post(
              `/v1/tenants/ten-alpha/gym/memberships/${raceMembershipId}/renew`
            )
            .set('Authorization', `Bearer ${staffDubaiToken}`)
            .set('Idempotency-Key', 'p6c-race-ren-occ-1')
            .send({
              planId: tenantWideAedPlanId,
              mode: 'extend',
              expectedRenewalCount: 1,
              reason: 'Authorized corporate OCC renewal 1',
            }),
          request(app.getHttpServer())
            .post(
              `/v1/tenants/ten-alpha/gym/memberships/${raceMembershipId}/renew`
            )
            .set('Authorization', `Bearer ${staffDubaiToken}`)
            .set('Idempotency-Key', 'p6c-race-ren-occ-2')
            .send({
              planId: tenantWideAedPlanId,
              mode: 'extend',
              expectedRenewalCount: 1,
              reason: 'Authorized corporate OCC renewal 2',
            }),
        ]);
        assert.deepEqual(
          [occRenewA.status, occRenewB.status].sort((a, b) => a - b),
          [200, 409]
        );

        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/memberships/${raceMembershipId}/renew`
          )
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .set('Idempotency-Key', 'p6c-restart-unauth')
          .send({
            planId: dubaiQuarterlyPlanId,
            mode: 'restart_from_today',
            reason: 'Unauthorized forfeiture attempt',
          })
          .expect(403);

        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/memberships/${raceMembershipId}/renew`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6c-restart-no-reason')
          .send({
            planId: dubaiQuarterlyPlanId,
            mode: 'restart_from_today',
          })
          .expect(400);

        const authorizedRestart = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/memberships/${raceMembershipId}/renew`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6c-restart-owner-ok')
          .send({
            planId: dubaiQuarterlyPlanId,
            mode: 'restart_from_today',
            reason:
              'Member requested fresh billing cycle with manager approval',
          })
          .expect(200);
        const dubaiNowDate = todayInTimeZone('Asia/Dubai');
        assert.equal(authorizedRestart.body.membership.startDate, dubaiNowDate);
        assert.equal(
          authorizedRestart.body.membership.endDate,
          addCalendarMonths(dubaiNowDate, 3)
        );
        assert.equal(authorizedRestart.body.membership.renewalCount, 3);

        const raceHistory = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/gym/memberships/${raceMembershipId}/history`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(raceHistory.body.data.length, 4);
        assert.equal(raceHistory.body.data[0].kind, 'enrolled');
        assert.equal(raceHistory.body.data[0].periodEnd, initialRaceEnd);
        assert.equal(raceHistory.body.data[1].kind, 'renewed');
        assert.equal(raceHistory.body.data[1].periodStart, initialRaceEnd);
        assert.equal(raceHistory.body.data[1].planSnapshot.priceMinor, 79900);
        assert.equal(raceHistory.body.data[2].kind, 'renewed');
        assert.equal(raceHistory.body.data[2].planSnapshot.priceMinor, 150000);
        assert.equal(raceHistory.body.data[3].kind, 'renewed');
        assert.equal(raceHistory.body.data[3].periodStart, dubaiNowDate);
        assert.equal(
          raceHistory.body.data[3].reason,
          'Member requested fresh billing cycle with manager approval'
        );

        const restartAudits = await adminDb
          .collection('tenants/ten-alpha/auditLogs')
          .where('targetId', '==', raceMembershipId)
          .get();
        const restartAudit = restartAudits.docs
          .map((d) => d.data())
          .find((entry) => entry.metadata?.mode === 'restart_from_today');
        assert.ok(restartAudit);
        assert.equal(restartAudit.metadata.overrideAuthorized, true);
        assert.equal(restartAudit.metadata.hasReason, true);
        assert.equal(restartAudit.metadata.forfeitedDays > 0, true);

        const reconAfterStandalone = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/reconciliation')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(reconAfterStandalone.body.reconciliation.healthy, true);
        assert.equal(
          reconAfterStandalone.body.reconciliation.summary.issueCount,
          0
        );

        await new Promise((resolve) => setTimeout(resolve, 1100));
        await adminAuth.revokeRefreshTokens('syn-p6c-staff-dubai');
        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/memberships/${futureEnroll.body.membership.membershipId}/cancel`
          )
          .set('Authorization', `Bearer ${staffDubaiToken}`)
          .send({ reason: 'Revoked token must fail' })
          .expect(401);
      }
    );
  } finally {
    await app.close();
    await deleteApp(helperApp);
  }
});
