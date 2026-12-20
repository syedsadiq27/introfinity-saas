import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import type { EncodedValue } from './codec.js';
import { readSnapshot } from './snapshot-io.js';

const TARGET_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID?.trim() || 'demo-fast-and-fit';
const TENANT_ID = 'ten-mig-fnf';
const OWNER_UID = 'syn-mig-fnf-owner';
const OWNER_EMAIL = 'owner-mig@synthetic.example';
const OWNER_PASSWORD = 'LocalTestPassword123!';
const TENANT_CURRENCY = 'INR';
const TENANT_TIMEZONE = 'Asia/Kolkata';
const TENANT_LOCALE = 'en-IN';
const REHEARSAL_AS_OF_DATE = '2026-12-20';
const MIGRATION_EPOCH = Timestamp.fromDate(new Date('2026-01-01T00:00:00.000Z'));

const REAL_BRANCH_IDS = new Set([
  'aP7ZgVAb0850XH5gdIRP',
  'eToUj1NOAmjypayd0Cn5',
]);
const ONE_TIME_FEE_CATEGORY_ID = '410niNvfue8Yaqv8hhkj';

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

type PlainDoc = {
  id: string;
  data: Record<string, unknown>;
};

type WriteCounts = {
  created: number;
  noop: number;
  conflicts: number;
};

type ImmutabilityConflict = {
  path: string;
  reason: string;
};

type ExceptionEntry = {
  collection: string;
  legacyId: string;
  disposition: 'quarantined' | 'excluded' | 'deferred';
  reasonCode: string;
  detail: string;
};

type ExcludedActiveMembership = {
  legacyCustomerId: string;
  legacyBranchId: string | null;
  branchName: string;
  legacyPlanId: string | null;
  legacyPlanName: string | null;
  expirationDate: string;
  reasonCode: string;
  customerMigrated: boolean;
};

function unwrapEncoded(value: EncodedValue): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(unwrapEncoded);
  }
  if ('__type' in value) {
    if (value.__type === 'timestamp') {
      return new Timestamp(Number(value.seconds), Number(value.nanoseconds));
    }
    if (value.__type === 'reference') {
      return String(value.path);
    }
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = unwrapEncoded(v);
  }
  return out;
}

function formatDateInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

function toDateOnlyInZone(value: unknown, timeZone: string): string | null {
  if (value instanceof Timestamp) {
    return formatDateInTimeZone(value.toDate(), timeZone);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    if (trimmed) {
      const parsed = new Date(trimmed);
      if (!Number.isNaN(parsed.getTime())) {
        return formatDateInTimeZone(parsed, timeZone);
      }
    }
  }
  return null;
}

function toTimestampOrNull(value: unknown): Timestamp | null {
  if (value instanceof Timestamp) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value.trim());
    if (!Number.isNaN(parsed.getTime())) {
      return Timestamp.fromDate(parsed);
    }
  }
  return null;
}

function normalizePhoneForIndia(raw: unknown): {
  valid: boolean;
  e164: string | null;
  normalizedNational: boolean;
  reason?: string;
} {
  const s = String(raw ?? '').trim();
  if (!s) {
    return { valid: false, e164: null, normalizedNational: false, reason: 'EMPTY_PHONE' };
  }
  if (/^\+[1-9]\d{6,14}$/.test(s)) {
    return { valid: true, e164: s, normalizedNational: false };
  }
  if (/^\d{10}$/.test(s)) {
    return { valid: true, e164: `+91${s}`, normalizedNational: true };
  }
  return {
    valid: false,
    e164: null,
    normalizedNational: false,
    reason: 'MALFORMED_PHONE',
  };
}

function normalizeCrop(value: unknown): {
  x: number;
  y: number;
  width: number;
  height: number;
} | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  const { x, y, width, height } = raw;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number'
  ) {
    return null;
  }
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    x < 0 ||
    y < 0 ||
    width < 1 ||
    height < 1 ||
    x + width > 100.01 ||
    y + height > 100.01
  ) {
    return null;
  }
  return {
    x: Math.min(100, Math.max(0, x)),
    y: Math.min(100, Math.max(0, y)),
    width: Math.min(100 - Math.min(100, Math.max(0, x)), width),
    height: Math.min(100 - Math.min(100, Math.max(0, y)), height),
  };
}

function slugifyCode(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

function canonicalize(value: unknown): unknown {
  if (value instanceof Timestamp) {
    return { __ts: [value.seconds, value.nanoseconds] };
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry !== undefined) {
      sorted[key] = canonicalize(entry);
    }
  }
  return sorted;
}

