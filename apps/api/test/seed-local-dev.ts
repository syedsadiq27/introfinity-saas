import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { Storage } from '@google-cloud/storage';
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { buildCustomerSearchIndexFields } from '../src/business/customers/customer-policy';
import { parseEnv } from '../src/config/env';
import { PLATFORM_PERMISSIONS } from '../src/foundation/identity/identity.types';
import { FOUNDATION_TENANT_PERMISSIONS } from '../src/foundation/tenants/tenant.types';

export const LOCAL_DEV_PASSWORD = 'LocalDevPassword123!';

const FIRST_NAMES = [
  'Aarav',
  'Diya',
  'Vihaan',
  'Ananya',
  'Kabir',
  'Meera',
  'Arjun',
  'Saanvi',
  'Reyansh',
  'Ishita',
  'Aditya',
  'Kavya',
  'Rohan',
  'Nandini',
  'Siddharth',
  'Priyanka',
  'Dev',
  'Shreya',
  'Pranav',
  'Tanvi',
  'Karan',
  'Aisha',
  'Varun',
  'Neha',
  'Nikhil',
  'Pooja',
  'Rishabh',
  'Riya',
  'Manish',
  'Swati',
  'Harsh',
  'Aditi',
  'Gaurav',
  'Divya',
  'Abhishek',
  'Snehal',
  'Akash',
  'Kritika',
  'Vivek',
  'Shruti',
  'Suresh',
  'Deepika',
  'Rahul',
  'Pallavi',
  'Tushar',
  'Bhavna',
  'Ankit',
  'Madhuri',
  'Yash',
  'Simran',
];

const LAST_NAMES = [
  'Deshmukh',
  'Sharma',
  'Reddy',
  'Iyer',
  'Verma',
  'Nair',
  'Patel',
  'Joshi',
  'Mehta',
  'Rao',
  'Kulkarni',
  'Menon',
  'Bhatia',
  'Chatterjee',
  'Kapoor',
  'Malhotra',
  'Banerjee',
  'Pillai',
  'Agarwal',
  'Goyal',
  'Sinha',
  'Nambiar',
  'Subramanian',
  'Shetty',
  'Bansal',
  'Trivedi',
  'Sengupta',
  'Tiwari',
  'Chauhan',
  'Saxena',
  'Dutta',
  'Hegde',
  'Raghavan',
  'Mittal',
  'Khanna',
  'Srivastava',
  'Jain',
  'Bhatt',
  'Mishra',
  'Kaul',
  'Pandey',
  'Kamble',
  'Salunkhe',
  'Sawant',
  'Prasad',
  'Das',
  'Naidu',
  'Murthy',
  'Bose',
  'Choudhary',
];

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function buildAlphaAthleticsLogoPng(): Buffer {
  const size = 256;
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x += 1) {
      const idx = rowStart + 1 + x * 4;
      const nx = (x - size / 2) / (size / 2);
      const ny = (y - size / 2) / (size / 2);
      const dist = Math.hypot(nx, ny);
      const inOuterRing = dist >= 0.78 && dist <= 0.88;
      const apexY = -0.48;
      const baseY = 0.48;
      const t = (ny - apexY) / (baseY - apexY);
      const inVerticalRange = t >= 0 && t <= 1;
      const halfSpan = 0.52 * t;
      const stroke = 0.13;
      const onLeftLeg =
        inVerticalRange && Math.abs(nx + halfSpan) <= stroke * 0.75;
      const onRightLeg =
        inVerticalRange && Math.abs(nx - halfSpan) <= stroke * 0.75;
      const onCrossbar =
        ny >= 0.04 && ny <= 0.18 && Math.abs(nx) <= halfSpan * 0.85;

      let r = 15;
      let g = 23;
      let b = 42;
      if (inOuterRing) {
        r = 16;
        g = 185;
        b = 129;
      } else if (onLeftLeg || onRightLeg || onCrossbar) {
        r = 248;
        g = 250;
        b = 252;
      }
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function parseSimpleCsv(csvText: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < csvText.length; i += 1) {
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
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  const headers = (rows[0] ?? []).map((h) => h.trim());
  return rows.slice(1).map((cells) => {
    const obj: Record<string, string> = {};
    for (let i = 0; i < headers.length; i += 1) {
      obj[headers[i]!] = (cells[i] ?? '').trim();
    }
    return obj;
  });
}

function formatDateInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '12';
  const day = parts.find((p) => p.type === 'day')?.value ?? '21';
  return `${year}-${month}-${day}`;
}

function addDaysToIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function startDateFor1MonthEndingOn(endDateIso: string): string {
  const [y, m, d] = endDateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  dt.setUTCMonth(dt.getUTCMonth() - 1);
  return dt.toISOString().slice(0, 10);
}

function startDateFor3MonthsEndingOn(endDateIso: string): string {
  const [y, m, d] = endDateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  dt.setUTCMonth(dt.getUTCMonth() - 3);
  return dt.toISOString().slice(0, 10);
}

async function commitBatchedWrites(
  db: FirebaseFirestore.Firestore,
  writes: Array<{ path: string; data: Record<string, unknown> }>
): Promise<void> {
  for (let i = 0; i < writes.length; i += 400) {
    const batch = db.batch();
    for (const item of writes.slice(i, i + 400)) {
      batch.set(db.doc(item.path), item.data);
    }
    await batch.commit();
  }
}

async function clearEmulatedStorage(
  storageHost: string,
  projectId: string
): Promise<void> {
  const storage = new Storage({
    projectId,
    apiEndpoint: `http://${storageHost}`,
  });
  const candidateBuckets = [
    `${projectId}-media`,
    `${projectId}-backups`,
    `${projectId}.appspot.com`,
    `${projectId}.firebasestorage.app`,
  ];
  for (const bucketName of candidateBuckets) {
    try {
      const [files] = await storage.bucket(bucketName).getFiles();
      for (const file of files) {
        await file.delete({ ignoreNotFound: true });
      }
    } catch {
      continue;
    }
  }
}

async function signIn(authHost: string, email: string): Promise<string> {
  const res = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password: LOCAL_DEV_PASSWORD,
        returnSecureToken: true,
      }),
    }
  );
  if (!res.ok) {
    throw new Error(`Emulator sign-in failed for ${email}: ${res.status}`);
  }
  const data = (await res.json()) as { idToken: string };
  return data.idToken;
}

