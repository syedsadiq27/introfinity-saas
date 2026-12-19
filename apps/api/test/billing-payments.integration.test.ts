import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import request from 'supertest';
import {
  applyCustomerCreditResponseSchema,
  listAllocationsResponseSchema,
  listPaymentsResponseSchema,
  paymentResponseSchema,
} from '../src/business/billing/billing.schemas';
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
      }
    );
  } finally {
    await app.close();
    await deleteApp(helperApp);
  }
});
