import 'reflect-metadata';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
import { FirebaseService } from '../src/infrastructure/firebase/firebase.service';
import {
  seedSyntheticEmulator,
  SYNTHETIC_PASSWORD,
  SYNTHETIC_USERS,
} from './seed';

type ReadMetrics = {
  directDocGets: number;
  batchGetCalls: number;
  batchDocsRead: number;
  queryGets: number;
  queryDocsReturned: number;
  transactions: number;
};

type Measurement = {
  label: string;
  status: number;
  durationMs: number;
  billableReads: number;
  directDocGets: number;
  batchDocsRead: number;
  queryGets: number;
  queryDocsReturned: number;
  transactions: number;
};

function createReadCounter() {
  const metrics: ReadMetrics = {
    directDocGets: 0,
    batchGetCalls: 0,
    batchDocsRead: 0,
    queryGets: 0,
    queryDocsReturned: 0,
    transactions: 0,
  };
  return {
    metrics,
    reset() {
      metrics.directDocGets = 0;
      metrics.batchGetCalls = 0;
      metrics.batchDocsRead = 0;
      metrics.queryGets = 0;
      metrics.queryDocsReturned = 0;
      metrics.transactions = 0;
    },
    totalBillableReads() {
      return (
        metrics.directDocGets +
        metrics.batchDocsRead +
        metrics.queryDocsReturned
      );
    },
  };
}

function instrumentFirestoreAccurate(
  db: FirebaseFirestore.Firestore,
  counter: ReturnType<typeof createReadCounter>
): () => void {
  const origDoc = db.doc.bind(db);
  const origCollection = db.collection.bind(db);
  const origGetAll = db.getAll.bind(db);
  const origRunTransaction = db.runTransaction.bind(db);

  let insideDocGetDepth = 0;

  const wrapQuery = <T extends FirebaseFirestore.Query>(query: T): T => {
    const origGet = query.get.bind(query);
    const origWhere = query.where.bind(query);
    const origOrderBy = query.orderBy.bind(query);
    const origLimit = query.limit.bind(query);
    const origStartAfter = query.startAfter.bind(query);

    (query as unknown as Record<string, unknown>).get = async () => {
      const snap = await origGet();
      counter.metrics.queryGets += 1;
      counter.metrics.queryDocsReturned += Math.max(1, snap.size);
      return snap;
    };
    (query as unknown as Record<string, unknown>).where = (
      ...args: Parameters<typeof origWhere>
    ) => wrapQuery(origWhere(...args));
    (query as unknown as Record<string, unknown>).orderBy = (
      ...args: Parameters<typeof origOrderBy>
    ) => wrapQuery(origOrderBy(...args));
    (query as unknown as Record<string, unknown>).limit = (
      ...args: Parameters<typeof origLimit>
    ) => wrapQuery(origLimit(...args));
    (query as unknown as Record<string, unknown>).startAfter = (
      ...args: Parameters<typeof origStartAfter>
    ) => wrapQuery(origStartAfter(...args));
    return query;
  };

  (db as unknown as Record<string, unknown>).doc = (path: string) => {
    const ref = origDoc(path);
    const origGet = ref.get.bind(ref);
    (ref as unknown as Record<string, unknown>).get = async () => {
      counter.metrics.directDocGets += 1;
      insideDocGetDepth += 1;
      try {
        return await origGet();
      } finally {
        insideDocGetDepth -= 1;
      }
    };
    return ref;
  };

  (db as unknown as Record<string, unknown>).collection = (path: string) =>
    wrapQuery(origCollection(path));

  (db as unknown as Record<string, unknown>).getAll = async (
    ...refs: Parameters<typeof origGetAll>
  ) => {
    if (insideDocGetDepth === 0) {
      counter.metrics.batchGetCalls += 1;
      counter.metrics.batchDocsRead += refs.length;
    }
    return origGetAll(...refs);
  };

  (db as unknown as Record<string, unknown>).runTransaction = async <T>(
    fn: (tx: FirebaseFirestore.Transaction) => Promise<T>
  ) => {
    counter.metrics.transactions += 1;
    return origRunTransaction(fn);
  };

  return () => {
    (db as unknown as Record<string, unknown>).doc = origDoc;
    (db as unknown as Record<string, unknown>).collection = origCollection;
    (db as unknown as Record<string, unknown>).getAll = origGetAll;
    (db as unknown as Record<string, unknown>).runTransaction =
      origRunTransaction;
  };
}

