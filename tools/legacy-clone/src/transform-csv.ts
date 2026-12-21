import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { EncodedValue } from './codec.js';
import { readSnapshot } from './snapshot-io.js';

const TENANT_CURRENCY = 'INR';
const TENANT_TIMEZONE = 'Asia/Kolkata';
const TENANT_LOCALE = 'en-IN';
const REHEARSAL_AS_OF_DATE = '2026-12-20';
const SOURCE_SYSTEM = 'fast-n-fit-legacy';

const REAL_BRANCH_IDS = new Set([
  'aP7ZgVAb0850XH5gdIRP',
  'eToUj1NOAmjypayd0Cn5',
]);
const ONE_TIME_FEE_CATEGORY_ID = '410niNvfue8Yaqv8hhkj';

type PlainDoc = {
  id: string;
  data: Record<string, unknown>;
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
      const ms =
        Number(value.seconds) * 1000 +
        Math.floor(Number(value.nanoseconds) / 1_000_000);
      return new Date(ms);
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
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? null
      : formatDateInTimeZone(value, timeZone);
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

function toDateOrNull(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value.trim());
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return null;
}

function toIsoOrEmpty(date: Date | null): string {
  return date ? date.toISOString() : '';
}

function normalizePhoneForIndia(raw: unknown): {
  valid: boolean;
  e164: string | null;
  normalizedNational: boolean;
  reason?: string;
} {
  const s = String(raw ?? '').trim();
  if (!s) {
    return {
      valid: false,
      e164: null,
      normalizedNational: false,
      reason: 'EMPTY_PHONE',
    };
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

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function writeCsvFile(
  filePath: string,
  headers: readonly string[],
  rows: ReadonlyArray<Record<string, string>>
): void {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) =>
      headers.map((h) => escapeCsvCell(row[h] ?? '')).join(',')
    ),
  ];
  writeFileSync(filePath, `${lines.join('\n')}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export async function transformSnapshotToCanonicalCsvs(params: {
  snapshotDir: string;
  outputDir?: string;
}): Promise<{
  outputDir: string;
  manifestPath: string;
  counts: {
    branches: number;
    gymPlans: number;
    customers: number;
    gymMemberships: number;
    historicalPayments: number;
  };
  receiptTotals: {
    linkedCount: number;
    linkedAmountMinor: number;
    unresolvedOrphanCustomerCount: number;
    unresolvedOrphanCustomerAmountMinor: number;
    unresolvedQuarantinedCustomerCount: number;
    unresolvedQuarantinedCustomerAmountMinor: number;
    totalAmountMinor: number;
  };
}> {
  const snapshot = await readSnapshot(params.snapshotDir);
  const outputDir =
    params.outputDir ?? resolve(params.snapshotDir, 'canonical-csv');
  mkdirSync(outputDir, { recursive: true });

  const byCol: Record<string, PlainDoc[]> = {};
  for (const docEntry of snapshot.documents) {
    if (!docEntry.exists || docEntry.data === null) {
      continue;
    }
    const col = docEntry.path.split('/')[0] ?? '';
    const decoded = unwrapEncoded(docEntry.data) as Record<string, unknown>;
    (byCol[col] ??= []).push({ id: docEntry.id, data: decoded });
  }

  const branches = (byCol.branches ?? []).sort((a, b) =>
    a.id.localeCompare(b.id)
  );
  const categories = byCol.categories ?? [];
  const plans = (byCol.plans ?? []).sort((a, b) => a.id.localeCompare(b.id));
  const customers = (byCol.customers ?? []).sort((a, b) =>
    a.id.localeCompare(b.id)
  );
  const payments = (byCol.payments ?? []).sort((a, b) =>
    a.id.localeCompare(b.id)
  );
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

  const ownerPlanMappings: Record<string, string> = {};
  const mappingsPath = process.env.OWNER_PLAN_MAPPINGS_PATH?.trim();
  if (mappingsPath && existsSync(mappingsPath)) {
    Object.assign(
      ownerPlanMappings,
      JSON.parse(readFileSync(mappingsPath, 'utf8')) as Record<string, string>
    );
  }

  const exceptions: ExceptionEntry[] = [];
  const excludedActiveMemberships: ExcludedActiveMembership[] = [];

  const branchRows: Array<Record<string, string>> = [];
  const migratedBranchByLegacy = new Map<
    string,
    { name: string; code: string; timezone: string; currency: string }
  >();

  for (const b of branches) {
    const name = String(b.data.name ?? '').trim();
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
    const code = slugifyCode(name);
    const timezone =
      typeof b.data.timezone === 'string' && b.data.timezone.trim()
        ? b.data.timezone.trim()
        : TENANT_TIMEZONE;
    const createdAt = toDateOrNull(b.data.createdAt);
    const updatedAt = toDateOrNull(b.data.updatedAt) ?? createdAt;

    branchRows.push({
      externalId: b.id,
      name,
      code,
      timezone,
      currency,
      locale: TENANT_LOCALE,
      location: typeof b.data.location === 'string' ? b.data.location.trim() : '',
      managerName:
        typeof b.data.manager === 'string' ? b.data.manager.trim() : '',
      phone: '',
      createdAt: toIsoOrEmpty(createdAt),
      updatedAt: toIsoOrEmpty(updatedAt),
    });
    migratedBranchByLegacy.set(b.id, { name, code, timezone, currency });
  }

  const planRows: Array<Record<string, string>> = [];
  const migratedPlanByLegacy = new Map<
    string,
    {
      legacyBranchId: string;
      branchName: string;
      name: string;
      durationMonths: number;
    }
  >();

  for (const p of plans) {
    const name = String(p.data.name ?? '').trim();
    const legacyBranchId = String(p.data.branchId ?? '').trim();
    const categoryId = String(p.data.categoryId ?? '').trim();
    const rawDuration = p.data.durationMonths;
    const rawPrice = p.data.price;

    if (!legacyBranchId && (rawDuration === undefined || rawDuration === null)) {
      exceptions.push({
        collection: 'plans',
        legacyId: p.id,
        disposition: 'quarantined',
        reasonCode: 'MISSING_DURATION_AND_BRANCH',
        detail: `Plan "${name}" has missing durationMonths and empty branchId`,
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
        detail: `One-time fee plan "${name}" deferred from recurring gymPlans`,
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

    if (
      typeof rawPrice !== 'number' ||
      !Number.isFinite(rawPrice) ||
      rawPrice < 0
    ) {
      exceptions.push({
        collection: 'plans',
        legacyId: p.id,
        disposition: 'quarantined',
        reasonCode: 'INVALID_PLAN_PRICE',
        detail: `Plan "${name}" has invalid price=${String(rawPrice)}`,
      });
      continue;
    }

    const branchInfo = migratedBranchByLegacy.get(legacyBranchId)!;
    const categoryName = categoryMap.get(categoryId) ?? '';
    const features = Array.isArray(p.data.features)
      ? p.data.features.map((f) => String(f).trim()).filter(Boolean)
      : [];
    const createdAt = toDateOrNull(p.data.createdAt);
    const updatedAt = toDateOrNull(p.data.updatedAt) ?? createdAt;

    planRows.push({
      externalId: p.id,
      branchName: branchInfo.name,
      name,
      category: categoryName,
      description: '',
      durationMonths: String(rawDuration),
      price: (Math.round(rawPrice * 100) / 100).toFixed(2),
      currency: TENANT_CURRENCY,
      features: features.join('; '),
      status: 'active',
      createdAt: toIsoOrEmpty(createdAt),
      updatedAt: toIsoOrEmpty(updatedAt),
    });

    migratedPlanByLegacy.set(p.id, {
      legacyBranchId,
      branchName: branchInfo.name,
      name,
      durationMonths: rawDuration,
    });
  }

  const customerRows: Array<Record<string, string>> = [];
  const membershipRows: Array<Record<string, string>> = [];
  const migratedCustomerIds = new Set<string>();
  const customerMetrics = {
    normalizedNationalPhones: 0,
    activeMigrated: 0,
    archivedMigrated: 0,
    missingDateJoined: 0,
    validPhotoCropsPreserved: 0,
    invalidPhotoCropsDropped: 0,
    legacyHasImageCount: 0,
    sharedPhoneGroups: 0,
  };
  const phoneCountsByBranch = new Map<string, number>();

  for (const c of customers) {
    const d = c.data;
    const legacyBranchId =
      typeof d.branchId === 'string' && d.branchId.trim()
        ? d.branchId.trim()
        : null;
    const legacyPlanId =
      typeof d.planId === 'string' && d.planId.trim() ? d.planId.trim() : null;
    const isArchived =
      d.lifecycleStatus === 'archived' ||
      d.deleted === true ||
      Boolean(d.deletedAt);
    const expDate = toDateOnlyInZone(d.expirationDate, TENANT_TIMEZONE);
    const isCurrentlyActiveMembership =
      !isArchived && Boolean(expDate && expDate >= REHEARSAL_AS_OF_DATE);

    const recordExcludedActive = (
      reasonCode: string,
      customerMigrated: boolean
    ) => {
      if (!isCurrentlyActiveMembership || !expDate) {
        return;
      }
      const bName = legacyBranchId
        ? String(
            sourceBranchMap.get(legacyBranchId)?.name ??
              `ORPHAN(${legacyBranchId})`
          )
        : 'MISSING';
      const pName = legacyPlanId
        ? String(
            sourcePlanMap.get(legacyPlanId)?.name ?? `ORPHAN(${legacyPlanId})`
          )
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

    if (!legacyBranchId || !migratedBranchByLegacy.has(legacyBranchId)) {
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
        detail: 'Customer phone failed E.164 validation',
      });
      recordExcludedActive('CUSTOMER_QUARANTINED_MALFORMED_PHONE', false);
      continue;
    }
    if (phoneNorm.normalizedNational) {
      customerMetrics.normalizedNationalPhones += 1;
    }

    const branchInfo = migratedBranchByLegacy.get(legacyBranchId)!;
    const rawName = String(d.name ?? '').trim();
    const fullName =
      rawName.length >= 2 ? rawName.slice(0, 160) : `Member ${c.id.slice(0, 8)}`;
    const dateJoined = toDateOnlyInZone(d.dateJoined, TENANT_TIMEZONE);
    if (!dateJoined) {
      customerMetrics.missingDateJoined += 1;
    }

    const createdAt =
      toDateOrNull(d.createdAt) ??
      toDateOrNull(d.dateJoined) ??
      toDateOrNull(d.updatedAt);
    const updatedAt = toDateOrNull(d.updatedAt) ?? createdAt;
    const archivedAt = isArchived
      ? toDateOrNull(d.deletedAt) ?? updatedAt
      : null;

    let photoCropJson = '';
    if (d.photoCrop !== undefined && d.photoCrop !== null) {
      const crop = normalizeCrop(d.photoCrop);
      if (crop) {
        photoCropJson = JSON.stringify(crop);
        customerMetrics.validPhotoCropsPreserved += 1;
      } else {
        customerMetrics.invalidPhotoCropsDropped += 1;
      }
    }

    const legacyHasImage =
      typeof d.image === 'string' && d.image.trim().length > 0;
    if (legacyHasImage) {
      customerMetrics.legacyHasImageCount += 1;
    }

    const branchPhoneKey = `${legacyBranchId}::${phoneNorm.e164}`;
    phoneCountsByBranch.set(
      branchPhoneKey,
      (phoneCountsByBranch.get(branchPhoneKey) ?? 0) + 1
    );

    customerRows.push({
      externalId: c.id,
      branchName: branchInfo.name,
      fullName,
      phone: phoneNorm.e164,
      email: '',
      dateJoined: dateJoined ?? '',
      status: isArchived ? 'archived' : 'active',
      notes: '',
      photoCrop: photoCropJson,
      legacyHasImage: legacyHasImage ? 'true' : 'false',
      createdAt: toIsoOrEmpty(createdAt),
      updatedAt: toIsoOrEmpty(updatedAt),
      archivedAt: toIsoOrEmpty(archivedAt),
    });

    migratedCustomerIds.add(c.id);
    if (isArchived) {
      customerMetrics.archivedMigrated += 1;
    } else {
      customerMetrics.activeMigrated += 1;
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

    if (migratedPlan.legacyBranchId !== legacyBranchId) {
      exceptions.push({
        collection: 'memberships',
        legacyId: c.id,
        disposition: 'quarantined',
        reasonCode: 'AMBIGUOUS_PLAN_BRANCH_ASSIGNMENT',
        detail: `Customer branch=${legacyBranchId} differs from plan branch=${migratedPlan.legacyBranchId}`,
      });
      recordExcludedActive('AMBIGUOUS_PLAN_BRANCH_ASSIGNMENT', true);
      continue;
    }

    const custPayments = (paymentsByCustomer.get(c.id) ?? []).filter(
      (p) => p.data.status !== 'voided'
    );
    const sortedPays = [...custPayments].sort((a, b) => {
      const ta =
        toDateOrNull(a.data.paidAt ?? a.data.createdAt)?.getTime() ?? 0;
      const tb =
        toDateOrNull(b.data.paidAt ?? b.data.createdAt)?.getTime() ?? 0;
      return tb - ta;
    });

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
    let startDate =
      dateJoined ??
      (isAdvanceRenewalWithoutJoinDate ? '' : earliestPayStart ?? '');
    if (startDate && startDate > expDate) {
      startDate = '';
    }

    membershipRows.push({
      externalId: `mem_${c.id}`,
      branchName: branchInfo.name,
      customerExternalId: c.id,
      customerPhone: phoneNorm.e164,
      customerEmail: '',
      planExternalId: mappedLegacyPlanId,
      planName: migratedPlan.name,
      startDate,
      endDate: expDate,
      renewalCount: String(Math.max(0, sortedPays.length - 1)),
      notes: 'Migrated from verified legacy expirationDate',
      createdAt: toIsoOrEmpty(createdAt),
      updatedAt: toIsoOrEmpty(updatedAt),
    });
  }

  for (const count of phoneCountsByBranch.values()) {
    if (count > 1) {
      customerMetrics.sharedPhoneGroups += 1;
    }
  }

  const historicalPaymentRows: Array<Record<string, string>> = [];
  const receiptTotals = {
    linkedCount: 0,
    linkedAmountMinor: 0,
    unresolvedOrphanCustomerCount: 0,
    unresolvedOrphanCustomerAmountMinor: 0,
    unresolvedQuarantinedCustomerCount: 0,
    unresolvedQuarantinedCustomerAmountMinor: 0,
    totalAmountMinor: 0,
  };

  for (const pay of payments) {
    const d = pay.data;
    const legacyBranchId = String(d.branchId ?? '').trim();
    const legacyCustomerId = String(d.customerId ?? '').trim();
    const legacyPlanId = String(d.planId ?? '').trim();
    const status = String(d.status ?? '').trim();

    if (!REAL_BRANCH_IDS.has(legacyBranchId)) {
      exceptions.push({
        collection: 'payments',
        legacyId: pay.id,
        disposition: 'excluded',
        reasonCode: 'EXCLUDED_TEST_OR_ORPHAN_PAYMENT',
        detail: `Payment belongs to excluded/orphan branch "${legacyBranchId}"`,
      });
      continue;
    }

    if (status !== 'paid') {
      exceptions.push({
        collection: 'payments',
        legacyId: pay.id,
        disposition: 'quarantined',
        reasonCode: 'REAL_BRANCH_NON_PAID_PAYMENT',
        detail: `Real-branch payment has status=${status}`,
      });
      continue;
    }

    const branchInfo = migratedBranchByLegacy.get(legacyBranchId)!;
    const amountMinor = Math.round(Number(d.amount ?? 0) * 100);
    const amountPaidMinor = Math.round(Number(d.amountPaid ?? 0) * 100);

    let resolutionStatus:
      | 'linked'
      | 'unresolved_orphan_customer'
      | 'unresolved_quarantined_customer';

    if (migratedCustomerIds.has(legacyCustomerId)) {
      resolutionStatus = 'linked';
      receiptTotals.linkedCount += 1;
      receiptTotals.linkedAmountMinor += amountPaidMinor;
    } else if (!sourceCustomerMap.has(legacyCustomerId)) {
      resolutionStatus = 'unresolved_orphan_customer';
      receiptTotals.unresolvedOrphanCustomerCount += 1;
      receiptTotals.unresolvedOrphanCustomerAmountMinor += amountPaidMinor;
    } else {
      resolutionStatus = 'unresolved_quarantined_customer';
      receiptTotals.unresolvedQuarantinedCustomerCount += 1;
      receiptTotals.unresolvedQuarantinedCustomerAmountMinor += amountPaidMinor;
    }
    receiptTotals.totalAmountMinor += amountPaidMinor;

    const paidAtDate = toDateOrNull(d.paidAt) ?? toDateOrNull(d.createdAt);
    const paidDate = paidAtDate
      ? formatDateInTimeZone(paidAtDate, TENANT_TIMEZONE)
      : REHEARSAL_AS_OF_DATE;
    const createdAt = toDateOrNull(d.createdAt) ?? paidAtDate;
    const rawMethod = String(d.method ?? 'other').trim().toLowerCase();
    const method = ['cash', 'upi', 'card', 'bank_transfer', 'other'].includes(
      rawMethod
    )
      ? rawMethod
      : 'other';

    const rawSnapshot =
      d.membershipSnapshot && typeof d.membershipSnapshot === 'object'
        ? (d.membershipSnapshot as Record<string, unknown>)
        : null;
    const migratedPlan = migratedPlanByLegacy.get(legacyPlanId);
    const planName =
      typeof rawSnapshot?.planName === 'string' && rawSnapshot.planName.trim()
        ? rawSnapshot.planName.trim()
        : migratedPlan?.name ?? '';
    const durationMonths =
      typeof rawSnapshot?.durationMonths === 'number' &&
      Number.isInteger(rawSnapshot.durationMonths) &&
      rawSnapshot.durationMonths > 0
        ? String(rawSnapshot.durationMonths)
        : migratedPlan
          ? String(migratedPlan.durationMonths)
          : '';

    const rawPeriodStart = toDateOnlyInZone(d.periodStart, TENANT_TIMEZONE);
    const rawPeriodEnd = toDateOnlyInZone(d.periodEnd, TENANT_TIMEZONE);
    const validPeriodOrder =
      !rawPeriodStart || !rawPeriodEnd || rawPeriodEnd >= rawPeriodStart;

    const legacyTransactionId =
      typeof d.transactionId === 'string' && d.transactionId.trim()
        ? d.transactionId.trim()
        : '';

    historicalPaymentRows.push({
      externalId: pay.id,
      branchName: branchInfo.name,
      customerExternalId: legacyCustomerId,
      customerPhone: '',
      customerEmail: '',
      resolutionStatus,
      externalReference: legacyTransactionId || pay.id,
      amount: (amountMinor / 100).toFixed(2),
      amountPaid: (amountPaidMinor / 100).toFixed(2),
      currency: TENANT_CURRENCY,
      method,
      paidDate,
      paidAt: toIsoOrEmpty(paidAtDate),
      periodStart: validPeriodOrder ? (rawPeriodStart ?? '') : '',
      periodEnd: validPeriodOrder ? (rawPeriodEnd ?? '') : '',
      planExternalId: legacyPlanId,
      planName,
      durationMonths,
      notes: typeof d.notes === 'string' ? d.notes.trim() : '',
      createdAt: toIsoOrEmpty(createdAt),
    });
  }

  writeCsvFile(
    resolve(outputDir, 'branches.csv'),
    [
      'externalId',
      'name',
      'code',
      'timezone',
      'currency',
      'locale',
      'location',
      'managerName',
      'phone',
      'createdAt',
      'updatedAt',
    ],
    branchRows
  );

  writeCsvFile(
    resolve(outputDir, 'gym_plans.csv'),
    [
      'externalId',
      'branchName',
      'name',
      'category',
      'description',
      'durationMonths',
      'price',
      'currency',
      'features',
      'status',
      'createdAt',
      'updatedAt',
    ],
    planRows
  );

  writeCsvFile(
    resolve(outputDir, 'customers.csv'),
    [
      'externalId',
      'branchName',
      'fullName',
      'phone',
      'email',
      'dateJoined',
      'status',
      'notes',
      'photoCrop',
      'legacyHasImage',
      'createdAt',
      'updatedAt',
      'archivedAt',
    ],
    customerRows
  );

  writeCsvFile(
    resolve(outputDir, 'gym_memberships.csv'),
    [
      'externalId',
      'branchName',
      'customerExternalId',
      'customerPhone',
      'customerEmail',
      'planExternalId',
      'planName',
      'startDate',
      'endDate',
      'renewalCount',
      'notes',
      'createdAt',
      'updatedAt',
    ],
    membershipRows
  );

  writeCsvFile(
    resolve(outputDir, 'historical_payments.csv'),
    [
      'externalId',
      'branchName',
      'customerExternalId',
      'customerPhone',
      'customerEmail',
      'resolutionStatus',
      'externalReference',
      'amount',
      'amountPaid',
      'currency',
      'method',
      'paidDate',
      'paidAt',
      'periodStart',
      'periodEnd',
      'planExternalId',
      'planName',
      'durationMonths',
      'notes',
      'createdAt',
    ],
    historicalPaymentRows
  );

  const countBy = (col: string, disposition: ExceptionEntry['disposition']) =>
    exceptions.filter((e) => e.collection === col && e.disposition === disposition)
      .length;

  const accounting = {
    branches: {
      source: branches.length,
      emitted: branchRows.length,
      quarantined: countBy('branches', 'quarantined'),
      excluded: countBy('branches', 'excluded'),
      balanced:
        branches.length ===
        branchRows.length +
          countBy('branches', 'quarantined') +
          countBy('branches', 'excluded'),
    },
    plans: {
      source: plans.length,
      emitted: planRows.length,
      deferred: countBy('plans', 'deferred'),
      quarantined: countBy('plans', 'quarantined'),
      excluded: countBy('plans', 'excluded'),
      balanced:
        plans.length ===
        planRows.length +
          countBy('plans', 'deferred') +
          countBy('plans', 'quarantined') +
          countBy('plans', 'excluded'),
    },
    customers: {
      source: customers.length,
      emitted: customerRows.length,
      quarantined: countBy('customers', 'quarantined'),
      excluded: countBy('customers', 'excluded'),
      balanced:
        customers.length ===
        customerRows.length +
          countBy('customers', 'quarantined') +
          countBy('customers', 'excluded'),
    },
    memberships: {
      migratedCustomers: customerRows.length,
      emitted: membershipRows.length,
      quarantined: countBy('memberships', 'quarantined'),
      balanced:
        customerRows.length ===
        membershipRows.length + countBy('memberships', 'quarantined'),
    },
    payments: {
      source: payments.length,
      emitted: historicalPaymentRows.length,
      quarantined: countBy('payments', 'quarantined'),
      excluded: countBy('payments', 'excluded'),
      balanced:
        payments.length ===
        historicalPaymentRows.length +
          countBy('payments', 'quarantined') +
          countBy('payments', 'excluded'),
    },
    auditLogs: {
      source: auditLogs.length,
      routedToComplianceArchive: auditLogs.length,
      balanced: true,
    },
    users: {
      sourceFirestore: users.length,
      sourceAuth: snapshot.users.length,
      balanced: true,
    },
  };

  const manifest = {
    sourceSystem: SOURCE_SYSTEM,
    asOfDate: REHEARSAL_AS_OF_DATE,
    outputDir,
    files: {
      branches: 'branches.csv',
      gymPlans: 'gym_plans.csv',
      customers: 'customers.csv',
      gymMemberships: 'gym_memberships.csv',
      historicalPayments: 'historical_payments.csv',
    },
    counts: {
      branches: branchRows.length,
      gymPlans: planRows.length,
      customers: customerRows.length,
      gymMemberships: membershipRows.length,
      historicalPayments: historicalPaymentRows.length,
    },
    customerMetrics,
    receiptTotals,
    accounting,
    excludedActiveMembershipsCount: excludedActiveMemberships.length,
    excludedActiveMemberships,
    exceptionsByReason: exceptions.reduce<Record<string, number>>((acc, e) => {
      const key = `${e.collection}:${e.disposition}:${e.reasonCode}`;
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {}),
    exceptions,
  };

  const manifestPath = resolve(outputDir, 'transform-manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });

  console.log(
    JSON.stringify(
      {
        action: 'transform-csv',
        outputDir,
        manifestPath,
        counts: manifest.counts,
        customerMetrics,
        receiptTotals,
        accounting,
        excludedActiveMembershipsCount: excludedActiveMemberships.length,
      },
      null,
      2
    )
  );

  if (
    !accounting.branches.balanced ||
    !accounting.plans.balanced ||
    !accounting.customers.balanced ||
    !accounting.memberships.balanced ||
    !accounting.payments.balanced
  ) {
    throw new Error('Legacy CSV transformation accounting is not balanced.');
  }

  return {
    outputDir,
    manifestPath,
    counts: manifest.counts,
    receiptTotals,
  };
}
