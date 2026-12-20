import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import {
  applyCustomerCreditResponseSchema,
  billingReconciliationResponseSchema,
  listAllocationsResponseSchema,
  listHistoricalReceiptsResponseSchema,
  listPaymentsResponseSchema,
  paymentResponseSchema,
} from '../src/business/billing/billing.schemas';
import { todayInTimeZone } from '../src/business/branches/branch-policy';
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

test('Phase 6D.2 partial payments, multi-invoice allocations, overpayments, customer credits, external ref dedup, and concurrency', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'phase6d2-test-helper';
  const helperApp =
    getApps().find((candidate) => candidate.name === helperAppName) ??
    initializeApp({ projectId: PROJECT_ID }, helperAppName);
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
    const ownerAToken = await signIn('owner-a@synthetic.example');

    const branchRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/branches')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6d2-br-1')
      .send({
        name: 'Bengaluru Indiranagar',
        code: 'blr',
        location: 'Indiranagar 100ft Rd',
        timezone: 'Asia/Kolkata',
        currency: 'INR',
      })
      .expect(201);
    const branchId = branchRes.body.branch.branchId as string;

    const custRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/customers')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6d2-cust-1')
      .send({
        branchId,
        fullName: 'Rohan Kulkarni',
        phone: '+91 98450 22334',
      })
      .expect(201);
    const customerId = custRes.body.customer.customerId as string;

    const inv1Res = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/billing/invoices')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6d2-inv-1')
      .send({
        customerId,
        lineItems: [
          {
            description: 'Monthly Membership',
            quantity: 1,
            unitPriceMinor: 300000,
          },
        ],
      })
      .expect(201);
    const invoice1Id = inv1Res.body.invoice.invoiceId as string;

    const inv2Res = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/billing/invoices')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6d2-inv-2')
      .send({
        customerId,
        lineItems: [
          { description: 'PT Add-on', quantity: 1, unitPriceMinor: 100000 },
        ],
      })
      .expect(201);
    const invoice2Id = inv2Res.body.invoice.invoiceId as string;

    await t.test(
      'handles partial payment, second settlement with overpayment-to-credit, external ref dedup, and credit application without credit reuse',
      async () => {
        const pay1Res = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d2-pay-1')
          .send({
            customerId,
            amountMinor: 150000,
            method: 'upi',
            providerScope: 'razorpay-upi',
            externalTransactionId: 'UTR-99887766',
            gatewayConfirmed: true,
            allocations: [{ invoiceId: invoice1Id, amountMinor: 150000 }],
          })
          .expect(201);
        paymentResponseSchema.parse(pay1Res.body);
        assert.equal(pay1Res.body.payment.allocatedMinor, 150000);
        assert.equal(pay1Res.body.payment.unallocatedCreditMinor, 0);

        const dupExt = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d2-pay-dup-ext-new-key')
          .send({
            customerId,
            amountMinor: 150000,
            method: 'upi',
            providerScope: 'razorpay-upi',
            externalTransactionId: 'UTR-99887766',
            allocations: [{ invoiceId: invoice1Id, amountMinor: 150000 }],
          })
          .expect(409);
        assert.equal(dupExt.body.error.code, 'DUPLICATE_EXTERNAL_REFERENCE');

        const inv1Mid = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/billing/invoices/${invoice1Id}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(inv1Mid.body.invoice.status, 'partially_paid');
        assert.equal(inv1Mid.body.invoice.balanceDueMinor, 150000);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d2-pay-over-alloc')
          .send({
            customerId,
            amountMinor: 200000,
            method: 'cash',
            allocations: [{ invoiceId: invoice1Id, amountMinor: 160000 }],
          })
          .expect(409);

        const pay2Res = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d2-pay-2-overpay')
          .send({
            customerId,
            amountMinor: 220000,
            method: 'cash',
            allocations: [{ invoiceId: invoice1Id, amountMinor: 150000 }],
          })
          .expect(201);
        assert.equal(pay2Res.body.payment.allocatedMinor, 150000);
        assert.equal(pay2Res.body.payment.unallocatedCreditMinor, 70000);

        const inv1Paid = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/billing/invoices/${invoice1Id}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(inv1Paid.body.invoice.status, 'paid');
        assert.equal(inv1Paid.body.invoice.balanceDueMinor, 0);

        const [creditA, creditB] = await Promise.all([
          request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/billing/credits/apply')
            .set('Authorization', `Bearer ${ownerAToken}`)
            .set('Idempotency-Key', 'p6d2-credit-race-a')
            .send({ customerId, invoiceId: invoice2Id, amountMinor: 70000 }),
          request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/billing/credits/apply')
            .set('Authorization', `Bearer ${ownerAToken}`)
            .set('Idempotency-Key', 'p6d2-credit-race-b')
            .send({ customerId, invoiceId: invoice2Id, amountMinor: 70000 }),
        ]);
        assert.deepEqual(
          [creditA.status, creditB.status].sort((a, b) => a - b),
          [200, 409]
        );
        const winnerCredit = creditA.status === 200 ? creditA : creditB;
        applyCustomerCreditResponseSchema.parse(winnerCredit.body);
        assert.equal(winnerCredit.body.remainingCreditMinor, 0);
        assert.equal(winnerCredit.body.invoiceBalanceDueMinor, 30000);

        const allocList = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/invoices/${invoice1Id}/allocations`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        listAllocationsResponseSchema.parse(allocList.body);
        assert.equal(allocList.body.data.length, 2);

        const paymentsList = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/payments?customerId=${customerId}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        listPaymentsResponseSchema.parse(paymentsList.body);
        assert.equal(paymentsList.body.data.length, 2);

        const balance = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/billing/accounts/${customerId}/balance`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(balance.body.balance.receivableMinor, 30000);
        assert.equal(balance.body.balance.creditBalanceMinor, 0);
        assert.equal(balance.body.balance.netCashMinor, 370000);
        assert.equal(balance.body.balance.deferredRevenueMinor, 400000);
        assert.equal(balance.body.balance.balanced, true);

        const rawInvDoc = await adminDb
          .doc(`tenants/ten-alpha/invoices/${invoice1Id}`)
          .get();
        assert.equal(rawInvDoc.get('allocatedMinor'), undefined);

        const recon1 = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/reconciliation')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        billingReconciliationResponseSchema.parse(recon1.body);
        assert.equal(recon1.body.reconciliation.healthy, true);
        assert.equal(recon1.body.reconciliation.summary.issueCount, 0);

        const [payRaceA, payRaceB] = await Promise.all([
          request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/billing/payments')
            .set('Authorization', `Bearer ${ownerAToken}`)
            .set('Idempotency-Key', 'p6d2-pay-race-a')
            .send({
              customerId,
              amountMinor: 30000,
              method: 'cash',
              allocations: [{ invoiceId: invoice2Id, amountMinor: 30000 }],
            }),
          request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/billing/payments')
            .set('Authorization', `Bearer ${ownerAToken}`)
            .set('Idempotency-Key', 'p6d2-pay-race-b')
            .send({
              customerId,
              amountMinor: 30000,
              method: 'cash',
              allocations: [{ invoiceId: invoice2Id, amountMinor: 30000 }],
            }),
        ]);
        assert.deepEqual(
          [payRaceA.status, payRaceB.status].sort((a, b) => a - b),
          [201, 409]
        );

        const reconAfterRace = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/reconciliation')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(reconAfterRace.body.reconciliation.healthy, true);

        const shiftDate = (base: string, delta: number) => {
          const [y = 2026, m = 1, d = 1] = base.split('-').map(Number);
          return new Date(Date.UTC(y, m - 1, d + delta))
            .toISOString()
            .slice(0, 10);
        };
        const istToday = todayInTimeZone('Asia/Kolkata');
        const tenDaysAgo = shiftDate(istToday, -10);
        const fiveDaysAgo = shiftDate(istToday, -5);
        const fortyDaysAgo = shiftDate(istToday, -40);

        const histCustRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d2-hist-cust')
          .send({
            branchId,
            fullName: 'Meera Nair',
            phone: '+91 98450 55443',
          })
          .expect(201);
        const histCustId = histCustRes.body.customer.customerId as string;

        const histInvRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d2-hist-inv')
          .send({
            customerId: histCustId,
            effectiveDate: tenDaysAgo,
            backdateReason: 'Migrated paper invoice',
            sourceRef: {
              productKey: 'gym',
              resourceType: 'membership_cycle',
              resourceId: 'hist-cycle-1',
            },
            lineItems: [
              {
                description: 'Backdated Quarterly Plan',
                quantity: 1,
                unitPriceMinor: 250000,
              },
            ],
          })
          .expect(201);
        const histInvId = histInvRes.body.invoice.invoiceId as string;

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d2-hist-pay-too-old')
          .send({
            customerId: histCustId,
            amountMinor: 100000,
            method: 'bank_transfer',
            effectiveDate: fortyDaysAgo,
            backdateReason: 'Beyond 30-day window',
            allocations: [{ invoiceId: histInvId, amountMinor: 100000 }],
          })
          .expect(400);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d2-hist-pay-5d')
          .send({
            customerId: histCustId,
            amountMinor: 100000,
            method: 'bank_transfer',
            providerScope: 'hdfc-neft',
            externalTransactionId: 'NEFT-HIST-001',
            gatewayConfirmed: true,
            effectiveDate: fiveDaysAgo,
            backdateReason: 'Bank statement settlement date',
            allocations: [{ invoiceId: histInvId, amountMinor: 100000 }],
          })
          .expect(201);

        const asOf10 = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/accounts/${histCustId}/balance?asOfDate=${tenDaysAgo}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(asOf10.body.balance.receivableMinor, 250000);
        assert.equal(asOf10.body.balance.netCashMinor, 0);
        assert.equal(asOf10.body.balance.balanced, true);

        const asOf5 = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/accounts/${histCustId}/balance?asOfDate=${fiveDaysAgo}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(asOf5.body.balance.receivableMinor, 150000);
        assert.equal(asOf5.body.balance.netCashMinor, 100000);
        assert.equal(asOf5.body.balance.balanced, true);

        const idemSnap = await adminDb.collection('idempotencyKeys').get();
        await Promise.all(
          idemSnap.docs.map((doc) =>
            doc.ref.update({
              expiresAt: Timestamp.fromMillis(Date.now() - 1000),
            })
          )
        );

        const dupInvAfterExpiry = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d2-hist-inv')
          .send({
            customerId: histCustId,
            effectiveDate: tenDaysAgo,
            backdateReason: 'Migrated paper invoice',
            sourceRef: {
              productKey: 'gym',
              resourceType: 'membership_cycle',
              resourceId: 'hist-cycle-1',
            },
            lineItems: [
              {
                description: 'Backdated Quarterly Plan',
                quantity: 1,
                unitPriceMinor: 250000,
              },
            ],
          })
          .expect(409);
        assert.equal(
          dupInvAfterExpiry.body.error.code,
          'DUPLICATE_BILLING_SOURCE'
        );

        const dupPayAfterExpiry = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d2-hist-pay-5d')
          .send({
            customerId: histCustId,
            amountMinor: 100000,
            method: 'bank_transfer',
            providerScope: 'hdfc-neft',
            externalTransactionId: 'NEFT-HIST-001',
            gatewayConfirmed: true,
            effectiveDate: fiveDaysAgo,
            backdateReason: 'Bank statement settlement date',
            allocations: [{ invoiceId: histInvId, amountMinor: 100000 }],
          })
          .expect(409);
        assert.equal(
          dupPayAfterExpiry.body.error.code,
          'DUPLICATE_EXTERNAL_REFERENCE'
        );

        const reconFinal = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/reconciliation')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(reconFinal.body.reconciliation.healthy, true);
        assert.equal(reconFinal.body.reconciliation.summary.issueCount, 0);
      }
    );

    await t.test(
      'read-only historical receipts enforce tenant/branch/customer isolation, pagination, filters, and zero ledger impact',
      async () => {
        const ownerBToken = await signIn('owner-b@synthetic.example');
        const branchBRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/branches')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'hist-rcpt-branch-b')
          .send({
            name: 'Historical Branch B',
            location: 'South Zone',
            timezone: 'Asia/Kolkata',
            currency: 'INR',
            locale: 'en-IN',
          })
          .expect(201);
        const branchBId = branchBRes.body.branch.branchId as string;

        const paidAt1 = Timestamp.fromDate(
          new Date('2026-09-10T10:00:00.000Z')
        );
        const paidAt2 = Timestamp.fromDate(
          new Date('2026-09-05T10:00:00.000Z')
        );
        const paidAt3 = Timestamp.fromDate(
          new Date('2026-09-01T10:00:00.000Z')
        );
        const importedAt = Timestamp.fromDate(
          new Date('2026-01-01T00:00:00.000Z')
        );

        await Promise.all([
          adminDb.doc('tenants/ten-alpha/historicalReceipts/leg_pay_1').set({
            receiptId: 'leg_pay_1',
            tenantId: 'ten-alpha',
            branchId,
            currency: 'INR',
            sourceSystem: 'fast-n-fit-legacy',
            legacyPaymentId: 'p1',
            legacyTransactionId: 'FNF-001',
            customerId,
            legacyCustomerId: 'lc1',
            resolutionStatus: 'linked',
            planId: null,
            legacyPlanId: 'lp1',
            legacyMembershipSnapshot: {
              planId: 'lp1',
              planName: 'Monthly',
              durationMonths: 1,
            },
            amountMinor: 150000,
            amountPaidMinor: 150000,
            method: 'upi',
            legacyStatus: 'paid',
            paidAt: paidAt1,
            effectiveDate: '2026-09-10',
            periodStart: '2026-09-10',
            periodEnd: '2026-10-10',
            notes: null,
            readOnly: true,
            importedAt,
          }),
          adminDb.doc('tenants/ten-alpha/historicalReceipts/leg_pay_2').set({
            receiptId: 'leg_pay_2',
            tenantId: 'ten-alpha',
            branchId,
            currency: 'INR',
            sourceSystem: 'fast-n-fit-legacy',
            legacyPaymentId: 'p2',
            legacyTransactionId: 'FNF-002',
            customerId: null,
            legacyCustomerId: 'lc-deleted',
            resolutionStatus: 'unresolved_orphan_customer',
            planId: null,
            legacyPlanId: 'lp1',
            legacyMembershipSnapshot: null,
            amountMinor: 90000,
            amountPaidMinor: 90000,
            method: 'cash',
            legacyStatus: 'paid',
            paidAt: paidAt2,
            effectiveDate: '2026-09-05',
            periodStart: '2026-09-05',
            periodEnd: '2026-10-05',
            notes: null,
            readOnly: true,
            importedAt,
          }),
          adminDb.doc('tenants/ten-alpha/historicalReceipts/leg_pay_3').set({
            receiptId: 'leg_pay_3',
            tenantId: 'ten-alpha',
            branchId: branchBId,
            currency: 'INR',
            sourceSystem: 'fast-n-fit-legacy',
            legacyPaymentId: 'p3',
            legacyTransactionId: 'FNF-003',
            customerId: null,
            legacyCustomerId: 'lc-branch-b',
            resolutionStatus: 'unresolved_orphan_customer',
            planId: null,
            legacyPlanId: 'lp2',
            legacyMembershipSnapshot: null,
            amountMinor: 200000,
            amountPaidMinor: 200000,
            method: 'upi',
            legacyStatus: 'paid',
            paidAt: paidAt3,
            effectiveDate: '2026-09-01',
            periodStart: '2026-09-01',
            periodEnd: '2026-10-01',
            notes: null,
            readOnly: true,
            importedAt,
          }),
        ]);

        const page1 = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/historical-receipts?limit=2')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        const parsedPage1 = listHistoricalReceiptsResponseSchema.parse(
          page1.body
        );
        assert.equal(parsedPage1.data.length, 2);
        assert.equal(parsedPage1.data[0]?.receiptId, 'leg_pay_1');
        assert.equal(parsedPage1.data[1]?.receiptId, 'leg_pay_2');
        assert.ok(parsedPage1.page.nextCursor);

        const page2 = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/historical-receipts?limit=2&cursor=${parsedPage1.page.nextCursor}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        const parsedPage2 = listHistoricalReceiptsResponseSchema.parse(
          page2.body
        );
        assert.equal(parsedPage2.data.length, 1);
        assert.equal(parsedPage2.data[0]?.receiptId, 'leg_pay_3');
        assert.equal(parsedPage2.page.nextCursor, null);

        const byCustomer = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/historical-receipts?customerId=${customerId}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(byCustomer.body.data.length, 1);
        assert.equal(byCustomer.body.data[0].receiptId, 'leg_pay_1');
        assert.equal(byCustomer.body.data[0].readOnly, true);

        const unresolvedOnly = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/historical-receipts?branchId=${branchId}&resolutionStatus=unresolved_orphan_customer`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(unresolvedOnly.body.data.length, 1);
        assert.equal(unresolvedOnly.body.data[0].receiptId, 'leg_pay_2');
        assert.equal(unresolvedOnly.body.data[0].customerId, null);

        const methodFiltered = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/historical-receipts?method=cash')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(methodFiltered.body.data.length, 1);
        assert.equal(methodFiltered.body.data[0].receiptId, 'leg_pay_2');

        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/historical-receipts')
          .set('Authorization', `Bearer ${ownerBToken}`)
          .expect(403);

        const dualToken = await signIn('dual@synthetic.example');
        await adminDb.doc('tenants/ten-alpha/memberships/syn-dual-user').set({
          uid: 'syn-dual-user',
          tenantId: 'ten-alpha',
          roleId: 'owner',
          status: 'active',
          scope: { type: 'branches', branchIds: [branchId] },
          invitedByUid: 'syn-owner-a',
          createdAt: importedAt,
          updatedAt: importedAt,
        });

        const branchScopedList = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/historical-receipts')
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(200);
        assert.equal(branchScopedList.body.data.length, 2);
        assert.ok(
          branchScopedList.body.data.every(
            (r: { branchId: string }) => r.branchId === branchId
          )
        );

        await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/historical-receipts?branchId=${branchBId}`
          )
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(403);

        await adminDb.doc('tenants/ten-alpha/roles/no-billing').set({
          roleId: 'no-billing',
          name: 'No Billing',
          system: false,
          permissions: ['tenant:customers:read'],
          createdAt: importedAt,
          updatedAt: importedAt,
        });
        await adminDb
          .doc('tenants/ten-alpha/memberships/syn-dual-user')
          .update({ roleId: 'no-billing' });

        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/historical-receipts')
          .set('Authorization', `Bearer ${dualToken}`)
          .expect(403);

        const reconAfter = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/reconciliation')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(reconAfter.body.reconciliation.healthy, true);
        assert.equal(reconAfter.body.reconciliation.summary.issueCount, 0);
      }
    );
  } finally {
    await app.close();
    await deleteApp(helperApp);
  }
});