function parseSimpleCsv(csvText: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      continue;
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
    }
  }
  const headers = (rows[0] ?? []).map((h) => h.trim());
  return rows.slice(1).map((cells) => {
    const obj: Record<string, string> = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]!] = (cells[i] ?? '').trim();
    }
    return obj;
  });
}

async function commitBatchedWrites(
  db: FirebaseFirestore.Firestore,
  writes: Array<{ path: string; data: Record<string, unknown> }>
): Promise<void> {
  const chunkSize = 400;
  for (let i = 0; i < writes.length; i += chunkSize) {
    const batch = db.batch();
    for (const item of writes.slice(i, i + chunkSize)) {
      batch.set(db.doc(item.path), item.data);
    }
    await batch.commit();
  }
}

async function signInEmulatorUser(email: string): Promise<string> {
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
  const res = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password: SYNTHETIC_PASSWORD,
        returnSecureToken: true,
      }),
    }
  );
  if (!res.ok) {
    throw new Error(`Emulator sign-in failed for ${email}: ${res.status}`);
  }
  const body = (await res.json()) as { idToken: string };
  return body.idToken;
}

const OWNER_PERMISSIONS = [
  'tenant:settings:read',
  'tenant:settings:write',
  'tenant:roles:read',
  'tenant:roles:write',
  'tenant:memberships:read',
  'tenant:memberships:invite',
  'tenant:memberships:write',
  'tenant:subscription:read',
  'tenant:audit:read',
  'tenant:ownership:transfer',
  'tenant:branches:read',
  'tenant:branches:write',
  'tenant:customers:read',
  'tenant:customers:write',
  'tenant:billing:invoices:read',
  'tenant:billing:invoices:write',
  'tenant:billing:payments:read',
  'tenant:billing:payments:write',
  'tenant:billing:corrections:write',
  'tenant:billing:reconciliation:read',
  'tenant:billing:reports:read',
  'tenant:website:read',
  'tenant:website:write',
  'tenant:inquiries:read',
  'tenant:inquiries:write',
  'gym:settings:read',
  'gym:settings:write',
  'gym:plans:read',
  'gym:plans:write',
  'gym:memberships:read',
  'gym:memberships:write',
  'gym:analytics:read',
  'gym:reminders:read',
  'gym:reminders:write',
];

async function bootstrapTenantShell(params: {
  db: FirebaseFirestore.Firestore;
  tenantId: string;
  name: string;
  slug: string;
  ownerUid: string;
}): Promise<void> {
  const now = Timestamp.now();
  await commitBatchedWrites(params.db, [
    {
      path: `tenants/${params.tenantId}`,
      data: {
        tenantId: params.tenantId,
        name: params.name,
        slug: params.slug,
        status: 'active',
        defaultTimezone: 'Asia/Kolkata',
        activeOwnerCount: 1,
        createdByUid: 'syn-platform-admin',
        createdAt: now,
        updatedAt: now,
      },
    },
    {
      path: `tenantSlugs/${params.slug}`,
      data: {
        slug: params.slug,
        tenantId: params.tenantId,
        updatedAt: now,
      },
    },
    {
      path: `tenants/${params.tenantId}/subscriptions/current`,
      data: {
        subscriptionId: 'current',
        tenantId: params.tenantId,
        planCode: 'growth',
        status: 'active',
        enabledProducts: ['gym'],
        effectiveFrom: now,
        effectiveUntil: null,
        updatedByUid: 'syn-platform-admin',
        updatedAt: now,
      },
    },
    {
      path: `tenants/${params.tenantId}/roles/owner`,
      data: {
        roleId: 'owner',
        tenantId: params.tenantId,
        name: 'Owner',
        isSystem: true,
        permissions: OWNER_PERMISSIONS,
        catalogVersion: 1,
        status: 'active',
        createdByUid: 'syn-platform-admin',
        createdAt: now,
        updatedAt: now,
      },
    },
    {
      path: `tenants/${params.tenantId}/memberships/${params.ownerUid}`,
      data: {
        uid: params.ownerUid,
        tenantId: params.tenantId,
        roleId: 'owner',
        status: 'active',
        scope: { type: 'tenant' },
        invitedByUid: 'syn-platform-admin',
        createdAt: now,
        updatedAt: now,
      },
    },
    {
      path: `users/${params.ownerUid}/tenantMemberships/${params.tenantId}`,
      data: {
        tenantId: params.tenantId,
        staff: { status: 'active', roleId: 'owner' },
        customer: null,
        updatedAt: now,
      },
    },
  ]);
}