async function apiReq<T>(
  apiBase: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  token: string,
  body?: unknown,
  idempotencyKey?: string
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }
  const res = await fetch(`${apiBase}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${method} ${path} failed (${res.status}): ${text}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

async function bootstrapTenantShell(params: {
  db: FirebaseFirestore.Firestore;
  tenantId: string;
  name: string;
  slug: string;
  ownerUid: string;
  planCode: 'starter' | 'growth' | 'pro';
  createdByUid: string;
}) {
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
        createdByUid: params.createdByUid,
        createdAt: now,
        updatedAt: now,
      },
    },
    {
      path: `tenants/${params.tenantId}/settings/general`,
      data: {
        tenantId: params.tenantId,
        timezone: 'Asia/Kolkata',
        currency: 'INR',
        locale: 'en-IN',
        defaultCountryCallingCode: '+91',
        updatedByUid: params.createdByUid,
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
        planCode: params.planCode,
        status: 'active',
        enabledProducts: ['gym'],
        effectiveFrom: now,
        effectiveUntil: null,
        updatedByUid: params.createdByUid,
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
        permissions: [...FOUNDATION_TENANT_PERMISSIONS],
        catalogVersion: 1,
        status: 'active',
        createdByUid: params.createdByUid,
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
        invitedByUid: params.createdByUid,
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

async function seedFitNFastMigration(
  db: FirebaseFirestore.Firestore,
  ownerUid: string,
  adminUid: string
) {
  const tenantId = 'ten-fit-n-fast';
  const slug = 'fit-n-fast';
  await bootstrapTenantShell({
    db,
    tenantId,
    name: 'Fit n Fast',
    slug,
    ownerUid,
    planCode: 'growth',
    createdByUid: adminUid,
  });

  const csvDir = resolve(__dirname, '../../../.local/clone/canonical-csv');
  if (!existsSync(resolve(csvDir, 'customers.csv'))) {
    throw new Error(`Missing sanitized migration CSV files at ${csvDir}`);
  }

  const now = Timestamp.now();
  const writes: Array<{ path: string; data: Record<string, unknown> }> = [];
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
  const resolveBranch = (key: string | undefined): string => {
    const normalized = (key ?? '').trim().toLowerCase();
    return branchExtToId.get(normalized) ?? firstBranchId;
  };
  branchRows.forEach((r, i) => {
    const branchId = `fnf-br-${i + 1}`;
    const ext = r.externalId || r.code || `br-${i + 1}`;
    branchExtToId.set(ext.trim().toLowerCase(), branchId);
    if (r.code) branchExtToId.set(r.code.trim().toLowerCase(), branchId);
    if (r.name) branchExtToId.set(r.name.trim().toLowerCase(), branchId);
    writes.push({
      path: `tenants/${tenantId}/branches/${branchId}`,
      data: {
        branchId,
        tenantId,
        name: r.name || `Branch ${i + 1}`,
        code: r.code || `BR${i + 1}`,
        location: r.location || 'Chennai',
        timezone: r.timezone || 'Asia/Kolkata',
        currency: r.currency || 'INR',
        locale: r.locale || 'en-IN',
        defaultCountryCallingCode: '+91',
        status: 'active',
        createdByUid: ownerUid,
        updatedByUid: ownerUid,
        createdAt: now,
        updatedAt: now,
      },
    });
  });
  const firstBranchId = 'fnf-br-1';

  const planExtToId = new Map<string, string>();
  const planMetaById = new Map<
    string,
    {
      name: string;
      durationMonths: number;
      priceMinor: number;
      currency: string;
    }
  >();
  planRows.forEach((r, i) => {
    const planId = `fnf-pl-${i + 1}`;
    const branchId = resolveBranch(
      r.branchName || r.branchExternalId || r.branchCode
    );
    const durationMonths = Math.max(1, Number(r.durationMonths) || 1);
    const priceMinor = Math.max(
      0,
      Math.round((Number(r.price || r.priceMajor) || 1000) * 100)
    );
    const currency = (r.currency || 'INR').toUpperCase();
    const name = r.name || `Plan ${i + 1}`;
    if (r.externalId) planExtToId.set(r.externalId, planId);
    planMetaById.set(planId, { name, durationMonths, priceMinor, currency });
    writes.push({
      path: `tenants/${tenantId}/gymPlans/${planId}`,
      data: {
        planId,
        tenantId,
        branchId,
        name,
        category: r.category || null,
        description: r.description || null,
        durationMonths,
        priceMinor,
        currency,
        features: r.features ? r.features.split('|').filter(Boolean) : [],
        status: r.status === 'archived' ? 'archived' : 'active',
        createdByUid: ownerUid,
        updatedByUid: ownerUid,
        createdAt: now,
        updatedAt: now,
      },
    });
  });

  const customerExtToId = new Map<string, string>();
  const customerBranchMap = new Map<string, string>();
  const customerArchivedSet = new Set<string>();
  customerRows.forEach((r, i) => {
    const customerId = `fnf-cust-${String(i + 1).padStart(4, '0')}`;
    const branchId = resolveBranch(
      r.branchName || r.branchExternalId || r.branchCode
    );
    if (r.externalId) customerExtToId.set(r.externalId, customerId);
    customerBranchMap.set(customerId, branchId);
    const archived = r.status === 'archived';
    if (archived) customerArchivedSet.add(customerId);
    const fullName = r.fullName || `Member ${i + 1}`;
    const rawPhone = (r.phone || '').replace(/[^\d+]/g, '');
    const phone = rawPhone.startsWith('+')
      ? rawPhone
      : rawPhone.length >= 10
        ? `+91${rawPhone.slice(-10)}`
        : `+91980000${String(i + 1).padStart(4, '0')}`;
    const email = r.email || null;
    const searchIndex = buildCustomerSearchIndexFields({
      fullName,
      phone,
      email,
    });
    const createdAt = r.createdAt
      ? Timestamp.fromDate(new Date(r.createdAt))
      : now;
    writes.push({
      path: `tenants/${tenantId}/customers/${customerId}`,
      data: {
        customerId,
        tenantId,
        branchId,
        fullName,
        phone,
        email,
        status: archived ? 'archived' : 'active',
        linkedUid: null,
        ...searchIndex,
        createdByUid: ownerUid,
        updatedByUid: ownerUid,
        createdAt,
        updatedAt: createdAt,
      },
    });
  });

  membershipRows.forEach((r, i) => {
    const customerId = customerExtToId.get(r.customerExternalId || '');
    if (!customerId) return;
    const membershipId = `fnf-mem-${String(i + 1).padStart(4, '0')}`;
    const branchId =
      r.branchName || r.branchExternalId
        ? resolveBranch(r.branchName || r.branchExternalId)
        : (customerBranchMap.get(customerId) ?? firstBranchId);
    const planId = planExtToId.get(r.planExternalId || '') ?? 'fnf-pl-1';
    const planMeta = planMetaById.get(planId);
    const endDate = /^\d{4}-\d{2}-\d{2}$/.test(r.endDate || '')
      ? r.endDate!
      : '2026-12-31';
    const startDate = /^\d{4}-\d{2}-\d{2}$/.test(r.startDate || '')
      ? r.startDate!
      : endDate;
    const createdAt = r.createdAt
      ? Timestamp.fromDate(new Date(r.createdAt))
      : now;
    writes.push({
      path: `tenants/${tenantId}/gymMemberships/${membershipId}`,
      data: {
        membershipId,
        tenantId,
        branchId,
        customerId,
        planId,
        planNameSnapshot: r.planName || planMeta?.name || 'Standard Plan',
        durationMonthsSnapshot:
          Number(r.durationMonths) || planMeta?.durationMonths || 1,
        priceMinorSnapshot: planMeta?.priceMinor ?? 100000,
        currency: planMeta?.currency ?? 'INR',
        startDate,
        endDate,
        status: r.status === 'canceled' ? 'canceled' : 'active',
        customerArchived: customerArchivedSet.has(customerId),
        renewalCount: Number(r.renewalCount) || 0,
        origin: 'imported_legacy',
        createdByUid: ownerUid,
        updatedByUid: ownerUid,
        createdAt,
        updatedAt: createdAt,
      },
    });
  });

  historicalRows.forEach((r, i) => {
    const receiptId = `fnf-hist-${String(i + 1).padStart(4, '0')}`;
    const customerId = customerExtToId.get(r.customerExternalId || '') ?? null;
    const branchId =
      r.branchName || r.branchExternalId
        ? resolveBranch(r.branchName || r.branchExternalId)
        : ((customerId ? customerBranchMap.get(customerId) : undefined) ??
          firstBranchId);
    const effectiveDate = /^\d{4}-\d{2}-\d{2}$/.test(
      r.paidDate || r.effectiveDate || ''
    )
      ? (r.paidDate || r.effectiveDate)!
      : '2025-12-01';
    const paidAt = r.paidAt
      ? Timestamp.fromDate(new Date(r.paidAt))
      : Timestamp.fromDate(new Date(`${effectiveDate}T09:00:00.000Z`));
    const createdAt = r.createdAt
      ? Timestamp.fromDate(new Date(r.createdAt))
      : paidAt;
    const amountMinor = Math.max(
      100,
      Math.round((Number(r.amount || r.amountMajor) || 1000) * 100)
    );
    const amountPaidMinor = Math.max(
      0,
      Math.round(
        (Number(r.amountPaid || r.amount || r.amountMajor) || 1000) * 100
      )
    );
    const validMethods = new Set([
      'cash',
      'card',
      'upi',
      'bank_transfer',
      'other',
    ]);
    const method = validMethods.has(r.method || '') ? r.method! : 'cash';
    const planId = planExtToId.get(r.planExternalId || '') ?? null;
    const resolutionStatus =
      r.resolutionStatus === 'unresolved_orphan_customer' ||
      r.resolutionStatus === 'unresolved_quarantined_customer'
        ? r.resolutionStatus
        : customerId
          ? 'linked'
          : 'unresolved_orphan_customer';
    writes.push({
      path: `tenants/${tenantId}/historicalReceipts/${receiptId}`,
      data: {
        receiptId,
        tenantId,
        branchId,
        currency: (r.currency || 'INR').toUpperCase(),
        sourceSystem: 'fit_n_fast_migration',
        externalId: r.externalId || receiptId,
        legacyPaymentId: r.externalId || `FNF-HIST-${i + 1}`,
        legacyTransactionId: r.externalReference || null,
        customerId,
        legacyCustomerId: r.customerExternalId || '',
        resolutionStatus,
        planId,
        legacyPlanId: r.planExternalId || r.planName || '',
        legacyMembershipSnapshot:
          r.planName || planId
            ? {
                planId,
                planName: r.planName || '',
                durationMonths: Number(r.durationMonths) || null,
              }
            : null,
        amountMinor,
        amountPaidMinor,
        method,
        legacyStatus: 'paid',
        paidAt,
        effectiveDate,
        periodStart: r.periodStart || null,
        periodEnd: r.periodEnd || null,
        notes: r.notes || null,
        readOnly: true,
        importJobId: 'fnf-sanitized-migration',
        importedByUid: adminUid,
        importedAt: now,
        createdAt,
      },
    });
  });

  await commitBatchedWrites(db, writes);
  return {
    branches: branchRows.length,
    plans: planRows.length,
    customers: customerRows.length,
    memberships: membershipRows.length,
    historicalReceipts: historicalRows.length,
  };
}

async function seedAlphaAthletics(params: {
  db: FirebaseFirestore.Firestore;
  apiBase: string;
  authHost: string;
  adminUid: string;
  ownerUid: string;
  managerUid: string;
  receptionistUid: string;
  accountantUid: string;
  memberUid: string;
}) {
  const { db, apiBase, authHost } = params;
  const tenantId = 'ten-alpha-athletics';
  const slug = 'alpha-athletics';
  const now = Timestamp.now();
  const todayIst = formatDateInTimeZone(new Date(), 'Asia/Kolkata');

  await bootstrapTenantShell({
    db,
    tenantId,
    name: 'Alpha Athletics',
    slug,
    ownerUid: params.ownerUid,
    planCode: 'pro',
    createdByUid: params.adminUid,
  });

  const ownerToken = await signIn(authHost, 'owner@alphaathletics.local');
  const memberToken = await signIn(authHost, 'member@alphaathletics.local');

  const indBranch = await apiReq<{ branch: { branchId: string } }>(
    apiBase,
    'POST',
    `/v1/tenants/${tenantId}/branches`,
    ownerToken,
    {
      name: 'Indiranagar Flagship',
      code: 'IND',
      location: '100 Feet Road, Indiranagar, Bengaluru 560038',
      managerName: 'Rohan Kulkarni',
      phone: '+918041201100',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      locale: 'en-IN',
      defaultCountryCallingCode: '+91',
    },
    'dev-alpha-br-ind'
  );
  const krmBranch = await apiReq<{ branch: { branchId: string } }>(
    apiBase,
    'POST',
    `/v1/tenants/${tenantId}/branches`,
    ownerToken,
    {
      name: 'Koramangala Studio',
      code: 'KRM',
      location: '80 Feet Road, 4th Block Koramangala, Bengaluru 560034',
      managerName: 'Priya Nair',
      phone: '+918041202200',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      locale: 'en-IN',
      defaultCountryCallingCode: '+91',
    },
    'dev-alpha-br-krm'
  );
  const indId = indBranch.branch.branchId;
  const krmId = krmBranch.branch.branchId;

  const staffDefs = [
    {
      uid: params.managerUid,
      roleId: 'role-branch-manager',
      roleName: 'Multi-Branch Manager',
      scope: { type: 'branches', branchIds: [indId, krmId] },
      permissions: [
        'tenant:branches:read',
        'tenant:customers:read',
        'tenant:customers:write',
        'tenant:invoices:read',
        'tenant:invoices:write',
        'tenant:billing_discounts:apply',
        'tenant:payments:read',
        'tenant:payments:record',
        'tenant:reports:read',
        'tenant:inquiries:read',
        'tenant:inquiries:write',
        'tenant:notifications:read',
        'tenant:notifications:send',
        'tenant:website:read',
        'gym:customers:read',
        'gym:customers:write',
        'gym:plans:read',
        'gym:plans:write',
        'gym:memberships:read',
        'gym:memberships:write',
      ],
    },
    {
      uid: params.receptionistUid,
      roleId: 'role-front-desk',
      roleName: 'Front Desk Receptionist',
      scope: { type: 'branches', branchIds: [indId] },
      permissions: [
        'tenant:branches:read',
        'tenant:customers:read',
        'tenant:customers:write',
        'tenant:invoices:read',
        'tenant:invoices:write',
        'tenant:payments:read',
        'tenant:payments:record',
        'tenant:inquiries:read',
        'tenant:inquiries:write',
        'tenant:notifications:read',
        'tenant:notifications:send',
        'gym:customers:read',
        'gym:customers:write',
        'gym:plans:read',
        'gym:memberships:read',
        'gym:memberships:write',
      ],
    },
    {
      uid: params.accountantUid,
      roleId: 'role-accountant',
      roleName: 'Accountant',
      scope: { type: 'tenant' },
      permissions: [
        'tenant:branches:read',
        'tenant:customers:read',
        'tenant:invoices:read',
        'tenant:invoices:write',
        'tenant:invoices:void',
        'tenant:billing_discounts:apply',
        'tenant:payments:read',
        'tenant:payments:record',
        'tenant:payments:reverse',
        'tenant:credit_notes:issue',
        'tenant:refunds:issue',
        'tenant:billing_backdate:record',
        'tenant:ledger:read',
        'tenant:billing_reconciliation:read',
        'tenant:reports:read',
        'tenant:audit:read',
        'gym:plans:read',
        'gym:memberships:read',
      ],
    },
  ];

  const roleWrites: Array<{ path: string; data: Record<string, unknown> }> = [];
  for (const s of staffDefs) {
    roleWrites.push(
      {
        path: `tenants/${tenantId}/roles/${s.roleId}`,
        data: {
          roleId: s.roleId,
          tenantId,
          name: s.roleName,
          isSystem: false,
          permissions: s.permissions,
          catalogVersion: 1,
          status: 'active',
          createdByUid: params.ownerUid,
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        path: `tenants/${tenantId}/memberships/${s.uid}`,
        data: {
          uid: s.uid,
          tenantId,
          roleId: s.roleId,
          status: 'active',
          scope: s.scope,
          invitedByUid: params.ownerUid,
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        path: `users/${s.uid}/tenantMemberships/${tenantId}`,
        data: {
          tenantId,
          staff: { status: 'active', roleId: s.roleId },
          customer: null,
          updatedAt: now,
        },
      }
    );
  }
  await commitBatchedWrites(db, roleWrites);

  await apiReq(
    apiBase,
    'PATCH',
    `/v1/tenants/${tenantId}/notifications/settings`,
    ownerToken,
    {
      whatsappManualEnabled: true,
      defaultSenderName: 'Alpha Athletics',
    }
  );
  await apiReq(
    apiBase,
    'PATCH',
    `/v1/tenants/${tenantId}/gym/settings`,
    ownerToken,
    {
      reminders: {
        enabled: true,
        offsetsDays: [7, 3, 1, 0],
      },
    }
  );

  const indMonthly = (
    await apiReq<{ plan: { planId: string } }>(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/gym/plans`,
      ownerToken,
      {
        branchId: indId,
        name: 'Monthly Flex',
        durationMonths: 1,
        priceMinor: 250000,
      },
      'dev-alpha-plan-ind-1m'
    )
  ).plan.planId;
  const indQuarterly = (
    await apiReq<{ plan: { planId: string } }>(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/gym/plans`,
      ownerToken,
      {
        branchId: indId,
        name: 'Quarterly Performance',
        durationMonths: 3,
        priceMinor: 650000,
      },
      'dev-alpha-plan-ind-3m'
    )
  ).plan.planId;
  const indAnnual = (
    await apiReq<{ plan: { planId: string } }>(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/gym/plans`,
      ownerToken,
      {
        branchId: indId,
        name: 'Annual All-Access',
        durationMonths: 12,
        priceMinor: 2200000,
      },
      'dev-alpha-plan-ind-12m'
    )
  ).plan.planId;

  const krmMonthly = (
    await apiReq<{ plan: { planId: string } }>(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/gym/plans`,
      ownerToken,
      {
        branchId: krmId,
        name: 'Studio Monthly',
        durationMonths: 1,
        priceMinor: 280000,
      },
      'dev-alpha-plan-krm-1m'
    )
  ).plan.planId;
  const krmQuarterly = (
    await apiReq<{ plan: { planId: string } }>(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/gym/plans`,
      ownerToken,
      {
        branchId: krmId,
        name: 'Studio Quarterly',
        durationMonths: 3,
        priceMinor: 720000,
      },
      'dev-alpha-plan-krm-3m'
    )
  ).plan.planId;
  const krmAnnual = (
    await apiReq<{ plan: { planId: string } }>(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/gym/plans`,
      ownerToken,
      {
        branchId: krmId,
        name: 'Studio Annual',
        durationMonths: 12,
        priceMinor: 2400000,
      },
      'dev-alpha-plan-krm-12m'
    )
  ).plan.planId;

  const customers: Array<{
    customerId: string;
    branchId: string;
    fullName: string;
    phone: string;
  }> = [];

  for (let i = 0; i < 100; i += 1) {
    const branchId = i % 2 === 0 ? indId : krmId;
    const first = FIRST_NAMES[i % FIRST_NAMES.length]!;
    const last =
      LAST_NAMES[
        (Math.floor(i / FIRST_NAMES.length) * 13 + i) % LAST_NAMES.length
      ]!;
    let fullName = `${first} ${last}`;
    let phone = `+9198450${String(10001 + i)}`;
    let email = `${first.toLowerCase()}.${last.toLowerCase()}${i >= 50 ? '2' : ''}@alphaathletics.local`;

    if (i === 0) {
      fullName = 'Aarav Deshmukh';
      phone = '+919845010001';
      email = 'member@alphaathletics.local';
    } else if (i === 5) {
      fullName = 'Meera Sharma';
      phone = '+919845099999';
      email = 'meera.sharma@alphaathletics.local';
    } else if (i === 12) {
      fullName = 'Rohan Sharma';
      phone = '+919845099999';
      email = 'rohan.sharma@alphaathletics.local';
    } else if (i === 24) {
      fullName = 'Nikhil Menon';
      phone = '+447700900412';
      email = 'nikhil.menon@alphaathletics.local';
    }

    const res = await apiReq<{ customer: { customerId: string } }>(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/customers`,
      ownerToken,
      {
        branchId,
        fullName,
        phone,
        email,
      },
      `dev-alpha-cust-${i + 1}`
    );
    customers.push({
      customerId: res.customer.customerId,
      branchId,
      fullName,
      phone,
    });
  }

  const linkedCustomerId = customers[0]!.customerId;
  const linkNow = Timestamp.now();
  await Promise.all([
    db.doc(`tenants/${tenantId}/customers/${linkedCustomerId}`).update({
      linkedUid: 'dev-alpha-member',
      linkedAt: linkNow,
      updatedByUid: 'dev-alpha-owner',
      updatedAt: linkNow,
    }),
    db.doc(`tenants/${tenantId}/customerLinksByUid/dev-alpha-member`).set({
      uid: 'dev-alpha-member',
      customerId: linkedCustomerId,
      tenantId,
      linkedAt: linkNow,
      updatedAt: linkNow,
    }),
    db.doc(`users/dev-alpha-member/tenantMemberships/${tenantId}`).set({
      tenantId,
      staff: null,
      customer: { customerId: linkedCustomerId, status: 'active' },
      updatedAt: linkNow,
    }),
  ]);
  await apiReq(
    apiBase,
    'GET',
    `/v1/tenants/${tenantId}/customers/me`,
    memberToken
  );

  const methods = ['upi', 'card', 'cash', 'bank_transfer'] as const;
  let refundCandidatePaymentId: string | null = null;
  let refundCandidateInvoiceId: string | null = null;
  let secondRefundPaymentId: string | null = null;
  let secondRefundInvoiceId: string | null = null;
  let creditNoteInvoiceId: string | null = null;

  for (let i = 0; i < 94; i += 1) {
    const cust = customers[i]!;
    const isInd = cust.branchId === indId;
    const plan1m = isInd ? indMonthly : krmMonthly;
    const plan3m = isInd ? indQuarterly : krmQuarterly;
    const plan12m = isInd ? indAnnual : krmAnnual;
    const price1m = isInd ? 250000 : 280000;
    const price3m = isInd ? 650000 : 720000;
    const price12m = isInd ? 2200000 : 2400000;
    const method = methods[i % methods.length]!;

    let planId: string;
    let startDate: string;
    let effectiveDate: string;
    let payAmount = price1m;
    let payLater = false;

    if (i < 4) {
      if (i === 0) {
        planId = plan3m;
        startDate = startDateFor3MonthsEndingOn(todayIst);
        effectiveDate = addDaysToIsoDate(todayIst, -12);
        payAmount = 300000;
      } else {
        planId = plan1m;
        startDate = startDateFor1MonthEndingOn(todayIst);
        effectiveDate = addDaysToIsoDate(todayIst, -18 + i);
        payAmount = i === 1 ? 150000 : price1m;
      }
    } else if (i < 8) {
      planId = plan1m;
      startDate = startDateFor1MonthEndingOn(addDaysToIsoDate(todayIst, 1));
      effectiveDate = addDaysToIsoDate(todayIst, -15 + (i - 4));
      payAmount = i === 5 ? 100000 : price1m;
    } else if (i < 18) {
      const daysUntilEnd = 2 + ((i - 8) % 5);
      planId = plan1m;
      startDate = startDateFor1MonthEndingOn(
        addDaysToIsoDate(todayIst, daysUntilEnd)
      );
      effectiveDate = addDaysToIsoDate(todayIst, -10 + ((i - 8) % 9));
      payAmount = i < 12 ? Math.round(price1m * 0.5) : price1m;
    } else if (i < 32) {
      const daysUntilEnd = 8 + ((i - 18) % 21);
      planId = plan1m;
      startDate = startDateFor1MonthEndingOn(
        addDaysToIsoDate(todayIst, daysUntilEnd)
      );
      effectiveDate = addDaysToIsoDate(todayIst, -(i % 14));
      payAmount = i < 23 ? Math.round(price1m * 0.6) : price1m;
    } else if (i < 62) {
      const useAnnual = i % 5 === 0;
      planId = useAnnual ? plan12m : plan3m;
      const selectedPrice = useAnnual ? price12m : price3m;
      startDate = addDaysToIsoDate(todayIst, -(i % 12));
      effectiveDate = startDate;
      if (i === 34 || i === 35) {
        payAmount = selectedPrice + 50000;
      } else if (i >= 56 && i < 60) {
        payLater = true;
      } else if (i === 40 || i === 41) {
        payAmount = Math.round(selectedPrice * 0.5);
      } else {
        payAmount = selectedPrice;
      }
    } else if (i < 68) {
      planId = plan3m;
      startDate = addDaysToIsoDate(todayIst, 4 + (i - 62));
      effectiveDate = addDaysToIsoDate(todayIst, -((i - 62) % 4));
      payAmount = price3m;
    } else if (i < 90) {
      const endedDaysAgo = 4 + ((i - 68) % 35);
      planId = plan1m;
      startDate = startDateFor1MonthEndingOn(
        addDaysToIsoDate(todayIst, -endedDaysAgo)
      );
      effectiveDate = addDaysToIsoDate(
        todayIst,
        -Math.min(20, endedDaysAgo + 5)
      );
      payAmount = price1m;
    } else {
      continue;
    }

    const body: Record<string, unknown> = {
      customerId: cust.customerId,
      planId,
      startDate,
      ...(effectiveDate < todayIst
        ? {
            effectiveDate,
            backdateReason: 'Historical operational billing entry',
          }
        : {}),
      ...(payLater
        ? { unpaidActivationReason: 'Corporate invoice billing terms (Net 7)' }
        : {
            initialPayment: {
              amountMinor: payAmount,
              method,
              externalTransactionId: `AA-${String(i + 101)}`,
            },
          }),
    };

    const enrolled = await apiReq<{
      membership: { membershipId: string };
      invoice: { invoiceId: string };
      payment: { paymentId: string } | null;
    }>(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/gym/memberships/enroll-and-bill`,
      ownerToken,
      body,
      `dev-alpha-enroll-${i + 1}`
    );

    if (i === 32 && enrolled.payment) {
      refundCandidatePaymentId = enrolled.payment.paymentId;
      refundCandidateInvoiceId = enrolled.invoice.invoiceId;
    }
    if (i === 33 && enrolled.payment) {
      secondRefundPaymentId = enrolled.payment.paymentId;
      secondRefundInvoiceId = enrolled.invoice.invoiceId;
    }
    if (i === 40) {
      creditNoteInvoiceId = enrolled.invoice.invoiceId;
    }

    if (i >= 44 && i < 50) {
      await apiReq(
        apiBase,
        'POST',
        `/v1/tenants/${tenantId}/gym/memberships/${enrolled.membership.membershipId}/renew-and-bill`,
        ownerToken,
        {
          planId: plan1m,
          initialPayment: {
            amountMinor: price1m,
            method: methods[(i + 1) % methods.length]!,
            externalTransactionId: `AA-REN-${i}`,
          },
        },
        `dev-alpha-renew-${i + 1}`
      );
    }
  }

  for (let i = 90; i < 94; i += 1) {
    await apiReq(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/customers/${customers[i]!.customerId}/archive`,
      ownerToken,
      {},
      `dev-alpha-archive-${i + 1}`
    );
  }

  await apiReq(
    apiBase,
    'POST',
    `/v1/tenants/${tenantId}/billing/invoices`,
    ownerToken,
    {
      customerId: customers[2]!.customerId,
      dueDate: addDaysToIsoDate(todayIst, 5),
      notes: 'Personal training 8-session pack',
      lineItems: [
        {
          description: 'Personal Training Pack (8 Sessions)',
          quantity: 1,
          unitPriceMinor: 800000,
        },
      ],
    },
    'dev-alpha-manual-inv-1'
  );

  if (creditNoteInvoiceId) {
    await apiReq(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/billing/credit-notes`,
      ownerToken,
      {
        invoiceId: creditNoteInvoiceId,
        amountMinor: 100000,
        reason: 'Pro-rata equipment maintenance credit',
      },
      'dev-alpha-cn-1'
    );
  }

  if (refundCandidatePaymentId && refundCandidateInvoiceId) {
    const cn1 = await apiReq<{ creditNote: { creditNoteId: string } }>(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/billing/credit-notes`,
      ownerToken,
      {
        invoiceId: refundCandidateInvoiceId,
        amountMinor: 100000,
        reason: 'Downgraded plan adjustment credit',
      },
      'dev-alpha-cn-ref-1'
    );
    await apiReq(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/billing/refunds`,
      ownerToken,
      {
        paymentId: refundCandidatePaymentId,
        creditNoteId: cn1.creditNote.creditNoteId,
        amountMinor: 100000,
        method: 'upi',
        reason: 'Downgraded plan adjustment refund',
      },
      'dev-alpha-refund-1'
    );
  }
  if (secondRefundPaymentId && secondRefundInvoiceId) {
    const cn2 = await apiReq<{ creditNote: { creditNoteId: string } }>(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/billing/credit-notes`,
      ownerToken,
      {
        invoiceId: secondRefundInvoiceId,
        amountMinor: 75000,
        reason: 'Relocation partial credit',
      },
      'dev-alpha-cn-ref-2'
    );
    await apiReq(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/billing/refunds`,
      ownerToken,
      {
        paymentId: secondRefundPaymentId,
        creditNoteId: cn2.creditNote.creditNoteId,
        amountMinor: 75000,
        method: 'bank_transfer',
        reason: 'Relocation partial refund',
      },
      'dev-alpha-refund-2'
    );
  }

  await apiReq(apiBase, 'PUT', `/v1/tenants/${tenantId}/website`, ownerToken, {
    branding: {
      displayName: 'Alpha Athletics',
      tagline: 'Strength, conditioning & personal training in Bengaluru',
      description:
        'Two flagship performance clubs in Indiranagar and Koramangala featuring competition lifting platforms, turf tracks, certified coaches, and transparent memberships.',
      primaryColor: '#0f172a',
      accentColor: '#10b981',
    },
    contact: {
      showEmail: true,
      email: 'hello@alphaathletics.local',
      showPhone: true,
      phone: '+91 80 4120 1100',
      showWhatsapp: true,
      whatsappNumber: '+919845011000',
      showAddress: true,
      address: '100 Feet Road, Indiranagar, Bengaluru 560038',
      inquiryCtaLabel: 'Book a Free Trial Session',
    },
    visibility: {
      showBranches: true,
      showBranchPhone: true,
      showBranchHours: true,
      showPricing: true,
      showInquiryForm: true,
    },
    seo: {
      metaTitle: 'Alpha Athletics — Strength & Conditioning Gyms in Bengaluru',
      metaDescription:
        'Indiranagar Flagship and Koramangala Studio with Olympic platforms, turf conditioning, and transparent INR memberships.',
    },
    highlights: [
      {
        title: 'Olympic Lifting Platforms',
        description:
          'Calibrated competition plates, power racks, and dedicated coaching zones.',
      },
      {
        title: 'Turf & Metabolic Conditioning',
        description:
          '25-meter sled turf, SkiErgs, RowErgs, and small-group athletic circuits.',
      },
      {
        title: 'Recovery & Mobility Lounge',
        description:
          'Guided mobility sessions, percussion therapy, and body composition tracking.',
      },
    ],
    branchOverrides: {
      [indId]: {
        visible: true,
        businessHours: 'Mon–Sat 5:30 AM – 10:30 PM · Sun 7:00 AM – 6:00 PM',
      },
      [krmId]: {
        visible: true,
        businessHours: 'Mon–Sat 6:00 AM – 10:00 PM · Sun 7:30 AM – 5:00 PM',
      },
    },
    productSections: {
      gym: {
        showPlans: true,
        showPrices: true,
        headline: 'Built for serious training and welcoming beginners alike',
        facilities: [
          'Olympic Lifting Zone',
          '25m Turf & Sled Track',
          'Cardio & Conditioning Deck',
          'Recovery & Mobility Lounge',
        ],
        services: [
          '1-on-1 Personal Training',
          'Small Group Strength',
          'Body Composition Assessment',
        ],
      },
    },
  });

  const logoBytes = buildAlphaAthleticsLogoPng();
  const logoUpload = await fetch(
    `${apiBase}/v1/tenants/${tenantId}/website/media/logo`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'image/png',
      },
      body: new Uint8Array(logoBytes),
    }
  );
  if (!logoUpload.ok) {
    throw new Error(
      `Logo upload failed (${logoUpload.status}): ${await logoUpload.text()}`
    );
  }

  const mediaFixturesDir = join(__dirname, 'fixtures', 'demo-gym-media');
  for (const slot of ['hero', 'gallery_1', 'gallery_2', 'gallery_3'] as const) {
    const bytes = readFileSync(join(mediaFixturesDir, `${slot}.jpg`));
    const uploadRes = await fetch(
      `${apiBase}/v1/tenants/${tenantId}/website/media/${slot}`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'image/jpeg',
        },
        body: new Uint8Array(bytes),
      }
    );
    if (!uploadRes.ok) {
      throw new Error(
        `Media ${slot} upload failed (${uploadRes.status}): ${await uploadRes.text()}`
      );
    }
  }

  await apiReq(
    apiBase,
    'POST',
    `/v1/tenants/${tenantId}/website/publish`,
    ownerToken
  );

  const publicInquiries = [
    {
      branchId: indId,
      fullName: 'Shraddha Menon',
      phone: '+919845077101',
      email: 'shraddha.menon@example.com',
      interestedService: 'Quarterly Performance',
      message: 'Looking for morning strength coaching starting next week.',
      submittedAfterMs: 3400,
    },
    {
      branchId: krmId,
      fullName: 'Varun Subramanian',
      phone: '+919845077102',
      email: 'varun.sub@example.com',
      interestedService: 'Studio Monthly',
      message: 'Interested in visiting Koramangala Studio this Saturday.',
      submittedAfterMs: 3800,
    },
    {
      branchId: indId,
      fullName: 'Anjali Deshpande',
      phone: '+919845077103',
      email: 'anjali.d@example.com',
      interestedService: 'Annual All-Access',
      message: 'Do you offer corporate wellness billing for teams of 5?',
      submittedAfterMs: 4100,
    },
  ];
  for (const pi of publicInquiries) {
    const pubRes = await fetch(`${apiBase}/v1/public/sites/${slug}/inquiries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pi),
    });
    if (!pubRes.ok) {
      throw new Error(
        `Public inquiry failed (${pubRes.status}): ${await pubRes.text()}`
      );
    }
  }

  const manualInquiries = [
    {
      source: 'walk_in',
      branchId: indId,
      fullName: 'Devika Menon',
      phone: '+919845088201',
      email: 'devika.menon@example.com',
      interestedService: 'Quarterly Performance',
      followUpDate: addDaysToIsoDate(todayIst, -3),
      notes:
        'Toured Indiranagar Flagship; requested trainer availability for 7 AM slot.',
      assignedToUid: params.receptionistUid,
    },
    {
      source: 'phone',
      branchId: krmId,
      fullName: 'Siddharth Rao',
      phone: '+919845088202',
      interestedService: 'Studio Quarterly',
      followUpDate: addDaysToIsoDate(todayIst, -2),
      notes:
        'Called asking about couple membership rates and evening peak hours.',
      assignedToUid: params.managerUid,
    },
    {
      source: 'whatsapp',
      branchId: indId,
      fullName: 'Rituja Pawar',
      phone: '+919845088203',
      interestedService: 'Monthly Flex',
      followUpDate: addDaysToIsoDate(todayIst, -1),
      notes: 'Messaged on WhatsApp asking for trial pass and locker pricing.',
      assignedToUid: params.receptionistUid,
    },
    {
      source: 'instagram',
      branchId: krmId,
      fullName: 'Kunal Bhatia',
      phone: '+919845088204',
      interestedService: 'Studio Annual',
      followUpDate: todayIst,
      notes: 'Replied to Olympic lifting reel; wants a trial session today.',
      assignedToUid: params.managerUid,
    },
    {
      source: 'referral',
      branchId: indId,
      fullName: 'Preeti Nair',
      phone: '+919845088205',
      email: 'preeti.nair@example.com',
      interestedService: 'Quarterly Performance',
      followUpDate: addDaysToIsoDate(todayIst, 2),
      notes: 'Referred by Aarav Deshmukh; wants weekend assessment.',
      assignedToUid: params.receptionistUid,
    },
  ];
  for (let i = 0; i < manualInquiries.length; i += 1) {
    const mi = manualInquiries[i]!;
    const created = await apiReq<{ inquiry: { inquiryId: string } }>(
      apiBase,
      'POST',
      `/v1/tenants/${tenantId}/inquiries`,
      ownerToken,
      {
        source: mi.source,
        branchId: mi.branchId,
        fullName: mi.fullName,
        phone: mi.phone,
        ...(mi.email ? { email: mi.email } : {}),
        interestedService: mi.interestedService,
        followUpDate: mi.followUpDate,
        notes: mi.notes,
      },
      `dev-alpha-inq-${i + 1}`
    );
    await apiReq(
      apiBase,
      'PATCH',
      `/v1/tenants/${tenantId}/inquiries/${created.inquiry.inquiryId}`,
      ownerToken,
      {
        assignedStaffUid: mi.assignedToUid,
        status: i < 2 ? 'contacted' : 'new',
      }
    );
    if (i < 2) {
      await apiReq(
        apiBase,
        'POST',
        `/v1/tenants/${tenantId}/inquiries/${created.inquiry.inquiryId}/communications`,
        ownerToken,
        {
          channel: i === 0 ? 'whatsapp' : 'phone',
          summary:
            i === 0
              ? 'Shared Indiranagar quarterly pricing and morning coach slots via WhatsApp.'
              : 'Spoke on phone; promised to visit Koramangala Studio after work.',
        },
        `dev-alpha-inq-comm-${i + 1}`
      );
    }
  }

  const platformInqRes = await fetch(
    `${apiBase}/v1/public/platform/inquiries`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'demo_request',
        fullName: 'Samir Haddad',
        businessName: 'Summit Barbell Clubs',
        email: 'samir@summitbarbell.example',
        phone: '+91 98200 55443',
        branchCount: 3,
        message:
          'Looking for multi-branch gym billing and historical migration for 3 clubs in Pune.',
        submittedAfterMs: 4200,
      }),
    }
  );
  if (!platformInqRes.ok) {
    throw new Error(
      `Platform inquiry failed (${platformInqRes.status}): ${await platformInqRes.text()}`
    );
  }

  const recon = await apiReq<{
    reconciliation: {
      healthy: boolean;
      issues?: unknown[];
    };
  }>(
    apiBase,
    'GET',
    `/v1/tenants/${tenantId}/billing/reconciliation`,
    ownerToken
  );
  if (!recon.reconciliation?.healthy) {
    throw new Error(
      `Alpha Athletics reconciliation failed: ${JSON.stringify(recon.reconciliation)}`
    );
  }

  for (const mediaPath of [
    `/v1/public/sites/${slug}`,
    `/v1/public/sites/${slug}/media/logo`,
    `/v1/public/sites/${slug}/media/hero`,
    `/v1/public/sites/${slug}/media/gallery_1`,
    `/v1/public/sites/${slug}/media/gallery_2`,
    `/v1/public/sites/${slug}/media/gallery_3`,
  ]) {
    const check = await fetch(`${apiBase}${mediaPath}`);
    if (!check.ok) {
      throw new Error(
        `Website verification failed on ${mediaPath}: ${check.status}`
      );
    }
  }

  return {
    branches: 2,
    plans: 6,
    customers: customers.length,
    reconciliationHealthy: recon.reconciliation.healthy,
  };
}

