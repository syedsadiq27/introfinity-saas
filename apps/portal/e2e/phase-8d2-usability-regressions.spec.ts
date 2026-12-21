import { expect, test } from '@playwright/test';

const ADMIN_EMAIL = 'admin@synthetic.example';
const OWNER_EMAIL = 'owner-a@synthetic.example';
const SYNTHETIC_PASSWORD = 'LocalTestPassword123!';
const API_BASE_URL = process.env.API_BASE_URL ?? 'http://localhost:3101';
const ADMIN_BASE_URL = process.env.ADMIN_BASE_URL ?? 'http://localhost:3103';
const WEBSITE_BASE_URL =
  process.env.WEBSITE_BASE_URL ?? 'http://localhost:3100';
const AUTH_EMULATOR_URL =
  process.env.AUTH_EMULATOR_URL ?? 'http://127.0.0.1:9099';
const FIRESTORE_EMULATOR_URL =
  process.env.FIRESTORE_EMULATOR_URL ?? 'http://127.0.0.1:8080';
const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID ?? 'demo-fast-and-fit';

const REG_TENANT_ID = 'ten-reg-8d2';
const REG_BRANCH_ID = 'reg-br-1';
const REG_PLAN_ID = 'reg-plan-1';
const RECEPTIONIST_EMAIL = 'reg8d2-receptionist@synthetic.example';
const RECEPTIONIST_UID = 'syn-reg8d2-receptionist';
const DEEP_MEMBER_NAME = 'Zara DeepSearch 0115';
const DEEP_MEMBER_PHONE = '+919820001115';
const SHARED_PHONE = '+919820777888';
const SHARED_MEMBER_A = 'Aarti SharedPhone Parent';
const SHARED_MEMBER_B = 'Kabir SharedPhone Child';

async function emulatorSignIn(email: string): Promise<string> {
  const res = await fetch(
    `${AUTH_EMULATOR_URL}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key`,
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
  const data = (await res.json()) as { idToken: string };
  return data.idToken;
}

async function ensureAuthUser(uid: string, email: string, displayName: string) {
  await fetch(
    `${AUTH_EMULATOR_URL}/identitytoolkit.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/accounts`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      },
      body: JSON.stringify({
        localId: uid,
        email,
        emailVerified: true,
        displayName,
        password: SYNTHETIC_PASSWORD,
      }),
    }
  );
}

function fsString(value: string) {
  return { stringValue: value };
}

function fsInt(value: number) {
  return { integerValue: String(value) };
}

function fsBool(value: boolean) {
  return { booleanValue: value };
}

function fsNull() {
  return { nullValue: null };
}

function fsTimestamp(iso: string) {
  return { timestampValue: iso };
}

function fsStringArray(values: string[]) {
  return {
    arrayValue: {
      values: values.map((v) => ({ stringValue: v })),
    },
  };
}

function buildTrigrams(fullName: string, phone: string, email: string) {
  const normalized = `${fullName.toLowerCase()} ${phone.replace(/\D/g, '')} ${email.toLowerCase()}`;
  const set = new Set<string>();
  for (const token of normalized.split(/[^a-z0-9]+/)) {
    if (token.length < 3) continue;
    for (let i = 0; i <= token.length - 3; i += 1) {
      set.add(token.slice(i, i + 3));
      if (set.size >= 110) return Array.from(set);
    }
  }
  return Array.from(set);
}

async function commitFirestoreWrites(
  writes: Array<{ path: string; fields: Record<string, unknown> }>
) {
  const url = `${FIRESTORE_EMULATOR_URL}/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`;
  for (let i = 0; i < writes.length; i += 200) {
    const chunk = writes.slice(i, i + 200);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      },
      body: JSON.stringify({
        writes: chunk.map((w) => ({
          update: {
            name: `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/${w.path}`,
            fields: w.fields,
          },
        })),
      }),
    });
    if (!res.ok) {
      throw new Error(
        `Firestore emulator commit failed: ${res.status} ${await res.text()}`
      );
    }
  }
}

