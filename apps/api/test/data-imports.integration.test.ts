import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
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

test('Production tenant data import covers all 7 record types, strict validation, atomicity, retry without duplication, branch scope, and financial integrity', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const helperAppName = 'data-imports-test-helper';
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
    const ownerToken = await signIn('owner-a@synthetic.example');
    const staffToken = await signIn('dual@synthetic.example');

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
      '1. Branches import: validates independently, flags unmapped columns unless excluded, and accounts for all rows',
      async () => {
        const unmappedRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/imports/validate')
          .set('Authorization', `Bearer ${ownerToken}`)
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
                'extra_col',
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
            options: { dateFormat: 'YYYY-MM-DD' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  name: 'Dubai Marina',
                  code: 'dxb-m',
                  timezone: 'Asia/Dubai',
                  currency: 'AED',
                  locale: 'en-AE',
                  extra_col: 'x',
                },
              },
            ],
          })
          .expect(201);

        assert.ok(
          unmappedRes.body.columnErrors.some(
            (err: { code: string }) => err.code === 'UNMAPPED_COLUMN'
          )
        );
        await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/imports/${unmappedRes.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', 'imp-branches-blocked')
          .send({ proceedWithValidRows: true })
          .expect(400);

        const validateRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/imports/validate')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({
            importType: 'branches',
            fileName: 'branches.csv',
            columnMapping: {
              headers: [
                'name',
                'code',
                'location',
                'timezone',
                'currency',
                'locale',
                'extra_col',
              ],
              mapping: {
                name: 'name',
                code: 'code',
                location: 'location',
                timezone: 'timezone',
                currency: 'currency',
                locale: 'locale',
              },
              excludedColumns: ['extra_col'],
            },
            options: { dateFormat: 'YYYY-MM-DD' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  name: 'Dubai Marina',
                  code: 'dxb-m',
                  location: 'Marina Walk',
                  timezone: 'Asia/Dubai',
                  currency: 'AED',
                  locale: 'en-AE',
                  extra_col: 'ignored',
                },
              },
              {
                sourceLineNumber: 3,
                values: {
                  name: 'Abu Dhabi Corniche',
                  code: 'auh-c',
                  location: 'Corniche Rd',
                  timezone: 'Asia/Dubai',
                  currency: 'AED',
                  locale: 'en-AE',
                  extra_col: 'ignored',
                },
              },
              {
                sourceLineNumber: 6,
                values: {
                  name: '',
                  code: 'BAD CODE!!',
                  location: '',
                  timezone: 'Invalid/Zone',
                  currency: 'NOPE',
                  locale: '',
                  extra_col: 'ignored',
                },
              },
            ],
          })
          .expect(201);

        assert.equal(validateRes.body.columnErrors.length, 0);
        assert.equal(validateRes.body.job.summary.totalRecords, 3);
        assert.equal(validateRes.body.job.summary.readyCount, 2);
        assert.equal(validateRes.body.job.summary.failedCount, 1);
        const failedPreview = validateRes.body.rows.find(
          (r: { sourceLineNumber: number }) => r.sourceLineNumber === 6
        );
        assert.ok(failedPreview.errors.length >= 4);

        const execRes = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/imports/${validateRes.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', 'imp-branches-1')
          .send({ proceedWithValidRows: true })
          .expect(200);

        assert.equal(execRes.body.job.summary.totalRecords, 3);
        assert.equal(execRes.body.job.summary.importedCount, 2);
        assert.equal(execRes.body.job.summary.alreadyImportedCount, 0);
        assert.equal(execRes.body.job.summary.failedCount, 1);
        assert.equal(
          execRes.body.job.summary.importedCount +
            execRes.body.job.summary.alreadyImportedCount +
            execRes.body.job.summary.failedCount,
          execRes.body.job.summary.totalRecords
        );
      }
    );

    await t.test(
      '2. Customers import: error-file re-upload ignores __import_* columns, distinguishes idempotent retry from genuine duplicate without overwriting',
      async () => {
        const validate1 = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/imports/validate')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({
            importType: 'customers',
            fileName: 'customers.csv',
            columnMapping: {
              headers: ['fullName', 'email', 'phone', 'branchName'],
              mapping: {
                fullName: 'fullName',
                email: 'email',
                phone: 'phone',
                branchName: 'branchName',
              },
              excludedColumns: [],
            },
            options: {
              dateFormat: 'DD/MM/YYYY',
              defaultCountryCode: '+971',
            },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  fullName: 'Aarav Mehta',
                  email: 'aarav@example.com',
                  phone: '0501234567',
                  branchName: 'Dubai Marina',
                },
              },
              {
                sourceLineNumber: 5,
                values: {
                  fullName: 'Diya Nair',
                  email: 'not-an-email',
                  phone: '0509876543',
                  branchName: 'Dubai Marina',
                },
              },
            ],
          })
          .expect(201);

        const exec1 = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/imports/${validate1.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', 'imp-cust-1')
          .send({ proceedWithValidRows: true })
          .expect(200);

        assert.equal(exec1.body.job.summary.importedCount, 1);
        assert.equal(exec1.body.job.summary.failedCount, 1);

        const validateRetry = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/imports/validate')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({
            importType: 'customers',
            fileName: 'customers-failed-rows-fixed.csv',
            columnMapping: {
              headers: [
                'fullName',
                'email',
                'phone',
                'branchName',
                '__import_line',
                '__import_error_field',
                '__import_error_code',
                '__import_error_reason',
              ],
              mapping: {
                fullName: 'fullName',
                email: 'email',
                phone: 'phone',
                branchName: 'branchName',
              },
              excludedColumns: [],
            },
            options: {
              dateFormat: 'DD/MM/YYYY',
              defaultCountryCode: '+971',
            },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  fullName: 'Aarav Mehta',
                  email: 'aarav@example.com',
                  phone: '0501234567',
                  branchName: 'Dubai Marina',
                  __import_line: '2',
                  __import_error_field: '',
                  __import_error_code: '',
                  __import_error_reason: '',
                },
              },
              {
                sourceLineNumber: 3,
                values: {
                  fullName: 'Diya Nair',
                  email: 'diya@example.com',
                  phone: '0509876543',
                  branchName: 'Dubai Marina',
                  __import_line: '5',
                  __import_error_field: 'email',
                  __import_error_code: 'INVALID_EMAIL',
                  __import_error_reason: 'Invalid email',
                },
              },
              {
                sourceLineNumber: 4,
                values: {
                  fullName: 'Aarav Imposter',
                  email: 'aarav-other@example.com',
                  phone: '0501234567',
                  branchName: 'Dubai Marina',
                  __import_line: '',
                  __import_error_field: '',
                  __import_error_code: '',
                  __import_error_reason: '',
                },
              },
            ],
          })
          .expect(201);

        assert.equal(validateRetry.body.columnErrors.length, 0);

        const execRetry = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/imports/${validateRetry.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', 'imp-cust-2')
          .send({ proceedWithValidRows: true })
          .expect(200);

        assert.equal(execRetry.body.job.summary.totalRecords, 3);
        assert.equal(execRetry.body.job.summary.alreadyImportedCount, 1);
        assert.equal(execRetry.body.job.summary.importedCount, 1);
        assert.equal(execRetry.body.job.summary.failedCount, 1);

        const duplicateRow = execRetry.body.rows.find(
          (r: { sourceLineNumber: number }) => r.sourceLineNumber === 4
        );
        assert.equal(duplicateRow.outcome, 'failed');
        assert.ok(
          duplicateRow.errors.some(
            (e: { code: string }) => e.code === 'DUPLICATE_BUSINESS_RECORD'
          )
        );

        const customersSnap = await adminDb
          .collection('tenants/ten-alpha/customers')
          .where('phone', '==', '+971501234567')
          .get();
        assert.equal(customersSnap.size, 1);
        assert.equal(customersSnap.docs[0]?.data().fullName, 'Aarav Mehta');
      }
    );

    await t.test(
      '3. Gym plans, combined register atomicity (never creates orphan customer on membership failure), and existing memberships',
      async () => {
        const planVal = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/imports/validate')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({
            importType: 'gym_plans',
            fileName: 'plans.csv',
            columnMapping: {
              headers: [
                'branchName',
                'name',
                'price',
                'currency',
                'durationMonths',
              ],
              mapping: {
                branchName: 'branchName',
                name: 'name',
                price: 'price',
                currency: 'currency',
                durationMonths: 'durationMonths',
              },
              excludedColumns: [],
            },
            options: { dateFormat: 'YYYY-MM-DD' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  branchName: 'Dubai Marina',
                  name: 'Annual Unlimited',
                  price: '2400.00',
                  currency: 'AED',
                  durationMonths: '12',
                },
              },
            ],
          })
          .expect(201);

        const planExec = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/imports/${planVal.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', 'imp-plans-1')
          .send({ proceedWithValidRows: true })
          .expect(200);
        assert.equal(planExec.body.job.summary.importedCount, 1);

        const regVal = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/imports/validate')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({
            importType: 'gym_customer_membership_register',
            fileName: 'register.csv',
            columnMapping: {
              headers: [
                'fullName',
                'email',
                'phone',
                'branchName',
                'planName',
                'startDate',
                'endDate',
              ],
              mapping: {
                fullName: 'fullName',
                email: 'email',
                phone: 'phone',
                branchName: 'branchName',
                planName: 'planName',
                startDate: 'startDate',
                endDate: 'endDate',
              },
              excludedColumns: [],
            },
            options: {
              dateFormat: 'YYYY-MM-DD',
              defaultCountryCode: '+971',
            },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  fullName: 'Karan Verma',
                  email: 'karan@example.com',
                  phone: '0504445555',
                  branchName: 'Dubai Marina',
                  planName: 'Annual Unlimited',
                  startDate: '2026-06-01',
                  endDate: '2027-06-01',
                },
              },
              {
                sourceLineNumber: 3,
                values: {
                  fullName: 'Orphan Never Created',
                  email: 'orphan@example.com',
                  phone: '0506667777',
                  branchName: 'Dubai Marina',
                  planName: 'Nonexistent Plan',
                  startDate: '2026-06-01',
                  endDate: '2027-06-01',
                },
              },
            ],
          })
          .expect(201);

        assert.equal(regVal.body.job.summary.readyCount, 1);
        assert.equal(regVal.body.job.summary.failedCount, 1);

        const regExec = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/imports/${regVal.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', 'imp-register-1')
          .send({ proceedWithValidRows: true })
          .expect(200);

        assert.equal(regExec.body.job.summary.importedCount, 1);
        assert.equal(regExec.body.job.summary.failedCount, 1);

        const orphanSnap = await adminDb
          .collection('tenants/ten-alpha/customers')
          .where('email', '==', 'orphan@example.com')
          .get();
        assert.equal(orphanSnap.size, 0);

        const karanSnap = await adminDb
          .collection('tenants/ten-alpha/customers')
          .where('email', '==', 'karan@example.com')
          .get();
        assert.equal(karanSnap.size, 1);

        const memVal = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/imports/validate')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({
            importType: 'gym_memberships',
            fileName: 'memberships.csv',
            columnMapping: {
              headers: [
                'customerEmail',
                'branchName',
                'planName',
                'startDate',
                'endDate',
              ],
              mapping: {
                customerEmail: 'customerEmail',
                branchName: 'branchName',
                planName: 'planName',
                startDate: 'startDate',
                endDate: 'endDate',
              },
              excludedColumns: [],
            },
            options: { dateFormat: 'YYYY-MM-DD' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  customerEmail: 'aarav@example.com',
                  branchName: 'Dubai Marina',
                  planName: 'Annual Unlimited',
                  startDate: '2026-07-01',
                  endDate: '2027-07-01',
                },
              },
            ],
          })
          .expect(201);

        const memExec = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/gym/imports/${memVal.body.job.jobId}/execute`
          )
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', 'imp-memberships-1')
          .send({ proceedWithValidRows: true })
          .expect(200);
        assert.equal(memExec.body.job.summary.importedCount, 1);
      }
    );

    await t.test(
      '4. Historical payments write read-only historicalReceipts without affecting operational payments or customer credit',
      async () => {
        const hpVal = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/imports/validate')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({
            importType: 'historical_payments',
            fileName: 'historical-payments.csv',
            columnMapping: {
              headers: [
                'customerEmail',
                'branchName',
                'externalReference',
                'amount',
                'currency',
                'method',
                'paidDate',
                'notes',
              ],
              mapping: {
                customerEmail: 'customerEmail',
                branchName: 'branchName',
                externalReference: 'externalReference',
                amount: 'amount',
                currency: 'currency',
                method: 'method',
                paidDate: 'paidDate',
                notes: 'notes',
              },
              excludedColumns: [],
            },
            options: { dateFormat: 'YYYY-MM-DD' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  customerEmail: 'aarav@example.com',
                  branchName: 'Dubai Marina',
                  externalReference: 'OLD-RCPT-001',
                  amount: '1200.50',
                  currency: 'AED',
                  method: 'bank_transfer',
                  paidDate: '2025-11-15',
                  notes: 'Legacy 2025 receipt',
                },
              },
            ],
          })
          .expect(201);

        const hpExec = await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/imports/${hpVal.body.job.jobId}/execute`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', 'imp-hp-1')
          .send({ proceedWithValidRows: true })
          .expect(200);
        assert.equal(hpExec.body.job.summary.importedCount, 1);

        const historicalSnap = await adminDb
          .collection('tenants/ten-alpha/historicalReceipts')
          .get();
        assert.equal(historicalSnap.size, 1);
        assert.equal(historicalSnap.docs[0]?.data().amountMinor, 120050);

        const paymentsSnap = await adminDb
          .collection('tenants/ten-alpha/payments')
          .get();
        assert.equal(paymentsSnap.size, 0);
      }
    );

    await t.test(
      '5. Verified opening balances require Tenant Owner approval and preserve 100% ledger reconciliation integrity',
      async () => {
        const obVal = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/imports/validate')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({
            importType: 'opening_balances',
            fileName: 'opening-balances.csv',
            columnMapping: {
              headers: [
                'customerEmail',
                'branchName',
                'balanceType',
                'amount',
                'currency',
                'asOfDate',
                'reference',
                'notes',
              ],
              mapping: {
                customerEmail: 'customerEmail',
                branchName: 'branchName',
                balanceType: 'balanceType',
                amount: 'amount',
                currency: 'currency',
                asOfDate: 'asOfDate',
                reference: 'reference',
                notes: 'notes',
              },
              excludedColumns: [],
            },
            options: { dateFormat: 'YYYY-MM-DD' },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  customerEmail: 'aarav@example.com',
                  branchName: 'Dubai Marina',
                  balanceType: 'customer_credit',
                  amount: '300.00',
                  currency: 'AED',
                  asOfDate: '2026-12-01',
                  reference: 'TB-2026-001',
                  notes: 'Verified credit carryover',
                },
              },
              {
                sourceLineNumber: 3,
                values: {
                  customerEmail: 'diya@example.com',
                  branchName: 'Dubai Marina',
                  balanceType: 'receivable',
                  amount: '450.00',
                  currency: 'AED',
                  asOfDate: '2026-12-01',
                  reference: 'TB-2026-002',
                  notes: 'Verified receivable carryover',
                },
              },
            ],
          })
          .expect(201);

        const staged = await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/imports/${obVal.body.job.jobId}/execute`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', 'imp-ob-stage')
          .send({ proceedWithValidRows: true })
          .expect(200);

        assert.equal(staged.body.job.status, 'pending_owner_approval');

        const ledgerBeforeApproval = await adminDb
          .collection('tenants/ten-alpha/ledgerEntries')
          .get();
        assert.equal(ledgerBeforeApproval.size, 0);

        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/imports/${obVal.body.job.jobId}/approve`)
          .set('Authorization', `Bearer ${staffToken}`)
          .set('Idempotency-Key', 'imp-ob-approve-denied')
          .send({
            confirmApproval: true,
            approvalReason: 'Staff should never be allowed to approve',
          })
          .expect(403);

        const approved = await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/imports/${obVal.body.job.jobId}/approve`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('Idempotency-Key', 'imp-ob-approve-owner')
          .send({
            confirmApproval: true,
            approvalReason: 'Reconciled with closing trial balance 2026-12-01',
          })
          .expect(200);

        assert.equal(approved.body.job.status, 'completed');
        assert.equal(approved.body.job.summary.importedCount, 2);

        const reconRes = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/billing/reconciliation')
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(200);

        const recon = billingReconciliationResponseSchema.parse(reconRes.body);
        assert.equal(recon.reconciliation.healthy, true);
        assert.equal(recon.reconciliation.summary.issueCount, 0);
      }
    );

    await t.test(
      '6. Branch-scope isolation and import history / audit trail',
      async () => {
        const branchesSnap = await adminDb
          .collection('tenants/ten-alpha/branches')
          .get();
        const dubaiBranch = branchesSnap.docs.find(
          (doc) => doc.data().code === 'dxb-m'
        );
        assert.ok(dubaiBranch);

        const now = Timestamp.now();
        await adminDb.doc('tenants/ten-alpha/roles/branch-importer').set({
          roleId: 'branch-importer',
          tenantId: 'ten-alpha',
          name: 'Branch Importer',
          isSystem: false,
          permissions: ['tenant:branches:read', 'tenant:customers:write'],
          catalogVersion: 1,
          status: 'active',
          createdByUid: 'syn-tenant-a-owner',
          createdAt: now,
          updatedAt: now,
        });
        await adminDb.doc('tenants/ten-alpha/memberships/syn-dual-user').set({
          uid: 'syn-dual-user',
          tenantId: 'ten-alpha',
          roleId: 'branch-importer',
          status: 'active',
          scope: { type: 'branches', branchIds: [dubaiBranch.id] },
          invitedByUid: 'syn-tenant-a-owner',
          createdAt: now,
          updatedAt: now,
        });

        const scopedVal = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/imports/validate')
          .set('Authorization', `Bearer ${staffToken}`)
          .send({
            importType: 'customers',
            fileName: 'scoped.csv',
            columnMapping: {
              headers: ['fullName', 'email', 'phone', 'branchName'],
              mapping: {
                fullName: 'fullName',
                email: 'email',
                phone: 'phone',
                branchName: 'branchName',
              },
              excludedColumns: [],
            },
            options: {
              dateFormat: 'YYYY-MM-DD',
              defaultCountryCode: '+971',
            },
            rows: [
              {
                sourceLineNumber: 2,
                values: {
                  fullName: 'Out Of Scope Member',
                  email: 'oos@example.com',
                  phone: '0502223333',
                  branchName: 'Abu Dhabi Corniche',
                },
              },
            ],
          })
          .expect(201);

        assert.equal(scopedVal.body.job.summary.failedCount, 1);
        assert.ok(
          scopedVal.body.rows[0].errors.some(
            (e: { code: string }) => e.code === 'BRANCH_OUT_OF_SCOPE'
          )
        );

        const historyRes = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/imports')
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(200);
        assert.ok(historyRes.body.data.length >= 6);

        const firstJobId = historyRes.body.data[0].jobId as string;
        const detailRes = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/imports/${firstJobId}`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(200);
        assert.equal(detailRes.body.job.jobId, firstJobId);
      }
    );
  } finally {
    await app.close();
    await deleteApp(helperApp);
  }
});
