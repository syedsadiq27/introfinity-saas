import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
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

type ReadMetrics = {
  docGets: number;
  queryGets: number;
  queryDocsReturned: number;
  batchGetCalls: number;
  batchDocsRead: number;
  transactions: number;
};

function createReadCounter() {
  const metrics: ReadMetrics = {
    docGets: 0,
    queryGets: 0,
    queryDocsReturned: 0,
    batchGetCalls: 0,
    batchDocsRead: 0,
    transactions: 0,
  };
  return {
    metrics,
    reset() {
      metrics.docGets = 0;
      metrics.queryGets = 0;
      metrics.queryDocsReturned = 0;
      metrics.batchGetCalls = 0;
      metrics.batchDocsRead = 0;
      metrics.transactions = 0;
    },
    totalBillableReads() {
      return (
        metrics.docGets +
        Math.max(metrics.queryGets, metrics.queryDocsReturned) +
        metrics.batchDocsRead
      );
    },
  };
}

function instrumentFirestore(
  db: FirebaseFirestore.Firestore,
  counter: ReturnType<typeof createReadCounter>
): () => void {
  const origDoc = db.doc.bind(db);
  const origCollection = db.collection.bind(db);
  const origGetAll = db.getAll.bind(db);
  const origRunTransaction = db.runTransaction.bind(db);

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
      counter.metrics.docGets += 1;
      return origGet();
    };
    return ref;
  };

  (db as unknown as Record<string, unknown>).collection = (path: string) =>
    wrapQuery(origCollection(path));

  (db as unknown as Record<string, unknown>).getAll = async (
    ...refs: Parameters<typeof origGetAll>
  ) => {
    counter.metrics.batchGetCalls += 1;
    counter.metrics.batchDocsRead += refs.length;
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
    FIREBASE_STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST,
    RATE_LIMIT_ENABLED: 'false',
  });

  const app: INestApplication = await createApp(env);
  await app.init();

  try {
    const server = app.getHttpServer();
    const firebase = app.get(FirebaseService);
    const adminToken = await signInEmulatorUser(SYNTHETIC_USERS[0].email);
    const ownerToken = await signInEmulatorUser(SYNTHETIC_USERS[1].email);

    await request(server)
      .put('/v1/platform/tenants/ten-alpha/subscription')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        planCode: 'growth',
        status: 'active',
        enabledProducts: ['gym'],
      });

    const createBranch = async (name: string, code: string) => {
      const res = await request(server)
        .post('/v1/tenants/ten-alpha/branches')
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          name,
          code,
          location: 'Mumbai',
          timezone: 'Asia/Kolkata',
          currency: 'INR',
          locale: 'en-IN',
        });
      return res.body.branch.branchId as string;
    };

    const branch1 = await createBranch('Bench Branch 1', `b1-${Date.now()}`);
    const branch2 = await createBranch('Bench Branch 2', `b2-${Date.now()}`);

    const createPlan = async (branchId: string, name: string) => {
      const res = await request(server)
        .post('/v1/tenants/ten-alpha/gym/plans')
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          branchId,
          name,
          durationMonths: 3,
          priceMinor: 450000,
        });
      return res.body.plan.planId as string;
    };

    const plan1 = await createPlan(branch1, 'Quarterly Pro B1');
    const plan2 = await createPlan(branch2, 'Quarterly Pro B2');

    const customersPerBranch = 20;
    let sampleCustomerId = '';
    for (const [bIdx, bInfo] of [
      { branchId: branch1, planId: plan1 },
      { branchId: branch2, planId: plan2 },
    ].entries()) {
      for (let i = 0; i < customersPerBranch; i++) {
        const cRes = await request(server)
          .post('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', randomUUID())
          .send({
            branchId: bInfo.branchId,
            fullName: `Bench Member ${bIdx}-${i}`,
            phone: `+9198000${bIdx}${String(i).padStart(4, '0')}`,
          });
        const customerId = cRes.body.customer.customerId as string;
        if (!sampleCustomerId) {
          sampleCustomerId = customerId;
        }
        await request(server)
          .post('/v1/tenants/ten-alpha/gym/memberships/enroll-and-bill')
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', randomUUID())
          .send({
            customerId,
            planId: bInfo.planId,
            initialPayment: {
              amountMinor: i % 3 === 0 ? 200000 : 450000,
              method: 'upi',
            },
          });
      }
    }

    await request(server)
      .post('/v1/tenants/ten-alpha/website/publish')
      .set('Authorization', `Bearer ${ownerToken}`);

    const counter = createReadCounter();
    const restore = instrumentFirestore(firebase.firestore, counter);

    const measure = async (label: string, fn: () => Promise<void>) => {
      counter.reset();
      const t0 = Date.now();
      await fn();
      const durationMs = Date.now() - t0;
      return {
        label,
        durationMs,
        billableReads: counter.totalBillableReads(),
        ...counter.metrics,
      };
    };

    const meResult = await measure('GET /v1/me (direct get)', async () => {
      await request(server)
        .get('/v1/me')
        .set('Authorization', `Bearer ${ownerToken}`);
    });

    const oldDashboardResult = await measure(
      'Dashboard BEFORE (with auto reconciliation + daily + monthly)',
      async () => {
        await Promise.all([
          request(server)
            .get('/v1/tenants/ten-alpha/customers/summary')
            .set('Authorization', `Bearer ${ownerToken}`),
          request(server)
            .get('/v1/tenants/ten-alpha/gym/memberships/summary')
            .set('Authorization', `Bearer ${ownerToken}`),
          request(server)
            .get('/v1/tenants/ten-alpha/billing/invoices/summary')
            .set('Authorization', `Bearer ${ownerToken}`),
          request(server)
            .get('/v1/tenants/ten-alpha/customers?status=active&limit=6')
            .set('Authorization', `Bearer ${ownerToken}`),
          request(server)
            .get('/v1/tenants/ten-alpha/billing/invoices?limit=6')
            .set('Authorization', `Bearer ${ownerToken}`),
          request(server)
            .get('/v1/tenants/ten-alpha/billing/reconciliation')
            .set('Authorization', `Bearer ${ownerToken}`),
          request(server)
            .get(
              '/v1/tenants/ten-alpha/billing/reports/financial?period=daily&includeHistorical=true'
            )
            .set('Authorization', `Bearer ${ownerToken}`),
          request(server)
            .get(
              '/v1/tenants/ten-alpha/billing/reports/financial?period=monthly&includeHistorical=true'
            )
            .set('Authorization', `Bearer ${ownerToken}`),
        ]);
      }
    );

    const newDashboardResult = await measure(
      'Dashboard AFTER (on-demand reconciliation + single monthly report)',
      async () => {
        await Promise.all([
          request(server)
            .get('/v1/tenants/ten-alpha/customers/summary')
            .set('Authorization', `Bearer ${ownerToken}`),
          request(server)
            .get('/v1/tenants/ten-alpha/gym/memberships/summary')
            .set('Authorization', `Bearer ${ownerToken}`),
          request(server)
            .get('/v1/tenants/ten-alpha/billing/invoices/summary')
            .set('Authorization', `Bearer ${ownerToken}`),
          request(server)
            .get('/v1/tenants/ten-alpha/customers?status=active&limit=6')
            .set('Authorization', `Bearer ${ownerToken}`),
          request(server)
            .get('/v1/tenants/ten-alpha/billing/invoices?limit=6')
            .set('Authorization', `Bearer ${ownerToken}`),
          request(server)
            .get(
              '/v1/tenants/ten-alpha/billing/reports/financial?period=monthly&includeHistorical=true'
            )
            .set('Authorization', `Bearer ${ownerToken}`),
        ]);
      }
    );

    const fullReconResult = await measure(
      'Reconciliation (tenant-wide, 2 branches / 40 customers)',
      async () => {
        await request(server)
          .get('/v1/tenants/ten-alpha/billing/reconciliation')
          .set('Authorization', `Bearer ${ownerToken}`);
      }
    );

    const branchReconResult = await measure(
      'Reconciliation AFTER (single-branch Firestore-filtered)',
      async () => {
        await request(server)
          .get(
            `/v1/tenants/ten-alpha/billing/reconciliation?branchId=${branch1}`
          )
          .set('Authorization', `Bearer ${ownerToken}`);
      }
    );

    const customerReconResult = await measure(
      'Reconciliation AFTER (single-customer Firestore-filtered)',
      async () => {
        await request(server)
          .get(
            `/v1/tenants/ten-alpha/billing/reconciliation?customerId=${sampleCustomerId}`
          )
          .set('Authorization', `Bearer ${ownerToken}`);
      }
    );

    const publicSiteCold = await measure(
      'Public Website API (cold snapshot miss)',
      async () => {
        const res = await request(server).get(
          '/v1/public/sites/alpha-athletics'
        );
        if (res.status !== 200) {
          throw new Error(`Expected 200 for public site, got ${res.status}`);
        }
      }
    );

    const publicSiteWarm = await measure(
      'Public Website API (warm 30s snapshot cache hit)',
      async () => {
        const res = await request(server).get(
          '/v1/public/sites/alpha-athletics'
        );
        if (res.status !== 200) {
          throw new Error(`Expected 200 for public site, got ${res.status}`);
        }
      }
    );

    restore();

    const results = {
      dataset: {
        branches: 2,
        customers: customersPerBranch * 2,
        memberships: customersPerBranch * 2,
        invoices: customersPerBranch * 2,
        payments: customersPerBranch * 2,
        timestamp: Timestamp.now().toDate().toISOString(),
      },
      measurements: [
        meResult,
        oldDashboardResult,
        newDashboardResult,
        fullReconResult,
        branchReconResult,
        customerReconResult,
        publicSiteCold,
        publicSiteWarm,
      ],
    };

    process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
  } finally {
    await app.close();
  }
}

runBenchmark().catch((err) => {
  process.stderr.write(`${String(err)}\n`);
  process.exitCode = 1;
});
