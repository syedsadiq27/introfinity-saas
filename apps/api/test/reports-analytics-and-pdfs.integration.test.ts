import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import { financialReportResponseSchema } from '../src/business/billing/billing-reporting.schemas';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
import { LocalNotificationAdapter } from '../src/infrastructure/notifications/notification.adapter';
import { gymMembershipAnalyticsResponseSchema } from '../src/products/gym/gym-analytics.schemas';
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

function pdfBinaryParser(
  res: request.Response,
  callback: (err: Error | null, body: Buffer) => void
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
  res.on('error', (err: Error) => callback(err, Buffer.alloc(0)));
}

test('Phase 6E financial reporting, membership analytics, and authorized PDF documents', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'phase6e-test-helper';
  const helperApp =
    getApps().find((candidate) => candidate.name === helperAppName) ??
    initializeApp({ projectId: PROJECT_ID }, helperAppName);
  const adminDb = getFirestore(helperApp);
  const adminAuth = getAuth(helperApp);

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

  t.after(async () => {
    await app.close();
    await deleteApp(helperApp);
  });

  const adminToken = await signIn('admin@synthetic.example');
  const ownerToken = await signIn('owner-a@synthetic.example');
  const otherOwnerToken = await signIn('owner-b@synthetic.example');

  await request(app.getHttpServer())
    .put('/v1/platform/tenants/ten-alpha/subscription')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      planCode: 'pro',
      status: 'active',
      enabledProducts: ['gym'],
    })
    .expect(200);

  const createSyntheticUser = async (uid: string, email: string) => {
    await adminAuth.createUser({
      uid,
      email,
      password: SYNTHETIC_PASSWORD,
      emailVerified: true,
    });
    return signIn(email);
  };

  const staffBranchAToken = await createSyntheticUser(
    'syn-6e-staff-a',
    'staff6ea@synthetic.example'
  );
  const noBillingStaffToken = await createSyntheticUser(
    'syn-6e-nobill',
    'nobill6e@synthetic.example'
  );
  const custAUserToken = await createSyntheticUser(
    'syn-6e-cust-a',
    'custa6e@synthetic.example'
  );
  const custBUserToken = await createSyntheticUser(
    'syn-6e-cust-b',
    'custb6e@synthetic.example'
  );

  const tenantId = 'ten-alpha';
  const otherTenantId = 'ten-beta';

  await adminDb.doc(`tenants/${tenantId}/businessSettings/default`).set({
    settingId: 'default',
    tenantId,
    brandTagline: 'Train Stronger Every Day',
    supportPhone: '+91-44-5555-0100',
    supportWebsite: 'https://alpha-athletics.example',
    updatedByUid: 'syn-tenant-a-owner',
    updatedAt: Timestamp.now(),
  });
  await adminDb.doc(`tenants/${tenantId}/gymSettings/default`).set({
    settingId: 'default',
    tenantId,
    receipt: {
      prefix: 'AA',
      footerNote: 'Thank you for training at Alpha Athletics.',
    },
    updatedByUid: 'syn-tenant-a-owner',
    updatedAt: Timestamp.now(),
  });

  const branchARes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/branches`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', `br-a-${randomUUID()}`)
    .send({
      name: 'Chennai Adyar',
      code: 'ADY',
      location: 'Adyar Main Rd, Chennai',
      phone: '+91-98400-00001',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      locale: 'en-IN',
    })
    .expect(201);
  const branchAId = branchARes.body.branch.branchId as string;

  const branchBRes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/branches`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', `br-b-${randomUUID()}`)
    .send({
      name: 'Austin Downtown',
      code: 'AUS',
      location: 'Congress Ave, Austin TX',
      phone: '+1-512-555-0199',
      timezone: 'America/Chicago',
      currency: 'USD',
      locale: 'en-US',
    })
    .expect(201);
  const branchBId = branchBRes.body.branch.branchId as string;

  const billingRoleRes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/roles`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', `role-bill-${randomUUID()}`)
    .send({
      name: 'Branch Manager 6E',
      permissions: [
        'tenant:branches:read',
        'tenant:customers:read',
        'tenant:invoices:read',
        'tenant:payments:read',
        'tenant:reports:read',
        'gym:memberships:read',
      ],
    })
    .expect(201);

  const noBillingRoleRes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/roles`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', `role-nobill-${randomUUID()}`)
    .send({
      name: 'Directory Viewer 6E',
      permissions: ['tenant:customers:read'],
    })
    .expect(201);

  await adminDb.doc(`tenants/${tenantId}/memberships/syn-6e-staff-a`).set({
    uid: 'syn-6e-staff-a',
    tenantId,
    roleId: billingRoleRes.body.role.roleId,
    scope: { type: 'branches', branchIds: [branchAId] },
    status: 'active',
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });
  await adminDb.doc(`tenants/${tenantId}/memberships/syn-6e-nobill`).set({
    uid: 'syn-6e-nobill',
    tenantId,
    roleId: noBillingRoleRes.body.role.roleId,
    scope: { type: 'tenant' },
    status: 'active',
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });

  const planInrRes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/gym/plans`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', `plan-inr-${randomUUID()}`)
    .send({
      branchId: branchAId,
      name: 'Quarterly Pro INR',
      durationMonths: 3,
      priceMinor: 450000,
    })
    .expect(201);
  const planInrId = planInrRes.body.plan.planId as string;

  const planUsdRes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/gym/plans`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', `plan-usd-${randomUUID()}`)
    .send({
      branchId: branchBId,
      name: 'Monthly Pro USD',
      durationMonths: 1,
      priceMinor: 9900,
    })
    .expect(201);
  const planUsdId = planUsdRes.body.plan.planId as string;

  const custARes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/customers`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', `cust-a-${randomUUID()}`)
    .send({
      branchId: branchAId,
      fullName: 'Aarav Sundaram',
      phone: '+919840011111',
      email: 'aarav@synthetic.example',
    })
    .expect(201);
  const customerAId = custARes.body.customer.customerId as string;

  const custBRes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/customers`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', `cust-b-${randomUUID()}`)
    .send({
      branchId: branchBId,
      fullName: 'Jordan Lee',
      phone: '+15125550111',
      email: 'jordan@synthetic.example',
    })
    .expect(201);
  const customerBId = custBRes.body.customer.customerId as string;

  const notifications = app.get(LocalNotificationAdapter);

  const linkCustomer = async (
    customerId: string,
    recipientEmail: string,
    userToken: string
  ) => {
    notifications.clear();
    await request(app.getHttpServer())
      .post(`/v1/tenants/${tenantId}/customers/${customerId}/link-invitation`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Idempotency-Key', `link-inv-${randomUUID()}`)
      .send({ recipientEmail })
      .expect(201);
    const notice = notifications
      .getSentInvitations()
      .find((item) => item.kind === 'customer_link');
    assert.ok(notice?.rawToken);
    await request(app.getHttpServer())
      .post('/v1/customer-links/accept')
      .set('Authorization', `Bearer ${userToken}`)
      .set('Idempotency-Key', `link-acc-${randomUUID()}`)
      .send({ token: notice.rawToken })
      .expect(200);
  };

  await linkCustomer(customerAId, 'custa6e@synthetic.example', custAUserToken);
  await linkCustomer(customerBId, 'custb6e@synthetic.example', custBUserToken);

  const enrollInrRes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/gym/memberships/enroll-and-bill`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', `enr-inr-${randomUUID()}`)
    .send({
      customerId: customerAId,
      planId: planInrId,
      discountMinor: 50000,
      discountReason: 'Founding member offer',
      taxMode: 'exclusive',
      taxComponents: [
        { code: 'CGST', name: 'Central GST', rateBps: 900 },
        { code: 'SGST', name: 'State GST', rateBps: 900 },
      ],
      initialPayment: {
        amountMinor: 250000,
        method: 'upi',
        externalTransactionId: 'UTR-SYN-2026-001',
      },
    })
    .expect(201);
  const inrInvoiceId = enrollInrRes.body.invoice.invoiceId as string;
  const inrPaymentId = enrollInrRes.body.payment.paymentId as string;
  const inrMembershipId = enrollInrRes.body.membership.membershipId as string;

  assert.equal(enrollInrRes.body.invoice.totalMinor, 472000);
  assert.equal(enrollInrRes.body.invoice.balanceDueMinor, 222000);

  await request(app.getHttpServer())
    .post(
      `/v1/tenants/${tenantId}/gym/memberships/${inrMembershipId}/renew-and-bill`
    )
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', `ren-inr-${randomUUID()}`)
    .send({
      planId: planInrId,
      mode: 'extend',
      initialPayment: {
        amountMinor: 450000,
        method: 'cash',
      },
    })
    .expect(200);

  await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/gym/memberships/enroll-and-bill`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', `enr-usd-${randomUUID()}`)
    .send({
      customerId: customerBId,
      planId: planUsdId,
      initialPayment: {
        amountMinor: 9900,
        method: 'card',
        externalTransactionId: 'CH-USD-001',
      },
    })
    .expect(201);

  const todayIso = new Date().toISOString().slice(0, 10);
  const histReceiptId = `hist-${randomUUID()}`;
  await adminDb
    .doc(`tenants/${tenantId}/historicalReceipts/${histReceiptId}`)
    .set({
      receiptId: histReceiptId,
      tenantId,
      branchId: branchAId,
      currency: 'INR',
      sourceSystem: 'legacy_firestore_v1',
      legacyPaymentId: 'LEG-PAY-881',
      legacyTransactionId: 'LEG-UPI-881',
      customerId: customerAId,
      legacyCustomerId: 'legacy-cust-a',
      resolutionStatus: 'linked',
      planId: planInrId,
      legacyPlanId: 'legacy-plan-3m',
      legacyMembershipSnapshot: {
        planId: planInrId,
        planName: 'Legacy Quarterly',
        durationMonths: 3,
      },
      amountMinor: 150000,
      amountPaidMinor: 150000,
      method: 'upi',
      legacyStatus: 'paid',
      paidAt: Timestamp.now(),
      effectiveDate: todayIso,
      periodStart: todayIso,
      periodEnd: todayIso,
      notes: 'Migrated historical receipt',
      readOnly: true,
      importedAt: Timestamp.now(),
    });

  await t.test(
    'financial report isolates currencies, separates collections from earned revenue, and enforces branch & permission isolation',
    async () => {
      const reportRes = await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/billing/reports/financial`)
        .query({ period: 'monthly', includeHistorical: 'true' })
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);

      const parsed = financialReportResponseSchema.parse(reportRes.body);
      assert.deepEqual(parsed.currencies, ['INR', 'USD']);
      const inrSummary = parsed.byCurrency.find((c) => c.currency === 'INR')!;
      const usdSummary = parsed.byCurrency.find((c) => c.currency === 'USD')!;

      assert.equal(inrSummary.current.invoicedMinor, 922000);
      assert.equal(inrSummary.current.discountsMinor, 50000);
      assert.equal(inrSummary.current.taxesMinor, 72000);
      assert.equal(inrSummary.current.operationalCollectionsMinor, 700000);
      assert.equal(inrSummary.current.historicalCollectionsMinor, 150000);
      assert.equal(inrSummary.current.grossCollectionsMinor, 850000);
      assert.equal(inrSummary.current.netCollectionsMinor, 850000);
      assert.equal(inrSummary.outstandingDuesMinor, 222000);
      assert.notEqual(
        inrSummary.current.recognizedEarnedRevenueMinor,
        inrSummary.current.netCollectionsMinor
      );
      assert.equal(usdSummary.current.netCollectionsMinor, 9900);

      const reportNoHistRes = await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/billing/reports/financial`)
        .query({ period: 'monthly', includeHistorical: 'false' })
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      const inrNoHist = financialReportResponseSchema
        .parse(reportNoHistRes.body)
        .byCurrency.find((c) => c.currency === 'INR')!;
      assert.equal(inrNoHist.current.historicalCollectionsMinor, 0);
      assert.equal(inrNoHist.current.netCollectionsMinor, 700000);

      const scopedStaffReport = await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/billing/reports/financial`)
        .query({ period: 'monthly' })
        .set('Authorization', `Bearer ${staffBranchAToken}`)
        .expect(200);
      assert.deepEqual(scopedStaffReport.body.currencies, ['INR']);

      await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/billing/reports/financial`)
        .query({ period: 'monthly', branchId: branchBId })
        .set('Authorization', `Bearer ${staffBranchAToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/billing/reports/financial`)
        .set('Authorization', `Bearer ${noBillingStaffToken}`)
        .expect(403);

      const collectorRoleRes = await request(app.getHttpServer())
        .post(`/v1/tenants/${tenantId}/roles`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('Idempotency-Key', `role-collector-${randomUUID()}`)
        .send({
          name: 'Payment Collector Only 8D2',
          permissions: [
            'tenant:payments:read',
            'tenant:payments:record',
            'tenant:invoices:read',
          ],
        })
        .expect(201);
      const collectorToken = await createSyntheticUser(
        'syn-6e-collector-only',
        'collector-6e@example.com'
      );
      await adminDb
        .doc(`tenants/${tenantId}/memberships/syn-6e-collector-only`)
        .set({
          uid: 'syn-6e-collector-only',
          tenantId,
          roleId: collectorRoleRes.body.role.roleId,
          scope: { type: 'branches', branchIds: [branchAId] },
          status: 'active',
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        });

      await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/billing/payments`)
        .set('Authorization', `Bearer ${collectorToken}`)
        .expect(200);

      await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/billing/reports/financial`)
        .set('Authorization', `Bearer ${collectorToken}`)
        .expect(403);
    }
  );

  await t.test(
    'membership analytics tracks enrollments, renewals, plan/branch splits cleanly',
    async () => {
      const analyticsRes = await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/gym/analytics/memberships`)
        .query({ period: 'monthly' })
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);

      const parsed = gymMembershipAnalyticsResponseSchema.parse(
        analyticsRes.body
      );
      assert.equal(parsed.activity.newEnrollments, 2);
      assert.equal(parsed.activity.renewals, 1);
      assert.equal(parsed.snapshot.activeCount, 2);
      assert.equal(parsed.byBranch.length, 2);
      assert.equal(parsed.byPlan.length, 2);
    }
  );

  await t.test(
    'branded PDF invoices, payment receipts, historical receipts, and customer self-service PDFs enforce authorization',
    async () => {
      const invPdfRes = await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/billing/invoices/${inrInvoiceId}/pdf`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .buffer(true)
        .parse(pdfBinaryParser)
        .expect(200);
      assert.equal(invPdfRes.headers['content-type'], 'application/pdf');
      assert.equal(invPdfRes.headers['cache-control'], 'private, no-store');
      assert.equal(invPdfRes.headers['x-content-type-options'], 'nosniff');
      const invPdfBuf = invPdfRes.body as Buffer;
      assert.equal(invPdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');
      assert.ok(invPdfBuf.byteLength > 1500);

      const payPdfRes = await request(app.getHttpServer())
        .get(
          `/v1/tenants/${tenantId}/billing/payments/${inrPaymentId}/pdf?download=true`
        )
        .set('Authorization', `Bearer ${ownerToken}`)
        .buffer(true)
        .parse(pdfBinaryParser)
        .expect(200);
      assert.equal(payPdfRes.headers['content-type'], 'application/pdf');
      assert.match(
        String(payPdfRes.headers['content-disposition']),
        /attachment/
      );
      assert.equal(
        (payPdfRes.body as Buffer).subarray(0, 5).toString('ascii'),
        '%PDF-'
      );

      const histPdfRes = await request(app.getHttpServer())
        .get(
          `/v1/tenants/${tenantId}/billing/historical-receipts/${histReceiptId}/pdf`
        )
        .set('Authorization', `Bearer ${ownerToken}`)
        .buffer(true)
        .parse(pdfBinaryParser)
        .expect(200);
      assert.equal(histPdfRes.headers['content-type'], 'application/pdf');
      assert.equal(
        (histPdfRes.body as Buffer).subarray(0, 5).toString('ascii'),
        '%PDF-'
      );

      const selfPdfRes = await request(app.getHttpServer())
        .get(
          `/v1/tenants/${tenantId}/customers/me/invoices/${inrInvoiceId}/pdf`
        )
        .set('Authorization', `Bearer ${custAUserToken}`)
        .buffer(true)
        .parse(pdfBinaryParser)
        .expect(200);
      assert.equal(
        (selfPdfRes.body as Buffer).subarray(0, 5).toString('ascii'),
        '%PDF-'
      );

      await request(app.getHttpServer())
        .get(
          `/v1/tenants/${tenantId}/customers/me/invoices/${inrInvoiceId}/pdf`
        )
        .set('Authorization', `Bearer ${custBUserToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/billing/invoices/${inrInvoiceId}/pdf`)
        .expect(401);

      await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/billing/invoices/${inrInvoiceId}/pdf`)
        .set('Authorization', `Bearer ${noBillingStaffToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/billing/invoices/${inrInvoiceId}/pdf`)
        .set('Authorization', `Bearer ${otherOwnerToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get(
          `/v1/tenants/${otherTenantId}/billing/invoices/${inrInvoiceId}/pdf`
        )
        .set('Authorization', `Bearer ${otherOwnerToken}`)
        .expect(404);
    }
  );
});
