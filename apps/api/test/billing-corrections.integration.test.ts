import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import {
  billingReconciliationResponseSchema,
  creditNoteResponseSchema,
  listCreditNotesResponseSchema,
  listRefundsResponseSchema,
  refundResponseSchema,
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

test('Phase 6D.3 invoice voids, 24h clerical payment reversals, credit notes with proportional tax reversal, and non-double-counted refunds', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'phase6d3-test-helper';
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
      .set('Idempotency-Key', 'p6d3-br-hyd')
      .send({
        name: 'Hyderabad Jubilee Hills',
        code: 'hyd',
        location: 'Road No 36',
        timezone: 'Asia/Kolkata',
        currency: 'INR',
      })
      .expect(201);
    const branchId = branchRes.body.branch.branchId as string;

    const custRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/customers')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6d3-cust-1')
      .send({
        branchId,
        fullName: 'Divya Reddy',
        phone: '+91 98480 55667',
      })
      .expect(201);
    const customerId = custRes.body.customer.customerId as string;

    await t.test(
      'voids unpaid invoice and releases source lock; enforces 24h clerical reversal & gateway refund gate',
      async () => {
        const unpaidInvRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-inv-voidable')
          .send({
            customerId,
            sourceRef: {
              productKey: 'gym',
              resourceType: 'membership_event',
              resourceId: 'cycle-void-1',
            },
            lineItems: [
              {
                description: 'Mistaken Bill',
                quantity: 1,
                unitPriceMinor: 50000,
                taxMode: 'exclusive',
                taxComponents: [
                  { code: 'CGST', name: 'Central GST', rateBps: 900 },
                  { code: 'SGST', name: 'State GST', rateBps: 900 },
                ],
              },
            ],
          })
          .expect(201);
        const unpaidId = unpaidInvRes.body.invoice.invoiceId as string;

        const voidRes = await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/billing/invoices/${unpaidId}/void`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-void-1')
          .send({ reason: 'Issued to wrong plan' })
          .expect(200);
        assert.equal(voidRes.body.invoice.status, 'void');
        assert.equal(voidRes.body.invoice.balanceDueMinor, 0);

        const reissued = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-inv-reissue')
          .send({
            customerId,
            sourceRef: {
              productKey: 'gym',
              resourceType: 'membership_event',
              resourceId: 'cycle-void-1',
            },
            lineItems: [
              {
                description: 'Corrected Plan',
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
        const correctedInvoiceId = reissued.body.invoice.invoiceId as string;

        const cashPayRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-pay-cash-mistake')
          .send({
            customerId,
            amountMinor: 50000,
            method: 'cash',
            gatewayConfirmed: false,
            allocations: [
              { invoiceId: correctedInvoiceId, amountMinor: 50000 },
            ],
          })
          .expect(201);
        const cashPaymentId = cashPayRes.body.payment.paymentId as string;

        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/billing/invoices/${correctedInvoiceId}/void`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-void-paid-denied')
          .send({ reason: 'Cannot void partially paid invoice' })
          .expect(409);

        const revRes = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/billing/payments/${cashPaymentId}/reverse`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-rev-cash')
          .send({ reason: 'Entered wrong tender amount at desk' })
          .expect(200);
        assert.equal(revRes.body.payment.status, 'reversed');

        const reopened = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/billing/invoices/${correctedInvoiceId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(reopened.body.invoice.status, 'issued');
        assert.equal(reopened.body.invoice.balanceDueMinor, 118000);

        const oldPayRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-pay-stale')
          .send({
            customerId,
            amountMinor: 10000,
            method: 'cash',
            gatewayConfirmed: false,
            allocations: [
              { invoiceId: correctedInvoiceId, amountMinor: 10000 },
            ],
          })
          .expect(201);
        const stalePaymentId = oldPayRes.body.payment.paymentId as string;
        await adminDb
          .doc(`tenants/ten-alpha/payments/${stalePaymentId}`)
          .update({
            postedAt: Timestamp.fromMillis(Date.now() - 25 * 60 * 60 * 1000),
          });
        const staleRev = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/billing/payments/${stalePaymentId}/reverse`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-rev-stale-denied')
          .send({ reason: 'Too late for clerical reversal' })
          .expect(409);
        assert.equal(staleRev.body.error.code, 'REVERSAL_WINDOW_EXCEEDED');

        const gwPayRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-pay-gateway')
          .send({
            customerId,
            amountMinor: 108000,
            method: 'upi',
            providerScope: 'razorpay',
            externalTransactionId: 'RZP-778899',
            gatewayConfirmed: true,
            allocations: [
              { invoiceId: correctedInvoiceId, amountMinor: 108000 },
            ],
          })
          .expect(201);
        const gwPaymentId = gwPayRes.body.payment.paymentId as string;

        const gwRev = await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/billing/payments/${gwPaymentId}/reverse`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-rev-gw-denied')
          .send({ reason: 'Cannot reverse gateway payment' })
          .expect(409);
        assert.equal(gwRev.body.error.code, 'REQUIRES_REFUND');

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-refund-without-credit-denied')
          .send({
            paymentId: gwPaymentId,
            amountMinor: 50000,
            method: 'upi',
            reason: 'Must issue credit note first',
          })
          .expect(409);

        const cn1Res = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/credit-notes')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-cn-1')
          .send({
            invoiceId: correctedInvoiceId,
            amountMinor: 59000,
            reason: 'Half-cycle goodwill credit',
          })
          .expect(201);
        creditNoteResponseSchema.parse(cn1Res.body);
        assert.equal(cn1Res.body.creditNote.netMinor, 50000);
        assert.equal(cn1Res.body.creditNote.taxMinor, 9000);
        assert.equal(cn1Res.body.creditNote.creditCreatedMinor, 59000);
        assert.equal(cn1Res.body.customerCreditBalanceMinor, 59000);

        const refundRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-refund-1')
          .send({
            paymentId: gwPaymentId,
            creditNoteId: cn1Res.body.creditNote.creditNoteId,
            amountMinor: 59000,
            method: 'upi',
            providerScope: 'razorpay',
            externalRefundRef: 'RZP-RFND-001',
            reason: 'Processed half-cycle refund to UPI',
          })
          .expect(201);
        refundResponseSchema.parse(refundRes.body);
        assert.equal(
          refundRes.body.refund.originalExternalTransactionId,
          'RZP-778899'
        );
        assert.equal(refundRes.body.remainingCreditMinor, 0);

        const doubleRefund = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-refund-double-denied')
          .send({
            paymentId: gwPaymentId,
            creditNoteId: cn1Res.body.creditNote.creditNoteId,
            amountMinor: 1000,
            method: 'upi',
            reason: 'Double refund must fail',
          })
          .expect(409);
        assert.equal(doubleRefund.body.error.code, 'OVER_REFUND');

        const cnList = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/credit-notes?invoiceId=${correctedInvoiceId}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        listCreditNotesResponseSchema.parse(cnList.body);
        assert.equal(cnList.body.data.length, 1);

        const refList = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/billing/refunds?paymentId=${gwPaymentId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        listRefundsResponseSchema.parse(refList.body);
        assert.equal(refList.body.data.length, 1);

        const finalBalance = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/billing/accounts/${customerId}/balance`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(finalBalance.body.balance.receivableMinor, 0);
        assert.equal(finalBalance.body.balance.creditBalanceMinor, 0);
        assert.equal(finalBalance.body.balance.deferredRevenueMinor, 50000);
        assert.equal(finalBalance.body.balance.taxLiabilityMinor, 9000);
        assert.equal(finalBalance.body.balance.netCashMinor, 59000);
        assert.equal(finalBalance.body.balance.balanced, true);

        const cn2Res = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/credit-notes')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-cn-2')
          .send({
            invoiceId: correctedInvoiceId,
            amountMinor: 59000,
            reason: 'Remaining half-cycle credit (100% total)',
          })
          .expect(201);
        assert.equal(cn2Res.body.creditNote.taxMinor, 9000);
        assert.equal(cn2Res.body.creditNote.netMinor, 50000);
        assert.equal(cn2Res.body.invoiceBalanceDueMinor, 0);
        const creditedInv = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/billing/invoices/${correctedInvoiceId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(creditedInv.body.invoice.creditedMinor, 118000);
        assert.equal(creditedInv.body.invoice.balanceDueMinor, 0);

        const overCredit = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/credit-notes')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-cn-over-denied')
          .send({
            invoiceId: correctedInvoiceId,
            amountMinor: 1,
            reason: 'Exceeds original invoice total',
          })
          .expect(409);
        assert.equal(overCredit.body.error.code, 'OVER_CREDIT');

        const dupRef = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-refund-dup-ext')
          .send({
            paymentId: gwPaymentId,
            creditNoteId: cn2Res.body.creditNote.creditNoteId,
            amountMinor: 1000,
            method: 'upi',
            providerScope: 'razorpay',
            externalRefundRef: 'RZP-RFND-001',
            reason: 'Duplicate provider refund reference',
          })
          .expect(409);
        assert.equal(dupRef.body.error.code, 'DUPLICATE_EXTERNAL_REFERENCE');

        const [race1, race2] = await Promise.all([
          request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/billing/refunds')
            .set('Authorization', `Bearer ${ownerAToken}`)
            .set('Idempotency-Key', 'p6d3-refund-race-1')
            .send({
              paymentId: gwPaymentId,
              creditNoteId: cn2Res.body.creditNote.creditNoteId,
              amountMinor: 49000,
              method: 'upi',
              providerScope: 'razorpay',
              externalRefundRef: 'RZP-RFND-RACE-1',
              reason: 'Concurrent refund race A',
            }),
          request(app.getHttpServer())
            .post('/v1/tenants/ten-alpha/billing/refunds')
            .set('Authorization', `Bearer ${ownerAToken}`)
            .set('Idempotency-Key', 'p6d3-refund-race-2')
            .send({
              paymentId: gwPaymentId,
              creditNoteId: cn2Res.body.creditNote.creditNoteId,
              amountMinor: 49000,
              method: 'upi',
              providerScope: 'razorpay',
              externalRefundRef: 'RZP-RFND-RACE-2',
              reason: 'Concurrent refund race B',
            }),
        ]);
        assert.deepEqual([race1.status, race2.status].sort(), [201, 409]);

        const zeroBalance = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/billing/accounts/${customerId}/balance`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(zeroBalance.body.balance.receivableMinor, 0);
        assert.equal(zeroBalance.body.balance.deferredRevenueMinor, 0);
        assert.equal(zeroBalance.body.balance.taxLiabilityMinor, 0);
        assert.equal(zeroBalance.body.balance.creditBalanceMinor, 10000);
        assert.equal(zeroBalance.body.balance.netCashMinor, 10000);
        assert.equal(zeroBalance.body.balance.balanced, true);

        const reconFirst = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/reconciliation')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        billingReconciliationResponseSchema.parse(reconFirst.body);
        assert.equal(reconFirst.body.reconciliation.healthy, true);
        assert.equal(reconFirst.body.reconciliation.summary.issueCount, 0);
      }
    );

    await t.test(
      'preserves reversed external ref traceability, blocks reversal after credit consumption, enforces multi-invoice refund provenance & partial refund limits, survives idempotency expiry, and enforces cross-tenant/cross-branch isolation',
      async () => {
        const ownerBToken = await signIn('owner-b@synthetic.example');
        const branch2Res = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/branches')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-br-2')
          .send({
            name: 'Hyderabad Gachibowli',
            code: 'gac',
            location: 'Financial District',
            timezone: 'Asia/Kolkata',
            currency: 'INR',
          })
          .expect(201);
        const branch2Id = branch2Res.body.branch.branchId as string;

        const b2RoleRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/roles')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({
            name: 'Branch 2 Billing Clerk',
            permissions: [
              'tenant:invoices:read',
              'tenant:invoices:write',
              'tenant:payments:read',
              'tenant:payments:record',
              'tenant:credit_notes:issue',
              'tenant:refunds:issue',
              'tenant:ledger:read',
              'tenant:billing_reconciliation:read',
            ],
          })
          .expect(201);
        await adminDb.doc('tenants/ten-alpha/memberships/syn-dual-user').set({
          uid: 'syn-dual-user',
          tenantId: 'ten-alpha',
          roleId: b2RoleRes.body.role.roleId,
          status: 'active',
          scope: { type: 'branches', branchIds: [branch2Id] },
          invitedByUid: 'syn-tenant-a-owner',
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        const branch2StaffToken = await signIn('dual@synthetic.example');

        const cust2Res = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-cust-2')
          .send({
            branchId,
            fullName: 'Karan Mehta',
            phone: '+91 98480 99887',
          })
          .expect(201);
        const cust2Id = cust2Res.body.customer.customerId as string;

        const invARes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-inv-a')
          .send({
            customerId: cust2Id,
            lineItems: [
              { description: 'Cycle A', quantity: 1, unitPriceMinor: 100000 },
            ],
          })
          .expect(201);
        const invAId = invARes.body.invoice.invoiceId as string;

        const invBRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-inv-b')
          .send({
            customerId: cust2Id,
            lineItems: [
              { description: 'Cycle B', quantity: 1, unitPriceMinor: 100000 },
            ],
          })
          .expect(201);
        const invBId = invBRes.body.invoice.invoiceId as string;

        const invCRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-inv-c')
          .send({
            customerId: cust2Id,
            lineItems: [
              { description: 'Cycle C', quantity: 1, unitPriceMinor: 20000 },
            ],
          })
          .expect(201);
        const invCId = invCRes.body.invoice.invoiceId as string;

        const manualExtPay = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-pay-manual-ext')
          .send({
            customerId: cust2Id,
            amountMinor: 10000,
            method: 'bank_transfer',
            providerScope: 'desk-slip',
            externalTransactionId: 'SLIP-REV-01',
            gatewayConfirmed: false,
            allocations: [{ invoiceId: invAId, amountMinor: 10000 }],
          })
          .expect(201);
        const manualExtPayId = manualExtPay.body.payment.paymentId as string;

        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/billing/payments/${manualExtPayId}/reverse`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-rev-manual-ext')
          .send({ reason: 'Clerical wrong customer entry' })
          .expect(200);

        const reusedExt = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-pay-reuse-rev-ext')
          .send({
            customerId: cust2Id,
            amountMinor: 10000,
            method: 'bank_transfer',
            providerScope: 'desk-slip',
            externalTransactionId: 'SLIP-REV-01',
            gatewayConfirmed: false,
            allocations: [{ invoiceId: invAId, amountMinor: 10000 }],
          })
          .expect(409);
        assert.equal(reusedExt.body.error.code, 'DUPLICATE_EXTERNAL_REFERENCE');

        const overPayRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-pay-over-consume')
          .send({
            customerId: cust2Id,
            amountMinor: 120000,
            method: 'cash',
            gatewayConfirmed: false,
            allocations: [{ invoiceId: invAId, amountMinor: 100000 }],
          })
          .expect(201);
        const payAId = overPayRes.body.payment.paymentId as string;

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/credits/apply')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-apply-c')
          .send({
            customerId: cust2Id,
            invoiceId: invCId,
            amountMinor: 20000,
          })
          .expect(200);

        const revAfterConsume = await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/billing/payments/${payAId}/reverse`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-rev-after-consume')
          .send({ reason: 'Must fail because overpayment credit was consumed' })
          .expect(409);
        assert.equal(
          revAfterConsume.body.error.code,
          'CREDIT_ALREADY_CONSUMED'
        );

        const payBRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-pay-b')
          .send({
            customerId: cust2Id,
            amountMinor: 100000,
            method: 'upi',
            providerScope: 'razorpay',
            externalTransactionId: 'RZP-B-001',
            gatewayConfirmed: true,
            allocations: [{ invoiceId: invBId, amountMinor: 100000 }],
          })
          .expect(201);
        const payBId = payBRes.body.payment.paymentId as string;

        const cnARes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/credit-notes')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-cn-a')
          .send({
            invoiceId: invAId,
            amountMinor: 60000,
            reason: 'Partial credit on Cycle A',
          })
          .expect(201);
        const cnAId = cnARes.body.creditNote.creditNoteId as string;

        const wrongPaymentRefund = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-ref-wrong-pay')
          .send({
            paymentId: payBId,
            creditNoteId: cnAId,
            amountMinor: 20000,
            method: 'upi',
            reason: 'Payment B did not pay Invoice A',
          })
          .expect(409);
        assert.equal(
          wrongPaymentRefund.body.error.code,
          'REFUND_SOURCE_MISMATCH'
        );

        const directWrongRefund = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-ref-direct-b-denied')
          .send({
            paymentId: payBId,
            amountMinor: 10000,
            method: 'upi',
            reason: 'Payment B has no unallocated overpayment credit',
          })
          .expect(409);
        assert.equal(
          directWrongRefund.body.error.code,
          'INSUFFICIENT_REFUNDABLE_CREDIT'
        );

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-ref-part-1')
          .send({
            paymentId: payAId,
            creditNoteId: cnAId,
            amountMinor: 20000,
            method: 'cash',
            providerScope: 'cash-desk',
            externalRefundRef: 'CASH-RF-001',
            reason: 'Partial refund tranche 1',
          })
          .expect(201);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-ref-part-2')
          .send({
            paymentId: payAId,
            creditNoteId: cnAId,
            amountMinor: 25000,
            method: 'cash',
            reason: 'Partial refund tranche 2',
          })
          .expect(201);

        const part3 = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-ref-part-3')
          .send({
            paymentId: payAId,
            creditNoteId: cnAId,
            amountMinor: 15000,
            method: 'cash',
            reason: 'Partial refund tranche 3 hitting exact 60000 limit',
          })
          .expect(201);
        assert.equal(part3.body.paymentRefundedMinor, 60000);
        assert.equal(part3.body.remainingCreditMinor, 0);

        const overLimit = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-ref-over-limit')
          .send({
            paymentId: payAId,
            creditNoteId: cnAId,
            amountMinor: 1,
            method: 'cash',
            reason: 'Exceeds credit note limit by 1 minor unit',
          })
          .expect(409);
        assert.equal(overLimit.body.error.code, 'OVER_REFUND');

        const idemDocs = await adminDb.collection('idempotencyKeys').get();
        await Promise.all(
          idemDocs.docs.map((doc) =>
            doc.ref.update({
              expiresAt: Timestamp.fromMillis(Date.now() - 1000),
            })
          )
        );
        const dupRefAfterExpiry = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-ref-part-1')
          .send({
            paymentId: payAId,
            creditNoteId: cnAId,
            amountMinor: 20000,
            method: 'cash',
            providerScope: 'cash-desk',
            externalRefundRef: 'CASH-RF-001',
            reason: 'Replay after idempotency expiry',
          })
          .expect(409);
        assert.equal(
          dupRefAfterExpiry.body.error.code,
          'DUPLICATE_EXTERNAL_REFERENCE'
        );

        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/billing/invoices/${invAId}`)
          .set('Authorization', `Bearer ${ownerBToken}`)
          .expect(403);
        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/billing/reconciliation`)
          .set('Authorization', `Bearer ${ownerBToken}`)
          .expect(403);
        await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/billing/invoices/${invAId}`)
          .set('Authorization', `Bearer ${branch2StaffToken}`)
          .expect(403);
        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${branch2StaffToken}`)
          .set('Idempotency-Key', 'p6d3-cross-branch-refund-denied')
          .send({
            paymentId: payBId,
            amountMinor: 1000,
            method: 'upi',
            reason: 'Cross-branch denied',
          })
          .expect(403);
        await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/reconciliation?branchId=${branchId}`
          )
          .set('Authorization', `Bearer ${branch2StaffToken}`)
          .expect(403);

        const reconFinal = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/reconciliation')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(reconFinal.body.reconciliation.healthy, true);
        assert.equal(reconFinal.body.reconciliation.summary.issueCount, 0);
      }
    );

    await t.test(
      'credit provenance after consumption: previously consumed overpayment and credit-note credits cannot become refundable again after later credit replenishment',
      async () => {
        const provCustRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-cust')
          .send({
            branchId,
            fullName: 'Vikram Deshmukh',
            phone: '+91 98200 77889',
          })
          .expect(201);
        const provCustId = provCustRes.body.customer.customerId as string;

        const pay1Res = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-pay1')
          .send({
            customerId: provCustId,
            amountMinor: 40000,
            method: 'cash',
            allocations: [],
          })
          .expect(201);
        const pay1Id = pay1Res.body.payment.paymentId as string;
        assert.equal(pay1Res.body.payment.unallocatedCreditMinor, 40000);

        const invConsume1Res = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-inv1')
          .send({
            customerId: provCustId,
            lineItems: [
              {
                description: 'Consumed against Payment 1 credit',
                quantity: 1,
                unitPriceMinor: 40000,
                taxMode: 'exclusive',
              },
            ],
          })
          .expect(201);
        const invConsume1Id = invConsume1Res.body.invoice.invoiceId as string;

        const apply1Res = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/credits/apply')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-apply1')
          .send({
            customerId: provCustId,
            invoiceId: invConsume1Id,
            amountMinor: 40000,
          })
          .expect(200);
        assert.equal(apply1Res.body.remainingCreditMinor, 0);

        const pay2Res = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-pay2')
          .send({
            customerId: provCustId,
            amountMinor: 40000,
            method: 'upi',
            allocations: [],
          })
          .expect(201);
        const pay2Id = pay2Res.body.payment.paymentId as string;
        assert.equal(pay2Res.body.payment.unallocatedCreditMinor, 40000);

        const stalePay1Refund = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-stale-pay1-refund')
          .send({
            paymentId: pay1Id,
            amountMinor: 40000,
            method: 'cash',
            reason:
              'Attempt to refund previously consumed Payment 1 credit using Payment 2 balance',
          })
          .expect(409);
        assert.equal(
          stalePay1Refund.body.error.code,
          'INSUFFICIENT_REFUNDABLE_CREDIT'
        );

        const stalePay1Reversal = await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/billing/payments/${pay1Id}/reverse`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-stale-pay1-reverse')
          .send({
            reason:
              'Attempt to reverse Payment 1 after its credit was consumed and replenished by Payment 2',
          })
          .expect(409);
        assert.equal(
          stalePay1Reversal.body.error.code,
          'CREDIT_ALREADY_CONSUMED'
        );

        const validPay2Refund = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-valid-pay2-refund')
          .send({
            paymentId: pay2Id,
            amountMinor: 40000,
            method: 'upi',
            reason: 'Refund unconsumed overpayment from Payment 2',
          })
          .expect(201);
        assert.equal(validPay2Refund.body.remainingCreditMinor, 0);

        const invCnSourceRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-inv-cn-src')
          .send({
            customerId: provCustId,
            lineItems: [
              {
                description: 'Invoice for credit note provenance test',
                quantity: 1,
                unitPriceMinor: 30000,
                taxMode: 'exclusive',
              },
            ],
          })
          .expect(201);
        const invCnSourceId = invCnSourceRes.body.invoice.invoiceId as string;

        const payCnSourceRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-pay-cn-src')
          .send({
            customerId: provCustId,
            amountMinor: 30000,
            method: 'card',
            allocations: [{ invoiceId: invCnSourceId, amountMinor: 30000 }],
          })
          .expect(201);
        const payCnSourceId = payCnSourceRes.body.payment.paymentId as string;

        const cnSourceRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/credit-notes')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-cn-src')
          .send({
            invoiceId: invCnSourceId,
            amountMinor: 30000,
            reason: 'Credit note whose credit will be consumed',
          })
          .expect(201);
        const cnSourceId = cnSourceRes.body.creditNote.creditNoteId as string;
        assert.equal(cnSourceRes.body.creditNote.creditCreatedMinor, 30000);

        const invConsumeCnRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-inv-consume-cn')
          .send({
            customerId: provCustId,
            lineItems: [
              {
                description: 'Invoice consuming credit note credit',
                quantity: 1,
                unitPriceMinor: 30000,
                taxMode: 'exclusive',
              },
            ],
          })
          .expect(201);
        const invConsumeCnId = invConsumeCnRes.body.invoice.invoiceId as string;

        const applyCnRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/credits/apply')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-apply-cn')
          .send({
            customerId: provCustId,
            invoiceId: invConsumeCnId,
            amountMinor: 30000,
          })
          .expect(200);
        assert.equal(applyCnRes.body.remainingCreditMinor, 0);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-pay3-replenish')
          .send({
            customerId: provCustId,
            amountMinor: 30000,
            method: 'cash',
            allocations: [],
          })
          .expect(201);

        const staleCnRefund = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d3-prov-stale-cn-refund')
          .send({
            paymentId: payCnSourceId,
            creditNoteId: cnSourceId,
            amountMinor: 30000,
            method: 'card',
            reason:
              'Attempt to refund consumed credit note using unrelated Payment 3 balance',
          })
          .expect(409);
        assert.equal(
          staleCnRefund.body.error.code,
          'INSUFFICIENT_REFUNDABLE_CREDIT'
        );

        const reconProv = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/reconciliation?customerId=${provCustId}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(reconProv.body.reconciliation.healthy, true);
        assert.equal(reconProv.body.reconciliation.summary.issueCount, 0);
      }
    );
  } finally {
    await app.close();
    await deleteApp(helperApp);
  }
});