async function seedMigration614Tenant(
  db: FirebaseFirestore.Firestore,
  ownerUid: string
): Promise<{
  tenantId: string;
  slug: string;
  branchId: string;
  customerId: string;
  counts: Record<string, number>;
}> {
  const tenantId = 'ten-mig-614';
  const slug = 'fit-n-fast-mig';
  await bootstrapTenantShell({
    db,
    tenantId,
    name: 'Fit n Fast (614 Migration Benchmark)',
    slug,
    ownerUid,
  });

  const csvDir = resolve(process.cwd(), '../../.local/clone/canonical-csv');
  const now = Timestamp.now();
  const writes: Array<{ path: string; data: Record<string, unknown> }> = [];

  if (!existsSync(resolve(csvDir, 'customers.csv'))) {
    throw new Error(
      `Sanitized 614-customer migration CSVs not found at ${csvDir}`
    );
  }

  const branchRows = parseSimpleCsv(
    readFileSync(resolve(csvDir, 'branches.csv'), 'utf8')
  );
  const planRows = parseSimpleCsv(
    readFileSync(resolve(csvDir, 'gym_plans.csv'), 'utf8')
  );
  const customerRows = parseSimpleCsv(
    readFileSync(resolve(csvDir, 'customers.csv'), 'utf8')
  );
  const membershipRows = parseSimpleCsv(
    readFileSync(resolve(csvDir, 'gym_memberships.csv'), 'utf8')
  );
  const historicalRows = parseSimpleCsv(
    readFileSync(resolve(csvDir, 'historical_payments.csv'), 'utf8')
  );

  const branchExtToId = new Map<string, string>();
  for (let i = 0; i < branchRows.length; i++) {
    const r = branchRows[i]!;
    const branchId = `mig-br-${i + 1}`;
    const ext = r.externalId || r.code || `br-${i + 1}`;
    branchExtToId.set(ext, branchId);
    if (r.code) {
      branchExtToId.set(r.code, branchId);
    }
    writes.push({
      path: `tenants/${tenantId}/branches/${branchId}`,
      data: {
        branchId,
        tenantId,
        name: r.name || `Branch ${i + 1}`,
        code: r.code || `BR${i + 1}`,
        location: r.location || 'Mumbai',
        timezone: r.timezone || 'Asia/Kolkata',
        currency: r.currency || 'INR',
        locale: r.locale || 'en-IN',
        status: 'active',
        createdByUid: ownerUid,
        updatedByUid: ownerUid,
        createdAt: now,
        updatedAt: now,
      },
    });
  }
  const firstBranchId = [...branchExtToId.values()][0] ?? 'mig-br-1';

  const planExtToId = new Map<string, string>();
  for (let i = 0; i < planRows.length; i++) {
    const r = planRows[i]!;
    const planId = `mig-pl-${i + 1}`;
    const branchId =
      branchExtToId.get(r.branchExternalId || r.branchCode || '') ??
      firstBranchId;
    if (r.externalId) {
      planExtToId.set(r.externalId, planId);
    }
    writes.push({
      path: `tenants/${tenantId}/gymPlans/${planId}`,
      data: {
        planId,
        tenantId,
        branchId,
        name: r.name || `Plan ${i + 1}`,
        durationMonths: Number(r.durationMonths || 3) || 3,
        priceMinor: Math.round(Number(r.priceMajor || 3000) * 100) || 300000,
        currency: r.currency || 'INR',
        status: 'active',
        createdByUid: ownerUid,
        updatedByUid: ownerUid,
        createdAt: now,
        updatedAt: now,
      },
    });
  }
  const firstPlanId = [...planExtToId.values()][0] ?? 'mig-pl-1';

  const custExtToId = new Map<string, string>();
  for (let i = 0; i < customerRows.length; i++) {
    const r = customerRows[i]!;
    const customerId = `mig-cust-${String(i + 1).padStart(4, '0')}`;
    const branchId =
      branchExtToId.get(r.branchExternalId || r.branchCode || '') ??
      firstBranchId;
    if (r.externalId) {
      custExtToId.set(r.externalId, customerId);
    }
    writes.push({
      path: `tenants/${tenantId}/customers/${customerId}`,
      data: {
        customerId,
        tenantId,
        branchId,
        fullName: r.fullName || `Sanitized Member ${i + 1}`,
        phone: r.phone || `+9198100${String(i).padStart(5, '0')}`,
        email: r.email || null,
        photoAssetPath: null,
        photoCrop: null,
        dateJoined: r.dateJoined || '2026-06-01',
        status: r.status === 'archived' ? 'archived' : 'active',
        linkedUid: null,
        linkedAt: null,
        createdByUid: ownerUid,
        updatedByUid: ownerUid,
        createdAt: Timestamp.fromMillis(now.toMillis() - i * 1000),
        updatedAt: now,
      },
    });
  }

  for (let i = 0; i < membershipRows.length; i++) {
    const r = membershipRows[i]!;
    const membershipId = `mig-mem-${String(i + 1).padStart(4, '0')}`;
    const customerId =
      custExtToId.get(r.customerExternalId || '') ?? 'mig-cust-0001';
    const branchId =
      branchExtToId.get(r.branchExternalId || r.branchCode || '') ??
      firstBranchId;
    const planId = planExtToId.get(r.planExternalId || '') ?? firstPlanId;
    writes.push({
      path: `tenants/${tenantId}/gymMemberships/${membershipId}`,
      data: {
        membershipId,
        tenantId,
        branchId,
        branchTimeZone: 'Asia/Kolkata',
        customerId,
        planId,
        planNameSnapshot: r.planName || 'Migrated Plan',
        durationMonthsSnapshot: Number(r.durationMonths || 3) || 3,
        priceMinorSnapshot: 300000,
        currency: 'INR',
        startDate: r.startDate || '2026-10-01',
        endDate: r.endDate || '2027-01-15',
        status: r.status === 'archived' ? 'archived' : 'active',
        source: 'import',
        createdByUid: ownerUid,
        updatedByUid: ownerUid,
        createdAt: Timestamp.fromMillis(now.toMillis() - i * 1000),
        updatedAt: now,
      },
    });
  }

  for (let i = 0; i < historicalRows.length; i++) {
    const r = historicalRows[i]!;
    const receiptId = `mig-hr-${String(i + 1).padStart(4, '0')}`;
    const branchId =
      branchExtToId.get(r.branchExternalId || r.branchCode || '') ??
      firstBranchId;
    const customerId = r.customerExternalId
      ? (custExtToId.get(r.customerExternalId) ?? null)
      : null;
    const amountMinor =
      Math.round(Number(r.amountMajor || 2500) * 100) || 250000;
    const paidMinor =
      Math.round(Number(r.amountPaidMajor || r.amountMajor || 2500) * 100) ||
      amountMinor;
    writes.push({
      path: `tenants/${tenantId}/historicalReceipts/${receiptId}`,
      data: {
        receiptId,
        tenantId,
        branchId,
        customerId,
        currency: r.currency || 'INR',
        amountMinor,
        amountPaidMinor: paidMinor,
        effectiveDate: r.paymentDate || r.effectiveDate || '2026-12-10',
        method: r.paymentMethod || 'upi',
        resolutionStatus: customerId ? 'linked' : 'unresolved_customer',
        createdAt: now,
      },
    });
  }

  await commitBatchedWrites(db, writes);

  return {
    tenantId,
    slug,
    branchId: firstBranchId,
    customerId: 'mig-cust-0001',
    counts: {
      branches: branchRows.length,
      gymPlans: planRows.length,
      customers: customerRows.length,
      gymMemberships: membershipRows.length,
      historicalReceipts: historicalRows.length,
    },
  };
}

