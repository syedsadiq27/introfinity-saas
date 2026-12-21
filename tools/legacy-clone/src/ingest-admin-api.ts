import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

const API_BASE_URL = process.env.API_BASE_URL?.trim() || 'http://127.0.0.1:3001';
const AUTH_EMULATOR_HOST =
  process.env.FIREBASE_AUTH_EMULATOR_HOST?.trim() || '127.0.0.1:9099';
const ADMIN_EMAIL =
  process.env.PLATFORM_ADMIN_EMAIL?.trim() || 'admin@synthetic.example';
const ADMIN_PASSWORD =
  process.env.LOCAL_EMULATOR_PASSWORD?.trim() || 'LocalTestPassword123!';
const TENANT_ID = process.env.REHEARSAL_TENANT_ID?.trim() || 'ten-mig-fnf';
const TENANT_SLUG = 'fit-n-fast-migration';
const OWNER_UID = 'syn-mig-fnf-owner';
const OWNER_EMAIL = 'owner-mig@synthetic.example';
const SOURCE_SYSTEM = 'fast-n-fit-legacy';
const IMPORT_BATCH_SIZE = 500;
const MIGRATION_EPOCH = Timestamp.fromDate(
  new Date('2026-01-01T00:00:00.000Z')
);

const OPERATIONAL_FINANCIAL_COLLECTIONS = [
  'invoices',
  'invoiceProjections',
  'payments',
  'paymentProjections',
  'paymentAllocations',
  'customerBillingAccounts',
  'ledgerEntries',
  'creditNotes',
  'creditNoteProjections',
  'refunds',
  'billingSequences',
  'billingSourceLocks',
  'billingInvoiceNumberIndex',
] as const;

type ParsedRow = {
  sourceLineNumber: number;
  values: Record<string, string>;
};

type ParsedCsv = {
  headers: string[];
  rows: ParsedRow[];
};

type ImportSummary = {
  totalRecords: number;
  readyCount: number;
  importedCount: number;
  alreadyImportedCount: number;
  failedCount: number;
  warningCount: number;
};

type ValidateResponse = {
  job: {
    jobId: string;
    summary: ImportSummary;
    financialControlTotals: Array<{
      currency: string;
      rowCount: number;
      totalAmountMinor: number;
      receivableMinor: number;
      customerCreditMinor: number;
    }>;
  };
  columnErrors: Array<{ field: string; code: string; message: string }>;
  rows: Array<{
    sourceLineNumber: number;
    status: string;
    errors: Array<{ field: string; code: string; message: string }>;
  }>;
};

type ExecuteResponse = {
  job: {
    jobId: string;
    status: string;
    summary: ImportSummary;
  };
  rows: Array<{
    sourceLineNumber: number;
    outcome: string;
    errors: Array<{ field: string; code: string; message: string }>;
  }>;
};

function parseCsvWithLines(text: string): ParsedCsv {
  const normalized = text.replace(/^\uFEFF/, '');
  const records: Array<{ lineNumber: number; cells: string[] }> = [];
  let currentCells: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let currentLine = 1;
  let recordStartLine = 1;
  let atRecordStart = true;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]!;
    const next = normalized[i + 1];

    if (atRecordStart && ch !== '\r' && ch !== '\n') {
      recordStartLine = currentLine;
      atRecordStart = false;
    }

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else if (ch === '\r' && next === '\n') {
        currentField += '\n';
        currentLine += 1;
        i += 1;
      } else if (ch === '\n' || ch === '\r') {
        currentField += '\n';
        currentLine += 1;
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentCells.push(currentField);
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentCells.push(currentField);
      if (currentCells.some((c) => c.trim().length > 0)) {
        records.push({ lineNumber: recordStartLine, cells: currentCells });
      }
      currentCells = [];
      currentField = '';
      currentLine += 1;
      atRecordStart = true;
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      currentCells.push(currentField);
      if (currentCells.some((c) => c.trim().length > 0)) {
        records.push({ lineNumber: recordStartLine, cells: currentCells });
      }
      currentCells = [];
      currentField = '';
      currentLine += 1;
      atRecordStart = true;
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentCells.length > 0) {
    currentCells.push(currentField);
    if (currentCells.some((c) => c.trim().length > 0)) {
      records.push({ lineNumber: recordStartLine, cells: currentCells });
    }
  }

  const headers = (records[0]?.cells ?? []).map((h) => h.trim());
  const rows: ParsedRow[] = records.slice(1).map((record) => {
    const values: Record<string, string> = {};
    for (let i = 0; i < headers.length; i += 1) {
      values[headers[i]!] = record.cells[i] ?? '';
    }
    return { sourceLineNumber: record.lineNumber, values };
  });
  return { headers, rows };
}

