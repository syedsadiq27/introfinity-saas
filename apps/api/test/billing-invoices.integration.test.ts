import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import request from 'supertest';
import {
  accountBalanceResponseSchema,
  invoiceResponseSchema,
  listInvoicesResponseSchema,
  listLedgerResponseSchema,
} from '../src/business/billing/billing.schemas';
import { todayInTimeZone } from '../src/business/branches/branch-policy';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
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

function shiftDateOnly(dateOnly: string, deltaDays: number): string {
  const [y = 2026, m = 1, d = 1] = dateOnly.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return utc.toISOString().slice(0, 10);
}

test('Phase 6D.1 immutable invoices, multi-component taxes, balanced subledger, permissions, and historical balances', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'phase6d1-test-helper';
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
        uid: 'syn-6d1-desk-mumbai',
        email: 'desk-mumbai@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
      adminAuth.createUser({
        uid: 'syn-6d1-portal-cust',
        email: 'cust-mumbai@synthetic.example',
        emailVerified: true,
        password: SYNTHETIC_PASSWORD,
      }),
    ]);

    const ownerAToken = await signIn('owner-a@synthetic.example');
    const deskToken = await signIn('desk-mumbai@synthetic.example');
    const portalCustToken = await signIn('cust-mumbai@synthetic.example');

    const mumbaiBranchRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/branches')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6d1-br-bom')
      .send({
        name: 'Mumbai Bandra Studio',
        code: 'bom',
        location: 'Bandra West',
        timezone: 'Asia/Kolkata',
        currency: 'INR',
      })
      .expect(201);
    const mumbaiBranchId = mumbaiBranchRes.body.branch.branchId as string;

    const delhiBranchRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/branches')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6d1-br-del')
      .send({
        name: 'Delhi CP Studio',
        code: 'del',
        location: 'Connaught Place',
        timezone: 'Asia/Kolkata',
        currency: 'INR',
      })
      .expect(201);
    const delhiBranchId = delhiBranchRes.body.branch.branchId as string;

    const custMumbaiRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/customers')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6d1-cust-bom')
      .send({
        branchId: mumbaiBranchId,
        fullName: 'Aarav Mehta',
        phone: '+91 98200 11223',
        email: 'cust-mumbai@synthetic.example',
      })
      .expect(201);
    const custMumbaiId = custMumbaiRes.body.customer.customerId as string;

    const custDelhiRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/customers')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6d1-cust-del')
      .send({
        branchId: delhiBranchId,
        fullName: 'Neha Verma',
        phone: '+91 98111 44556',
      })
      .expect(201);
    const custDelhiId = custDelhiRes.body.customer.customerId as string;

    notifications.clear();
    await request(app.getHttpServer())
      .post(`/v1/tenants/ten-alpha/customers/${custMumbaiId}/link-invitation`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6d1-link-inv')
      .send({ recipientEmail: 'cust-mumbai@synthetic.example' })
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/customer-links/accept')
      .set('Authorization', `Bearer ${portalCustToken}`)
      .set('Idempotency-Key', 'p6d1-link-acc')
      .send({ token: notifications.getSentInvitations()[0]?.rawToken })
      .expect(200);

    const deskRoleRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/roles')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({
        name: 'Mumbai Billing Desk',
        permissions: [
          'tenant:invoices:read',
          'tenant:invoices:write',
          'tenant:ledger:read',
        ],
      })
      .expect(201);
    notifications.clear();
    await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/invitations')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6d1-inv-desk')
      .send({
        recipientEmail: 'desk-mumbai@synthetic.example',
        roleId: deskRoleRes.body.role.roleId,
        scope: { type: 'branches', branchIds: [mumbaiBranchId] },
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${deskToken}`)
      .set('Idempotency-Key', 'p6d1-acc-desk')
      .send({ token: notifications.getSentInvitations()[0]?.rawToken })
      .expect(200);

    await t.test(
      'issues immutable invoices with CGST/SGST, cross-branch unique invoice numbers, permanent source-cycle locks, and balanced deferred-revenue ledger entries',
      async () => {
        const invBomRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${deskToken}`)
          .set('Idempotency-Key', 'p6d1-inv-bom-1')
          .send({
            customerId: custMumbaiId,
            invoicePrefix: 'FNF',
            sourceRef: {
              productKey: 'gym',
              resourceType: 'membership_event',
              resourceId: 'cycle-evt-001',
            },
            lineItems: [
              {
                description: 'Quarterly Strength Plan',
                quantity: 1,
                unitPriceMinor: 100000,
                taxMode: 'exclusive',
                taxComponents: [
                  { code: 'CGST', name: 'Central GST', rateBps: 900 },
                  { code: 'SGST', name: 'State GST', rateBps: 900 },
                ],
              },
            ],
          })
          .expect(201);
        invoiceResponseSchema.parse(invBomRes.body);
        const invBom = invBomRes.body.invoice;
        assert.match(invBom.invoiceNumber, /^FNF-BOM-\d{6}-000001$/);
        assert.equal(invBom.currency, 'INR');
        assert.equal(invBom.subtotalMinor, 100000);
        assert.equal(invBom.taxableTotalMinor, 100000);
        assert.equal(invBom.taxTotalMinor, 18000);
        assert.equal(invBom.totalMinor, 118000);
        assert.equal(invBom.balanceDueMinor, 118000);
        assert.equal(invBom.status, 'issued');

        const dupSource = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${deskToken}`)
          .set('Idempotency-Key', 'p6d1-inv-bom-dup-different-key')
          .send({
            customerId: custMumbaiId,
            sourceRef: {
              productKey: 'gym',
              resourceType: 'membership_event',
              resourceId: 'cycle-evt-001',
            },
            lineItems: [
              {
                description: 'Duplicate Cycle Attempt',
                quantity: 1,
                unitPriceMinor: 100000,
              },
            ],
          })
          .expect(409);
        assert.equal(dupSource.body.error.code, 'DUPLICATE_BILLING_SOURCE');

        const invDelRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d1-inv-del-1')
          .send({
            customerId: custDelhiId,
            invoicePrefix: 'FNF',
            lineItems: [
              {
                description: 'Inter-State Pack',
                quantity: 1,
                unitPriceMinor: 50000,
                taxMode: 'inclusive',
                taxComponents: [
                  { code: 'IGST', name: 'Integrated GST', rateBps: 1800 },
                ],
              },
            ],
          })
          .expect(201);
        assert.match(
          invDelRes.body.invoice.invoiceNumber,
          /^FNF-DEL-\d{6}-000001$/
        );
        assert.notEqual(
          invDelRes.body.invoice.invoiceNumber,
          invBom.invoiceNumber
        );

        await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/invoices/${invDelRes.body.invoice.invoiceId}`
          )
          .set('Authorization', `Bearer ${deskToken}`)
          .expect(403);

        const ledgerRes = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/ledger?customerId=${custMumbaiId}`
          )
          .set('Authorization', `Bearer ${deskToken}`)
          .expect(200);
        listLedgerResponseSchema.parse(ledgerRes.body);
        assert.equal(ledgerRes.body.data.length, 1);
        const entry = ledgerRes.body.data[0];
        assert.equal(entry.sourceType, 'invoice_issued');
        const accounts = entry.lines.map((l: { account: string }) => l.account);
        assert.equal(accounts.includes('DEFERRED_REVENUE'), true);
        assert.equal(accounts.includes('EARNED_REVENUE'), false);
        assert.equal(accounts.includes('TAX_LIABILITY'), true);

        const selfInvoices = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers/me/invoices')
          .set('Authorization', `Bearer ${portalCustToken}`)
          .expect(200);
        listInvoicesResponseSchema.parse(selfInvoices.body);
        assert.equal(selfInvoices.body.data.length, 1);
        assert.equal(selfInvoices.body.data[0].invoiceId, invBom.invoiceId);
      }
    );

    await t.test(
      'enforces discount & backdate permissions, 30-day backdate window, historical asOf balance reconstruction, and non-PII audits',
      async () => {
        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${deskToken}`)
          .set('Idempotency-Key', 'p6d1-disc-denied')
          .send({
            customerId: custMumbaiId,
            lineItems: [
              {
                description: 'Discounted Pack',
                quantity: 1,
                unitPriceMinor: 50000,
                discountMinor: 5000,
              },
            ],
          })
          .expect(403);

        const istToday = todayInTimeZone('Asia/Kolkata');
        const tenDaysAgo = shiftDateOnly(istToday, -10);
        const fortyDaysAgo = shiftDateOnly(istToday, -40);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${deskToken}`)
          .set('Idempotency-Key', 'p6d1-backdate-denied')
          .send({
            customerId: custMumbaiId,
            effectiveDate: tenDaysAgo,
            backdateReason: 'Desk should not backdate',
            lineItems: [
              {
                description: 'Backdate attempt',
                quantity: 1,
                unitPriceMinor: 10000,
              },
            ],
          })
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d1-backdate-too-old')
          .send({
            customerId: custMumbaiId,
            effectiveDate: fortyDaysAgo,
            backdateReason: 'Older than 30 days',
            lineItems: [
              { description: 'Too old', quantity: 1, unitPriceMinor: 10000 },
            ],
          })
          .expect(400);

        const backdatedRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d1-backdate-ok')
          .send({
            customerId: custMumbaiId,
            effectiveDate: tenDaysAgo,
            backdateReason: 'Recorded late after power outage',
            lineItems: [
              {
                description: 'PT Session Pack',
                quantity: 1,
                unitPriceMinor: 30000,
                discountMinor: 5000,
                discountReason: 'Loyalty discount',
              },
            ],
          })
          .expect(201);
        assert.equal(backdatedRes.body.invoice.backdated, true);
        assert.equal(backdatedRes.body.invoice.effectiveDate, tenDaysAgo);
        assert.equal(backdatedRes.body.invoice.totalMinor, 25000);

        const asOfEarlier = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/accounts/${custMumbaiId}/balance?asOfDate=${tenDaysAgo}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        accountBalanceResponseSchema.parse(asOfEarlier.body);
        assert.equal(asOfEarlier.body.balance.receivableMinor, 25000);
        assert.equal(asOfEarlier.body.balance.deferredRevenueMinor, 25000);
        assert.equal(asOfEarlier.body.balance.earnedRevenueMinor, 0);
        assert.equal(asOfEarlier.body.balance.balanced, true);

        const asOfNow = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/billing/accounts/${custMumbaiId}/balance`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(asOfNow.body.balance.receivableMinor, 143000);
        assert.equal(asOfNow.body.balance.deferredRevenueMinor, 125000);
        assert.equal(asOfNow.body.balance.taxLiabilityMinor, 18000);
        assert.equal(asOfNow.body.balance.balanced, true);

        const audits = await adminDb
          .collection('tenants/ten-alpha/auditLogs')
          .where('action', '==', 'billing.invoice_issued')
          .get();
        assert.equal(audits.size, 3);
        for (const doc of audits.docs) {
          assert.equal(doc.get('metadata.fullName'), undefined);
        }
      }
    );
  } finally {
    await app.close();
    await deleteApp(helperApp);
  }
});