async function main() {
  if (!process.argv.includes('--confirm-reset-local-dev')) {
    throw new Error(
      'Explicit confirmation required: pass --confirm-reset-local-dev to reset and seed the persistent local development emulator.'
    );
  }
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    throw new Error(
      'Refusing to run with GOOGLE_APPLICATION_CREDENTIALS set. Local emulator only.'
    );
  }

  const env = parseEnv({
    APP_ENV: 'local',
    PORT: '3001',
    CORS_ORIGINS: 'http://localhost:3000',
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID || 'demo-fast-and-fit',
    FIRESTORE_EMULATOR_HOST:
      process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080',
    FIREBASE_AUTH_EMULATOR_HOST:
      process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099',
    FIREBASE_STORAGE_EMULATOR_HOST:
      process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199',
  });

  const apiBase = process.env.API_BASE_URL || 'http://127.0.0.1:3001';
  process.env.FIRESTORE_EMULATOR_HOST = env.firestoreEmulatorHost;
  process.env.FIREBASE_AUTH_EMULATOR_HOST = env.firebaseAuthEmulatorHost;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST = env.firebaseStorageEmulatorHost;
  process.env.STORAGE_EMULATOR_HOST = env.firebaseStorageEmulatorHost;

  const healthRes = await fetch(`${apiBase}/v1/health`);
  if (!healthRes.ok) {
    throw new Error(`Local API not healthy at ${apiBase}/v1/health`);
  }

  const fsClear = await fetch(
    `http://${env.firestoreEmulatorHost}/emulator/v1/projects/${env.firebaseProjectId}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  if (!fsClear.ok) {
    throw new Error(`Failed to clear Firestore emulator (${fsClear.status})`);
  }
  const authClear = await fetch(
    `http://${env.firebaseAuthEmulatorHost}/emulator/v1/projects/${env.firebaseProjectId}/accounts`,
    { method: 'DELETE' }
  );
  if (!authClear.ok) {
    throw new Error(`Failed to clear Auth emulator (${authClear.status})`);
  }
  const storageHost = env.firebaseStorageEmulatorHost ?? '127.0.0.1:9199';
  const authHost = env.firebaseAuthEmulatorHost ?? '127.0.0.1:9099';
  await clearEmulatedStorage(storageHost, env.firebaseProjectId);

  const appName = 'local-dev-seed-app';
  const existing = getApps().find((a) => a.name === appName);
  const app =
    existing ?? initializeApp({ projectId: env.firebaseProjectId }, appName);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const now = Timestamp.now();

  try {
    const accounts = [
      {
        uid: 'dev-platform-admin',
        email: 'admin@local.dev',
        displayName: 'Platform Admin',
        isPlatformAdmin: true,
      },
      {
        uid: 'dev-fitnfast-owner',
        email: 'owner@fitnfast.local',
        displayName: 'Karthik Sundaram',
        isPlatformAdmin: false,
      },
      {
        uid: 'dev-alpha-owner',
        email: 'owner@alphaathletics.local',
        displayName: 'Arjun Malhotra',
        isPlatformAdmin: false,
      },
      {
        uid: 'dev-alpha-manager',
        email: 'manager@alphaathletics.local',
        displayName: 'Rohan Kulkarni',
        isPlatformAdmin: false,
      },
      {
        uid: 'dev-alpha-receptionist',
        email: 'receptionist@alphaathletics.local',
        displayName: 'Sneha Patil',
        isPlatformAdmin: false,
      },
      {
        uid: 'dev-alpha-accountant',
        email: 'accountant@alphaathletics.local',
        displayName: 'Vikram Joshi',
        isPlatformAdmin: false,
      },
      {
        uid: 'dev-alpha-member',
        email: 'member@alphaathletics.local',
        displayName: 'Aarav Deshmukh',
        isPlatformAdmin: false,
      },
      {
        uid: 'dev-newgym-owner',
        email: 'owner@newgym.local',
        displayName: 'Neha Kapoor',
        isPlatformAdmin: false,
      },
    ];

    const userWrites: Array<{ path: string; data: Record<string, unknown> }> =
      [];
    for (const acc of accounts) {
      await auth.createUser({
        uid: acc.uid,
        email: acc.email,
        emailVerified: true,
        displayName: acc.displayName,
        password: LOCAL_DEV_PASSWORD,
      });
      userWrites.push({
        path: `users/${acc.uid}`,
        data: {
          uid: acc.uid,
          email: acc.email,
          displayName: acc.displayName,
          status: 'active',
          createdAt: now,
          updatedAt: now,
        },
      });
      if (acc.isPlatformAdmin) {
        userWrites.push({
          path: `platformAdmins/${acc.uid}`,
          data: {
            uid: acc.uid,
            email: acc.email,
            displayName: acc.displayName,
            status: 'active',
            permissions: [...PLATFORM_PERMISSIONS],
            mfaRequired: false,
            createdAt: now,
            updatedAt: now,
          },
        });
      }
    }
    await commitBatchedWrites(db, userWrites);

    const fnfSummary = await seedFitNFastMigration(
      db,
      'dev-fitnfast-owner',
      'dev-platform-admin'
    );

    const alphaSummary = await seedAlphaAthletics({
      db,
      apiBase,
      authHost,
      adminUid: 'dev-platform-admin',
      ownerUid: 'dev-alpha-owner',
      managerUid: 'dev-alpha-manager',
      receptionistUid: 'dev-alpha-receptionist',
      accountantUid: 'dev-alpha-accountant',
      memberUid: 'dev-alpha-member',
    });

    await bootstrapTenantShell({
      db,
      tenantId: 'ten-new-gym',
      name: 'New Gym',
      slug: 'new-gym',
      ownerUid: 'dev-newgym-owner',
      planCode: 'starter',
      createdByUid: 'dev-platform-admin',
    });

    const tenantsSnap = await db.collection('tenants').get();
    process.stdout.write(
      `${JSON.stringify(
        {
          totalOrganizations: tenantsSnap.size,
          organizations: tenantsSnap.docs.map((d) => ({
            tenantId: d.id,
            name: d.get('name'),
            slug: d.get('slug'),
          })),
          fitNFast: fnfSummary,
          alphaAthletics: alphaSummary,
          newGym: { branches: 0, customers: 0, memberships: 0 },
        },
        null,
        2
      )}\n`
    );
  } finally {
    await deleteApp(app);
  }
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
