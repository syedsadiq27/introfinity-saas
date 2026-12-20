import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import request from 'supertest';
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

function pdfBinaryParser(
  res: request.Response,
  callback: (err: Error | null, body: Buffer) => void
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
  res.on('error', (err: Error) => callback(err, Buffer.alloc(0)));
}

test('Phase 6F notifications, manual WhatsApp sharing, secure short-lived PDF links, renewal reminders, retries, and authorization', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'phase6f-test-helper';
  const helperApp =
    getApps().find((candidate) => candidate.name === helperAppName) ??
    initializeApp({ projectId: PROJECT_ID }, helperAppName);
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
  const tenantId = 'ten-alpha';

  const enableGym = await request(app.getHttpServer())
    .put(`/v1/platform/tenants/${tenantId}/subscription`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      planCode: 'pro',
      status: 'active',
      enabledProducts: ['gym'],
    });
  assert.equal(enableGym.status, 200);

  const adapter = app.get(LocalNotificationAdapter);

  const brA = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/branches`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', randomUUID())
    .send({
      name: 'Branch A',
      code: 'BRA',
      location: 'Downtown Dubai',
      phone: '+971500001010',
      currency: 'AED',
      timezone: 'Asia/Dubai',
      locale: 'en-AE',
    });
  assert.equal(brA.status, 201);
  const branchAId = brA.body.branch.branchId as string;

  const brB = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/branches`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', randomUUID())
    .send({
      name: 'Branch B',
      code: 'BRB',
      location: 'Chennai Adyar',
      phone: '+919800001010',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      locale: 'en-IN',
    });
  assert.equal(brB.status, 201);
  const branchBId = brB.body.branch.branchId as string;

  const planRes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/gym/plans`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', randomUUID())
    .send({
      branchId: branchAId,
      name: 'Monthly Flex Synthetic',
      durationMonths: 1,
      priceMinor: 20000,
    });
  assert.equal(planRes.status, 201);
  const planId = planRes.body.plan.planId as string;

  const custEligibleRes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/customers`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', randomUUID())
    .send({
      branchId: branchAId,
      fullName: 'Synthetic Member One',
      phone: '+971501112222',
      email: 'syn1@example.com',
    });
  assert.equal(custEligibleRes.status, 201);
  const custEligibleId = custEligibleRes.body.customer.customerId as string;

  const custOptOutRes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/customers`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', randomUUID())
    .send({
      branchId: branchAId,
      fullName: 'Synthetic Opted Out',
      phone: '+971501113333',
      communicationPreferences: { whatsappOptIn: false },
    });
  assert.equal(custOptOutRes.status, 201);
  const custOptOutId = custOptOutRes.body.customer.customerId as string;

  const custRetryRes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/customers`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', randomUUID())
    .send({
      branchId: branchAId,
      fullName: 'Synthetic Retry Member',
      phone: '+971501110000',
    });
  assert.equal(custRetryRes.status, 201);
  const custRetryId = custRetryRes.body.customer.customerId as string;

  const custBranchBRes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/customers`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', randomUUID())
    .send({
      branchId: branchBId,
      fullName: 'Synthetic Branch B Member',
      phone: '+919800002222',
    });
  assert.equal(custBranchBRes.status, 201);
  const custBranchBId = custBranchBRes.body.customer.customerId as string;

  const enrollEligible = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/gym/memberships/enroll-and-bill`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', randomUUID())
    .send({
      customerId: custEligibleId,
      planId,
      discountMinor: 1000,
      discountReason: 'PRIVATE_DISCOUNT_REASON_DO_NOT_SHOW',
      initialPayment: {
        amountMinor: 10000,
        method: 'upi',
        externalTransactionId: 'SYN-REF-6F',
      },
    });
  assert.equal(enrollEligible.status, 201);
  const invoiceId = enrollEligible.body.invoice.invoiceId as string;
  const paymentId = enrollEligible.body.payment.paymentId as string;
  const membershipId = enrollEligible.body.membership.membershipId as string;
  const membershipEndDate = enrollEligible.body.membership.endDate as string;

  const extraPaymentRes = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/billing/payments`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', randomUUID())
    .send({
      customerId: custEligibleId,
      amountMinor: 2000,
      method: 'cash',
      notes: 'PRIVATE_PAYMENT_NOTE_DO_NOT_SHOW',
      allocations: [{ invoiceId, amountMinor: 2000 }],
    });
  assert.equal(extraPaymentRes.status, 201);
  const extraPaymentId = extraPaymentRes.body.payment.paymentId as string;

  const enrollOptOut = await request(app.getHttpServer())
    .post(`/v1/tenants/${tenantId}/gym/memberships/enroll-and-bill`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .set('Idempotency-Key', randomUUID())
    .send({
      customerId: custOptOutId,
      planId,
      initialPayment: {
        amountMinor: 20000,
        method: 'cash',
      },
    });
  assert.equal(enrollOptOut.status, 201);

  await t.test(
    'tenant notification settings & gym reminder settings enforce defaults and keep external provider disabled',
    async () => {
      const getNotif = await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/notifications/settings`)
        .set('Authorization', `Bearer ${ownerToken}`);
      assert.equal(getNotif.status, 200);
      assert.equal(
        getNotif.body.settings.externalProviderStatus,
        'disabled_pending_approval'
      );
      assert.equal(getNotif.body.settings.whatsappManualEnabled, true);
      assert.equal(getNotif.body.settings.whatsappAutomatedEnabled, false);

      const patchNotif = await request(app.getHttpServer())
        .patch(`/v1/tenants/${tenantId}/notifications/settings`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          whatsappAutomatedEnabled: true,
          receiptShareLinkTtlMinutes: 45,
          maxAutomatedRetries: 3,
        });
      assert.equal(patchNotif.status, 200);
      assert.equal(patchNotif.body.settings.whatsappAutomatedEnabled, true);
      assert.equal(patchNotif.body.settings.receiptShareLinkTtlMinutes, 45);
      assert.equal(
        patchNotif.body.settings.externalProviderStatus,
        'disabled_pending_approval'
      );

      const getGymSettings = await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/gym/settings`)
        .set('Authorization', `Bearer ${ownerToken}`);
      assert.equal(getGymSettings.status, 200);
      assert.deepEqual(
        getGymSettings.body.settings.reminders.offsetsDays,
        [-7, -3, 0, 3]
      );

      const patchGymSettings = await request(app.getHttpServer())
        .patch(`/v1/tenants/${tenantId}/gym/settings`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          reminders: {
            enabled: true,
            offsetsDays: [-7, -3, 0, 3],
            automatedDispatchEnabled: true,
          },
        });
      assert.equal(patchGymSettings.status, 200);
      assert.equal(
        patchGymSettings.body.settings.reminders.automatedDispatchEnabled,
        true
      );
    }
  );

  await t.test(
    'manual WhatsApp share distinguishes whatsapp_opened from confirmed delivery and serves revocable customer-safe PDFs with zero internal UUIDs or private notes',
    async () => {
      const previewRes = await request(app.getHttpServer())
        .post(`/v1/tenants/${tenantId}/notifications/preview`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          customerId: custEligibleId,
          templateKey: 'payment_receipt',
          contextKind: 'payment',
          contextId: paymentId,
          includeDocumentShare: true,
          documentKind: 'payment',
          documentId: paymentId,
          publicApiBaseUrl: 'http://localhost:3001',
        });
      assert.equal(previewRes.status, 200);
      assert.equal(previewRes.body.preview.canSend, true);
      assert.ok(previewRes.body.preview.documentShare);
      const sharePath = previewRes.body.preview.documentShare
        .sharePath as string;
      const shareId = previewRes.body.preview.documentShare.shareId as string;
      assert.match(sharePath, /^\/v1\/shared-documents\/[A-Za-z0-9_-]{32,}$/);
      assert.match(
        previewRes.body.preview.renderedMessage,
        /http:\/\/localhost:3001\/v1\/shared-documents\//
      );

      const pdfRes = await request(app.getHttpServer())
        .get(sharePath)
        .buffer(true)
        .parse(pdfBinaryParser);
      assert.equal(pdfRes.status, 200);
      assert.equal(pdfRes.headers['content-type'], 'application/pdf');
      assert.equal(pdfRes.headers['cache-control'], 'private, no-store');
      assert.equal(pdfRes.headers['referrer-policy'], 'no-referrer');
      const pdfBytes = pdfRes.body as Buffer;
      assert.equal(pdfBytes.subarray(0, 5).toString('utf8'), '%PDF-');
      const receiptRaw = pdfBytes.toString('latin1');
      assert.equal(
        receiptRaw.includes('PRIVATE_PAYMENT_NOTE_DO_NOT_SHOW'),
        false
      );
      assert.equal(receiptRaw.includes(paymentId), false);

      const extraReceiptPdf = await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/billing/payments/${extraPaymentId}/pdf`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .buffer(true)
        .parse(pdfBinaryParser);
      assert.equal(extraReceiptPdf.status, 200);
      const extraReceiptRaw = (extraReceiptPdf.body as Buffer).toString(
        'latin1'
      );
      assert.equal(
        extraReceiptRaw.includes('PRIVATE_PAYMENT_NOTE_DO_NOT_SHOW'),
        false
      );
      assert.equal(extraReceiptRaw.includes(extraPaymentId), false);

      const invPdfRes = await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/billing/invoices/${invoiceId}/pdf`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .buffer(true)
        .parse(pdfBinaryParser);
      assert.equal(invPdfRes.status, 200);
      const invRaw = (invPdfRes.body as Buffer).toString('latin1');
      assert.equal(
        invRaw.includes('PRIVATE_DISCOUNT_REASON_DO_NOT_SHOW'),
        false
      );
      assert.equal(invRaw.includes(membershipId), false);
      assert.equal(invRaw.includes(paymentId), false);

      const revokeRes = await request(app.getHttpServer())
        .post(
          `/v1/tenants/${tenantId}/notifications/document-shares/${shareId}/revoke`
        )
        .set('Authorization', `Bearer ${ownerToken}`);
      assert.equal(revokeRes.status, 200);

      const afterRevoke = await request(app.getHttpServer()).get(sharePath);
      assert.equal(afterRevoke.status, 404);

      const manualRes = await request(app.getHttpServer())
        .post(`/v1/tenants/${tenantId}/notifications/manual-whatsapp`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          customerId: custEligibleId,
          templateKey: 'payment_receipt',
          contextKind: 'payment',
          contextId: paymentId,
          documentShareId: shareId,
          messageBody: `${previewRes.body.preview.renderedMessage}\nEdited by staff.`,
        });
      assert.equal(manualRes.status, 201);
      assert.equal(manualRes.body.delivery.status, 'whatsapp_opened');
      assert.equal(manualRes.body.delivery.deliveredAt, null);
      assert.match(
        manualRes.body.whatsappUrl,
        /^https:\/\/wa\.me\/971501112222\?text=/
      );

      const confirmRes = await request(app.getHttpServer())
        .post(
          `/v1/tenants/${tenantId}/notifications/deliveries/${manualRes.body.delivery.deliveryId}/confirm-manual`
        )
        .set('Authorization', `Bearer ${ownerToken}`);
      assert.equal(confirmRes.status, 200);
      assert.equal(confirmRes.body.delivery.status, 'manually_confirmed');
      assert.ok(confirmRes.body.delivery.confirmedAt);
    }
  );

  await t.test(
    'opted-out customer is blocked for manual WhatsApp and suppressed in renewal reminder queue and dispatch',
    async () => {
      const optOutManual = await request(app.getHttpServer())
        .post(`/v1/tenants/${tenantId}/notifications/manual-whatsapp`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          customerId: custOptOutId,
          templateKey: 'membership_renewal_reminder',
          contextKind: 'customer',
          messageBody: 'Reminder message that must be blocked',
        });
      assert.equal(optOutManual.status, 409);
      assert.equal(optOutManual.body.error.code, 'CUSTOMER_OPTED_OUT');

      const queueRes = await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/gym/reminders/queue`)
        .query({ asOfDate: membershipEndDate, includeSuppressed: 'true' })
        .set('Authorization', `Bearer ${ownerToken}`);
      assert.equal(queueRes.status, 200);
      const dueItems = queueRes.body.queue.dueItems as Array<{
        customerId: string;
        eligible: boolean;
        suppressionReason: string | null;
      }>;
      const eligibleDue = dueItems.find((i) => i.customerId === custEligibleId);
      const optOutDue = dueItems.find((i) => i.customerId === custOptOutId);
      assert.ok(eligibleDue);
      assert.equal(eligibleDue.eligible, true);
      assert.ok(optOutDue);
      assert.equal(optOutDue.eligible, false);
      assert.equal(optOutDue.suppressionReason, 'customer_opted_out');

      const firstDispatch = await request(app.getHttpServer())
        .post(`/v1/tenants/${tenantId}/gym/reminders/dispatch`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ asOfDate: membershipEndDate, branchId: branchAId });
      assert.equal(firstDispatch.status, 200);
      assert.equal(firstDispatch.body.summary.deliveredCount, 1);

      const secondDispatch = await request(app.getHttpServer())
        .post(`/v1/tenants/${tenantId}/gym/reminders/dispatch`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ asOfDate: membershipEndDate, branchId: branchAId });
      assert.equal(secondDispatch.status, 200);
      assert.equal(secondDispatch.body.summary.processedCount, 0);
      assert.equal(secondDispatch.body.summary.deliveredCount, 0);
    }
  );

  await t.test(
    'automated local adapter handles transient retry and duplicate prevention',
    async () => {
      const dedupeKey = `synthetic-retry-test:${randomUUID()}`;
      const firstAttempt = await request(app.getHttpServer())
        .post(`/v1/tenants/${tenantId}/notifications/send-automated`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          customerId: custRetryId,
          templateKey: 'membership_enrolled',
          contextKind: 'customer',
          dedupeKey,
          variables: {
            planName: 'Monthly Flex Synthetic',
            startDate: '2026-12-01',
            endDate: '2027-01-01',
          },
        });
      assert.equal(firstAttempt.status, 201);
      assert.equal(firstAttempt.body.deduplicated, false);
      assert.equal(firstAttempt.body.delivery.status, 'retrying');
      assert.equal(firstAttempt.body.delivery.attemptCount, 1);

      const dupAttempt = await request(app.getHttpServer())
        .post(`/v1/tenants/${tenantId}/notifications/send-automated`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          customerId: custRetryId,
          templateKey: 'membership_enrolled',
          contextKind: 'customer',
          dedupeKey,
          variables: {
            planName: 'Monthly Flex Synthetic',
            startDate: '2026-12-01',
            endDate: '2027-01-01',
          },
        });
      assert.equal(dupAttempt.status, 201);
      assert.equal(dupAttempt.body.deduplicated, true);
      assert.equal(
        dupAttempt.body.delivery.deliveryId,
        firstAttempt.body.delivery.deliveryId
      );

      const retryRes = await request(app.getHttpServer())
        .post(
          `/v1/tenants/${tenantId}/notifications/deliveries/${firstAttempt.body.delivery.deliveryId}/retry`
        )
        .set('Authorization', `Bearer ${ownerToken}`);
      assert.equal(retryRes.status, 200);
      assert.equal(retryRes.body.delivery.status, 'delivered');
      assert.equal(retryRes.body.delivery.attemptCount, 2);
      assert.ok(retryRes.body.delivery.deliveredAt);
    }
  );

  await t.test(
    'enforces authentication, permission checks, and branch isolation',
    async () => {
      const unauth = await request(app.getHttpServer()).get(
        `/v1/tenants/${tenantId}/notifications/deliveries`
      );
      assert.equal(unauth.status, 401);

      const roleRes = await request(app.getHttpServer())
        .post(`/v1/tenants/${tenantId}/roles`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          name: 'Branch A Viewer Only',
          permissions: [
            'tenant:notifications:read',
            'gym:memberships:read',
            'tenant:customers:read',
          ],
        });
      assert.equal(roleRes.status, 201);
      const roleId = roleRes.body.role.roleId as string;

      const staffEmail = `branch-a-viewer-6f-${randomUUID().slice(0, 6)}@synthetic.example`;
      await adminAuth.createUser({
        email: staffEmail,
        password: SYNTHETIC_PASSWORD,
        displayName: 'Branch A Viewer',
        emailVerified: true,
      });
      const staffToken = await signIn(staffEmail);

      const inviteRes = await request(app.getHttpServer())
        .post(`/v1/tenants/${tenantId}/invitations`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          recipientEmail: staffEmail,
          roleId,
          scope: { type: 'branches', branchIds: [branchAId] },
        });
      assert.equal(inviteRes.status, 201);

      const staffInvite = adapter
        .getSentInvitations()
        .find(
          (i) => i.tenantId === tenantId && i.recipientEmail === staffEmail
        );
      assert.ok(staffInvite);

      const acceptStaff = await request(app.getHttpServer())
        .post('/v1/invitations/accept')
        .set('Authorization', `Bearer ${staffToken}`)
        .set('Idempotency-Key', randomUUID())
        .send({ token: staffInvite.rawToken });
      assert.equal(acceptStaff.status, 200);

      const deniedSend = await request(app.getHttpServer())
        .post(`/v1/tenants/${tenantId}/notifications/manual-whatsapp`)
        .set('Authorization', `Bearer ${staffToken}`)
        .send({
          customerId: custEligibleId,
          templateKey: 'membership_renewal_reminder',
          contextKind: 'customer',
          messageBody: 'Unauthorized send attempt',
        });
      assert.equal(deniedSend.status, 403);

      const deniedBranchB = await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/gym/reminders/queue`)
        .query({ branchId: branchBId })
        .set('Authorization', `Bearer ${staffToken}`);
      assert.equal(deniedBranchB.status, 403);

      const deniedDeliveriesB = await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/notifications/deliveries`)
        .query({ branchId: branchBId })
        .set('Authorization', `Bearer ${staffToken}`);
      assert.equal(deniedDeliveriesB.status, 403);

      const allowedDeliveriesA = await request(app.getHttpServer())
        .get(`/v1/tenants/${tenantId}/notifications/deliveries`)
        .query({ branchId: branchAId })
        .set('Authorization', `Bearer ${staffToken}`);
      assert.equal(allowedDeliveriesA.status, 200);
      assert.ok(
        (
          allowedDeliveriesA.body.data as Array<{
            customerId: string;
            branchId: string;
          }>
        ).every(
          (d) => d.branchId === branchAId && d.customerId !== custBranchBId
        )
      );
    }
  );
});
