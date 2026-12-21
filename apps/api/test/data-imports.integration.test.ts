import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import { billingReconciliationResponseSchema } from '../src/business/billing/billing.schemas';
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

function parseSimpleCsv(text: string): {
  headers: string[];
  rows: Array<{ sourceLineNumber: number; values: Record<string, string> }>;
} {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };
  const headers = parseLine(lines[0] ?? '');
  const rows = lines.slice(1).map((line, idx) => {
    const cells = parseLine(line);
    const values: Record<string, string> = {};
    headers.forEach((h, cIdx) => {
      values[h] = cells[cIdx] ?? '';
    });
    return { sourceLineNumber: idx + 2, values };
  });
  return { headers, rows };
}

test('Platform-exclusive Data Import & Export enforces authorization, tenant isolation, round-trip compatibility, operational opening-balance settlement, reconciliation, and audit history', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'platform-data-ops-test-helper';
  const helperApp =
    getApps().find((candidate) => candidate.name === helperAppName) ??
    initializeApp({ projectId: PROJECT_ID }, helperAppName);
  const adminDb = getFirestore(helperApp);
  const adminAuth = getAuth(helperApp);

  const importOnlyEmail = 'import-only-op@synthetic.example';
  const exportOnlyEmail = 'export-only-op@synthetic.example';

  const ensureOperator = async (
    uid: string,
    email: string,
    permissions: string[]
  ): Promise<string> => {
    try {
      await adminAuth.deleteUser(uid);
    } catch {
      void 0;
    }
    await adminAuth.createUser({
      uid,
      email,
      password: SYNTHETIC_PASSWORD,
      emailVerified: true,
    });
    await adminDb.doc(`platformAdmins/${uid}`).set({
      uid,
      email,
      status: 'active',
      permissions,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
    return signIn(email);
  };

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
    const ownerToken = await signIn('owner-a@synthetic.example');
    const staffToken = await signIn('dual@synthetic.example');
    const importOnlyToken = await ensureOperator(
      'syn-platform-import-only',
      importOnlyEmail,
      ['platform:data:import']
    );
    const exportOnlyToken = await ensureOperator(
      'syn-platform-export-only',
      exportOnlyEmail,
      ['platform:data:export']
    );

    await request(app.getHttpServer())
      .put('/v1/platform/tenants/ten-alpha/subscription')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        planCode: 'pro',
        status: 'active',
        enabledProducts: ['gym'],
      })
      .expect(200);

    await t.test(
      '1. Server-side authorization: tenant owners/staff are denied everywhere, old tenant import routes are removed (404), and dedicated platform permissions are enforced',
      async () => {
        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/imports/validate')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({})
          .expect(404);

        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/imports')
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(404);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/imports/validate')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({})
          .expect(404);

        await request(app.getHttpServer())
          .get('/v1/platform/tenants/ten-alpha/data/branches')
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/imports/validate')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({})
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/exports')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({})
          .expect(403);

        await request(app.getHttpServer())
          .get('/v1/platform/tenants/ten-alpha/data/activity')
          .set('Authorization', `Bearer ${staffToken}`)
          .expect(403);

        await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/imports/validate')
          .set('Authorization', `Bearer ${exportOnlyToken}`)
          .send({})
          .expect(403);

        await request(app.getHttpServer())
          .get('/v1/platform/tenants/ten-alpha/data/exports/datasets')
          .set('Authorization', `Bearer ${importOnlyToken}`)
          .expect(403);

        const branchesRes = await request(app.getHttpServer())
          .get('/v1/platform/tenants/ten-alpha/data/branches')
          .set('Authorization', `Bearer ${importOnlyToken}`)
          .expect(200);
        assert.ok(Array.isArray(branchesRes.body.data));

        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/customers')
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(200);
      }
    );

    let importedBranchId = '';

    await t.test(
      '2. Branches import: unmapped columns rejected unless excluded, reason required, and valid rows commit cleanly',
      async () => {
        const unmappedRes = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'branches',
            fileName: 'branches.csv',
            columnMapping: {
              headers: [
                'name',
                'code',
                'timezone',
                'currency',
                'locale',
                'mysteryCol',
              ],
              mapping: {
                name: 'name',
                code: 'code',
                timezone: 'timezone',
                currency: 'currency',
                locale: 'locale',
              },
              excludedColumns: [],
            },
            options: { dateFormat: 'YYYY-MM-DD', defaultCountryCode: '+971' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  name: 'Marina Club',
                  code: 'marina-club',
                  timezone: 'Asia/Dubai',
                  currency: 'AED',
                  locale: 'en-AE',
                  mysteryCol: 'ignored',
                },
              },
            ],
          })
          .expect(200);

        assert.equal(unmappedRes.body.columnErrors.length, 1);

        const validateRes = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'branches',
            fileName: 'branches.csv',
            columnMapping: {
              headers: [
                'name',
                'code',
                'timezone',
                'currency',
                'locale',
                'mysteryCol',
              ],
              mapping: {
                name: 'name',
                code: 'code',
                timezone: 'timezone',
                currency: 'currency',
                locale: 'locale',
              },
              excludedColumns: ['mysteryCol'],
            },
            options: { dateFormat: 'YYYY-MM-DD', defaultCountryCode: '+971' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  name: 'Marina Club',
                  code: 'marina-club',
                  timezone: 'Asia/Dubai',
                  currency: 'AED',
                  locale: 'en-AE',
                  mysteryCol: 'x',
                },
              },
              {
                sourceLineNumber: 3,
                values: {
                  name: 'Bad Timezone Club',
                  code: 'bad-tz',
                  timezone: 'Mars/Olympus',
                  currency: 'AED',
                  locale: 'en-AE',
                  mysteryCol: 'y',
                },
              },
            ],
          })
          .expect(200);

        assert.equal(validateRes.body.job.summary.readyCount, 1);
        assert.equal(validateRes.body.job.summary.failedCount, 1);
        assert.match(validateRes.body.job.fileFingerprint, /^[a-f0-9]{64}$/);

        await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/ten-alpha/data/imports/${validateRes.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'plat-branch-bad-reason')
          .send({ proceedWithValidRows: true, reason: 'bad' })
          .expect(400);

        const execRes = await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/ten-alpha/data/imports/${validateRes.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'plat-branch-exec-1')
          .send({
            proceedWithValidRows: true,
            reason: 'ONB-2026-101 initial branch migration',
          })
          .expect(200);

        assert.equal(execRes.body.job.status, 'completed');
        assert.equal(execRes.body.job.summary.importedCount, 1);
        assert.equal(execRes.body.job.summary.failedCount, 1);
        assert.equal(execRes.body.rows[1].sourceLineNumber, 3);
        assert.equal(execRes.body.rows[1].errors[0].field, 'timezone');
        importedBranchId = execRes.body.rows[0].createdIds.branchId;
        assert.ok(importedBranchId);

        const replayRes = await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/ten-alpha/data/imports/${validateRes.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'plat-branch-exec-1')
          .send({
            proceedWithValidRows: true,
            reason: 'ONB-2026-101 initial branch migration',
          })
          .expect(200);
        assert.equal(replayRes.body.job.summary.importedCount, 1);
      }
    );

    let customerOneId = '';
    let customerTwoId = '';

    await t.test(
      '3. Customers import: partial failure, duplicate prevention, correction-only retry, and interrupted processing recovery',
      async () => {
        const validate1 = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'customers',
            fileName: 'customers.csv',
            columnMapping: {
              headers: ['branchName', 'fullName', 'phone', 'email', 'notes'],
              mapping: {
                branchName: 'branchName',
                fullName: 'fullName',
                phone: 'phone',
                email: 'email',
                notes: 'notes',
              },
              excludedColumns: [],
            },
            options: { dateFormat: 'YYYY-MM-DD', defaultCountryCode: '+971' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  branchName: 'Marina Club',
                  fullName: 'Tariq Hassan',
                  phone: '+971501110001',
                  email: 'tariq@synthetic.example',
                  notes: '=CMD|calc formula test',
                },
              },
              {
                sourceLineNumber: 3,
                values: {
                  branchName: 'Marina Club',
                  fullName: 'Invalid Phone Customer',
                  phone: 'not-a-phone',
                  email: 'broken@synthetic.example',
                  notes: '',
                },
              },
            ],
          })
          .expect(200);

        assert.equal(validate1.body.job.summary.readyCount, 1);
        assert.equal(validate1.body.job.summary.failedCount, 1);

        const exec1 = await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/ten-alpha/data/imports/${validate1.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'plat-cust-exec-1')
          .send({
            proceedWithValidRows: true,
            reason: 'ONB-2026-102 customer directory migration',
          })
          .expect(200);

        assert.equal(exec1.body.job.summary.importedCount, 1);
        assert.equal(exec1.body.job.summary.failedCount, 1);
        customerOneId = exec1.body.rows[0].createdIds.customerId;
        assert.ok(customerOneId);

        const validateRetry = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'customers',
            fileName: 'customers-corrected.csv',
            columnMapping: {
              headers: [
                'branchName',
                'fullName',
                'phone',
                'email',
                'notes',
                '__import_line',
              ],
              mapping: {
                branchName: 'branchName',
                fullName: 'fullName',
                phone: 'phone',
                email: 'email',
                notes: 'notes',
              },
              excludedColumns: ['__import_line'],
            },
            options: { dateFormat: 'YYYY-MM-DD', defaultCountryCode: '+971' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  branchName: 'Marina Club',
                  fullName: 'Tariq Hassan',
                  phone: '+971501110001',
                  email: 'tariq@synthetic.example',
                  notes: '=CMD|calc formula test',
                  __import_line: '2',
                },
              },
              {
                sourceLineNumber: 3,
                values: {
                  branchName: 'Marina Club',
                  fullName: 'Nadia Karim',
                  phone: '+971501110002',
                  email: 'nadia@synthetic.example',
                  notes: 'Corrected retry row',
                  __import_line: '3',
                },
              },
            ],
          })
          .expect(200);

        assert.equal(validateRetry.body.job.summary.alreadyImportedCount, 1);
        assert.equal(validateRetry.body.job.summary.readyCount, 1);

        const retryJobId = validateRetry.body.job.jobId;
        await adminDb
          .doc(`tenants/ten-alpha/importJobs/${retryJobId}`)
          .update({ status: 'processing' });

        const recoveredRes = await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/ten-alpha/data/imports/${retryJobId}/execute`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'plat-cust-interrupted-recovery')
          .send({
            proceedWithValidRows: true,
            reason: 'ONB-2026-103 interrupted import recovery and retry',
          })
          .expect(200);

        assert.equal(recoveredRes.body.job.status, 'completed');
        assert.equal(recoveredRes.body.job.summary.alreadyImportedCount, 1);
        assert.equal(recoveredRes.body.job.summary.importedCount, 1);
        customerTwoId = recoveredRes.body.rows[1].createdIds.customerId;
        assert.ok(customerTwoId);
      }
    );

    await t.test(
      '4. Gym plans, atomic combined register, existing memberships, and historical payments import',
      async () => {
        const planVal = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/gym/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'gym_plans',
            fileName: 'plans.csv',
            columnMapping: {
              headers: [
                'branchName',
                'name',
                'durationMonths',
                'price',
                'currency',
              ],
              mapping: {
                branchName: 'branchName',
                name: 'name',
                durationMonths: 'durationMonths',
                price: 'price',
                currency: 'currency',
              },
              excludedColumns: [],
            },
            options: { dateFormat: 'YYYY-MM-DD' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  branchName: 'Marina Club',
                  name: 'Marina Quarterly',
                  durationMonths: '3',
                  price: '600.00',
                  currency: 'AED',
                },
              },
            ],
          })
          .expect(200);

        assert.equal(planVal.body.job.summary.readyCount, 1);
        await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/ten-alpha/data/gym/imports/${planVal.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'plat-plan-exec-1')
          .send({
            proceedWithValidRows: true,
            reason: 'ONB-2026-104 gym plan catalog migration',
          })
          .expect(200);

        const regVal = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/gym/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'gym_customer_membership_register',
            fileName: 'register.csv',
            columnMapping: {
              headers: [
                'branchName',
                'fullName',
                'phone',
                'planName',
                'startDate',
                'endDate',
              ],
              mapping: {
                branchName: 'branchName',
                fullName: 'fullName',
                phone: 'phone',
                planName: 'planName',
                startDate: 'startDate',
                endDate: 'endDate',
              },
              excludedColumns: [],
            },
            options: { dateFormat: 'YYYY-MM-DD', defaultCountryCode: '+971' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  branchName: 'Marina Club',
                  fullName: 'Zara Atomic Member',
                  phone: '+971501110003',
                  planName: 'Marina Quarterly',
                  startDate: '2026-10-01',
                  endDate: '2026-12-31',
                },
              },
              {
                sourceLineNumber: 3,
                values: {
                  branchName: 'Marina Club',
                  fullName: 'Must Not Be Created',
                  phone: '+971501110099',
                  planName: 'Missing Plan',
                  startDate: '2026-10-01',
                  endDate: '2026-12-31',
                },
              },
            ],
          })
          .expect(200);

        assert.equal(regVal.body.job.summary.readyCount, 1);
        assert.equal(regVal.body.job.summary.failedCount, 1);

        const regExec = await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/ten-alpha/data/gym/imports/${regVal.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'plat-reg-exec-1')
          .send({
            proceedWithValidRows: true,
            reason: 'ONB-2026-105 combined register migration',
          })
          .expect(200);
        assert.equal(regExec.body.job.summary.importedCount, 1);

        const orphanSnap = await adminDb
          .collection('tenants/ten-alpha/customers')
          .where('phone', '==', '+971501110099')
          .get();
        assert.equal(orphanSnap.empty, true);

        const memVal = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/gym/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'gym_memberships',
            fileName: 'memberships.csv',
            columnMapping: {
              headers: [
                'branchName',
                'customerPhone',
                'planName',
                'startDate',
                'endDate',
              ],
              mapping: {
                branchName: 'branchName',
                customerPhone: 'customerPhone',
                planName: 'planName',
                startDate: 'startDate',
                endDate: 'endDate',
              },
              excludedColumns: [],
            },
            options: { dateFormat: 'YYYY-MM-DD', defaultCountryCode: '+971' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  branchName: 'Marina Club',
                  customerPhone: '+971501110001',
                  planName: 'Marina Quarterly',
                  startDate: '2026-10-01',
                  endDate: '2026-12-31',
                },
              },
            ],
          })
          .expect(200);

        await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/ten-alpha/data/gym/imports/${memVal.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'plat-mem-exec-1')
          .send({
            proceedWithValidRows: true,
            reason: 'ONB-2026-106 existing memberships migration',
          })
          .expect(200);

        const hpVal = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'historical_payments',
            fileName: 'historical.csv',
            columnMapping: {
              headers: [
                'branchName',
                'customerPhone',
                'externalReference',
                'amount',
                'currency',
                'method',
                'paidDate',
              ],
              mapping: {
                branchName: 'branchName',
                customerPhone: 'customerPhone',
                externalReference: 'externalReference',
                amount: 'amount',
                currency: 'currency',
                method: 'method',
                paidDate: 'paidDate',
              },
              excludedColumns: [],
            },
            options: { dateFormat: 'YYYY-MM-DD', defaultCountryCode: '+971' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  branchName: 'Marina Club',
                  customerPhone: '+971501110001',
                  externalReference: 'HIST-PLAT-001',
                  amount: '600.00',
                  currency: 'AED',
                  method: 'card',
                  paidDate: '2026-10-01',
                },
              },
            ],
          })
          .expect(200);

        assert.equal(hpVal.body.job.financialControlTotals[0].currency, 'AED');
        assert.equal(
          hpVal.body.job.financialControlTotals[0].totalAmountMinor,
          60000
        );

        await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/ten-alpha/data/imports/${hpVal.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'plat-hp-exec-1')
          .send({
            proceedWithValidRows: true,
            reason: 'ONB-2026-107 historical receipts archive import',
          })
          .expect(200);
      }
    );

    await t.test(
      '5. Opening balances post directly under platform authorization without owner approval, opening dues can be collected, opening credits can be applied, and reconciliation is healthy',
      async () => {
        const obVal = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'opening_balances',
            fileName: 'opening-balances.csv',
            columnMapping: {
              headers: [
                'branchName',
                'customerPhone',
                'balanceType',
                'amount',
                'currency',
                'asOfDate',
                'reference',
              ],
              mapping: {
                branchName: 'branchName',
                customerPhone: 'customerPhone',
                balanceType: 'balanceType',
                amount: 'amount',
                currency: 'currency',
                asOfDate: 'asOfDate',
                reference: 'reference',
              },
              excludedColumns: [],
            },
            options: { dateFormat: 'YYYY-MM-DD', defaultCountryCode: '+971' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  branchName: 'Marina Club',
                  customerPhone: '+971501110001',
                  balanceType: 'receivable',
                  amount: '150.00',
                  currency: 'AED',
                  asOfDate: '2026-12-01',
                  reference: 'OB-DUE-001',
                },
              },
              {
                sourceLineNumber: 3,
                values: {
                  branchName: 'Marina Club',
                  customerPhone: '+971501110002',
                  balanceType: 'customer_credit',
                  amount: '80.00',
                  currency: 'AED',
                  asOfDate: '2026-12-01',
                  reference: 'OB-CRD-001',
                },
              },
            ],
          })
          .expect(200);

        assert.equal(obVal.body.job.summary.readyCount, 2);
        assert.equal(
          obVal.body.job.financialControlTotals[0].receivableMinor,
          15000
        );
        assert.equal(
          obVal.body.job.financialControlTotals[0].customerCreditMinor,
          8000
        );

        const obExec = await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/ten-alpha/data/imports/${obVal.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'plat-ob-exec-1')
          .send({
            proceedWithValidRows: true,
            reason: 'ONB-2026-108 verified opening balances cutover',
          })
          .expect(200);

        assert.equal(obExec.body.job.status, 'completed');
        assert.equal(obExec.body.job.summary.importedCount, 2);

        const obListRes = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/opening-balances')
          .query({ branchId: importedBranchId })
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(200);

        const dueRecord = obListRes.body.data.find(
          (r: { reference: string }) => r.reference === 'OB-DUE-001'
        );
        const creditRecord = obListRes.body.data.find(
          (r: { reference: string }) => r.reference === 'OB-CRD-001'
        );
        assert.ok(dueRecord);
        assert.equal(dueRecord.remainingDueMinor, 15000);
        assert.ok(creditRecord);
        assert.equal(creditRecord.remainingCreditMinor, 8000);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/payments')
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', 'collect-opening-due-1')
          .send({
            customerId: customerOneId,
            amountMinor: 15000,
            method: 'cash',
            notes: 'Settling imported opening receivable',
            openingBalanceAllocations: [
              {
                openingBalanceId: dueRecord.openingBalanceId,
                amountMinor: 15000,
              },
            ],
          })
          .expect(201);

        const dueAfterSnap = await adminDb
          .doc(
            `tenants/ten-alpha/openingBalances/${dueRecord.openingBalanceId}`
          )
          .get();
        assert.equal(dueAfterSnap.get('remainingDueMinor'), 0);
        assert.equal(dueAfterSnap.get('settledMinor'), 15000);

        const invRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/invoices')
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', 'inv-for-ob-credit-1')
          .send({
            customerId: customerTwoId,
            lineItems: [
              {
                description: 'Personal Training Pack',
                quantity: 1,
                unitPriceMinor: 12000,
                discountMinor: 0,
              },
            ],
          })
          .expect(201);

        const invoiceId = invRes.body.invoice.invoiceId;
        assert.equal(invRes.body.invoice.balanceDueMinor, 12000);

        const creditApplyRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/billing/credits/apply')
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', 'apply-ob-credit-1')
          .send({
            customerId: customerTwoId,
            invoiceId,
            amountMinor: 8000,
            notes: 'Applying imported opening prepaid credit',
          })
          .expect(200);

        assert.equal(creditApplyRes.body.invoiceBalanceDueMinor, 4000);
        assert.equal(creditApplyRes.body.remainingCreditMinor, 0);

        const creditAfterSnap = await adminDb
          .doc(
            `tenants/ten-alpha/openingBalances/${creditRecord.openingBalanceId}`
          )
          .get();
        assert.equal(creditAfterSnap.get('remainingCreditMinor'), 0);
        assert.equal(creditAfterSnap.get('consumedMinor'), 8000);

        const reconRes = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/reconciliation')
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(200);

        const parsedRecon = billingReconciliationResponseSchema.parse(
          reconRes.body
        );
        assert.equal(parsedRecon.reconciliation.healthy, true);
        assert.equal(parsedRecon.reconciliation.issues.length, 0);
      }
    );

    await t.test(
      '6. Platform Export: all 8 datasets, CSV/XLSX/ZIP, formula protection, secret exclusion, tenant & actor isolation, round-trip compatibility, and append-only audit trail',
      async () => {
        const dsRes = await request(app.getHttpServer())
          .get('/v1/platform/tenants/ten-alpha/data/exports/datasets')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);

        const datasetKeys = dsRes.body.datasets.map(
          (d: { key: string }) => d.key
        );
        assert.equal(datasetKeys.length, 8);
        assert.ok(datasetKeys.includes('branches_and_settings'));
        assert.ok(datasetKeys.includes('customers'));
        assert.ok(datasetKeys.includes('gym_plans_and_memberships'));
        assert.ok(datasetKeys.includes('gym_membership_history'));
        assert.ok(datasetKeys.includes('invoices_and_allocations'));
        assert.ok(datasetKeys.includes('payments_and_historical_receipts'));
        assert.ok(
          datasetKeys.includes('credit_notes_refunds_opening_balances')
        );
        assert.ok(datasetKeys.includes('customer_account_balances'));

        const previewRes = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/exports/preview')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            datasets: datasetKeys,
            branchId: importedBranchId,
          })
          .expect(200);

        assert.ok(previewRes.body.totalRecords >= 10);
        assert.ok(previewRes.body.financialControlTotals.length > 0);

        const zipMetaRes = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/exports')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            datasets: datasetKeys,
            format: 'zip',
            branchId: importedBranchId,
            reason: 'PORT-2026-201 tenant portability export approved offline',
          })
          .expect(201);

        const exportId = zipMetaRes.body.exportId;
        assert.match(zipMetaRes.body.fileFingerprint, /^[a-f0-9]{64}$/);

        await request(app.getHttpServer())
          .get(
            `/v1/platform/tenants/ten-beta/data/exports/${exportId}/download`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(404);

        await request(app.getHttpServer())
          .get(
            `/v1/platform/tenants/ten-alpha/data/exports/${exportId}/download`
          )
          .set('Authorization', `Bearer ${exportOnlyToken}`)
          .expect(403);

        const zipDlRes = await request(app.getHttpServer())
          .get(
            `/v1/platform/tenants/ten-alpha/data/exports/${exportId}/download`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .buffer(true)
          .parse((res, cb) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
            res.on('end', () => cb(null, Buffer.concat(chunks)));
          })
          .expect(200);

        assert.equal(zipDlRes.headers['cache-control'], 'private, no-store');
        assert.equal(
          zipDlRes.headers['x-export-sha256'],
          zipMetaRes.body.fileFingerprint
        );

        const zipFiles = unzipSync(new Uint8Array(zipDlRes.body));
        assert.ok(zipFiles['manifest.json']);
        assert.ok(zipFiles['customers.csv']);
        assert.ok(zipFiles['business_settings.csv']);
        assert.ok(zipFiles['gym_plans.csv']);
        assert.ok(zipFiles['gym_memberships.csv']);
        assert.ok(zipFiles['opening_balances.csv']);
        assert.ok(zipFiles['historical_receipts.csv']);

        const customersCsv = strFromU8(zipFiles['customers.csv']);
        assert.ok(customersCsv.includes("'=CMD|calc formula test"));
        assert.ok(customersCsv.includes("'+971501110001"));

        const settingsCsv = strFromU8(zipFiles['business_settings.csv']);
        assert.doesNotMatch(
          settingsCsv,
          /password|secret|token|privateKey|apiKey/i
        );

        const parsedExportedBranches = parseSimpleCsv(
          strFromU8(zipFiles['branches.csv']!)
        );
        const betaBranchVal = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-beta/data/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'branches',
            fileName: 'branches-roundtrip.csv',
            columnMapping: {
              headers: parsedExportedBranches.headers,
              mapping: {
                name: 'name',
                code: 'code',
                timeZone: 'timezone',
                currency: 'currency',
                locale: 'locale',
              },
              excludedColumns: parsedExportedBranches.headers.filter(
                (h) =>
                  !['name', 'code', 'timeZone', 'currency', 'locale'].includes(
                    h
                  )
              ),
            },
            options: { dateFormat: 'YYYY-MM-DD', defaultCountryCode: '+971' },
            rows: parsedExportedBranches.rows,
          })
          .expect(200);
        assert.equal(betaBranchVal.body.job.summary.failedCount, 0);
        await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/ten-beta/data/imports/${betaBranchVal.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'beta-roundtrip-branch-1')
          .send({
            proceedWithValidRows: true,
            reason: 'RT-2026-001 round-trip branch migration validation',
          })
          .expect(200);

        const parsedExportedCustomers = parseSimpleCsv(customersCsv);
        const betaRoundTripVal = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-beta/data/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'customers',
            fileName: 'customers-roundtrip.csv',
            columnMapping: {
              headers: parsedExportedCustomers.headers,
              mapping: {
                fullName: 'fullName',
                phone: 'phone',
                email: 'email',
                status: 'status',
                branchName: 'branchName',
                notes: 'notes',
              },
              excludedColumns: parsedExportedCustomers.headers.filter(
                (h) =>
                  ![
                    'fullName',
                    'phone',
                    'email',
                    'status',
                    'branchName',
                    'notes',
                  ].includes(h)
              ),
            },
            options: { dateFormat: 'YYYY-MM-DD', defaultCountryCode: '+971' },
            rows: parsedExportedCustomers.rows,
          })
          .expect(200);

        assert.equal(betaRoundTripVal.body.columnErrors.length, 0);
        assert.equal(betaRoundTripVal.body.job.summary.failedCount, 0);
        assert.equal(
          betaRoundTripVal.body.job.summary.readyCount,
          parsedExportedCustomers.rows.length
        );

        const sameTenantReplayVal = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'customers',
            fileName: 'customers-same-tenant-replay.csv',
            columnMapping: {
              headers: parsedExportedCustomers.headers,
              mapping: {
                fullName: 'fullName',
                phone: 'phone',
                email: 'email',
                status: 'status',
                branchName: 'branchName',
                notes: 'notes',
              },
              excludedColumns: parsedExportedCustomers.headers.filter(
                (h) =>
                  ![
                    'fullName',
                    'phone',
                    'email',
                    'status',
                    'branchName',
                    'notes',
                  ].includes(h)
              ),
            },
            options: { dateFormat: 'YYYY-MM-DD', defaultCountryCode: '+971' },
            rows: parsedExportedCustomers.rows,
          })
          .expect(200);
        assert.equal(sameTenantReplayVal.body.job.summary.readyCount, 0);

        const xlsxMetaRes = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/exports')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            datasets: ['customers', 'customer_account_balances'],
            format: 'xlsx',
            branchId: importedBranchId,
            reason: 'PORT-2026-202 workbook export test',
          })
          .expect(201);

        const xlsxDlRes = await request(app.getHttpServer())
          .get(
            `/v1/platform/tenants/ten-alpha/data/exports/${xlsxMetaRes.body.exportId}/download`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .buffer(true)
          .parse((res, cb) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
            res.on('end', () => cb(null, Buffer.concat(chunks)));
          })
          .expect(200);
        assert.equal(
          Buffer.from(xlsxDlRes.body).subarray(0, 2).toString('utf8'),
          'PK'
        );

        const betaPreview = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-beta/data/exports/preview')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ datasets: ['customers'] })
          .expect(200);
        assert.equal(betaPreview.body.tenantId, 'ten-beta');

        const activityRes = await request(app.getHttpServer())
          .get('/v1/platform/tenants/ten-alpha/data/activity')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);

        const actions = new Set(
          activityRes.body.data.map((item: { action: string }) => item.action)
        );
        assert.ok(actions.has('import'));
        assert.ok(actions.has('export'));
        for (const item of activityRes.body.data) {
          assert.equal(item.tenantId, 'ten-alpha');
          assert.ok(item.actorUid);
          assert.ok(item.reason.length >= 5);
          assert.match(item.fileFingerprint, /^[a-f0-9]{64}$/);
        }

        const platformAuditRes = await request(app.getHttpServer())
          .get('/v1/platform/audit')
          .query({ tenantId: 'ten-alpha', limit: 50 })
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);

        const auditActions = new Set(
          platformAuditRes.body.data.map((a: { action: string }) => a.action)
        );
        assert.ok(auditActions.has('platform.data.import_executed'));
        assert.ok(auditActions.has('platform.data.export_generated'));
      }
    );

    await t.test(
      '7. Phase 8A migration parity: sourceSystem, externalId shared phones, unresolved receipts, timestamps, and events+history dual-write',
      async () => {
        const custVal = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'customers',
            fileName: 'legacy-shared-phones.csv',
            columnMapping: {
              headers: [
                'externalId',
                'branchName',
                'fullName',
                'phone',
                'status',
                'photoCrop',
                'legacyHasImage',
                'createdAt',
                'archivedAt',
              ],
              mapping: {
                externalId: 'externalId',
                branchName: 'branchName',
                fullName: 'fullName',
                phone: 'phone',
                status: 'status',
                photoCrop: 'photoCrop',
                legacyHasImage: 'legacyHasImage',
                createdAt: 'createdAt',
                archivedAt: 'archivedAt',
              },
              excludedColumns: [],
            },
            options: {
              dateFormat: 'YYYY-MM-DD',
              defaultCountryCode: '+971',
              sourceSystem: 'legacy-parity-test',
            },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  externalId: 'leg-shared-1',
                  branchName: 'Marina Club',
                  fullName: 'Shared Phone Parent',
                  phone: '+971509998877',
                  status: 'active',
                  photoCrop: '{"x":5,"y":10,"width":85,"height":80}',
                  legacyHasImage: 'true',
                  createdAt: '2025-03-01T09:00:00.000Z',
                  archivedAt: '',
                },
              },
              {
                sourceLineNumber: 3,
                values: {
                  externalId: 'leg-shared-2',
                  branchName: 'Marina Club',
                  fullName: 'Shared Phone Dependent',
                  phone: '+971509998877',
                  status: 'archived',
                  photoCrop: '',
                  legacyHasImage: 'false',
                  createdAt: '2025-04-01T09:00:00.000Z',
                  archivedAt: '2025-10-01T10:00:00.000Z',
                },
              },
            ],
          })
          .expect(200);

        assert.equal(custVal.body.job.summary.readyCount, 2);
        assert.equal(custVal.body.job.summary.failedCount, 0);

        const custExec = await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/ten-alpha/data/imports/${custVal.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'p8a-shared-phone-exec-1')
          .send({
            proceedWithValidRows: false,
            reason: 'ONB-2026-P8A shared phone migration parity test',
          })
          .expect(200);

        assert.equal(custExec.body.job.summary.importedCount, 2);
        const sharedCust1Id = custExec.body.rows[0].createdIds.customerId;
        const sharedCust2Id = custExec.body.rows[1].createdIds.customerId;
        assert.ok(
          sharedCust1Id && sharedCust2Id && sharedCust1Id !== sharedCust2Id
        );

        const sharedDoc1 = await adminDb
          .doc(`tenants/ten-alpha/customers/${sharedCust1Id}`)
          .get();
        const sharedDoc2 = await adminDb
          .doc(`tenants/ten-alpha/customers/${sharedCust2Id}`)
          .get();
        assert.equal(sharedDoc1.get('sourceSystem'), 'legacy-parity-test');
        assert.equal(sharedDoc1.get('externalId'), 'leg-shared-1');
        assert.equal(sharedDoc1.get('legacyHasImage'), true);
        assert.deepEqual(sharedDoc1.get('photoCrop'), {
          x: 5,
          y: 10,
          width: 85,
          height: 80,
        });
        assert.equal(
          sharedDoc1.get('createdAt').toDate().toISOString(),
          '2025-03-01T09:00:00.000Z'
        );
        assert.equal(sharedDoc2.get('status'), 'archived');
        assert.equal(
          sharedDoc2.get('archivedAt').toDate().toISOString(),
          '2025-10-01T10:00:00.000Z'
        );

        const ambigMemVal = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/gym/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'gym_memberships',
            fileName: 'ambiguous-phone-membership.csv',
            columnMapping: {
              headers: ['branchName', 'customerPhone', 'planName', 'endDate'],
              mapping: {
                branchName: 'branchName',
                customerPhone: 'customerPhone',
                planName: 'planName',
                endDate: 'endDate',
              },
              excludedColumns: [],
            },
            options: { dateFormat: 'YYYY-MM-DD', defaultCountryCode: '+971' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  branchName: 'Marina Club',
                  customerPhone: '+971509998877',
                  planName: 'Marina Quarterly',
                  endDate: '2026-12-31',
                },
              },
            ],
          })
          .expect(200);
        assert.equal(ambigMemVal.body.job.summary.failedCount, 1);
        assert.equal(
          ambigMemVal.body.rows[0].errors[0].code,
          'AMBIGUOUS_CUSTOMER'
        );

        const extMemVal = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/gym/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'gym_memberships',
            fileName: 'ext-membership.csv',
            columnMapping: {
              headers: [
                'externalId',
                'branchName',
                'customerExternalId',
                'planName',
                'startDate',
                'endDate',
                'renewalCount',
                'createdAt',
              ],
              mapping: {
                externalId: 'externalId',
                branchName: 'branchName',
                customerExternalId: 'customerExternalId',
                planName: 'planName',
                startDate: 'startDate',
                endDate: 'endDate',
                renewalCount: 'renewalCount',
                createdAt: 'createdAt',
              },
              excludedColumns: [],
            },
            options: {
              dateFormat: 'YYYY-MM-DD',
              defaultCountryCode: '+971',
              sourceSystem: 'legacy-parity-test',
            },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  externalId: 'leg-mem-shared-1',
                  branchName: 'Marina Club',
                  customerExternalId: 'leg-shared-1',
                  planName: 'Marina Quarterly',
                  startDate: '2025-03-01',
                  endDate: '2027-03-01',
                  renewalCount: '3',
                  createdAt: '2025-03-01T09:05:00.000Z',
                },
              },
            ],
          })
          .expect(200);
        assert.equal(extMemVal.body.job.summary.readyCount, 1);

        const extMemExec = await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/ten-alpha/data/gym/imports/${extMemVal.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'p8a-ext-mem-exec-1')
          .send({
            proceedWithValidRows: false,
            reason: 'ONB-2026-P8A membership dual-write parity test',
          })
          .expect(200);

        const memId = extMemExec.body.rows[0].createdIds.membershipId;
        const eventId = extMemExec.body.rows[0].createdIds.eventId;
        assert.ok(memId && eventId);

        const [eventSubdoc, historyDoc] = await Promise.all([
          adminDb
            .doc(`tenants/ten-alpha/gymMemberships/${memId}/events/${eventId}`)
            .get(),
          adminDb
            .doc(`tenants/ten-alpha/gymMembershipHistory/${eventId}`)
            .get(),
        ]);
        assert.equal(eventSubdoc.exists, true);
        assert.equal(historyDoc.exists, true);
        assert.equal(eventSubdoc.get('effectiveDate'), '2025-03-01');
        assert.equal(historyDoc.get('effectiveDate'), '2025-03-01');
        assert.equal(historyDoc.get('membershipId'), memId);

        const orphanRcptVal = await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/data/imports/validate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            importType: 'historical_payments',
            fileName: 'orphan-receipt.csv',
            columnMapping: {
              headers: [
                'externalId',
                'branchName',
                'customerExternalId',
                'resolutionStatus',
                'externalReference',
                'amount',
                'method',
                'paidDate',
                'paidAt',
              ],
              mapping: {
                externalId: 'externalId',
                branchName: 'branchName',
                customerExternalId: 'customerExternalId',
                resolutionStatus: 'resolutionStatus',
                externalReference: 'externalReference',
                amount: 'amount',
                method: 'method',
                paidDate: 'paidDate',
                paidAt: 'paidAt',
              },
              excludedColumns: [],
            },
            options: {
              dateFormat: 'YYYY-MM-DD',
              defaultCountryCode: '+971',
              sourceSystem: 'legacy-parity-test',
            },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  externalId: 'leg-orphan-pay-1',
                  branchName: 'Marina Club',
                  customerExternalId: 'missing-legacy-cust',
                  resolutionStatus: 'unresolved_orphan_customer',
                  externalReference: 'ORPHAN-RCPT-001',
                  amount: '125.00',
                  method: 'upi',
                  paidDate: '2025-09-15',
                  paidAt: '2025-09-15T11:30:00.000Z',
                },
              },
            ],
          })
          .expect(200);
        assert.equal(orphanRcptVal.body.job.summary.readyCount, 1);

        const paymentsBefore = await adminDb
          .collection('tenants/ten-alpha/payments')
          .get();
        const orphanExec = await request(app.getHttpServer())
          .post(
            `/v1/platform/tenants/ten-alpha/data/imports/${orphanRcptVal.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', 'p8a-orphan-rcpt-exec-1')
          .send({
            proceedWithValidRows: false,
            reason: 'ONB-2026-P8A unresolved historical receipt parity test',
          })
          .expect(200);

        const receiptId = orphanExec.body.rows[0].createdIds.receiptId;
        assert.ok(receiptId);
        const receiptDoc = await adminDb
          .doc(`tenants/ten-alpha/historicalReceipts/${receiptId}`)
          .get();
        assert.equal(receiptDoc.get('customerId'), null);
        assert.equal(
          receiptDoc.get('resolutionStatus'),
          'unresolved_orphan_customer'
        );
        assert.equal(receiptDoc.get('amountPaidMinor'), 12500);
        assert.equal(
          receiptDoc.get('paidAt').toDate().toISOString(),
          '2025-09-15T11:30:00.000Z'
        );
        const paymentsAfter = await adminDb
          .collection('tenants/ten-alpha/payments')
          .get();
        assert.equal(paymentsAfter.size, paymentsBefore.size);
      }
    );
  } finally {
    await app.close();
    await deleteApp(helperApp);
  }
});