async function seedOperational600Tenant(
  db: FirebaseFirestore.Firestore,
  ownerUid: string
): Promise<{
  tenantId: string;
  slug: string;
  branch1: string;
  branch2: string;
  sampleCustomerId: string;
  counts: Record<string, number>;
}> {
  const tenantId = 'ten-op-600';
  const slug = 'ironcore-op-600';
  await bootstrapTenantShell({
    db,
    tenantId,
    name: 'IronCore Athletics (600 Operational Benchmark)',
    slug,
    ownerUid,
  });

  const now = Timestamp.now();
  const writes: Array<{ path: string; data: Record<string, unknown> }> = [];

  const branch1 = 'op-br-1';
  const branch2 = 'op-br-2';
  for (const [bId, bName, bCode] of [
    [branch1, 'Mumbai West', 'MUMW'],
    [branch2, 'Mumbai Central', 'MUMC'],
  ] as const) {
    writes.push({
      path: `tenants/${tenantId}/branches/${bId}`,
      data: {
        branchId: bId,
        tenantId,
        name: bName,
        code: bCode,
        location: 'Mumbai',
        timezone: 'Asia/Kolkata',
        currency: 'INR',
        locale: 'en-IN',
        status: 'active',
        createdByUid: ownerUid,
        updatedByUid: ownerUid,
        createdAt: now,
        updatedAt: now,
      },
    });
  }

  const dates = [
    '2026-12-20',
    '2026-12-15',
    '2026-12-05',
    '2026-11-22',
    '2026-11-10',
    '2026-10-18',
  ];
  const endDates = ['2026-12-25', '2027-01-12', '2027-03-15', '2026-11-30'];

  const totalCustomers = 600;
  let invoiceCount = 0;
  let paymentCount = 0;
  let ledgerCount = 0;

  for (let i = 0; i < totalCustomers; i++) {
    const branchId = i < 300 ? branch1 : branch2;
    const customerId = `op-cust-${String(i + 1).padStart(4, '0')}`;
    const isArchived = i >= 560;
    const ts = Timestamp.fromMillis(now.toMillis() - i * 60_000);
    const effectiveDate = dates[i % dates.length]!;
    const endDate = endDates[i % endDates.length]!;
    const accountKey = `${customerId}:INR`;

    writes.push({
      path: `tenants/${tenantId}/customers/${customerId}`,
      data: {
        customerId,
        tenantId,
        branchId,
        fullName: `Operational Member ${String(i + 1).padStart(4, '0')}`,
        phone: `+9198200${String(i).padStart(5, '0')}`,
        email: i % 2 === 0 ? `member${i + 1}@synthetic.example` : null,
        photoAssetPath: null,
        photoCrop: null,
        dateJoined: effectiveDate,
        status: isArchived ? 'archived' : 'active',
        linkedUid: null,
        linkedAt: null,
        createdByUid: ownerUid,
        updatedByUid: ownerUid,
        createdAt: ts,
        updatedAt: now,
      },
    });

    const membershipId = `op-mem-${String(i + 1).padStart(4, '0')}`;
    writes.push({
      path: `tenants/${tenantId}/gymMemberships/${membershipId}`,
      data: {
        membershipId,
        tenantId,
        branchId,
        branchTimeZone: 'Asia/Kolkata',
        customerId,
        planId: branchId === branch1 ? 'op-pl-1' : 'op-pl-2',
        planNameSnapshot: 'Quarterly Performance',
        durationMonthsSnapshot: 3,
        priceMinorSnapshot: 450000,
        currency: 'INR',
        startDate: effectiveDate,
        endDate,
        status: isArchived ? 'archived' : 'active',
        source: 'operational',
        createdByUid: ownerUid,
        updatedByUid: ownerUid,
        createdAt: ts,
        updatedAt: now,
      },
    });

    const invoiceId = `op-inv-${String(i + 1).padStart(4, '0')}`;
    const totalMinor = 450000;
    const isUnpaid = i % 10 === 0;
    const isPartial = i % 10 === 1;
    const paidMinor = isUnpaid ? 0 : isPartial ? 200000 : totalMinor;
    const balanceDueMinor = totalMinor - paidMinor;
    const invStatus =
      balanceDueMinor === 0
        ? 'paid'
        : paidMinor > 0
          ? 'partially_paid'
          : 'issued';

    writes.push({
      path: `tenants/${tenantId}/invoices/${invoiceId}`,
      data: {
        invoiceId,
        invoiceNumber: `INV-2026-${String(i + 1).padStart(5, '0')}`,
        tenantId,
        branchId,
        branchTimeZone: 'Asia/Kolkata',
        customerId,
        accountKey,
        currency: 'INR',
        effectiveDate,
        dueDate: effectiveDate,
        issuerSnapshot: {
          tenantName: 'IronCore Athletics',
          branchName: branchId === branch1 ? 'Mumbai West' : 'Mumbai Central',
          branchCode: branchId === branch1 ? 'MUMW' : 'MUMC',
          branchLocation: 'Mumbai',
        },
        customerSnapshot: {
          customerId,
          fullName: `Operational Member ${String(i + 1).padStart(4, '0')}`,
        },
        lineItems: [
          {
            lineId: 'li-1',
            description: 'Quarterly Performance Plan',
            quantity: 1,
            unitPriceMinor: totalMinor,
            grossMinor: totalMinor,
            discountMinor: 0,
            discountReason: null,
            taxMode: 'none',
            taxableMinor: totalMinor,
            taxMinor: 0,
            totalMinor,
            taxComponents: [],
            sourceRef: null,
          },
        ],
        subtotalMinor: totalMinor,
        discountTotalMinor: 0,
        taxableTotalMinor: totalMinor,
        taxTotalMinor: 0,
        taxSummary: [],
        totalMinor,
        sourceRef: null,
        issuedByUid: ownerUid,
        issuedAt: ts,
      },
    });
    writes.push({
      path: `tenants/${tenantId}/invoiceProjections/${invoiceId}`,
      data: {
        invoiceId,
        tenantId,
        branchId,
        customerId,
        accountKey,
        currency: 'INR',
        effectiveDate,
        issuedAt: ts,
        status: invStatus,
        allocatedMinor: paidMinor,
        creditedMinor: 0,
        balanceDueMinor,
        version: 1,
        voidedAt: null,
        voidedByUid: null,
        voidReason: null,
        updatedAt: now,
      },
    });
    invoiceCount += 1;

    writes.push({
      path: `tenants/${tenantId}/ledgerEntries/le-inv-${i + 1}`,
      data: {
        entryId: `le-inv-${i + 1}`,
        tenantId,
        branchId,
        customerId,
        accountKey,
        currency: 'INR',
        sequence: 1,
        sourceType: 'invoice_issued',
        sourceId: invoiceId,
        effectiveDate,
        postedAt: ts,
        actorUid: ownerUid,
        requestId: `bench-${i}`,
        description: 'Invoice issued',
        lines: [
          {
            account: 'receivable',
            direction: 'debit',
            amountMinor: totalMinor,
          },
          { account: 'revenue', direction: 'credit', amountMinor: totalMinor },
        ],
      },
    });
    ledgerCount += 1;

    if (paidMinor > 0) {
      const paymentId = `op-pay-${String(i + 1).padStart(4, '0')}`;
      writes.push({
        path: `tenants/${tenantId}/payments/${paymentId}`,
        data: {
          paymentId,
          tenantId,
          branchId,
          branchTimeZone: 'Asia/Kolkata',
          customerId,
          accountKey,
          currency: 'INR',
          amountMinor: paidMinor,
          method: i % 3 === 0 ? 'cash' : 'upi',
          effectiveDate,
          providerScope: 'manual',
          externalTransactionId: null,
          gatewayConfirmed: false,
          notes: null,
          backdated: false,
          backdateReason: null,
          recordedByUid: ownerUid,
          postedAt: ts,
        },
      });
      writes.push({
        path: `tenants/${tenantId}/paymentProjections/${paymentId}`,
        data: {
          paymentId,
          tenantId,
          branchId,
          customerId,
          accountKey,
          currency: 'INR',
          effectiveDate,
          postedAt: ts,
          status: 'posted',
          allocatedMinor: paidMinor,
          unallocatedMinor: 0,
          refundedMinor: 0,
          version: 1,
          updatedAt: now,
        },
      });
      writes.push({
        path: `tenants/${tenantId}/paymentAllocations/alloc-${i + 1}`,
        data: {
          allocationId: `alloc-${i + 1}`,
          tenantId,
          branchId,
          customerId,
          accountKey,
          currency: 'INR',
          paymentId,
          invoiceId,
          amountMinor: paidMinor,
          effectiveDate,
          postedAt: ts,
        },
      });
      writes.push({
        path: `tenants/${tenantId}/ledgerEntries/le-pay-${i + 1}`,
        data: {
          entryId: `le-pay-${i + 1}`,
          tenantId,
          branchId,
          customerId,
          accountKey,
          currency: 'INR',
          sequence: 2,
          sourceType: 'payment_recorded',
          sourceId: paymentId,
          effectiveDate,
          postedAt: ts,
          actorUid: ownerUid,
          requestId: `bench-${i}`,
          description: 'Payment recorded',
          lines: [
            { account: 'cash', direction: 'debit', amountMinor: paidMinor },
            {
              account: 'receivable',
              direction: 'credit',
              amountMinor: paidMinor,
            },
          ],
        },
      });
      paymentCount += 1;
      ledgerCount += 1;
    }

    writes.push({
      path: `tenants/${tenantId}/customerBillingAccounts/${accountKey}`,
      data: {
        accountKey,
        tenantId,
        branchId,
        customerId,
        currency: 'INR',
        receivableBalanceMinor: balanceDueMinor,
        customerCreditBalanceMinor: 0,
        lastSequence: paidMinor > 0 ? 2 : 1,
        updatedAt: now,
      },
    });
  }

  await commitBatchedWrites(db, writes);

  return {
    tenantId,
    slug,
    branch1,
    branch2,
    sampleCustomerId: 'op-cust-0001',
    counts: {
      branches: 2,
      customers: totalCustomers,
      gymMemberships: totalCustomers,
      invoices: invoiceCount,
      payments: paymentCount,
      ledgerEntries: ledgerCount,
    },
  };
}