function chunkRows<T>(rows: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += size) {
    chunks.push(rows.slice(i, i + size));
  }
  return chunks;
}

async function signInPlatformAdmin(): Promise<string> {
  const res = await fetch(
    `http://${AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: ADMIN_EMAIL,
        password: ADMIN_PASSWORD,
        returnSecureToken: true,
      }),
    }
  );
  if (!res.ok) {
    throw new Error(
      `Platform Admin sign-in failed for ${ADMIN_EMAIL} (${res.status}). Ensure local emulator & seed-demo are running.`
    );
  }
  const body = (await res.json()) as { idToken: string };
  return body.idToken;
}

async function apiPost<T>(
  path: string,
  token: string,
  body: Record<string, unknown>,
  idempotencyKey?: string
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  const payload = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  if (!res.ok) {
    throw new Error(
      `POST ${path} failed (${res.status}): ${JSON.stringify(payload)}`
    );
  }
  return payload as T;
}

async function deleteSubtree(
  db: FirebaseFirestore.Firestore,
  docRef: FirebaseFirestore.DocumentReference
): Promise<void> {
  const subs = await docRef.listCollections();
  for (const sub of subs) {
    const refs = await sub.listDocuments();
    for (const child of refs) {
      await deleteSubtree(db, child);
    }
  }
  await docRef.delete();
}

async function prepareCleanRehearsalTenant(params: {
  targetProjectId: string;
  tenantId: string;
  resetTenant: boolean;
}): Promise<void> {
  const appName = `ingest-api-${params.targetProjectId}`;
  const app =
    getApps().find((a) => a.name === appName) ??
    initializeApp({ projectId: params.targetProjectId }, appName);
  const db = getFirestore(app);
  const auth = getAuth(app);

  if (params.resetTenant) {
    await deleteSubtree(db, db.doc(`tenants/${params.tenantId}`));
    await db
      .doc(`users/${OWNER_UID}/tenantMemberships/${params.tenantId}`)
      .delete();
    await db.doc(`tenantSlugs/${TENANT_SLUG}`).delete();
  }

  try {
    await auth.getUser(OWNER_UID);
  } catch {
    await auth.createUser({
      uid: OWNER_UID,
      email: OWNER_EMAIL,
      emailVerified: true,
      displayName: 'Fit n Fast Migration Owner',
      password: ADMIN_PASSWORD,
    });
  }

  const userRef = db.doc(`users/${OWNER_UID}`);
  if (!(await userRef.get()).exists) {
    await userRef.create({
      uid: OWNER_UID,
      email: OWNER_EMAIL,
      displayName: 'Fit n Fast Migration Owner',
      status: 'active',
      createdAt: MIGRATION_EPOCH,
      updatedAt: MIGRATION_EPOCH,
    });
  }

  const tenantRef = db.doc(`tenants/${params.tenantId}`);
  if (!(await tenantRef.get()).exists) {
    await tenantRef.create({
      tenantId: params.tenantId,
      name: 'Fit n Fast (Migration Rehearsal)',
      slug: TENANT_SLUG,
      status: 'active',
      activeOwnerCount: 1,
      createdByUid: 'syn-platform-admin',
      createdAt: MIGRATION_EPOCH,
      updatedAt: MIGRATION_EPOCH,
    });
  }

  await db.doc(`tenantSlugs/${TENANT_SLUG}`).set(
    {
      slug: TENANT_SLUG,
      tenantId: params.tenantId,
      updatedAt: MIGRATION_EPOCH,
    },
    { merge: true }
  );

  await db.doc(`tenants/${params.tenantId}/settings/general`).set(
    {
      settingId: 'general',
      tenantId: params.tenantId,
      displayName: 'Fit n Fast',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      locale: 'en-IN',
      updatedByUid: OWNER_UID,
      updatedAt: MIGRATION_EPOCH,
    },
    { merge: true }
  );

  await db.doc(`tenants/${params.tenantId}/roles/owner`).set(
    {
      roleId: 'owner',
      tenantId: params.tenantId,
      name: 'Owner',
      isSystem: true,
      permissions: [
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
      ],
      catalogVersion: 1,
      status: 'active',
      createdByUid: 'syn-platform-admin',
      createdAt: MIGRATION_EPOCH,
      updatedAt: MIGRATION_EPOCH,
    },
    { merge: true }
  );

  await db.doc(`tenants/${params.tenantId}/subscriptions/current`).set(
    {
      subscriptionId: 'current',
      tenantId: params.tenantId,
      planCode: 'pro',
      status: 'active',
      enabledProducts: ['gym'],
      effectiveFrom: MIGRATION_EPOCH,
      effectiveUntil: null,
      updatedByUid: 'syn-platform-admin',
      updatedAt: MIGRATION_EPOCH,
    },
    { merge: true }
  );

  await db.doc(`tenants/${params.tenantId}/memberships/${OWNER_UID}`).set(
    {
      uid: OWNER_UID,
      tenantId: params.tenantId,
      roleId: 'owner',
      status: 'active',
      scope: { type: 'tenant' },
      invitedByUid: 'syn-platform-admin',
      createdAt: MIGRATION_EPOCH,
      updatedAt: MIGRATION_EPOCH,
    },
    { merge: true }
  );

  await db
    .doc(`users/${OWNER_UID}/tenantMemberships/${params.tenantId}`)
    .set(
      {
        tenantId: params.tenantId,
        staff: { status: 'active', roleId: 'owner' },
        customer: null,
        updatedAt: MIGRATION_EPOCH,
      },
      { merge: true }
    );
}

async function ingestCsvDataset(params: {
  token: string;
  tenantId: string;
  csvDir: string;
  fileName: string;
  endpointGroup: 'core' | 'gym';
  importType: string;
  passLabel: string;
  runNonce: string;
}): Promise<{
  importType: string;
  batchCount: number;
  totalRows: number;
  validatedReady: number;
  validatedAlreadyImported: number;
  validatedFailed: number;
  executedImported: number;
  executedAlreadyImported: number;
  executedFailed: number;
  financialControlTotals: Array<{
    currency: string;
    rowCount: number;
    totalAmountMinor: number;
  }>;
  jobIds: string[];
}> {
  const fullPath = resolve(params.csvDir, params.fileName);
  const parsed = parseCsvWithLines(readFileSync(fullPath, 'utf8'));
  const mapping: Record<string, string> = {};
  for (const h of parsed.headers) {
    mapping[h] = h;
  }

  const chunks = chunkRows(parsed.rows, IMPORT_BATCH_SIZE);
  const validatePath =
    params.endpointGroup === 'gym'
      ? `/v1/platform/tenants/${params.tenantId}/data/gym/imports/validate`
      : `/v1/platform/tenants/${params.tenantId}/data/imports/validate`;

  let validatedReady = 0;
  let validatedAlreadyImported = 0;
  let validatedFailed = 0;
  let executedImported = 0;
  let executedAlreadyImported = 0;
  let executedFailed = 0;
  const totalsByCurrency = new Map<
    string,
    { currency: string; rowCount: number; totalAmountMinor: number }
  >();
  const jobIds: string[] = [];

  for (let i = 0; i < chunks.length; i += 1) {
    const batchRows = chunks[i]!;
    const batchFileName =
      chunks.length > 1
        ? `${params.fileName} [batch ${i + 1}/${chunks.length}]`
        : params.fileName;

    const valRes = await apiPost<ValidateResponse>(validatePath, params.token, {
      importType: params.importType,
      fileName: batchFileName,
      columnMapping: {
        headers: parsed.headers,
        mapping,
        excludedColumns: [],
      },
      options: {
        dateFormat: 'YYYY-MM-DD',
        defaultCountryCode: '+91',
        defaultBranchName: null,
        sourceSystem: SOURCE_SYSTEM,
      },
      rows: batchRows,
    });

    if (valRes.columnErrors.length > 0) {
      throw new Error(
        `Column mapping errors for ${params.importType}: ${JSON.stringify(valRes.columnErrors)}`
      );
    }

    const failedValRows = valRes.rows.filter((r) => r.status === 'failed');
    if (failedValRows.length > 0) {
      throw new Error(
        `Validation failed on ${failedValRows.length} row(s) of ${params.importType} batch ${i + 1}: ${JSON.stringify(failedValRows.slice(0, 5))}`
      );
    }

    validatedReady += valRes.job.summary.readyCount;
    validatedAlreadyImported += valRes.job.summary.alreadyImportedCount;
    validatedFailed += valRes.job.summary.failedCount;
    jobIds.push(valRes.job.jobId);

    for (const total of valRes.job.financialControlTotals) {
      const existing = totalsByCurrency.get(total.currency) ?? {
        currency: total.currency,
        rowCount: 0,
        totalAmountMinor: 0,
      };
      existing.rowCount += total.rowCount;
      existing.totalAmountMinor += total.totalAmountMinor;
      totalsByCurrency.set(total.currency, existing);
    }

    const executePath =
      params.endpointGroup === 'gym'
        ? `/v1/platform/tenants/${params.tenantId}/data/gym/imports/${valRes.job.jobId}/execute`
        : `/v1/platform/tenants/${params.tenantId}/data/imports/${valRes.job.jobId}/execute`;

    const idemKey = createHash('sha256')
      .update(
        `${params.tenantId}:${params.importType}:${params.passLabel}:${params.runNonce}:b${i + 1}:${valRes.job.jobId}`
      )
      .digest('hex')
      .slice(0, 36);

    const execRes = await apiPost<ExecuteResponse>(
      executePath,
      params.token,
      {
        proceedWithValidRows: false,
        reason: `Phase 8A canonical rehearsal (${params.passLabel}) — Fit n Fast offline approval ONB-FNF-2026 [batch ${i + 1}/${chunks.length}]`,
      },
      idemKey
    );

    const failedExecRows = execRes.rows.filter((r) => r.outcome === 'failed');
    if (failedExecRows.length > 0) {
      throw new Error(
        `Execution failed on ${failedExecRows.length} row(s) of ${params.importType} batch ${i + 1}: ${JSON.stringify(failedExecRows.slice(0, 5))}`
      );
    }

    executedImported += execRes.job.summary.importedCount;
    executedAlreadyImported += execRes.job.summary.alreadyImportedCount;
    executedFailed += execRes.job.summary.failedCount;
  }

  return {
    importType: params.importType,
    batchCount: chunks.length,
    totalRows: parsed.rows.length,
    validatedReady,
    validatedAlreadyImported,
    validatedFailed,
    executedImported,
    executedAlreadyImported,
    executedFailed,
    financialControlTotals: Array.from(totalsByCurrency.values()),
    jobIds,
  };
}

export async function runCanonicalApiRehearsal(params: {
  targetProjectId: string;
  snapshotDir: string;
  csvDir?: string;
  tenantId?: string;
  resetTenant?: boolean;
}): Promise<void> {
  const tenantId = params.tenantId ?? TENANT_ID;
  const csvDir = params.csvDir ?? resolve(params.snapshotDir, 'canonical-csv');
  const resetTenant = params.resetTenant ?? true;

  await prepareCleanRehearsalTenant({
    targetProjectId: params.targetProjectId,
    tenantId,
    resetTenant,
  });

  const token = await signInPlatformAdmin();
  const runNonce = new Date().toISOString();

  const datasets: Array<{
    fileName: string;
    endpointGroup: 'core' | 'gym';
    importType: string;
  }> = [
    { fileName: 'branches.csv', endpointGroup: 'core', importType: 'branches' },
    {
      fileName: 'gym_plans.csv',
      endpointGroup: 'gym',
      importType: 'gym_plans',
    },
    {
      fileName: 'customers.csv',
      endpointGroup: 'core',
      importType: 'customers',
    },
    {
      fileName: 'gym_memberships.csv',
      endpointGroup: 'gym',
      importType: 'gym_memberships',
    },
    {
      fileName: 'historical_payments.csv',
      endpointGroup: 'core',
      importType: 'historical_payments',
    },
  ];

  const firstPass = [];
  for (const ds of datasets) {
    firstPass.push(
      await ingestCsvDataset({
        token,
        tenantId,
        csvDir,
        fileName: ds.fileName,
        endpointGroup: ds.endpointGroup,
        importType: ds.importType,
        passLabel: 'pass-1-initial',
        runNonce,
      })
    );
  }

  const secondPass = [];
  for (const ds of datasets) {
    secondPass.push(
      await ingestCsvDataset({
        token,
        tenantId,
        csvDir,
        fileName: ds.fileName,
        endpointGroup: ds.endpointGroup,
        importType: ds.importType,
        passLabel: 'pass-2-idempotency-repeat',
        runNonce,
      })
    );
  }

  const appName = `ingest-api-${params.targetProjectId}`;
  const db = getFirestore(getApps().find((a) => a.name === appName)!);

  const [
    branchesSnap,
    branchCodesSnap,
    plansSnap,
    customersSnap,
    membershipsSnap,
    historySnap,
    receiptsSnap,
  ] = await Promise.all([
    db.collection(`tenants/${tenantId}/branches`).get(),
    db.collection(`tenants/${tenantId}/branchCodes`).get(),
    db.collection(`tenants/${tenantId}/gymPlans`).get(),
    db.collection(`tenants/${tenantId}/customers`).get(),
    db.collection(`tenants/${tenantId}/gymMemberships`).get(),
    db.collection(`tenants/${tenantId}/gymMembershipHistory`).get(),
    db.collection(`tenants/${tenantId}/historicalReceipts`).get(),
  ]);

  let membershipEventSubdocs = 0;
  for (const memDoc of membershipsSnap.docs) {
    const eventsSnap = await memDoc.ref.collection('events').get();
    membershipEventSubdocs += eventsSnap.size;
  }

  let linkedReceiptsCount = 0;
  let unresolvedOrphanCount = 0;
  let totalAmountMinor = 0;
  let totalAmountPaidMinor = 0;
  for (const doc of receiptsSnap.docs) {
    const d = doc.data() as Record<string, unknown>;
    if (d.resolutionStatus === 'linked') {
      linkedReceiptsCount += 1;
    } else if (d.resolutionStatus === 'unresolved_orphan_customer') {
      unresolvedOrphanCount += 1;
    }
    totalAmountMinor += Number(d.amountMinor ?? 0);
    totalAmountPaidMinor += Number(d.amountPaidMinor ?? 0);
  }

  const operationalFinancialCounts: Record<string, number> = {};
  for (const col of OPERATIONAL_FINANCIAL_COLLECTIONS) {
    const snap = await db.collection(`tenants/${tenantId}/${col}`).get();
    operationalFinancialCounts[col] = snap.size;
  }

  const activeCustomers = customersSnap.docs.filter(
    (d) => d.get('status') === 'active'
  ).length;
  const archivedCustomers = customersSnap.docs.filter(
    (d) => d.get('status') === 'archived'
  ).length;
  const customersWithPhotoCrop = customersSnap.docs.filter((d) => {
    const crop = d.get('photoCrop') as Record<string, unknown> | null;
    return (
      crop &&
      (crop.x !== 0 || crop.y !== 0 || crop.width !== 100 || crop.height !== 100)
    );
  }).length;

  const repeatImportIdempotent = secondPass.every(
    (entry) =>
      entry.executedImported === 0 &&
      entry.executedFailed === 0 &&
      entry.executedAlreadyImported === entry.totalRows
  );
  const allOperationalEmpty = Object.values(operationalFinancialCounts).every(
    (n) => n === 0
  );

  const report = {
    action: 'ingest-api',
    tenantId,
    apiBaseUrl: API_BASE_URL,
    sourceSystem: SOURCE_SYSTEM,
    firstPass,
    secondPass,
    repeatImportIdempotent,
    verifiedFirestoreCounts: {
      branches: branchesSnap.size,
      branchCodes: branchCodesSnap.size,
      gymPlans: plansSnap.size,
      customers: customersSnap.size,
      activeCustomers,
      archivedCustomers,
      customersWithCustomPhotoCrop: customersWithPhotoCrop,
      gymMemberships: membershipsSnap.size,
      gymMembershipEventSubdocs: membershipEventSubdocs,
      gymMembershipHistory: historySnap.size,
      historicalReceipts: receiptsSnap.size,
      linkedReceiptsCount,
      unresolvedOrphanCount,
      historicalAmountMinor: totalAmountMinor,
      historicalAmountPaidMinor: totalAmountPaidMinor,
      historicalAmountFormattedINR: `₹${(totalAmountPaidMinor / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    },
    operationalFinancialCounts,
    allOperationalFinancialCollectionsEmpty: allOperationalEmpty,
  };

  const reportPath = resolve(
    params.snapshotDir,
    'canonical-api-rehearsal-report.json'
  );
  writeFileSync(reportPath, JSON.stringify(report, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ reportPath, ...report }, null, 2));

  if (!repeatImportIdempotent) {
    throw new Error('Repeat-import idempotency check failed!');
  }
  if (!allOperationalEmpty) {
    throw new Error('Operational financial collections are NOT empty!');
  }
  if (
    customersSnap.size !== 614 ||
    membershipsSnap.size !== 602 ||
    membershipEventSubdocs !== 602 ||
    historySnap.size !== 602 ||
    receiptsSnap.size !== 174 ||
    totalAmountPaidMinor !== 39085000
  ) {
    throw new Error(
      `Canonical import parity mismatch: ${JSON.stringify(report.verifiedFirestoreCounts)}`
    );
  }
}