async function seedRegressionDataset() {
  const nowIso = new Date().toISOString();
  const todayDate = nowIso.slice(0, 10);
  const in5Days = new Date(Date.now() + 5 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const in30Days = new Date(Date.now() + 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);

  await ensureAuthUser(RECEPTIONIST_UID, RECEPTIONIST_EMAIL, 'Meera FrontDesk');

  const ownerPerms = [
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
    'tenant:notifications:read',
    'tenant:notifications:send',
    'tenant:website:read',
    'tenant:website:write',
    'tenant:inquiries:read',
    'tenant:inquiries:write',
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
    'gym:settings:read',
    'gym:settings:write',
    'gym:customers:read',
    'gym:customers:write',
    'gym:health_notes:read',
    'gym:health_notes:write',
    'gym:plans:read',
    'gym:plans:write',
    'gym:memberships:read',
    'gym:memberships:write',
    'gym:memberships:override_restart',
    'gym:memberships:activate_unpaid',
    'gym:memberships:grant_complimentary',
  ];

  const receptionistPerms = [
    'tenant:branches:read',
    'tenant:customers:read',
    'tenant:customers:write',
    'tenant:invoices:read',
    'tenant:invoices:write',
    'tenant:payments:read',
    'tenant:payments:record',
    'tenant:inquiries:read',
    'tenant:inquiries:write',
    'gym:customers:read',
    'gym:customers:write',
    'gym:plans:read',
    'gym:memberships:read',
    'gym:memberships:write',
  ];

  const writes: Array<{ path: string; fields: Record<string, unknown> }> = [
    {
      path: `tenants/${REG_TENANT_ID}`,
      fields: {
        tenantId: fsString(REG_TENANT_ID),
        name: fsString('Regression Fit 8D2'),
        slug: fsString('regression-fit-8d2'),
        status: fsString('active'),
        defaultTimezone: fsString('Asia/Kolkata'),
        defaultCountryCallingCode: fsString('+91'),
        activeOwnerCount: fsInt(1),
        createdByUid: fsString('syn-platform-admin'),
        createdAt: fsTimestamp(nowIso),
        updatedAt: fsTimestamp(nowIso),
      },
    },
    {
      path: `tenantSlugs/regression-fit-8d2`,
      fields: {
        slug: fsString('regression-fit-8d2'),
        tenantId: fsString(REG_TENANT_ID),
        updatedAt: fsTimestamp(nowIso),
      },
    },
    {
      path: `tenants/${REG_TENANT_ID}/subscriptions/current`,
      fields: {
        subscriptionId: fsString('current'),
        tenantId: fsString(REG_TENANT_ID),
        planCode: fsString('growth'),
        status: fsString('active'),
        enabledProducts: fsStringArray(['gym']),
        effectiveFrom: fsTimestamp(nowIso),
        effectiveUntil: fsNull(),
        updatedByUid: fsString('syn-platform-admin'),
        updatedAt: fsTimestamp(nowIso),
      },
    },
    {
      path: `tenants/${REG_TENANT_ID}/roles/owner`,
      fields: {
        roleId: fsString('owner'),
        tenantId: fsString(REG_TENANT_ID),
        name: fsString('Owner'),
        isSystem: fsBool(true),
        permissions: fsStringArray(ownerPerms),
        catalogVersion: fsInt(1),
        status: fsString('active'),
        createdByUid: fsString('syn-platform-admin'),
        createdAt: fsTimestamp(nowIso),
        updatedAt: fsTimestamp(nowIso),
      },
    },
    {
      path: `tenants/${REG_TENANT_ID}/memberships/syn-tenant-a-owner`,
      fields: {
        uid: fsString('syn-tenant-a-owner'),
        tenantId: fsString(REG_TENANT_ID),
        roleId: fsString('owner'),
        status: fsString('active'),
        scope: { mapValue: { fields: { type: fsString('tenant') } } },
        invitedByUid: fsString('syn-platform-admin'),
        createdAt: fsTimestamp(nowIso),
        updatedAt: fsTimestamp(nowIso),
      },
    },
    {
      path: `users/syn-tenant-a-owner/tenantMemberships/${REG_TENANT_ID}`,
      fields: {
        tenantId: fsString(REG_TENANT_ID),
        staff: {
          mapValue: {
            fields: {
              status: fsString('active'),
              roleId: fsString('owner'),
            },
          },
        },
        customer: fsNull(),
        updatedAt: fsTimestamp(nowIso),
      },
    },
    {
      path: `users/${RECEPTIONIST_UID}`,
      fields: {
        uid: fsString(RECEPTIONIST_UID),
        email: fsString(RECEPTIONIST_EMAIL),
        displayName: fsString('Meera FrontDesk'),
        status: fsString('active'),
        createdAt: fsTimestamp(nowIso),
        updatedAt: fsTimestamp(nowIso),
      },
    },
    {
      path: `tenants/${REG_TENANT_ID}/roles/role-desk`,
      fields: {
        roleId: fsString('role-desk'),
        tenantId: fsString(REG_TENANT_ID),
        name: fsString('Front Desk Receptionist'),
        isSystem: fsBool(false),
        permissions: fsStringArray(receptionistPerms),
        catalogVersion: fsInt(1),
        status: fsString('active'),
        createdByUid: fsString('syn-tenant-a-owner'),
        createdAt: fsTimestamp(nowIso),
        updatedAt: fsTimestamp(nowIso),
      },
    },
    {
      path: `tenants/${REG_TENANT_ID}/memberships/${RECEPTIONIST_UID}`,
      fields: {
        uid: fsString(RECEPTIONIST_UID),
        tenantId: fsString(REG_TENANT_ID),
        roleId: fsString('role-desk'),
        status: fsString('active'),
        scope: {
          mapValue: {
            fields: {
              type: fsString('branches'),
              branchIds: fsStringArray([REG_BRANCH_ID]),
            },
          },
        },
        invitedByUid: fsString('syn-tenant-a-owner'),
        createdAt: fsTimestamp(nowIso),
        updatedAt: fsTimestamp(nowIso),
      },
    },
    {
      path: `users/${RECEPTIONIST_UID}/tenantMemberships/${REG_TENANT_ID}`,
      fields: {
        tenantId: fsString(REG_TENANT_ID),
        staff: {
          mapValue: {
            fields: {
              status: fsString('active'),
              roleId: fsString('role-desk'),
            },
          },
        },
        customer: fsNull(),
        updatedAt: fsTimestamp(nowIso),
      },
    },
    {
      path: `tenants/${REG_TENANT_ID}/branches/${REG_BRANCH_ID}`,
      fields: {
        branchId: fsString(REG_BRANCH_ID),
        tenantId: fsString(REG_TENANT_ID),
        name: fsString('Bandra Main'),
        code: fsString('bandra'),
        location: fsString('Linking Road, Mumbai'),
        timezone: fsString('Asia/Kolkata'),
        currency: fsString('INR'),
        locale: fsString('en-IN'),
        defaultCountryCallingCode: fsString('+91'),
        status: fsString('active'),
        createdByUid: fsString('syn-tenant-a-owner'),
        createdAt: fsTimestamp(nowIso),
        updatedAt: fsTimestamp(nowIso),
      },
    },
    {
      path: `tenants/${REG_TENANT_ID}/gymPlans/${REG_PLAN_ID}`,
      fields: {
        planId: fsString(REG_PLAN_ID),
        tenantId: fsString(REG_TENANT_ID),
        branchId: fsString(REG_BRANCH_ID),
        name: fsString('Monthly Strength'),
        durationMonths: fsInt(1),
        priceMinor: fsInt(200000),
        currency: fsString('INR'),
        status: fsString('active'),
        createdByUid: fsString('syn-tenant-a-owner'),
        createdAt: fsTimestamp(nowIso),
        updatedAt: fsTimestamp(nowIso),
      },
    },
  ];

  for (let i = 1; i <= 115; i += 1) {
    const padded = String(i).padStart(4, '0');
    const customerId = `reg-cust-${padded}`;
    const fullName =
      i === 115
        ? DEEP_MEMBER_NAME
        : i === 113
          ? SHARED_MEMBER_A
          : i === 114
            ? SHARED_MEMBER_B
            : `Regression Member ${padded}`;
    const phone =
      i === 115
        ? DEEP_MEMBER_PHONE
        : i === 113 || i === 114
          ? SHARED_PHONE
          : `+91982000${padded}`;
    const email = `reg${padded}@synthetic.example`;
    const createdIso = new Date(Date.now() - (120 - i) * 60_000).toISOString();

    writes.push({
      path: `tenants/${REG_TENANT_ID}/customers/${customerId}`,
      fields: {
        customerId: fsString(customerId),
        tenantId: fsString(REG_TENANT_ID),
        branchId: fsString(REG_BRANCH_ID),
        fullName: fsString(fullName),
        phone: fsString(phone),
        email: fsString(email),
        status: fsString('active'),
        linkedUid: fsNull(),
        searchTrigrams: fsStringArray(buildTrigrams(fullName, phone, email)),
        searchIndexVersion: fsInt(1),
        createdByUid: fsString('syn-tenant-a-owner'),
        createdAt: fsTimestamp(createdIso),
        updatedAt: fsTimestamp(createdIso),
      },
    });

    if (i <= 32) {
      const memId = `reg-mem-${padded}`;
      const invId = `reg-inv-${padded}`;
      const payId = `reg-pay-${padded}`;
      const endDate = i <= 4 ? todayDate : i <= 10 ? in5Days : in30Days;
      const method = i % 2 === 0 ? 'upi' : 'cash';

      writes.push({
        path: `tenants/${REG_TENANT_ID}/gymMemberships/${memId}`,
        fields: {
          membershipId: fsString(memId),
          tenantId: fsString(REG_TENANT_ID),
          branchId: fsString(REG_BRANCH_ID),
          customerId: fsString(customerId),
          planId: fsString(REG_PLAN_ID),
          planNameSnapshot: fsString('Monthly Strength'),
          durationMonthsSnapshot: fsInt(1),
          priceMinorSnapshot: fsInt(200000),
          currency: fsString('INR'),
          startDate: fsString(todayDate),
          endDate: fsString(endDate),
          status: fsString('active'),
          customerArchived: fsBool(false),
          renewalCount: fsInt(0),
          createdByUid: fsString('syn-tenant-a-owner'),
          createdAt: fsTimestamp(createdIso),
          updatedAt: fsTimestamp(createdIso),
        },
      });

      writes.push({
        path: `tenants/${REG_TENANT_ID}/invoices/${invId}`,
        fields: {
          invoiceId: fsString(invId),
          invoiceNumber: fsString(`INV-2026-${padded}`),
          tenantId: fsString(REG_TENANT_ID),
          branchId: fsString(REG_BRANCH_ID),
          customerId: fsString(customerId),
          currency: fsString('INR'),
          effectiveDate: fsString(todayDate),
          recognitionEndDate: fsString(endDate),
          hasRecognitionEndDate: fsBool(true),
          issuedAt: fsTimestamp(createdIso),
          subtotalMinor: fsInt(200000),
          discountMinor: fsInt(0),
          taxMinor: fsInt(0),
          totalMinor: fsInt(200000),
          lines: { arrayValue: { values: [] } },
          createdByUid: fsString('syn-tenant-a-owner'),
          createdAt: fsTimestamp(createdIso),
        },
      });

      writes.push({
        path: `tenants/${REG_TENANT_ID}/invoiceProjections/${invId}`,
        fields: {
          invoiceId: fsString(invId),
          invoiceNumber: fsString(`INV-2026-${padded}`),
          tenantId: fsString(REG_TENANT_ID),
          branchId: fsString(REG_BRANCH_ID),
          customerId: fsString(customerId),
          currency: fsString('INR'),
          effectiveDate: fsString(todayDate),
          issuedAt: fsTimestamp(createdIso),
          totalMinor: fsInt(200000),
          paidMinor: fsInt(200000),
          creditedMinor: fsInt(0),
          balanceDueMinor: fsInt(0),
          status: fsString('paid'),
          updatedAt: fsTimestamp(createdIso),
        },
      });

      writes.push({
        path: `tenants/${REG_TENANT_ID}/payments/${payId}`,
        fields: {
          paymentId: fsString(payId),
          receiptNumber: fsString(`RCP-2026-${padded}`),
          tenantId: fsString(REG_TENANT_ID),
          branchId: fsString(REG_BRANCH_ID),
          customerId: fsString(customerId),
          invoiceId: fsString(invId),
          amountMinor: fsInt(200000),
          currency: fsString('INR'),
          method: fsString(method),
          effectiveDate: fsString(todayDate),
          postedAt: fsTimestamp(createdIso),
          recordedByUid: fsString('syn-tenant-a-owner'),
          createdAt: fsTimestamp(createdIso),
        },
      });

      writes.push({
        path: `tenants/${REG_TENANT_ID}/paymentProjections/${payId}`,
        fields: {
          paymentId: fsString(payId),
          receiptNumber: fsString(`RCP-2026-${padded}`),
          tenantId: fsString(REG_TENANT_ID),
          branchId: fsString(REG_BRANCH_ID),
          customerId: fsString(customerId),
          invoiceId: fsString(invId),
          amountMinor: fsInt(200000),
          currency: fsString('INR'),
          method: fsString(method),
          effectiveDate: fsString(todayDate),
          postedAt: fsTimestamp(createdIso),
          status: fsString('posted'),
          updatedAt: fsTimestamp(createdIso),
        },
      });
    }
  }

  await commitFirestoreWrites(writes);
}

test.describe('Phase 8D.2 — Usability & Workflow Regression Suite', () => {
  test.beforeAll(async () => {
    await seedRegressionDataset();
  });

  test('P0-1: CustomerCombobox finds member beyond old 50/100 caps, supports Load more pagination, and shows shared-phone disambiguation', async ({
    page,
  }) => {
    await page.goto('/sign-in');
    await page.getByLabel(/email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/password/i).fill(SYNTHETIC_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/workspaces/);

    await page.goto(`/t/${REG_TENANT_ID}/gym/memberships`);
    await expect(
      page.getByRole('heading', { name: 'Members', exact: true })
    ).toBeVisible();

    await page.getByRole('button', { name: /enroll & bill/i }).click();
    await page.getByRole('combobox', { name: /select member/i }).click();
    await expect(
      page.getByRole('button', { name: /load more members/i })
    ).toBeVisible();
    await page.getByRole('button', { name: /load more members/i }).click();

    const dialog = page.getByRole('dialog');
    const searchBox = dialog.getByLabel('Search members', { exact: true });
    await searchBox.fill('9820777888');
    await expect(dialog.getByText(SHARED_MEMBER_A)).toBeVisible();
    await expect(dialog.getByText(SHARED_MEMBER_B)).toBeVisible();
    await expect(dialog.getByText(/shared phone/i).first()).toBeVisible();

    await searchBox.fill('Zara DeepSearch');
    await dialog
      .getByRole('option', { name: new RegExp(DEEP_MEMBER_NAME) })
      .click();
    await expect(dialog.getByText(DEEP_MEMBER_NAME).first()).toBeVisible();

    await page.goto(`/t/${REG_TENANT_ID}/billing/invoices`);
    await page.getByRole('button', { name: /issue invoice/i }).click();
    await page.getByRole('dialog').getByRole('combobox').first().click();
    await page
      .getByLabel('Search members', { exact: true })
      .fill('Zara DeepSearch');
    await expect(
      page.getByRole('option', { name: new RegExp(DEEP_MEMBER_NAME) })
    ).toBeVisible();
  });

  test('P0-2: Payments & Ledger supports cursor pagination, combinable filters, URL sync, Clear filters, and human customer names', async ({
    page,
  }) => {
    await page.goto('/sign-in');
    await page.getByLabel(/email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/password/i).fill(SYNTHETIC_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/workspaces/);

    await page.goto(`/t/${REG_TENANT_ID}/billing/payments`);
    await expect(
      page.getByRole('heading', { name: 'Payments', exact: true })
    ).toBeVisible();

    await expect(page.locator('table')).toContainText('Regression Member');
    await expect(page.locator('table')).not.toContainText('reg-cust-0001');

    const nextBtn = page.getByRole('button', { name: /^next$/i });
    await expect(nextBtn).toBeEnabled();
    await nextBtn.click();
    const prevBtn = page.getByRole('button', { name: /^previous$/i });
    await expect(prevBtn).toBeEnabled();
    await prevBtn.click();

    await page.getByLabel('Filter payment method').selectOption('upi');
    await expect(page).toHaveURL(/method=upi/);
    await page.reload();
    await expect(page.getByLabel('Filter payment method')).toHaveValue('upi');

    await page.getByRole('button', { name: /clear filters/i }).click();
    await expect(page).not.toHaveURL(/method=upi/);
  });

  test('P0-3: Admin /inquiries direct URL navigation and full reload stays authenticated; onboarding keeps product selection explicit', async ({
    page,
  }) => {
    await page.goto(`${ADMIN_BASE_URL}/sign-in`);
    await page.getByLabel(/email/i).fill(ADMIN_EMAIL);
    await page.getByLabel(/password/i).fill(SYNTHETIC_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).not.toHaveURL(/\/sign-in/);

    await page.goto(`${ADMIN_BASE_URL}/inquiries`);
    await expect(
      page.getByRole('heading', { name: /platform onboarding inquiries/i })
    ).toBeVisible();
    await expect(page).toHaveURL(/\/inquiries/);

    await page.reload();
    await expect(
      page.getByRole('heading', { name: /platform onboarding inquiries/i })
    ).toBeVisible();
    await expect(page).not.toHaveURL(/\/sign-in/);

    await page.goto(`${ADMIN_BASE_URL}/tenants?new=1`);
    await expect(
      page.getByRole('heading', { name: 'Onboard New Tenant' })
    ).toBeVisible();
    const gymCheckbox = page.locator('input[type="checkbox"]').first();
    await expect(gymCheckbox).not.toBeChecked();
  });

  test('RBAC separation: Receptionist can view Payments without financial report access; backend enforces 403 on financial reports', async ({
    page,
  }) => {
    const receptionistToken = await emulatorSignIn(RECEPTIONIST_EMAIL);
    const ownerToken = await emulatorSignIn(OWNER_EMAIL);

    const deskFinancialRes = await fetch(
      `${API_BASE_URL}/v1/tenants/${REG_TENANT_ID}/billing/reports/financial?period=monthly`,
      { headers: { Authorization: `Bearer ${receptionistToken}` } }
    );
    expect(deskFinancialRes.status).toBe(403);

    const ownerFinancialRes = await fetch(
      `${API_BASE_URL}/v1/tenants/${REG_TENANT_ID}/billing/reports/financial?period=monthly`,
      { headers: { Authorization: `Bearer ${ownerToken}` } }
    );
    expect(ownerFinancialRes.status).toBe(200);

    await page.goto('/sign-in');
    await page.getByLabel(/email/i).fill(RECEPTIONIST_EMAIL);
    await page.getByLabel(/password/i).fill(SYNTHETIC_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/workspaces/);

    await page.goto(`/t/${REG_TENANT_ID}`);
    await expect(
      page.getByRole('heading', { name: 'Operations Overview' })
    ).toBeVisible();
    await expect(page.getByText('Monthly Collections')).toHaveCount(0);
    await expect(page.getByText('Open Receivables')).toHaveCount(0);

    await page.goto(`/t/${REG_TENANT_ID}/billing/payments`);
    await expect(
      page.getByRole('heading', { name: 'Payments', exact: true })
    ).toBeVisible();
    await expect(page.locator('table')).toContainText('Regression Member');
  });

  test('Phone input uses explicit country default, preserves international numbers, and rejects ambiguous bare numbers', async ({
    page,
  }) => {
    const suffix = String(Date.now()).slice(-5);
    await page.goto('/sign-in');
    await page.getByLabel(/email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/password/i).fill(SYNTHETIC_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/workspaces/);

    await page.goto(`/t/${REG_TENANT_ID}/customers`);
    await page
      .getByRole('button', { name: /add member/i })
      .first()
      .click();

    await page.getByLabel('Full name').fill(`Local Phone Member ${suffix}`);
    await page.getByLabel('Phone number').fill(`98765${suffix}`);
    await page.getByRole('button', { name: 'Create member' }).click();
    await expect(page.locator('table')).toContainText(`+9198765${suffix}`);

    await page
      .getByRole('button', { name: /add member/i })
      .first()
      .click();
    await page.getByLabel('Full name').fill(`Intl Phone Member ${suffix}`);
    await page.getByLabel('Phone number').fill(`+4477009${suffix}`);
    await page.getByRole('button', { name: 'Create member' }).click();
    await expect(page.locator('table')).toContainText(`+4477009${suffix}`);

    await page
      .getByRole('button', { name: /add member/i })
      .first()
      .click();
    await page.getByLabel('Full name').fill(`Ambiguous Member ${suffix}`);
    await page.getByLabel('Country calling code').selectOption('');
    await page.getByLabel('Phone number').fill(`91234${suffix}`);
    await page.getByRole('button', { name: 'Create member' }).click();
    await expect(
      page.getByRole('dialog').getByRole('alert').first()
    ).toContainText(/select a country code/i);
  });

  test('Memberships filters preserve URL state across reload, Archive shows ConfirmDialog (P3-2), and mobile 390px has zero overflow', async ({
    page,
  }) => {
    await page.goto('/sign-in');
    await page.getByLabel(/email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/password/i).fill(SYNTHETIC_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/workspaces/);

    await page.goto(`/t/${REG_TENANT_ID}/gym/memberships`);
    await page.getByRole('button', { name: /expiring today/i }).click();
    await expect(page).toHaveURL(/expiryWindow=today/);
    await page.reload();
    await expect(page).toHaveURL(/expiryWindow=today/);
    await page.getByRole('button', { name: /clear filters/i }).click();
    await expect(page).not.toHaveURL(/expiryWindow=today/);

    await page.goto(`/t/${REG_TENANT_ID}/customers`);
    await page
      .locator('table')
      .getByRole('button', { name: /archive/i })
      .first()
      .click();
    await expect(
      page.getByRole('button', { name: 'Archive member' })
    ).toBeVisible();
    await page.getByRole('button', { name: /^cancel$/i }).click();

    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of [
      `/t/${REG_TENANT_ID}`,
      `/t/${REG_TENANT_ID}/customers`,
      `/t/${REG_TENANT_ID}/gym/memberships`,
      `/t/${REG_TENANT_ID}/billing/invoices`,
      `/t/${REG_TENANT_ID}/settings`,
    ]) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth
      );
      expect(overflow).toBeLessThanOrEqual(2);
    }

    await page.goto(WEBSITE_BASE_URL);
    await expect(
      page.getByRole('link', { name: /sign in/i }).first()
    ).toBeVisible();
  });
});