async function runBenchmark(): Promise<void> {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST =
    process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const env = parseEnv({
    APP_ENV: 'test',
    PORT: '3001',
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'demo-fast-and-fit',
    FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST,
    STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST,
    RATE_LIMIT_ENABLED: 'false',
  });

  const app: INestApplication = await createApp(env);
  await app.init();

  try {
    const server = app.getHttpServer();
    const firebase = app.get(FirebaseService);
    const ownerUid = SYNTHETIC_USERS[1].uid;
    const ownerToken = await signInEmulatorUser(SYNTHETIC_USERS[1].email);

    const mig = await seedMigration614Tenant(firebase.firestore, ownerUid);
    const op = await seedOperational600Tenant(firebase.firestore, ownerUid);

    await request(server)
      .post(`/v1/tenants/${op.tenantId}/website/publish`)
      .set('Authorization', `Bearer ${ownerToken}`);

    const counter = createReadCounter();
    const restore = instrumentFirestoreAccurate(firebase.firestore, counter);

    counter.reset();
    await firebase.firestore.doc(`tenants/${op.tenantId}`).get();
    assert.equal(
      counter.totalBillableReads(),
      1,
      'Single doc.get() must count as exactly 1 billable read (no getAll double-counting)'
    );

    const measureGet = async (
      label: string,
      path: string,
      auth: boolean = true
    ): Promise<Measurement> => {
      counter.reset();
      const t0 = Date.now();
      const req = request(server).get(path);
      if (auth) {
        req.set('Authorization', `Bearer ${ownerToken}`);
      }
      const res = await req;
      const durationMs = Date.now() - t0;
      assert.equal(
        res.status,
        200,
        `Benchmark request failed (${res.status}) for ${label} (${path})`
      );
      return {
        label,
        status: res.status,
        durationMs,
        billableReads: counter.totalBillableReads(),
        directDocGets: counter.metrics.directDocGets,
        batchDocsRead: counter.metrics.batchDocsRead,
        queryGets: counter.metrics.queryGets,
        queryDocsReturned: counter.metrics.queryDocsReturned,
        transactions: counter.metrics.transactions,
      };
    };

    const runTenantSuite = async (
      tenantId: string,
      branchId: string,
      customerId: string
    ) => {
      const dashboardEndpoints = [
        await measureGet(
          'GET /customers/summary',
          `/v1/tenants/${tenantId}/customers/summary`
        ),
        await measureGet(
          'GET /gym/memberships/summary',
          `/v1/tenants/${tenantId}/gym/memberships/summary`
        ),
        await measureGet(
          'GET /billing/invoices/summary',
          `/v1/tenants/${tenantId}/billing/invoices/summary`
        ),
        await measureGet(
          'GET /customers?status=active&limit=6',
          `/v1/tenants/${tenantId}/customers?status=active&limit=6`
        ),
        await measureGet(
          'GET /billing/invoices?limit=6',
          `/v1/tenants/${tenantId}/billing/invoices?limit=6`
        ),
        await measureGet(
          'GET /billing/reports/financial?period=monthly&includeHistorical=true',
          `/v1/tenants/${tenantId}/billing/reports/financial?period=monthly&includeHistorical=true`
        ),
      ];

      const dashboardTotalReads = dashboardEndpoints.reduce(
        (sum, m) => sum + m.billableReads,
        0
      );

      const extraBeforeEndpoints = [
        await measureGet(
          'PRE-8D EXTRA: GET /billing/reconciliation (auto on dashboard)',
          `/v1/tenants/${tenantId}/billing/reconciliation`
        ),
        await measureGet(
          'PRE-8D EXTRA: GET /billing/reports/financial?period=daily',
          `/v1/tenants/${tenantId}/billing/reports/financial?period=daily&includeHistorical=true`
        ),
      ];

      const otherEndpoints = [
        await measureGet(
          'GET /billing/reports/financial?period=monthly&branchId=...',
          `/v1/tenants/${tenantId}/billing/reports/financial?period=monthly&branchId=${branchId}&includeHistorical=true`
        ),
        await measureGet(
          'GET /customers?limit=25 (directory)',
          `/v1/tenants/${tenantId}/customers?limit=25`
        ),
        await measureGet(
          'GET /customers?branchId=...&limit=25 (branch directory)',
          `/v1/tenants/${tenantId}/customers?branchId=${branchId}&limit=25`
        ),
        await measureGet(
          'GET /customers?q=0050&limit=25 (text search scan)',
          `/v1/tenants/${tenantId}/customers?q=0050&limit=25`
        ),
        await measureGet(
          'GET /gym/memberships?limit=25',
          `/v1/tenants/${tenantId}/gym/memberships?limit=25`
        ),
        await measureGet(
          'GET /billing/payments?limit=25',
          `/v1/tenants/${tenantId}/billing/payments?limit=25`
        ),
        await measureGet(
          'GET /billing/reconciliation?branchId=... (branch-scoped)',
          `/v1/tenants/${tenantId}/billing/reconciliation?branchId=${branchId}`
        ),
        await measureGet(
          'GET /billing/reconciliation?customerId=... (customer-scoped)',
          `/v1/tenants/${tenantId}/billing/reconciliation?customerId=${customerId}`
        ),
        await measureGet(
          'GET /gym/analytics/memberships?period=monthly',
          `/v1/tenants/${tenantId}/gym/analytics/memberships?period=monthly`
        ),
      ];

      return {
        dashboardColdTotalReads: dashboardTotalReads,
        dashboardBeforePhase8DReads:
          dashboardTotalReads +
          extraBeforeEndpoints.reduce((sum, m) => sum + m.billableReads, 0),
        dashboardEndpoints,
        extraBeforeEndpoints,
        otherEndpoints,
      };
    };

    const migrationResults = await runTenantSuite(
      mig.tenantId,
      mig.branchId,
      mig.customerId
    );
    const operationalResults = await runTenantSuite(
      op.tenantId,
      op.branch1,
      op.sampleCustomerId
    );

    const publicWebsiteCold = await measureGet(
      'GET /v1/public/sites/:slug (COLD)',
      `/v1/public/sites/${op.slug}`,
      false
    );
    const publicWebsiteWarm = await measureGet(
      'GET /v1/public/sites/:slug (WARM 30s cache)',
      `/v1/public/sites/${op.slug}`,
      false
    );
    assert.equal(publicWebsiteCold.status, 200);
    assert.equal(publicWebsiteCold.billableReads, 1);
    assert.equal(publicWebsiteWarm.status, 200);
    assert.equal(publicWebsiteWarm.billableReads, 0);

    const meDirect = await measureGet('GET /v1/me', '/v1/me', true);

    restore();

    process.stdout.write(
      `${JSON.stringify(
        {
          timestamp: Timestamp.now().toDate().toISOString(),
          instrumentationSelfCheck: 'single_doc_get === 1 billable read',
          meDirect,
          publicWebsite: {
            cold: publicWebsiteCold,
            warm: publicWebsiteWarm,
          },
          migration614Tenant: {
            counts: mig.counts,
            ...migrationResults,
          },
          operational600Tenant: {
            counts: op.counts,
            ...operationalResults,
          },
        },
        null,
        2
      )}\n`
    );
  } finally {
    await app.close();
  }
}

runBenchmark().catch((err) => {
  process.stderr.write(`${String(err)}\n`);
  process.exitCode = 1;
});
