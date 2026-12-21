import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import {
  addCalendarDays,
  aggregateFinancialReport,
  computeInvoiceRecognitionEndDate,
  resolveReportDateRange,
  type ReportCreditNoteInput,
  type ReportHistoricalReceiptInput,
  type ReportInvoiceInput,
  type ReportOpenInvoiceInput,
  type ReportPaymentInput,
  type ReportRefundInput,
} from '../src/business/billing/billing-reporting-policy';
import type {
  InvoiceLineItemSnapshot,
  InvoiceRecord,
  PaymentMethod,
} from '../src/business/billing/billing.types';
import { todayInTimeZone } from '../src/business/branches/branch-policy';
import { buildCustomerSearchIndexFields } from '../src/business/customers/customer-policy';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
import { resolveMembershipEffectiveState } from '../src/products/gym/gym-membership-policy';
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

test('Phase 8D database optimizations preserve exact financial, aggregation, search, and RBAC parity', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'phase8d-parity-helper';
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

  const tenantId = `ten-parity-${randomUUID().slice(0, 8)}`;
  const ownerUid = `owner-${randomUUID().slice(0, 8)}`;
  const managerUid = `mgr-${randomUUID().slice(0, 8)}`;
  const ownerEmail = `${ownerUid}@parity.test`;
  const managerEmail = `${managerUid}@parity.test`;
  const brInId = `${tenantId}-br-in`;
  const brUsId = `${tenantId}-br-us`;
  const now = Timestamp.now();

  await adminAuth.createUser({
    uid: ownerUid,
    email: ownerEmail,
    emailVerified: true,
    password: SYNTHETIC_PASSWORD,
    displayName: 'Parity Owner',
  });
  await adminAuth.createUser({
    uid: managerUid,
    email: managerEmail,
    emailVerified: true,
    password: SYNTHETIC_PASSWORD,
    displayName: 'Parity Branch Manager',
  });

  const batch = adminDb.batch();
  batch.set(adminDb.doc(`tenants/${tenantId}`), {
    tenantId,
    slug: tenantId,
    name: 'Parity Gym',
    status: 'active',
    defaultCurrency: 'INR',
    defaultTimezone: 'Asia/Kolkata',
    activeOwnerCount: 1,
    createdAt: now,
    updatedAt: now,
  });
  batch.set(adminDb.doc(`tenants/${tenantId}/subscriptions/current`), {
    subscriptionId: 'current',
    tenantId,
    planCode: 'growth',
    status: 'active',
    enabledProducts: ['gym'],
    effectiveFrom: now,
    effectiveUntil: null,
    updatedByUid: ownerUid,
    updatedAt: now,
  });
  const sharedReadPermissions = [
    'tenant:customers:read',
    'gym:memberships:read',
    'tenant:invoices:read',
    'tenant:payments:read',
    'tenant:reports:read',
    'tenant:branches:read',
  ];
  batch.set(adminDb.doc(`tenants/${tenantId}/roles/owner`), {
    roleId: 'owner',
    tenantId,
    name: 'Owner',
    permissions: [
      ...sharedReadPermissions,
      'tenant:customers:write',
      'gym:memberships:write',
    ],
    status: 'active',
    isSystem: true,
    catalogVersion: 1,
    createdAt: now,
    updatedAt: now,
  });
  batch.set(adminDb.doc(`tenants/${tenantId}/roles/branch_manager`), {
    roleId: 'branch_manager',
    tenantId,
    name: 'Branch Manager',
    permissions: sharedReadPermissions,
    status: 'active',
    isSystem: false,
    catalogVersion: 1,
    createdAt: now,
    updatedAt: now,
  });
  batch.set(adminDb.doc(`tenants/${tenantId}/memberships/${ownerUid}`), {
    uid: ownerUid,
    tenantId,
    roleId: 'owner',
    scope: { type: 'tenant' },
    status: 'active',
    createdAt: now,
    updatedAt: now,
  });
  batch.set(adminDb.doc(`tenants/${tenantId}/memberships/${managerUid}`), {
    uid: managerUid,
    tenantId,
    roleId: 'branch_manager',
    scope: { type: 'branches', branchIds: [brInId] },
    status: 'active',
    createdAt: now,
    updatedAt: now,
  });
  batch.set(adminDb.doc(`users/${ownerUid}`), {
    uid: ownerUid,
    email: ownerEmail,
    displayName: 'Parity Owner',
    status: 'active',
    createdAt: now,
    updatedAt: now,
  });
  batch.set(adminDb.doc(`users/${managerUid}`), {
    uid: managerUid,
    email: managerEmail,
    displayName: 'Parity Branch Manager',
    status: 'active',
    createdAt: now,
    updatedAt: now,
  });
  batch.set(adminDb.doc(`users/${ownerUid}/tenantMemberships/${tenantId}`), {
    tenantId,
    staff: { status: 'active', roleId: 'owner' },
    customer: null,
    updatedAt: now,
  });
  batch.set(adminDb.doc(`users/${managerUid}/tenantMemberships/${tenantId}`), {
    tenantId,
    staff: { status: 'active', roleId: 'branch_manager' },
    customer: null,
    updatedAt: now,
  });
  batch.set(adminDb.doc(`tenants/${tenantId}/branches/${brInId}`), {
    branchId: brInId,
    tenantId,
    name: 'Mumbai Branch',
    code: 'MUM',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    locale: 'en-IN',
    status: 'active',
    createdAt: now,
    updatedAt: now,
  });
  batch.set(adminDb.doc(`tenants/${tenantId}/branches/${brUsId}`), {
    branchId: brUsId,
    tenantId,
    name: 'New York Branch',
    code: 'NYC',
    timezone: 'America/New_York',
    currency: 'USD',
    locale: 'en-US',
    status: 'active',
    createdAt: now,
    updatedAt: now,
  });
  await batch.commit();

  const todayIn = todayInTimeZone('Asia/Kolkata');
  const todayUs = todayInTimeZone('America/New_York');

  const seededCustomers = [
    {
      customerId: 'cust-1',
      branchId: brInId,
      fullName: 'Aarav Deshmukh',
      phone: '+919820044556',
      email: 'aarav@mumbai-fit.in',
      status: 'active',
      linkedUid: 'portal-uid-1',
      indexed: true,
    },
    {
      customerId: 'cust-2',
      branchId: brInId,
      fullName: 'Meera Kulkarni',
      phone: '+919820044557',
      email: 'meera@example.com',
      status: 'archived',
      linkedUid: null,
      indexed: true,
    },
    {
      customerId: 'cust-3',
      branchId: brInId,
      fullName: 'Rohan Sharma',
      phone: '+919820044558',
      email: null,
      status: 'active',
      linkedUid: null,
      indexed: true,
    },
    {
      customerId: 'cust-4',
      branchId: brUsId,
      fullName: 'Elena Vasquez',
      phone: '+14155550199',
      email: 'elena@ny-fit.us',
      status: 'active',
      linkedUid: 'portal-uid-4',
      indexed: true,
    },
    {
      customerId: 'cust-5',
      branchId: brUsId,
      fullName: 'Marcus Vance',
      phone: '+14155550198',
      email: 'marcus@ny-fit.us',
      status: 'archived',
      linkedUid: 'portal-uid-5',
      indexed: true,
    },
  ];

  const dataBatch = adminDb.batch();
  seededCustomers.forEach((c, idx) => {
    const ts = Timestamp.fromMillis(now.toMillis() - idx * 5_000);
    dataBatch.set(
      adminDb.doc(`tenants/${tenantId}/customers/${c.customerId}`),
      {
        customerId: c.customerId,
        tenantId,
        branchId: c.branchId,
        fullName: c.fullName,
        phone: c.phone,
        email: c.email,
        ...(c.indexed
          ? buildCustomerSearchIndexFields({
              fullName: c.fullName,
              phone: c.phone,
              email: c.email,
            })
          : {}),
        photoAssetPath: null,
        photoCrop: null,
        dateJoined: todayIn,
        status: c.status,
        linkedUid: c.linkedUid,
        linkedAt: c.linkedUid ? ts : null,
        createdByUid: ownerUid,
        updatedByUid: ownerUid,
        createdAt: ts,
        updatedAt: ts,
      }
    );
  });

  const seededMemberships = [
    {
      id: 'mem-in-active-7d',
      branchId: brInId,
      tz: 'Asia/Kolkata',
      customerId: 'cust-1',
      status: 'active',
      customerArchived: false,
      startDate: addCalendarDays(todayIn, -20),
      endDate: addCalendarDays(todayIn, 5),
    },
    {
      id: 'mem-in-active-30d',
      branchId: brInId,
      tz: 'Asia/Kolkata',
      customerId: 'cust-3',
      status: 'active',
      customerArchived: false,
      startDate: addCalendarDays(todayIn, -10),
      endDate: addCalendarDays(todayIn, 20),
    },
    {
      id: 'mem-in-scheduled',
      branchId: brInId,
      tz: 'Asia/Kolkata',
      customerId: 'cust-1',
      status: 'active',
      customerArchived: false,
      startDate: addCalendarDays(todayIn, 10),
      endDate: addCalendarDays(todayIn, 40),
    },
    {
      id: 'mem-in-expired',
      branchId: brInId,
      tz: 'Asia/Kolkata',
      customerId: 'cust-3',
      status: 'active',
      customerArchived: false,
      startDate: addCalendarDays(todayIn, -60),
      endDate: addCalendarDays(todayIn, -2),
    },
    {
      id: 'mem-in-archived',
      branchId: brInId,
      tz: 'Asia/Kolkata',
      customerId: 'cust-2',
      status: 'active',
      customerArchived: true,
      startDate: addCalendarDays(todayIn, -15),
      endDate: addCalendarDays(todayIn, 15),
    },
    {
      id: 'mem-in-canceled',
      branchId: brInId,
      tz: 'Asia/Kolkata',
      customerId: 'cust-1',
      status: 'canceled',
      customerArchived: false,
      startDate: addCalendarDays(todayIn, -30),
      endDate: addCalendarDays(todayIn, 30),
    },
    {
      id: 'mem-us-active-far',
      branchId: brUsId,
      tz: 'America/New_York',
      customerId: 'cust-4',
      status: 'active',
      customerArchived: false,
      startDate: addCalendarDays(todayUs, -5),
      endDate: addCalendarDays(todayUs, 90),
    },
    {
      id: 'mem-us-archived-scheduled',
      branchId: brUsId,
      tz: 'America/New_York',
      customerId: 'cust-5',
      status: 'active',
      customerArchived: true,
      startDate: addCalendarDays(todayUs, 15),
      endDate: addCalendarDays(todayUs, 45),
    },
  ];

  seededMemberships.forEach((m, idx) => {
    const ts = Timestamp.fromMillis(now.toMillis() - idx * 5_000);
    dataBatch.set(adminDb.doc(`tenants/${tenantId}/gymMemberships/${m.id}`), {
      membershipId: m.id,
      tenantId,
      branchId: m.branchId,
      branchTimeZone: m.tz,
      customerId: m.customerId,
      planId: 'plan-1',
      planSnapshot: {
        planId: 'plan-1',
        name: 'Standard',
        category: 'Gym',
        durationMonths: 3,
        priceMinor: 300000,
        currency: m.branchId === brInId ? 'INR' : 'USD',
        features: [],
        capturedAt: ts.toDate().toISOString(),
      },
      startDate: m.startDate,
      endDate: m.endDate,
      status: m.status,
      customerArchived: m.customerArchived,
      source: 'operational',
      createdByUid: ownerUid,
      updatedByUid: ownerUid,
      createdAt: ts,
      updatedAt: ts,
    });
  });

  const seededInvoices = [
    {
      id: 'inv-in-annual',
      branchId: brInId,
      customerId: 'cust-1',
      currency: 'INR',
      effectiveDate: addCalendarDays(todayIn, -120),
      periodStart: addCalendarDays(todayIn, -120),
      periodEnd: addCalendarDays(todayIn, 245),
      subtotalMinor: 365000,
      taxMinor: 65700,
      totalMinor: 430700,
      allocatedMinor: 300000,
      creditedMinor: 0,
      balanceDueMinor: 130700,
      status: 'partially_paid',
      includeRecEnd: true,
    },
    {
      id: 'inv-in-current-paid',
      branchId: brInId,
      customerId: 'cust-3',
      currency: 'INR',
      effectiveDate: todayIn,
      periodStart: todayIn,
      periodEnd: addCalendarDays(todayIn, 30),
      subtotalMinor: 100000,
      taxMinor: 18000,
      totalMinor: 118000,
      allocatedMinor: 118000,
      creditedMinor: 0,
      balanceDueMinor: 0,
      status: 'paid',
      includeRecEnd: true,
    },
    {
      id: 'inv-in-void',
      branchId: brInId,
      customerId: 'cust-3',
      currency: 'INR',
      effectiveDate: todayIn,
      periodStart: todayIn,
      periodEnd: addCalendarDays(todayIn, 30),
      subtotalMinor: 50000,
      taxMinor: 9000,
      totalMinor: 59000,
      allocatedMinor: 0,
      creditedMinor: 0,
      balanceDueMinor: 0,
      status: 'void',
      includeRecEnd: true,
    },
    {
      id: 'inv-in-old-expired',
      branchId: brInId,
      customerId: 'cust-2',
      currency: 'INR',
      effectiveDate: addCalendarDays(todayIn, -200),
      periodStart: addCalendarDays(todayIn, -200),
      periodEnd: addCalendarDays(todayIn, -170),
      subtotalMinor: 80000,
      taxMinor: 0,
      totalMinor: 80000,
      allocatedMinor: 80000,
      creditedMinor: 0,
      balanceDueMinor: 0,
      status: 'paid',
      includeRecEnd: true,
    },
    {
      id: 'inv-in-eur-unexpected',
      branchId: brInId,
      customerId: 'cust-1',
      currency: 'EUR',
      effectiveDate: todayIn,
      periodStart: todayIn,
      periodEnd: addCalendarDays(todayIn, 30),
      subtotalMinor: 10000,
      taxMinor: 0,
      totalMinor: 10000,
      allocatedMinor: 0,
      creditedMinor: 0,
      balanceDueMinor: 10000,
      status: 'issued',
      includeRecEnd: true,
    },
    {
      id: 'inv-us-open',
      branchId: brUsId,
      customerId: 'cust-4',
      currency: 'USD',
      effectiveDate: todayIn,
      periodStart: todayIn,
      periodEnd: addCalendarDays(todayIn, 90),
      subtotalMinor: 25000,
      taxMinor: 2000,
      totalMinor: 27000,
      allocatedMinor: 0,
      creditedMinor: 0,
      balanceDueMinor: 27000,
      status: 'issued',
      includeRecEnd: true,
    },
  ];

  seededInvoices.forEach((inv, idx) => {
    const ts = Timestamp.fromMillis(now.toMillis() - idx * 5_000);
    const sourceRef: InvoiceRecord['sourceRef'] = {
      productKey: 'gym',
      resourceType: 'membership_cycle',
      resourceId: `cyc-${inv.id}`,
      periodStart: inv.periodStart,
      periodEnd: inv.periodEnd,
    };
    const lineItems: InvoiceLineItemSnapshot[] = [
      {
        lineId: `li-${inv.id}`,
        description: 'Membership',
        quantity: 1,
        unitPriceMinor: inv.subtotalMinor,
        grossMinor: inv.subtotalMinor,
        discountMinor: 0,
        discountReason: null,
        taxMode: 'exclusive',
        taxableMinor: inv.subtotalMinor,
        taxMinor: inv.taxMinor,
        totalMinor: inv.totalMinor,
        taxComponents: [],
        sourceRef,
      },
    ];
    const recEnd = computeInvoiceRecognitionEndDate({
      effectiveDate: inv.effectiveDate,
      sourceRef,
      lineItems,
    });

    dataBatch.set(adminDb.doc(`tenants/${tenantId}/invoices/${inv.id}`), {
      invoiceId: inv.id,
      invoiceNumber: `INV-${idx + 1}`,
      tenantId,
      branchId: inv.branchId,
      branchTimeZone:
        inv.branchId === brInId ? 'Asia/Kolkata' : 'America/New_York',
      customerId: inv.customerId,
      accountKey: `${inv.customerId}:${inv.currency}`,
      currency: inv.currency,
      effectiveDate: inv.effectiveDate,
      dueDate: inv.effectiveDate,
      ...(inv.includeRecEnd
        ? { recognitionEndDate: recEnd, hasRecognitionEndDate: true }
        : {}),
      subtotalMinor: inv.subtotalMinor,
      discountTotalMinor: 0,
      taxableTotalMinor: inv.subtotalMinor,
      taxTotalMinor: inv.taxMinor,
      totalMinor: inv.totalMinor,
      lineItems,
      sourceRef,
      issuedByUid: ownerUid,
      issuedAt: ts,
    });

    dataBatch.set(
      adminDb.doc(`tenants/${tenantId}/invoiceProjections/${inv.id}`),
      {
        invoiceId: inv.id,
        tenantId,
        branchId: inv.branchId,
        customerId: inv.customerId,
        accountKey: `${inv.customerId}:${inv.currency}`,
        currency: inv.currency,
        effectiveDate: inv.effectiveDate,
        issuedAt: ts,
        status: inv.status,
        allocatedMinor: inv.allocatedMinor,
        creditedMinor: inv.creditedMinor,
        balanceDueMinor: inv.balanceDueMinor,
        version: 1,
        voidedAt: inv.status === 'void' ? ts : null,
        voidedByUid: inv.status === 'void' ? ownerUid : null,
        voidReason: inv.status === 'void' ? 'Duplicate' : null,
        updatedAt: ts,
      }
    );
  });

  const seededPayments = [
    {
      id: 'pay-in-posted',
      branchId: brInId,
      customerId: 'cust-3',
      currency: 'INR',
      effectiveDate: todayIn,
      method: 'upi',
      amountMinor: 118000,
      status: 'posted',
    },
    {
      id: 'pay-in-reversed',
      branchId: brInId,
      customerId: 'cust-1',
      currency: 'INR',
      effectiveDate: todayIn,
      method: 'card',
      amountMinor: 50000,
      status: 'reversed',
    },
    {
      id: 'pay-us-posted',
      branchId: brUsId,
      customerId: 'cust-4',
      currency: 'USD',
      effectiveDate: todayIn,
      method: 'card',
      amountMinor: 10000,
      status: 'posted',
    },
  ];
  seededPayments.forEach((p, idx) => {
    const ts = Timestamp.fromMillis(now.toMillis() - idx * 5_000);
    dataBatch.set(adminDb.doc(`tenants/${tenantId}/payments/${p.id}`), {
      paymentId: p.id,
      tenantId,
      branchId: p.branchId,
      customerId: p.customerId,
      accountKey: `${p.customerId}:${p.currency}`,
      currency: p.currency,
      amountMinor: p.amountMinor,
      method: p.method,
      effectiveDate: p.effectiveDate,
      postedAt: ts,
    });
    dataBatch.set(
      adminDb.doc(`tenants/${tenantId}/paymentProjections/${p.id}`),
      {
        paymentId: p.id,
        tenantId,
        branchId: p.branchId,
        customerId: p.customerId,
        accountKey: `${p.customerId}:${p.currency}`,
        currency: p.currency,
        postedAt: ts,
        status: p.status,
        allocatedMinor: p.status === 'posted' ? p.amountMinor : 0,
        refundedMinor: 0,
        unallocatedCreditMinor: 0,
        remainingCreditMinor: 0,
        version: 1,
        updatedAt: ts,
      }
    );
  });

  dataBatch.set(adminDb.doc(`tenants/${tenantId}/creditNotes/cn-in-1`), {
    creditNoteId: 'cn-in-1',
    originalInvoiceId: 'inv-in-annual',
    tenantId,
    branchId: brInId,
    customerId: 'cust-1',
    currency: 'INR',
    effectiveDate: todayIn,
    netMinor: 20000,
    totalMinor: 23600,
    issuedAt: now,
  });
  dataBatch.set(adminDb.doc(`tenants/${tenantId}/refunds/ref-in-1`), {
    refundId: 'ref-in-1',
    paymentId: 'pay-in-posted',
    tenantId,
    branchId: brInId,
    customerId: 'cust-3',
    currency: 'INR',
    effectiveDate: todayIn,
    amountMinor: 15000,
    postedAt: now,
  });
  dataBatch.set(
    adminDb.doc(`tenants/${tenantId}/historicalReceipts/hist-in-1`),
    {
      receiptId: 'hist-in-1',
      tenantId,
      branchId: brInId,
      customerId: 'cust-1',
      currency: 'INR',
      effectiveDate: todayIn,
      method: 'cash',
      amountPaidMinor: 75000,
      createdAt: now,
    }
  );
  await dataBatch.commit();

  const ownerToken = await signIn(ownerEmail);
  const managerToken = await signIn(managerEmail);
  const server = app.getHttpServer();

  async function computeGroundTruthCustomerSummary(branchFilter?: string) {
    const snap = await adminDb
      .collection(`tenants/${tenantId}/customers`)
      .get();
    let totalCount = 0;
    let activeCount = 0;
    let archivedCount = 0;
    let linkedCount = 0;
    for (const doc of snap.docs) {
      const data = doc.data();
      if (branchFilter && data.branchId !== branchFilter) {
        continue;
      }
      totalCount += 1;
      if (data.status === 'archived') {
        archivedCount += 1;
      } else {
        activeCount += 1;
      }
      if (typeof data.linkedUid === 'string' && data.linkedUid.length > 0) {
        linkedCount += 1;
      }
    }
    return { totalCount, activeCount, archivedCount, linkedCount };
  }

  for (const scenario of [
    { token: ownerToken, query: '', branchFilter: undefined },
    { token: ownerToken, query: `?branchId=${brInId}`, branchFilter: brInId },
    { token: managerToken, query: '', branchFilter: brInId },
  ]) {
    const res = await request(server)
      .get(`/v1/tenants/${tenantId}/customers/summary${scenario.query}`)
      .set('Authorization', `Bearer ${scenario.token}`);
    assert.equal(res.status, 200);
    const expected = await computeGroundTruthCustomerSummary(
      scenario.branchFilter
    );
    assert.deepEqual(res.body.summary, expected);
  }

  const forbiddenCustSummary = await request(server)
    .get(`/v1/tenants/${tenantId}/customers/summary?branchId=${brUsId}`)
    .set('Authorization', `Bearer ${managerToken}`);
  assert.equal(forbiddenCustSummary.status, 403);

  async function computeGroundTruthMembershipSummary(branchFilter?: string) {
    const snap = await adminDb
      .collection(`tenants/${tenantId}/gymMemberships`)
      .get();
    const summary = {
      totalCount: 0,
      activeCount: 0,
      scheduledCount: 0,
      expiredCount: 0,
      canceledCount: 0,
      archivedCount: 0,
      expiringIn7DaysCount: 0,
      expiringIn30DaysCount: 0,
    };
    for (const doc of snap.docs) {
      const data = doc.data();
      if (branchFilter && data.branchId !== branchFilter) {
        continue;
      }
      const tz = String(data.branchTimeZone ?? 'UTC');
      const today = todayInTimeZone(tz);
      const { effectiveStatus } = resolveMembershipEffectiveState({
        status: data.status === 'canceled' ? 'canceled' : 'active',
        customerArchived: Boolean(data.customerArchived),
        startDate: String(data.startDate ?? ''),
        endDate: String(data.endDate ?? ''),
        branchTimeZone: tz,
      });
      summary.totalCount += 1;
      if (effectiveStatus === 'active') {
        summary.activeCount += 1;
        const endDate = String(data.endDate ?? '');
        if (endDate <= addCalendarDays(today, 7)) {
          summary.expiringIn7DaysCount += 1;
        }
        if (endDate <= addCalendarDays(today, 30)) {
          summary.expiringIn30DaysCount += 1;
        }
      } else if (effectiveStatus === 'scheduled') {
        summary.scheduledCount += 1;
      } else if (effectiveStatus === 'expired') {
        summary.expiredCount += 1;
      } else if (effectiveStatus === 'canceled') {
        summary.canceledCount += 1;
      } else if (effectiveStatus === 'archived') {
        summary.archivedCount += 1;
      }
    }
    return summary;
  }

  for (const scenario of [
    { token: ownerToken, query: '', branchFilter: undefined },
    { token: ownerToken, query: `?branchId=${brInId}`, branchFilter: brInId },
    { token: ownerToken, query: `?branchId=${brUsId}`, branchFilter: brUsId },
    { token: managerToken, query: '', branchFilter: brInId },
  ]) {
    const res = await request(server)
      .get(`/v1/tenants/${tenantId}/gym/memberships/summary${scenario.query}`)
      .set('Authorization', `Bearer ${scenario.token}`);
    assert.equal(res.status, 200);
    const expected = await computeGroundTruthMembershipSummary(
      scenario.branchFilter
    );
    assert.deepEqual(res.body.summary, expected);
  }

  async function computeGroundTruthInvoiceSummary(branchFilter?: string) {
    const snap = await adminDb
      .collection(`tenants/${tenantId}/invoiceProjections`)
      .get();
    let totalCount = 0;
    let openCount = 0;
    let paidCount = 0;
    let voidCount = 0;
    const receivablesMap = new Map<string, number>();
    for (const doc of snap.docs) {
      const data = doc.data();
      if (branchFilter && data.branchId !== branchFilter) {
        continue;
      }
      totalCount += 1;
      const status = String(data.status ?? 'issued');
      const bal = Number(data.balanceDueMinor ?? 0);
      if (status === 'void') {
        voidCount += 1;
      } else if (status === 'paid') {
        paidCount += 1;
      } else {
        openCount += 1;
      }
      if (bal > 0) {
        const cur = String(data.currency ?? 'USD').toUpperCase();
        receivablesMap.set(cur, (receivablesMap.get(cur) ?? 0) + bal);
      }
    }
    return {
      totalInvoiceCount: totalCount,
      openInvoiceCount: openCount,
      paidInvoiceCount: paidCount,
      voidInvoiceCount: voidCount,
      openReceivablesByCurrency: Array.from(receivablesMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([currency, amountMinor]) => ({ currency, amountMinor })),
    };
  }

  for (const scenario of [
    { token: ownerToken, query: '', branchFilter: undefined },
    { token: ownerToken, query: `?branchId=${brInId}`, branchFilter: brInId },
    { token: managerToken, query: '', branchFilter: brInId },
  ]) {
    const res = await request(server)
      .get(`/v1/tenants/${tenantId}/billing/invoices/summary${scenario.query}`)
      .set('Authorization', `Bearer ${scenario.token}`);
    assert.equal(res.status, 200);
    const expected = await computeGroundTruthInvoiceSummary(
      scenario.branchFilter
    );
    assert.deepEqual(res.body.summary, expected);
  }

  async function computeGroundTruthFinancialReport(params: {
    branchFilter?: string;
    includeHistorical: boolean;
  }) {
    const [
      invSnap,
      invProjSnap,
      paySnap,
      payProjSnap,
      refSnap,
      cnSnap,
      histSnap,
    ] = await Promise.all([
      adminDb.collection(`tenants/${tenantId}/invoices`).get(),
      adminDb.collection(`tenants/${tenantId}/invoiceProjections`).get(),
      adminDb.collection(`tenants/${tenantId}/payments`).get(),
      adminDb.collection(`tenants/${tenantId}/paymentProjections`).get(),
      adminDb.collection(`tenants/${tenantId}/refunds`).get(),
      adminDb.collection(`tenants/${tenantId}/creditNotes`).get(),
      adminDb.collection(`tenants/${tenantId}/historicalReceipts`).get(),
    ]);

    const window = resolveReportDateRange({
      period: 'monthly',
      timeZone: 'Asia/Kolkata',
    });
    const invProjById = new Map(
      invProjSnap.docs.map((d) => [d.id, d.data() as Record<string, unknown>])
    );
    const payProjById = new Map(
      payProjSnap.docs.map((d) => [d.id, d.data() as Record<string, unknown>])
    );
    const branches = [
      {
        branchId: brInId,
        name: 'Mumbai Branch',
        code: 'MUM',
        currency: 'INR',
        timezone: 'Asia/Kolkata',
      },
      {
        branchId: brUsId,
        name: 'New York Branch',
        code: 'NYC',
        currency: 'USD',
        timezone: 'America/New_York',
      },
    ].filter((b) => !params.branchFilter || b.branchId === params.branchFilter);

    const creditedNet = new Map<string, number>();
    const creditNotes: ReportCreditNoteInput[] = [];
    for (const d of cnSnap.docs) {
      const data = d.data();
      if (params.branchFilter && data.branchId !== params.branchFilter) {
        continue;
      }
      const origId = String(data.originalInvoiceId ?? '');
      const netMinor = Number(data.netMinor ?? 0);
      if (origId && netMinor > 0) {
        creditedNet.set(origId, (creditedNet.get(origId) ?? 0) + netMinor);
      }
      const eff = String(data.effectiveDate ?? '');
      if (eff >= window.previousFrom && eff <= window.to) {
        creditNotes.push({
          creditNoteId: d.id,
          originalInvoiceId: origId,
          branchId: String(data.branchId ?? ''),
          currency: String(data.currency ?? 'USD'),
          effectiveDate: eff,
          netMinor,
          totalMinor: Number(data.totalMinor ?? 0),
        });
      }
    }

    const invoices: ReportInvoiceInput[] = invSnap.docs
      .filter(
        (d) => !params.branchFilter || d.get('branchId') === params.branchFilter
      )
      .map((d) => {
        const data = d.data();
        const proj = invProjById.get(d.id);
        return {
          invoiceId: d.id,
          branchId: String(data.branchId ?? ''),
          currency: String(data.currency ?? 'USD'),
          effectiveDate: String(data.effectiveDate ?? ''),
          status: typeof proj?.status === 'string' ? proj.status : 'issued',
          subtotalMinor: Number(data.subtotalMinor ?? 0),
          discountTotalMinor: Number(data.discountTotalMinor ?? 0),
          taxableTotalMinor: Number(data.taxableTotalMinor ?? 0),
          taxTotalMinor: Number(data.taxTotalMinor ?? 0),
          totalMinor: Number(data.totalMinor ?? 0),
          creditedNetMinor: creditedNet.get(d.id) ?? 0,
          sourceRef:
            data.sourceRef && typeof data.sourceRef === 'object'
              ? (data.sourceRef as InvoiceRecord['sourceRef'])
              : null,
          lineItems: Array.isArray(data.lineItems)
            ? (data.lineItems as InvoiceLineItemSnapshot[])
            : [],
        };
      });

    const openInvoices: ReportOpenInvoiceInput[] = invProjSnap.docs
      .filter((d) => {
        if (params.branchFilter && d.get('branchId') !== params.branchFilter) {
          return false;
        }
        return Number(d.get('balanceDueMinor') ?? 0) > 0;
      })
      .map((d) => ({
        invoiceId: d.id,
        branchId: String(d.get('branchId') ?? ''),
        currency: String(d.get('currency') ?? 'USD'),
        status: String(d.get('status') ?? 'issued'),
        balanceDueMinor: Number(d.get('balanceDueMinor') ?? 0),
      }));

    const payments: ReportPaymentInput[] = paySnap.docs
      .filter(
        (d) => !params.branchFilter || d.get('branchId') === params.branchFilter
      )
      .map((d) => {
        const data = d.data();
        const proj = payProjById.get(d.id);
        return {
          paymentId: d.id,
          branchId: String(data.branchId ?? ''),
          currency: String(data.currency ?? 'USD'),
          effectiveDate: String(data.effectiveDate ?? ''),
          method: String(data.method ?? 'other') as PaymentMethod,
          amountMinor: Number(data.amountMinor ?? 0),
          status: typeof proj?.status === 'string' ? proj.status : 'posted',
        };
      });

    const refunds: ReportRefundInput[] = refSnap.docs
      .filter(
        (d) => !params.branchFilter || d.get('branchId') === params.branchFilter
      )
      .map((d) => ({
        refundId: d.id,
        branchId: String(d.get('branchId') ?? ''),
        currency: String(d.get('currency') ?? 'USD'),
        effectiveDate: String(d.get('effectiveDate') ?? ''),
        amountMinor: Number(d.get('amountMinor') ?? 0),
      }));

    const historicalReceipts: ReportHistoricalReceiptInput[] =
      params.includeHistorical
        ? histSnap.docs
            .filter(
              (d) =>
                !params.branchFilter ||
                d.get('branchId') === params.branchFilter
            )
            .map((d) => ({
              receiptId: d.id,
              branchId: String(d.get('branchId') ?? ''),
              currency: String(d.get('currency') ?? 'USD'),
              effectiveDate:
                typeof d.get('effectiveDate') === 'string'
                  ? String(d.get('effectiveDate'))
                  : null,
              method: String(d.get('method') ?? 'other') as PaymentMethod,
              amountPaidMinor: Number(d.get('amountPaidMinor') ?? 0),
            }))
        : [];

    return aggregateFinancialReport({
      window,
      branchId: params.branchFilter ?? null,
      includeHistorical: params.includeHistorical,
      branches,
      invoices,
      openInvoices,
      payments,
      refunds,
      creditNotes,
      historicalReceipts,
      generatedAt: new Date().toISOString(),
    });
  }

  for (const scenario of [
    {
      token: ownerToken,
      query: '?period=monthly&includeHistorical=true',
      branchFilter: undefined,
      includeHistorical: true,
    },
    {
      token: ownerToken,
      query: `?period=monthly&branchId=${brInId}&includeHistorical=false`,
      branchFilter: brInId,
      includeHistorical: false,
    },
    {
      token: managerToken,
      query: '?period=monthly&includeHistorical=true',
      branchFilter: brInId,
      includeHistorical: true,
    },
  ]) {
    const res = await request(server)
      .get(`/v1/tenants/${tenantId}/billing/reports/financial${scenario.query}`)
      .set('Authorization', `Bearer ${scenario.token}`);
    assert.equal(res.status, 200);
    const expected = await computeGroundTruthFinancialReport({
      branchFilter: scenario.branchFilter,
      includeHistorical: scenario.includeHistorical,
    });
    const actualReport = res.body.report ?? res.body;
    assert.deepEqual(actualReport.byCurrency, expected.byCurrency);
    assert.deepEqual(actualReport.paymentMethods, expected.paymentMethods);
    assert.deepEqual(actualReport.byBranch, expected.byBranch);
    assert.deepEqual(actualReport.trend, expected.trend);
  }

  const forbiddenReport = await request(server)
    .get(
      `/v1/tenants/${tenantId}/billing/reports/financial?period=monthly&branchId=${brUsId}`
    )
    .set('Authorization', `Bearer ${managerToken}`);
  assert.equal(forbiddenReport.status, 403);

  await adminDb.doc(`tenants/${tenantId}/invoices/inv-legacy-no-rec-end`).set({
    invoiceId: 'inv-legacy-no-rec-end',
    invoiceNumber: 'INV-LEGACY',
    tenantId,
    branchId: brInId,
    branchTimeZone: 'Asia/Kolkata',
    customerId: 'cust-1',
    accountKey: 'cust-1:INR',
    currency: 'INR',
    effectiveDate: todayIn,
    dueDate: todayIn,
    subtotalMinor: 40000,
    discountTotalMinor: 0,
    taxableTotalMinor: 40000,
    taxTotalMinor: 0,
    totalMinor: 40000,
    lineItems: [],
    sourceRef: null,
    issuedByUid: ownerUid,
    issuedAt: now,
  });
  await adminDb
    .doc(`tenants/${tenantId}/invoiceProjections/inv-legacy-no-rec-end`)
    .set({
      invoiceId: 'inv-legacy-no-rec-end',
      tenantId,
      branchId: brInId,
      customerId: 'cust-1',
      accountKey: 'cust-1:INR',
      currency: 'INR',
      effectiveDate: todayIn,
      issuedAt: now,
      status: 'paid',
      allocatedMinor: 40000,
      creditedMinor: 0,
      balanceDueMinor: 0,
      version: 1,
      voidedAt: null,
      voidedByUid: null,
      voidReason: null,
      updatedAt: now,
    });

  const legacyFallbackReport = await request(server)
    .get(
      `/v1/tenants/${tenantId}/billing/reports/financial?period=monthly&includeHistorical=true`
    )
    .set('Authorization', `Bearer ${ownerToken}`);
  assert.equal(legacyFallbackReport.status, 200);
  const expectedWithLegacy = await computeGroundTruthFinancialReport({
    includeHistorical: true,
  });
  const actualLegacyReport =
    legacyFallbackReport.body.report ?? legacyFallbackReport.body;
  assert.deepEqual(
    actualLegacyReport.byCurrency,
    expectedWithLegacy.byCurrency
  );
  assert.deepEqual(actualLegacyReport.byBranch, expectedWithLegacy.byBranch);

  const searchCases: Array<{
    q: string;
    token: string;
    extra?: string;
    expectedIds: string[];
  }> = [
    { q: 'shmuk', token: ownerToken, expectedIds: ['cust-1'] },
    { q: 'mumbai-fit', token: ownerToken, expectedIds: ['cust-1'] },
    { q: '+91 98200-44556', token: ownerToken, expectedIds: ['cust-1'] },
    { q: '4557', token: ownerToken, expectedIds: ['cust-2'] },
    {
      q: '4557',
      token: ownerToken,
      extra: '&status=active',
      expectedIds: [],
    },
    {
      q: '4557',
      token: ownerToken,
      extra: '&status=archived',
      expectedIds: ['cust-2'],
    },
    { q: 'ny-fit', token: managerToken, expectedIds: [] },
    { q: 'aa', token: ownerToken, expectedIds: ['cust-1'] },
  ];

  for (const sc of searchCases) {
    const res = await request(server)
      .get(
        `/v1/tenants/${tenantId}/customers?q=${encodeURIComponent(sc.q)}${sc.extra ?? ''}`
      )
      .set('Authorization', `Bearer ${sc.token}`);
    assert.equal(res.status, 200);
    const ids = (res.body.data as Array<{ customerId: string }>).map(
      (i) => i.customerId
    );
    assert.deepEqual(ids, sc.expectedIds, `Search failed for q=${sc.q}`);
  }

  await adminDb.doc(`tenants/${tenantId}/customers/cust-legacy-unindexed`).set({
    customerId: 'cust-legacy-unindexed',
    tenantId,
    branchId: brInId,
    fullName: 'Vikramaditya Legacy',
    phone: '+919820099999',
    email: 'vikram@legacy.test',
    photoAssetPath: null,
    photoCrop: null,
    dateJoined: todayIn,
    status: 'active',
    linkedUid: null,
    linkedAt: null,
    createdByUid: ownerUid,
    updatedByUid: ownerUid,
    createdAt: now,
    updatedAt: now,
  });

  const legacySearch = await request(server)
    .get(`/v1/tenants/${tenantId}/customers?q=maditya`)
    .set('Authorization', `Bearer ${ownerToken}`);
  assert.equal(legacySearch.status, 200);
  assert.deepEqual(
    (legacySearch.body.data as Array<{ customerId: string }>).map(
      (i) => i.customerId
    ),
    ['cust-legacy-unindexed']
  );

  const seenMembershipIds: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const query: string = cursor
      ? `?limit=3&cursor=${encodeURIComponent(cursor)}`
      : '?limit=3';
    const pageRes: request.Response = await request(server)
      .get(`/v1/tenants/${tenantId}/gym/memberships${query}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(pageRes.status, 200);
    const items = pageRes.body.data as Array<{ membershipId: string }>;
    for (const item of items) {
      seenMembershipIds.push(item.membershipId);
    }
    cursor = pageRes.body.page.nextCursor as string | null;
    if (!cursor) {
      break;
    }
  }
  assert.equal(seenMembershipIds.length, seededMemberships.length);
  assert.equal(new Set(seenMembershipIds).size, seededMemberships.length);
});