function canonicalString(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

async function writeImmutableDoc(
  ref: FirebaseFirestore.DocumentReference,
  payload: Record<string, unknown>,
  counts: WriteCounts,
  conflicts: ImmutabilityConflict[]
): Promise<boolean> {
  const existing = await ref.get();
  if (!existing.exists) {
    await ref.create(payload);
    counts.created += 1;
    return true;
  }
  const existingCanon = canonicalString(existing.data() ?? {});
  const desiredCanon = canonicalString(payload);
  if (existingCanon === desiredCanon) {
    counts.noop += 1;
    return true;
  }
  counts.conflicts += 1;
  conflicts.push({
    path: ref.path,
    reason: 'IMMUTABILITY_CONFLICT_EXISTING_RECORD_DIFFERS',
  });
  return false;
}

async function ensureMigrationTenant(
  db: FirebaseFirestore.Firestore,
  auth: ReturnType<typeof getAuth>,
  counts: WriteCounts,
  conflicts: ImmutabilityConflict[]
): Promise<void> {
  try {
    await auth.getUser(OWNER_UID);
  } catch {
    await auth.createUser({
      uid: OWNER_UID,
      email: OWNER_EMAIL,
      emailVerified: true,
      displayName: 'Fit n Fast Migration Owner',
      password: OWNER_PASSWORD,
    });
  }

  await writeImmutableDoc(
    db.doc(`users/${OWNER_UID}`),
    {
      uid: OWNER_UID,
      email: OWNER_EMAIL,
      displayName: 'Fit n Fast Migration Owner',
      status: 'active',
      createdAt: MIGRATION_EPOCH,
      updatedAt: MIGRATION_EPOCH,
    },
    counts,
    conflicts
  );

  await writeImmutableDoc(
    db.doc(`tenants/${TENANT_ID}`),
    {
      tenantId: TENANT_ID,
      name: 'Fit n Fast (Migration Rehearsal)',
      slug: 'fit-n-fast-migration',
      status: 'active',
      activeOwnerCount: 1,
      createdByUid: 'syn-platform-admin',
      createdAt: MIGRATION_EPOCH,
      updatedAt: MIGRATION_EPOCH,
    },
    counts,
    conflicts
  );

  await writeImmutableDoc(
    db.doc(`tenants/${TENANT_ID}/settings/general`),
    {
      settingId: 'general',
      tenantId: TENANT_ID,
      displayName: 'Fit n Fast',
      timezone: TENANT_TIMEZONE,
      currency: TENANT_CURRENCY,
      locale: TENANT_LOCALE,
      updatedByUid: OWNER_UID,
      updatedAt: MIGRATION_EPOCH,
    },
    counts,
    conflicts
  );

  await writeImmutableDoc(
    db.doc(`tenants/${TENANT_ID}/roles/owner`),
    {
      roleId: 'owner',
      tenantId: TENANT_ID,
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
    counts,
    conflicts
  );

  await writeImmutableDoc(
    db.doc(`tenants/${TENANT_ID}/subscriptions/current`),
    {
      subscriptionId: 'current',
      tenantId: TENANT_ID,
      planCode: 'pro',
      status: 'active',
      enabledProducts: ['gym'],
      effectiveFrom: MIGRATION_EPOCH,
      effectiveUntil: null,
      updatedByUid: 'syn-platform-admin',
      updatedAt: MIGRATION_EPOCH,
    },
    counts,
    conflicts
  );

  await writeImmutableDoc(
    db.doc(`tenants/${TENANT_ID}/memberships/${OWNER_UID}`),
    {
      uid: OWNER_UID,
      tenantId: TENANT_ID,
      roleId: 'owner',
      status: 'active',
      scope: { type: 'tenant' },
      invitedByUid: 'syn-platform-admin',
      createdAt: MIGRATION_EPOCH,
      updatedAt: MIGRATION_EPOCH,
    },
    counts,
    conflicts
  );

  await writeImmutableDoc(
    db.doc(`users/${OWNER_UID}/tenantMemberships/${TENANT_ID}`),
    {
      tenantId: TENANT_ID,
      staff: { status: 'active', roleId: 'owner' },
      customer: null,
      updatedAt: MIGRATION_EPOCH,
    },
    counts,
    conflicts
  );
}

async function computeCollectionChecksum(
  db: FirebaseFirestore.Firestore,
  collectionPath: string
): Promise<{ count: number; sha256: string }> {
  const snap = await db.collection(collectionPath).get();
  const docs = snap.docs
    .map((d) => ({ id: d.id, data: canonicalize(d.data()) }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const sha256 = createHash('sha256')
    .update(JSON.stringify(docs))
    .digest('hex');
  return { count: docs.length, sha256 };
}

export async function runRehearsal(snapshotDir: string): Promise<void> {
  const snapshot = await readSnapshot(snapshotDir);
  const appName = `rehearse-${TARGET_PROJECT_ID}`;
  const app =
    getApps().find((candidate) => candidate.name === appName) ??
    initializeApp({ projectId: TARGET_PROJECT_ID }, appName);
  const db = getFirestore(app);
  const auth = getAuth(app);

  const byCol: Record<string, PlainDoc[]> = {};
  for (const docEntry of snapshot.documents) {
    if (!docEntry.exists || docEntry.data === null) {
      continue;
    }
    const col = docEntry.path.split('/')[0] ?? '';
    const decoded = unwrapEncoded(docEntry.data) as Record<string, unknown>;
    (byCol[col] ??= []).push({ id: docEntry.id, data: decoded });
  }

  const branches = byCol.branches ?? [];
  const categories = byCol.categories ?? [];
  const plans = byCol.plans ?? [];
  const customers = byCol.customers ?? [];
  const payments = byCol.payments ?? [];
  const auditLogs = byCol.auditLogs ?? [];
  const users = byCol.users ?? [];

  const categoryMap = new Map(
    categories.map((c) => [c.id, String(c.data.name ?? '')])
  );
  const sourceBranchMap = new Map(branches.map((b) => [b.id, b.data]));
  const sourcePlanMap = new Map(plans.map((p) => [p.id, p.data]));
  const sourceCustomerMap = new Map(customers.map((c) => [c.id, c.data]));

  const paymentsByCustomer = new Map<string, PlainDoc[]>();
  for (const pay of payments) {
    const cid = String(pay.data.customerId ?? '');
    const list = paymentsByCustomer.get(cid) ?? [];
    list.push(pay);
    paymentsByCustomer.set(cid, list);
  }

  const writeCounts: Record<string, WriteCounts> = {
    tenantBootstrap: { created: 0, noop: 0, conflicts: 0 },
    branches: { created: 0, noop: 0, conflicts: 0 },
    gymPlans: { created: 0, noop: 0, conflicts: 0 },
    customers: { created: 0, noop: 0, conflicts: 0 },
    gymMemberships: { created: 0, noop: 0, conflicts: 0 },
    gymMembershipHistory: { created: 0, noop: 0, conflicts: 0 },
    historicalReceipts: { created: 0, noop: 0, conflicts: 0 },
  };
  const immutabilityConflicts: ImmutabilityConflict[] = [];
  const exceptions: ExceptionEntry[] = [];
  const excludedActiveMemberships: ExcludedActiveMembership[] = [];

  await ensureMigrationTenant(
    db,
    auth,
    writeCounts.tenantBootstrap,
    immutabilityConflicts
  );

  const migratedBranchIdByLegacy = new Map<string, string>();
  for (const b of branches) {
    const name = String(b.data.name ?? '');
    const currency =
      typeof b.data.currency === 'string' && b.data.currency.trim()
        ? b.data.currency.trim().toUpperCase()
        : null;
    if (!REAL_BRANCH_IDS.has(b.id) || !currency) {
      exceptions.push({
        collection: 'branches',
        legacyId: b.id,
        disposition: 'excluded',
        reasonCode: !REAL_BRANCH_IDS.has(b.id)
          ? 'EXCLUDED_TEST_BRANCH'
          : 'MISSING_BRANCH_CURRENCY',
        detail: `Branch "${name}" excluded from operational records`,
      });
      continue;
    }
    const targetBranchId = `br_${b.id}`;
    const code = slugifyCode(name);
    const timezone =
      typeof b.data.timezone === 'string' && b.data.timezone.trim()
        ? b.data.timezone.trim()
        : TENANT_TIMEZONE;

    await writeImmutableDoc(
      db.doc(`tenants/${TENANT_ID}/branches/${targetBranchId}`),
      {
        branchId: targetBranchId,
        tenantId: TENANT_ID,
        name,
        code,
        location: typeof b.data.location === 'string' ? b.data.location : '',
        managerName:
          typeof b.data.manager === 'string' && b.data.manager.trim()
            ? b.data.manager.trim()
            : null,
        phone: null,
        timezone,
        currency,
        locale: TENANT_LOCALE,
        logoAssetPath: null,
        status: 'active',
        legacyBranchId: b.id,
        createdByUid: OWNER_UID,
        updatedByUid: OWNER_UID,
        createdAt: MIGRATION_EPOCH,
        updatedAt: MIGRATION_EPOCH,
      },
      writeCounts.branches,
      immutabilityConflicts
    );
    await writeImmutableDoc(
      db.doc(`tenants/${TENANT_ID}/branchCodes/${code}`),
      {
        code,
        branchId: targetBranchId,
        createdAt: MIGRATION_EPOCH,
      },
      writeCounts.branches,
      immutabilityConflicts
    );
    migratedBranchIdByLegacy.set(b.id, targetBranchId);
  }

  const migratedPlanByLegacy = new Map<
    string,
    {
      planId: string;
      legacyBranchId: string;
      branchId: string;
      name: string;
      category: string | null;
      durationMonths: number;
      priceMinor: number;
      currency: string;
      features: string[];
    }
  >();

  for (const p of plans) {
    const name = String(p.data.name ?? '');
    const legacyBranchId = String(p.data.branchId ?? '');
    const categoryId = String(p.data.categoryId ?? '');
    const rawDuration = p.data.durationMonths;
    const rawPrice = p.data.price;

    if (!legacyBranchId && (rawDuration === undefined || rawDuration === null)) {
      exceptions.push({
        collection: 'plans',
        legacyId: p.id,
        disposition: 'quarantined',
        reasonCode: 'MISSING_DURATION_AND_BRANCH',
        detail: `Plan "${name}" has missing durationMonths and empty branchId (price=${String(rawPrice)})`,
      });
      continue;
    }

    if (!REAL_BRANCH_IDS.has(legacyBranchId)) {
      exceptions.push({
        collection: 'plans',
        legacyId: p.id,
        disposition: 'excluded',
        reasonCode: 'EXCLUDED_TEST_OR_ORPHAN_PLAN',
        detail: `Plan "${name}" belongs to excluded/orphan branch "${legacyBranchId}"`,
      });
      continue;
    }

    if (categoryId === ONE_TIME_FEE_CATEGORY_ID) {
      exceptions.push({
        collection: 'plans',
        legacyId: p.id,
        disposition: 'deferred',
        reasonCode: 'ONE_TIME_REGISTRATION_FEE_DEFERRED',
        detail: `One-time fee plan "${name}" (price=${String(rawPrice)}) deferred from recurring gymPlans`,
      });
      continue;
    }

    if (
      typeof rawDuration !== 'number' ||
      !Number.isInteger(rawDuration) ||
      rawDuration < 1 ||
      rawDuration > 120
    ) {
      exceptions.push({
        collection: 'plans',
        legacyId: p.id,
        disposition: 'quarantined',
        reasonCode: 'INVALID_PLAN_DURATION',
        detail: `Plan "${name}" has invalid durationMonths=${String(rawDuration)}`,
      });
      continue;
    }

    if (typeof rawPrice !== 'number' || !Number.isFinite(rawPrice) || rawPrice < 0) {
      exceptions.push({
        collection: 'plans',
        legacyId: p.id,
        disposition: 'quarantined',
        reasonCode: 'INVALID_PLAN_PRICE',
        detail: `Plan "${name}" has non-numeric or negative price=${String(rawPrice)}`,
      });
      continue;
    }

    const targetBranchId = migratedBranchIdByLegacy.get(legacyBranchId)!;
    const targetPlanId = `plan_${p.id}`;
    const priceMinor = Math.round(rawPrice * 100);
    const categoryName = categoryMap.get(categoryId) ?? null;
    const features = Array.isArray(p.data.features)
      ? p.data.features.map(String).filter(Boolean)
      : [];

    await writeImmutableDoc(
      db.doc(`tenants/${TENANT_ID}/gymPlans/${targetPlanId}`),
      {
        planId: targetPlanId,
        tenantId: TENANT_ID,
        branchId: targetBranchId,
        name,
        description: null,
        category: categoryName,
        durationMonths: rawDuration,
        priceMinor,
        currency: TENANT_CURRENCY,
        features,
        status: 'active',
        archivedAt: null,
        archivedByUid: null,
        legacyPlanId: p.id,
        createdByUid: OWNER_UID,
        updatedByUid: OWNER_UID,
        createdAt: MIGRATION_EPOCH,
        updatedAt: MIGRATION_EPOCH,
      },
      writeCounts.gymPlans,
      immutabilityConflicts
    );

    migratedPlanByLegacy.set(p.id, {
      planId: targetPlanId,
      legacyBranchId,
      branchId: targetBranchId,
      name,
      category: categoryName,
      durationMonths: rawDuration,
      priceMinor,
      currency: TENANT_CURRENCY,
      features,
    });
  }

  const ownerPlanMappings: Record<string, string> = {};
  const mappingsPath = process.env.OWNER_PLAN_MAPPINGS_PATH?.trim();
  if (mappingsPath && existsSync(mappingsPath)) {
    Object.assign(
      ownerPlanMappings,
      JSON.parse(readFileSync(mappingsPath, 'utf8')) as Record<string, string>
    );
  }

  const migratedCustomerIdByLegacy = new Map<string, string>();
  const customerMetrics = {
    normalizedNationalPhones: 0,
    activeMigrated: 0,
    archivedMigrated: 0,
    missingDateJoined: 0,
    validPhotoCropsPreserved: 0,
    invalidPhotoCropsDropped: 0,
  };
  const conflictCounts = {
    expirationDateVsExpiresOn: 0,
    expirationDateVsLatestPaymentPeriodEnd: 0,
    customerPlanVsLatestPaymentPlan: 0,
    ambiguousCrossBranchPlanAssignment: 0,
    missingMembershipStartDate: 0,
  };

  for (const c of customers) {
    const d = c.data;
    const legacyBranchId =
      typeof d.branchId === 'string' && d.branchId.trim() ? d.branchId.trim() : null;
    const legacyPlanId =
      typeof d.planId === 'string' && d.planId.trim() ? d.planId.trim() : null;
    const isArchived =
      d.lifecycleStatus === 'archived' || d.deleted === true || Boolean(d.deletedAt);
    const expDate = toDateOnlyInZone(d.expirationDate, TENANT_TIMEZONE);
    const expiresOn = toDateOnlyInZone(d.expiresOn, TENANT_TIMEZONE);
    const isCurrentlyActiveMembership =
      !isArchived && Boolean(expDate && expDate >= REHEARSAL_AS_OF_DATE);

    const recordExcludedActive = (reasonCode: string, customerMigrated: boolean) => {
      if (!isCurrentlyActiveMembership || !expDate) {
        return;
      }
      const bName = legacyBranchId
        ? String(sourceBranchMap.get(legacyBranchId)?.name ?? `ORPHAN(${legacyBranchId})`)
        : 'MISSING';
      const pName = legacyPlanId
        ? String(sourcePlanMap.get(legacyPlanId)?.name ?? `ORPHAN(${legacyPlanId})`)
        : null;
      excludedActiveMemberships.push({
        legacyCustomerId: c.id,
        legacyBranchId,
        branchName: bName,
        legacyPlanId,
        legacyPlanName: pName,
        expirationDate: expDate,
        reasonCode,
        customerMigrated,
      });
    };

    if (legacyBranchId === 'sdxOIUiqjnho1yt1akTT') {
      exceptions.push({
        collection: 'customers',
        legacyId: c.id,
        disposition: 'excluded',
        reasonCode: 'EXCLUDED_TEST_CUSTOMER',
        detail: 'Customer belongs to excluded test branch',
      });
      continue;
    }

    if (!legacyBranchId || !migratedBranchIdByLegacy.has(legacyBranchId)) {
      exceptions.push({
        collection: 'customers',
        legacyId: c.id,
        disposition: 'quarantined',
        reasonCode: 'ORPHAN_BRANCH',
        detail: `Customer references missing/orphan branchId=${String(legacyBranchId)}`,
      });
      recordExcludedActive('CUSTOMER_QUARANTINED_ORPHAN_BRANCH', false);
      continue;
    }

    const phoneNorm = normalizePhoneForIndia(d.phone);
    if (!phoneNorm.valid || !phoneNorm.e164) {
      exceptions.push({
        collection: 'customers',
        legacyId: c.id,
        disposition: 'quarantined',
        reasonCode: phoneNorm.reason ?? 'MALFORMED_PHONE',
        detail: `Customer phone failed E.164 validation`,
      });
      recordExcludedActive('CUSTOMER_QUARANTINED_MALFORMED_PHONE', false);
      continue;
    }
    if (phoneNorm.normalizedNational) {
      customerMetrics.normalizedNationalPhones += 1;
    }

    const targetBranchId = migratedBranchIdByLegacy.get(legacyBranchId)!;
    const targetCustomerId = `cust_${c.id}`;
    const dateJoined = toDateOnlyInZone(d.dateJoined, TENANT_TIMEZONE);
    if (!dateJoined) {
      customerMetrics.missingDateJoined += 1;
    }
    const createdAtTs =
      toTimestampOrNull(d.createdAt) ??
      toTimestampOrNull(d.dateJoined) ??
      toTimestampOrNull(d.updatedAt) ??
      MIGRATION_EPOCH;
    const updatedAtTs = toTimestampOrNull(d.updatedAt) ?? createdAtTs;
    const archivedAtTs = isArchived
      ? toTimestampOrNull(d.deletedAt) ?? updatedAtTs
      : null;

    let photoCrop: { x: number; y: number; width: number; height: number } | null =
      null;
    if (d.photoCrop !== undefined && d.photoCrop !== null) {
      photoCrop = normalizeCrop(d.photoCrop);
      if (photoCrop) {
        customerMetrics.validPhotoCropsPreserved += 1;
      } else {
        customerMetrics.invalidPhotoCropsDropped += 1;
      }
    }

    await writeImmutableDoc(
      db.doc(`tenants/${TENANT_ID}/customers/${targetCustomerId}`),
      {
        customerId: targetCustomerId,
        tenantId: TENANT_ID,
        branchId: targetBranchId,
        fullName: String(d.name ?? '').trim() || `Member ${c.id.slice(0, 8)}`,
        phone: phoneNorm.e164,
        email: null,
        photoAssetPath: null,
        photoCrop,
        dateJoined: dateJoined ?? '',
        dateJoinedMissingInLegacy: !dateJoined,
        status: isArchived ? 'archived' : 'active',
        archivedAt: archivedAtTs,
        archivedByUid: isArchived ? OWNER_UID : null,
        linkedUid: null,
        linkedAt: null,
        legacyCustomerId: c.id,
        legacyHasImage: typeof d.image === 'string' && d.image.trim().length > 0,
        createdByUid: OWNER_UID,
        updatedByUid: OWNER_UID,
        createdAt: createdAtTs,
        updatedAt: updatedAtTs,
      },
      writeCounts.customers,
      immutabilityConflicts
    );

    migratedCustomerIdByLegacy.set(c.id, targetCustomerId);
    if (isArchived) {
      customerMetrics.archivedMigrated += 1;
    } else {
      customerMetrics.activeMigrated += 1;
    }

    if (expDate && expiresOn && expDate !== expiresOn) {
      conflictCounts.expirationDateVsExpiresOn += 1;
    }

    const custPayments = (paymentsByCustomer.get(c.id) ?? []).filter(
      (p) => p.data.status !== 'voided'
    );
    const sortedPays = [...custPayments].sort((a, b) => {
      const ta = toTimestampOrNull(a.data.paidAt ?? a.data.createdAt)?.toMillis() ?? 0;
      const tb = toTimestampOrNull(b.data.paidAt ?? b.data.createdAt)?.toMillis() ?? 0;
      return tb - ta;
    });
    const latestPay = sortedPays[0];
    if (latestPay) {
      const latestEnd = toDateOnlyInZone(latestPay.data.periodEnd, TENANT_TIMEZONE);
      if (expDate && latestEnd && expDate !== latestEnd) {
        conflictCounts.expirationDateVsLatestPaymentPeriodEnd += 1;
      }
      if (
        typeof latestPay.data.planId === 'string' &&
        legacyPlanId &&
        latestPay.data.planId !== legacyPlanId
      ) {
        conflictCounts.customerPlanVsLatestPaymentPlan += 1;
      }
    }

    if (!expDate) {
      exceptions.push({
        collection: 'memberships',
        legacyId: c.id,
        disposition: 'quarantined',
        reasonCode: 'MISSING_EXPIRATION_DATE',
        detail: 'Customer has no valid expirationDate',
      });
      continue;
    }

    const mappedLegacyPlanId = ownerPlanMappings[c.id] ?? legacyPlanId;
    if (!mappedLegacyPlanId || !sourcePlanMap.has(mappedLegacyPlanId)) {
      exceptions.push({
        collection: 'memberships',
        legacyId: c.id,
        disposition: 'quarantined',
        reasonCode: 'ORPHAN_PLAN',
        detail: `Customer references missing/orphan planId=${String(mappedLegacyPlanId)}`,
      });
      recordExcludedActive('ORPHAN_PLAN', true);
      continue;
    }

    const migratedPlan = migratedPlanByLegacy.get(mappedLegacyPlanId);
    if (!migratedPlan) {
      exceptions.push({
        collection: 'memberships',
        legacyId: c.id,
        disposition: 'quarantined',
        reasonCode: 'PLAN_NOT_MIGRATED',
        detail: `Customer planId=${mappedLegacyPlanId} was not imported into gymPlans`,
      });
      recordExcludedActive('PLAN_NOT_MIGRATED', true);
      continue;
    }

    if (migratedPlan.branchId !== targetBranchId) {
      conflictCounts.ambiguousCrossBranchPlanAssignment += 1;
      exceptions.push({
        collection: 'memberships',
        legacyId: c.id,
        disposition: 'quarantined',
        reasonCode: 'AMBIGUOUS_PLAN_BRANCH_ASSIGNMENT',
        detail: `Customer branch=${legacyBranchId} differs from plan branch=${migratedPlan.legacyBranchId} (plan=${migratedPlan.name})`,
      });
      recordExcludedActive('AMBIGUOUS_PLAN_BRANCH_ASSIGNMENT', true);
      continue;
    }

    const earliestPay =
      sortedPays.length > 0 ? sortedPays[sortedPays.length - 1] : undefined;
    const earliestPayStart = earliestPay
      ? toDateOnlyInZone(earliestPay.data.periodStart, TENANT_TIMEZONE)
      : null;
    const earliestPayPaidOn = earliestPay
      ? toDateOnlyInZone(
          earliestPay.data.paidAt ?? earliestPay.data.createdAt,
          TENANT_TIMEZONE
        )
      : null;
    const isAdvanceRenewalWithoutJoinDate =
      !dateJoined &&
      Boolean(
        earliestPayStart &&
          earliestPayPaidOn &&
          earliestPayStart > earliestPayPaidOn
      );
    const startDate =
      dateJoined ??
      (isAdvanceRenewalWithoutJoinDate ? '' : earliestPayStart ?? '');
    if (!startDate) {
      conflictCounts.missingMembershipStartDate += 1;
    }

    const membershipId = `mem_${c.id}`;
    const historyEventId = `hist_${c.id}_1`;
    const planSnapshot = {
      planId: migratedPlan.planId,
      name: migratedPlan.name,
      category: migratedPlan.category,
      durationMonths: migratedPlan.durationMonths,
      priceMinor: migratedPlan.priceMinor,
      currency: migratedPlan.currency,
      features: migratedPlan.features,
      capturedAt: createdAtTs.toDate().toISOString(),
    };

    await writeImmutableDoc(
      db.doc(`tenants/${TENANT_ID}/gymMemberships/${membershipId}`),
      {
        membershipId,
        tenantId: TENANT_ID,
        customerId: targetCustomerId,
        branchId: targetBranchId,
        branchTimeZone: TENANT_TIMEZONE,
        planId: migratedPlan.planId,
        planSnapshot,
        status: 'active',
        customerArchived: isArchived,
        startDate,
        startDateMissingInLegacy: !startDate,
        advanceRenewalDetected: isAdvanceRenewalWithoutJoinDate,
        endDate: expDate,
        renewalCount: Math.max(0, sortedPays.length - 1),
        activationBasis: 'migrated_authorized',
        canceledAt: null,
        canceledByUid: null,
        cancelReason: null,
        legacyCustomerId: c.id,
        createdByUid: OWNER_UID,
        updatedByUid: OWNER_UID,
        createdAt: createdAtTs,
        updatedAt: updatedAtTs,
      },
      writeCounts.gymMemberships,
      immutabilityConflicts
    );

    await writeImmutableDoc(
      db.doc(`tenants/${TENANT_ID}/gymMembershipHistory/${historyEventId}`),
      {
        eventId: historyEventId,
        membershipId,
        tenantId: TENANT_ID,
        customerId: targetCustomerId,
        branchId: targetBranchId,
        sequence: 1,
        kind: 'enrolled',
        planSnapshot,
        periodStart: startDate || null,
        periodEnd: expDate,
        previousEndDate: null,
        reason: 'Migrated from verified legacy expirationDate',
        actorUid: OWNER_UID,
        createdAt: createdAtTs,
      },
      writeCounts.gymMembershipHistory,
      immutabilityConflicts
    );
  }

  const receiptStats = {
    totalImported: 0,
    linkedCount: 0,
    linkedAmountMinor: 0,
    unresolvedOrphanCustomerCount: 0,
    unresolvedOrphanCustomerAmountMinor: 0,
    unresolvedQuarantinedCustomerCount: 0,
    unresolvedQuarantinedCustomerAmountMinor: 0,
    byBranch: {} as Record<string, { count: number; amountMinor: number; amountPaidMinor: number }>,
    byMethod: {} as Record<string, { count: number; amountMinor: number; amountPaidMinor: number }>,
    byMonth: {} as Record<string, { count: number; amountMinor: number; amountPaidMinor: number }>,
  };

  for (const pay of payments) {
    const d = pay.data;
    const legacyBranchId = String(d.branchId ?? '');
    const legacyCustomerId = String(d.customerId ?? '');
    const legacyPlanId = String(d.planId ?? '');
    const status = String(d.status ?? '');

    if (!REAL_BRANCH_IDS.has(legacyBranchId)) {
      exceptions.push({
        collection: 'payments',
        legacyId: pay.id,
        disposition: 'excluded',
        reasonCode: 'EXCLUDED_TEST_OR_ORPHAN_PAYMENT',
        detail: `Payment belongs to excluded/orphan branch "${legacyBranchId}" (status=${status}, amount=${String(d.amount)})`,
      });
      continue;
    }

    if (status !== 'paid') {
      exceptions.push({
        collection: 'payments',
        legacyId: pay.id,
        disposition: 'quarantined',
        reasonCode: 'REAL_BRANCH_NON_PAID_PAYMENT',
        detail: `Real-branch payment has status=${status}, amount=${String(d.amount)}, amountPaid=${String(d.amountPaid)}`,
      });
      continue;
    }

    const amountMinor = Math.round(Number(d.amount ?? 0) * 100);
    const amountPaidMinor = Math.round(Number(d.amountPaid ?? 0) * 100);
    const targetBranchId = migratedBranchIdByLegacy.get(legacyBranchId)!;
    const branchName = String(sourceBranchMap.get(legacyBranchId)?.name ?? legacyBranchId);

    let customerId: string | null = null;
    let resolutionStatus:
      | 'linked'
      | 'unresolved_orphan_customer'
      | 'unresolved_quarantined_customer';

    if (migratedCustomerIdByLegacy.has(legacyCustomerId)) {
      customerId = migratedCustomerIdByLegacy.get(legacyCustomerId)!;
      resolutionStatus = 'linked';
      receiptStats.linkedCount += 1;
      receiptStats.linkedAmountMinor += amountPaidMinor;
    } else if (!sourceCustomerMap.has(legacyCustomerId)) {
      resolutionStatus = 'unresolved_orphan_customer';
      receiptStats.unresolvedOrphanCustomerCount += 1;
      receiptStats.unresolvedOrphanCustomerAmountMinor += amountPaidMinor;
    } else {
      resolutionStatus = 'unresolved_quarantined_customer';
      receiptStats.unresolvedQuarantinedCustomerCount += 1;
      receiptStats.unresolvedQuarantinedCustomerAmountMinor += amountPaidMinor;
    }

    const paidAtTs = toTimestampOrNull(d.paidAt) ?? toTimestampOrNull(d.createdAt);
    const effectiveDate = paidAtTs
      ? formatDateInTimeZone(paidAtTs.toDate(), TENANT_TIMEZONE)
      : null;
    const monthKey = effectiveDate ? effectiveDate.slice(0, 7) : 'missing';
    const method = String(d.method ?? 'other');
    const migratedPlan = migratedPlanByLegacy.get(legacyPlanId);
    const rawSnapshot =
      d.membershipSnapshot && typeof d.membershipSnapshot === 'object'
        ? (d.membershipSnapshot as Record<string, unknown>)
        : null;
    const legacyMembershipSnapshot = rawSnapshot
      ? {
          planId:
            typeof rawSnapshot.planId === 'string' ? rawSnapshot.planId : null,
          planName:
            typeof rawSnapshot.planName === 'string'
              ? rawSnapshot.planName
              : null,
          durationMonths:
            typeof rawSnapshot.durationMonths === 'number'
              ? rawSnapshot.durationMonths
              : null,
        }
      : null;

    const receiptId = `leg_pay_${pay.id}`;
    await writeImmutableDoc(
      db.doc(`tenants/${TENANT_ID}/historicalReceipts/${receiptId}`),
      {
        receiptId,
        tenantId: TENANT_ID,
        branchId: targetBranchId,
        currency: TENANT_CURRENCY,
        sourceSystem: 'fast-n-fit-legacy',
        legacyPaymentId: pay.id,
        legacyTransactionId:
          typeof d.transactionId === 'string' && d.transactionId.trim()
            ? d.transactionId.trim()
            : null,
        customerId,
        legacyCustomerId,
        resolutionStatus,
        planId: migratedPlan?.planId ?? null,
        legacyPlanId,
        legacyMembershipSnapshot,
        amountMinor,
        amountPaidMinor,
        method,
        legacyStatus: status,
        paidAt: paidAtTs,
        effectiveDate,
        periodStart:
          typeof d.periodStart === 'string' && d.periodStart.trim()
            ? d.periodStart.trim()
            : null,
        periodEnd:
          typeof d.periodEnd === 'string' && d.periodEnd.trim()
            ? d.periodEnd.trim()
            : null,
        notes:
          typeof d.notes === 'string' && d.notes.trim() ? d.notes.trim() : null,
        readOnly: true,
        importedAt: MIGRATION_EPOCH,
      },
      writeCounts.historicalReceipts,
      immutabilityConflicts
    );

    receiptStats.totalImported += 1;
    receiptStats.byBranch[branchName] ??= {
      count: 0,
      amountMinor: 0,
      amountPaidMinor: 0,
    };
    receiptStats.byBranch[branchName]!.count += 1;
    receiptStats.byBranch[branchName]!.amountMinor += amountMinor;
    receiptStats.byBranch[branchName]!.amountPaidMinor += amountPaidMinor;

    receiptStats.byMethod[method] ??= {
      count: 0,
      amountMinor: 0,
      amountPaidMinor: 0,
    };
    receiptStats.byMethod[method]!.count += 1;
    receiptStats.byMethod[method]!.amountMinor += amountMinor;
    receiptStats.byMethod[method]!.amountPaidMinor += amountPaidMinor;

    receiptStats.byMonth[monthKey] ??= {
      count: 0,
      amountMinor: 0,
      amountPaidMinor: 0,
    };
    receiptStats.byMonth[monthKey]!.count += 1;
    receiptStats.byMonth[monthKey]!.amountMinor += amountMinor;
    receiptStats.byMonth[monthKey]!.amountPaidMinor += amountPaidMinor;
  }

  const operationalFinancialCounts: Record<string, number> = {};
  for (const col of OPERATIONAL_FINANCIAL_COLLECTIONS) {
    const snap = await db.collection(`tenants/${TENANT_ID}/${col}`).get();
    operationalFinancialCounts[col] = snap.size;
  }

  const checksums = {
    branches: await computeCollectionChecksum(
      db,
      `tenants/${TENANT_ID}/branches`
    ),
    gymPlans: await computeCollectionChecksum(
      db,
      `tenants/${TENANT_ID}/gymPlans`
    ),
    customers: await computeCollectionChecksum(
      db,
      `tenants/${TENANT_ID}/customers`
    ),
    gymMemberships: await computeCollectionChecksum(
      db,
      `tenants/${TENANT_ID}/gymMemberships`
    ),
    gymMembershipHistory: await computeCollectionChecksum(
      db,
      `tenants/${TENANT_ID}/gymMembershipHistory`
    ),
    historicalReceipts: await computeCollectionChecksum(
      db,
      `tenants/${TENANT_ID}/historicalReceipts`
    ),
  };

  const countBy = (col: string, disposition: ExceptionEntry['disposition']) =>
    exceptions.filter((e) => e.collection === col && e.disposition === disposition)
      .length;

  const accounting = {
    branches: {
      source: branches.length,
      imported: checksums.branches.count,
      quarantined: countBy('branches', 'quarantined'),
      excluded: countBy('branches', 'excluded'),
      balanced:
        branches.length ===
        checksums.branches.count +
          countBy('branches', 'quarantined') +
          countBy('branches', 'excluded'),
    },
    categories: {
      source: categories.length,
      mappedAsPlanCategoryString: categories.length,
      balanced: true,
    },
    plans: {
      source: plans.length,
      imported: checksums.gymPlans.count,
      deferred: countBy('plans', 'deferred'),
      quarantined: countBy('plans', 'quarantined'),
      excluded: countBy('plans', 'excluded'),
      balanced:
        plans.length ===
        checksums.gymPlans.count +
          countBy('plans', 'deferred') +
          countBy('plans', 'quarantined') +
          countBy('plans', 'excluded'),
    },
    customers: {
      source: customers.length,
      imported: checksums.customers.count,
      quarantined: countBy('customers', 'quarantined'),
      excluded: countBy('customers', 'excluded'),
      balanced:
        customers.length ===
        checksums.customers.count +
          countBy('customers', 'quarantined') +
          countBy('customers', 'excluded'),
    },
    memberships: {
      migratedCustomers: checksums.customers.count,
      imported: checksums.gymMemberships.count,
      quarantined: countBy('memberships', 'quarantined'),
      balanced:
        checksums.customers.count ===
        checksums.gymMemberships.count + countBy('memberships', 'quarantined'),
    },
    payments: {
      source: payments.length,
      importedHistoricalReceipts: checksums.historicalReceipts.count,
      quarantined: countBy('payments', 'quarantined'),
      excluded: countBy('payments', 'excluded'),
      balanced:
        payments.length ===
        checksums.historicalReceipts.count +
          countBy('payments', 'quarantined') +
          countBy('payments', 'excluded'),
    },
    auditLogs: {
      source: auditLogs.length,
      preservedInLegacyClone: auditLogs.length,
      balanced: true,
    },
    users: {
      sourceFirestore: users.length,
      sourceAuth: snapshot.users.length,
      preservedInLegacyClone: true,
      balanced: true,
    },
  };

  const report = {
    tenantId: TENANT_ID,
    targetProjectId: TARGET_PROJECT_ID,
    asOfDate: REHEARSAL_AS_OF_DATE,
    writeCounts,
    immutabilityConflicts,
    accounting,
    customerMetrics,
    conflictCounts,
    excludedActiveMembershipsCount: excludedActiveMemberships.length,
    excludedActiveMemberships,
    receiptStats,
    operationalFinancialCounts,
    allOperationalFinancialCollectionsEmpty: Object.values(
      operationalFinancialCounts
    ).every((n) => n === 0),
    checksums,
    exceptionsByReason: exceptions.reduce<Record<string, number>>((acc, e) => {
      const key = `${e.collection}:${e.disposition}:${e.reasonCode}`;
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {}),
    exceptions,
  };

  const reportPath = resolve(snapshotDir, 'migration-reconciliation.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(
    JSON.stringify(
      {
        reportPath,
        writeCounts,
        immutabilityConflictsCount: immutabilityConflicts.length,
        accounting,
        customerMetrics,
        conflictCounts,
        excludedActiveMembershipsCount: excludedActiveMemberships.length,
        excludedActiveMemberships,
        receiptStats,
        allOperationalFinancialCollectionsEmpty:
          report.allOperationalFinancialCollectionsEmpty,
        checksums,
        exceptionsByReason: report.exceptionsByReason,
      },
      null,
      2
    )
  );

  if (immutabilityConflicts.length > 0) {
    throw new Error(
      `Detected ${immutabilityConflicts.length} immutability conflicts.`
    );
  }
  if (!report.allOperationalFinancialCollectionsEmpty) {
    throw new Error('Operational financial collections are not empty.');
  }
  if (
    !accounting.branches.balanced ||
    !accounting.plans.balanced ||
    !accounting.customers.balanced ||
    !accounting.memberships.balanced ||
    !accounting.payments.balanced
  ) {
    throw new Error('Source-to-target record accounting is not balanced.');
  }
}
