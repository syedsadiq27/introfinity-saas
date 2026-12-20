import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import request from 'supertest';
import {
  billingReconciliationResponseSchema,
  listLedgerResponseSchema,
} from '../src/business/billing/billing.schemas';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
import { listTenantAuditResponseSchema } from '../src/foundation/tenants/tenant.schemas';
import {
  gymMembershipBilledResponseSchema,
  gymMembershipCorrectionImpactResponseSchema,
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

test('Phase 6D.4 coupled gym membership billing, activation gates, non-auto-canceling corrections, and financial reconciliation', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'phase6d4-test-helper';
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
    const adminToken = await signIn('admin@synthetic.example');
    const ownerAToken = await signIn('owner-a@synthetic.example');
    const staffAToken = await signIn('dual@synthetic.example');

    await request(app.getHttpServer())
      .put('/v1/platform/tenants/ten-alpha/subscription')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        planCode: 'pro',
        status: 'active',
        enabledProducts: ['gym'],
      })
      .expect(200);

    const branchRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/branches')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6d4-br-pune')
      .send({
        name: 'Pune Koregaon Park',
        code: 'pnq',
        location: 'Lane 7',
        timezone: 'Asia/Kolkata',
        currency: 'INR',
      })
      .expect(201);
    const branchId = branchRes.body.branch.branchId as string;

    const planRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/gym/plans')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', 'p6d4-plan-1')
      .send({
        branchId,
        name: 'Quarterly Strength',
        durationMonths: 3,
        priceMinor: 100000,
      })
      .expect(201);
    const planId = planRes.body.plan.planId as string;

    const createCust = async (key: string, fullName: string, phone: string) => {
      const res = await request(app.getHttpServer())
        .post('/v1/tenants/ten-alpha/customers')
        .set('Authorization', `Bearer ${ownerAToken}`)
        .set('Idempotency-Key', key)
        .send({ branchId, fullName, phone })
        .expect(201);
      return res.body.customer.customerId as string;
    };

    const custPartial = await createCust(
      'p6d4-c1',
      'Rohan Deshmukh',
      '+91 98220 11111'
    );
    const custUnpaid = await createCust(
      'p6d4-c2',
      'Sneha Kulkarni',
      '+91 98220 22222'
    );
    const custComp = await createCust(
      'p6d4-c3',
      'Vikram Joshi',
      '+91 98220 33333'
    );

    const roleRes = await request(app.getHttpServer())
      .post('/v1/tenants/ten-alpha/roles')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({
        name: 'Front Desk Basic Billing',
        permissions: [
          'gym:memberships:read',
          'gym:memberships:write',
          'tenant:invoices:read',
          'tenant:invoices:write',
          'tenant:payments:record',
        ],
      })
      .expect(201);
    const basicRoleId = roleRes.body.role.roleId as string;

    await adminDb.doc('tenants/ten-alpha/memberships/syn-dual-user').set({
      uid: 'syn-dual-user',
      tenantId: 'ten-alpha',
      roleId: basicRoleId,
      status: 'active',
      scope: { type: 'tenant' },
      invitedByUid: 'syn-tenant-a-owner',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await t.test(
      'enforces partial-payment activation, unpaid/complimentary permission gates, cycle lock, non-auto-cancel corrections, and reconciliation',
      async () => {
        const partialRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships/enroll-and-bill')
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'p6d4-enroll-partial')
          .send({
            customerId: custPartial,
            planId,
            taxMode: 'exclusive',
            taxComponents: [
              { code: 'CGST', name: 'Central GST', rateBps: 900 },
              { code: 'SGST', name: 'State GST', rateBps: 900 },
            ],
            initialPayment: {
              amountMinor: 50000,
              method: 'upi',
              providerScope: 'razorpay',
              externalTransactionId: 'RZP-PARTIAL-01',
              gatewayConfirmed: true,
            },
          })
          .expect(201);
        gymMembershipBilledResponseSchema.parse(partialRes.body);
        assert.equal(partialRes.body.activationBasis, 'partial_payment');
        assert.equal(partialRes.body.membership.status, 'active');
        assert.equal(partialRes.body.invoice.totalMinor, 118000);
        assert.equal(partialRes.body.invoice.status, 'partially_paid');
        assert.equal(partialRes.body.invoice.balanceDueMinor, 68000);
        assert.equal(partialRes.body.payment.amountMinor, 50000);

        const membershipId = partialRes.body.membership.membershipId as string;
        const firstInvoiceId = partialRes.body.invoice.invoiceId as string;
        const firstPaymentId = partialRes.body.payment.paymentId as string;
        const initialEndDate = partialRes.body.membership.endDate as string;

        const dupCycleBill = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d4-dup-cycle-bill')
          .send({
            customerId: custPartial,
            sourceRef: {
              productKey: 'gym',
              resourceType: 'membership_cycle',
              resourceId: `${membershipId}_cycle_0`,
            },
            lineItems: [
              {
                description: 'Duplicate cycle bill',
                quantity: 1,
                unitPriceMinor: 100000,
              },
            ],
          })
          .expect(409);
        assert.equal(dupCycleBill.body.error.code, 'DUPLICATE_BILLING_SOURCE');

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships')
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'p6d4-bypass-standalone-enroll')
          .send({
            customerId: custUnpaid,
            planId,
            reason: 'Attempted standalone unpaid bypass',
          })
          .expect(403);

        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/gym/memberships/${membershipId}/renew`)
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'p6d4-bypass-standalone-renew')
          .send({
            planId,
            reason: 'Attempted standalone renewal bypass',
          })
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships/enroll-and-bill')
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'p6d4-unpaid-denied')
          .send({
            customerId: custUnpaid,
            planId,
            unpaidActivationReason: 'Staff lacks activate_unpaid permission',
          })
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships/enroll-and-bill')
          .set('Authorization', `Bearer ${staffAToken}`)
          .set('Idempotency-Key', 'p6d4-comp-denied')
          .send({
            customerId: custComp,
            planId,
            complimentary: true,
            complimentaryReason: 'Staff lacks grant_complimentary permission',
          })
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships/enroll-and-bill')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d4-unpaid-missing-reason')
          .send({
            customerId: custUnpaid,
            planId,
          })
          .expect(400);

        const unpaidOk = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships/enroll-and-bill')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d4-unpaid-ok')
          .send({
            customerId: custUnpaid,
            planId,
            unpaidActivationReason: 'Corporate invoice net-15 approved by GM',
          })
          .expect(201);
        assert.equal(unpaidOk.body.activationBasis, 'zero_payment_authorized');
        assert.equal(unpaidOk.body.payment, null);
        assert.equal(unpaidOk.body.invoice.balanceDueMinor, 100000);

        const compOk = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships/enroll-and-bill')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d4-comp-ok')
          .send({
            customerId: custComp,
            planId,
            complimentary: true,
            complimentaryReason: 'Guest athlete VIP complimentary pass',
          })
          .expect(201);
        assert.equal(compOk.body.activationBasis, 'complimentary_authorized');
        assert.equal(compOk.body.invoice.totalMinor, 0);
        assert.equal(compOk.body.invoice.status, 'paid');

        const renewRes = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/memberships/${membershipId}/renew-and-bill`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d4-renew-1')
          .send({
            expectedRenewalCount: 0,
            initialPayment: {
              amountMinor: 100000,
              method: 'card',
              gatewayConfirmed: true,
            },
          })
          .expect(200);
        assert.equal(renewRes.body.activationBasis, 'full_payment');
        assert.equal(renewRes.body.membership.renewalCount, 1);
        assert.ok(renewRes.body.membership.endDate > initialEndDate);

        const cnRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/credit-notes')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d4-cn-full')
          .send({
            invoiceId: firstInvoiceId,
            amountMinor: 118000,
            reason: 'Full goodwill credit on first invoice',
          })
          .expect(201);
        const creditNoteId = cnRes.body.creditNote.creditNoteId as string;

        const refundRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/refunds')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d4-refund-full')
          .send({
            paymentId: firstPaymentId,
            creditNoteId,
            amountMinor: 50000,
            method: 'upi',
            providerScope: 'razorpay',
            externalRefundRef: 'RZP-RFND-GYM-01',
            reason: 'Refunded initial deposit',
          })
          .expect(201);
        const refundId = refundRes.body.refund.refundId as string;

        const stillActive = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/gym/memberships/${membershipId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(
          stillActive.body.membership.status,
          'active',
          'Financial corrections must never auto-cancel memberships'
        );

        const keepDecision = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/memberships/${membershipId}/correction-impact`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d4-impact-keep')
          .send({
            decision: 'keep_active',
            reason: 'Member retained on renewed cycle after billing adjustment',
            creditNoteId,
            refundId,
          })
          .expect(200);
        gymMembershipCorrectionImpactResponseSchema.parse(keepDecision.body);
        assert.equal(keepDecision.body.membership.status, 'active');
        assert.equal(
          keepDecision.body.historyEvent.kind,
          'correction_impact_reviewed'
        );

        const cancelDecision = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/memberships/${membershipId}/correction-impact`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p6d4-impact-cancel')
          .send({
            decision: 'cancel_membership',
            reason: 'Explicit manager cancellation following refund',
            refundId,
          })
          .expect(200);
        assert.equal(cancelDecision.body.membership.status, 'canceled');

        const reconHealthy = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/reconciliation')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        billingReconciliationResponseSchema.parse(reconHealthy.body);
        assert.equal(reconHealthy.body.reconciliation.healthy, true);
        assert.equal(reconHealthy.body.reconciliation.summary.issueCount, 0);
        assert.ok(
          reconHealthy.body.reconciliation.summary.ledgerEntriesChecked >= 6
        );

        const ledgerRes = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/ledger?customerId=${custPartial}&limit=50`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        listLedgerResponseSchema.parse(ledgerRes.body);
        assert.ok(ledgerRes.body.data.length >= 6);
        for (const entry of ledgerRes.body.data) {
          assert.ok(entry.actorUid);
          assert.ok(entry.requestId);
          assert.ok(entry.effectiveDate);
          assert.ok(entry.postedAt);
          assert.equal(entry.currency, 'INR');
        }

        const auditRes = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/audit?limit=50')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        listTenantAuditResponseSchema.parse(auditRes.body);
        const gymBillAudit = (
          auditRes.body.data as Array<{
            action: string;
            requestId: string;
            metadata: Record<string, unknown>;
          }>
        ).find(
          (entry) => entry.action === 'gym.membership.enrolled_and_billed'
        );
        assert.ok(gymBillAudit, 'enrolled_and_billed audit entry must exist');
        assert.ok(gymBillAudit.requestId);
        assert.ok(gymBillAudit.metadata.actorRole);
        assert.equal(gymBillAudit.metadata.currency, 'INR');
        assert.ok(gymBillAudit.metadata.effectiveDate);

        const accountKey = `${custPartial}__${branchId}__INR`;
        await adminDb
          .doc(`tenants/ten-alpha/customerBillingAccounts/${accountKey}`)
          .update({ receivableMinor: 999999 });

        const reconTampered = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/reconciliation?customerId=${custPartial}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(reconTampered.body.reconciliation.healthy, false);
        assert.equal(
          reconTampered.body.reconciliation.issues[0].category,
          'account_projection_mismatch'
        );
      }
    );

    await t.test(
      'checkout-preview computes authoritative taxes, discounts, payable & remaining balance with zero writes, and summary/hydrated lists return accurate branch-scoped metrics',
      async () => {
        const previewCustRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p7b-preview-cust')
          .send({
            branchId,
            fullName: 'Vikram Menon',
            phone: '+91 98450 33445',
          })
          .expect(201);
        const previewCustId = previewCustRes.body.customer.customerId as string;

        const previewRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/memberships/checkout-preview')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({
            mode: 'enroll',
            customerId: previewCustId,
            planId,
            discountMinor: 20000,
            taxMode: 'exclusive',
            taxComponents: [
              { code: 'CGST', name: 'CGST', rateBps: 900 },
              { code: 'SGST', name: 'SGST', rateBps: 900 },
            ],
            initialPaymentAmountMinor: 50000,
          })
          .expect(200);

        const p = previewRes.body.preview;
        assert.equal(p.currency, 'INR');
        assert.equal(p.eligibility.allowed, true);
        assert.equal(p.pricing.subtotalMinor, 100000);
        assert.equal(p.pricing.discountMinor, 20000);
        assert.equal(p.pricing.taxableMinor, 80000);
        assert.equal(p.pricing.taxTotalMinor, 14400);
        assert.equal(p.pricing.payableMinor, 94400);
        assert.equal(p.pricing.initialPaymentMinor, 50000);
        assert.equal(p.pricing.remainingBalanceMinor, 44400);
        assert.equal(p.pricing.overpaymentCreditMinor, 0);

        const memsAfterPreview = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/gym/memberships?customerId=${previewCustId}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(memsAfterPreview.body.data.length, 0);

        const hydratedList = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/gym/memberships?customerIds=${custPartial}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.ok(hydratedList.body.data.length >= 1);
        assert.ok(
          typeof hydratedList.body.data[0].customerFullName === 'string' &&
            hydratedList.body.data[0].customerFullName.length > 0
        );

        const memSummary = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/gym/memberships/summary?branchId=${branchId}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.ok(memSummary.body.summary.totalCount >= 1);

        const invSummary = await request(app.getHttpServer())
          .get(
            `/v1/tenants/ten-alpha/billing/invoices/summary?branchId=${branchId}`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.ok(invSummary.body.summary.totalInvoiceCount >= 1);
      }
    );
  } finally {
    await app.close();
    await deleteApp(helperApp);
  }
});
