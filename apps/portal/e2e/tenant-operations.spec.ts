import { expect, test } from '@playwright/test';

const OWNER_EMAIL = 'owner-a@synthetic.example';
const ADMIN_EMAIL = 'admin@synthetic.example';
const SYNTHETIC_PASSWORD = 'LocalTestPassword123!';
const TENANT_ID = 'ten-alpha';
const API_BASE_URL = process.env.API_BASE_URL ?? 'http://localhost:3001';
const AUTH_EMULATOR_URL =
  process.env.AUTH_EMULATOR_URL ?? 'http://127.0.0.1:9099';
const FIRESTORE_EMULATOR_URL =
  process.env.FIRESTORE_EMULATOR_URL ?? 'http://127.0.0.1:8080';
const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID ?? 'demo-fast-and-fit';
const DUAL_EMAIL = 'dual@synthetic.example';
const DUAL_UID = 'syn-dual-user';

async function enableGymProductForTenant() {
  const signInRes = await fetch(
    `${AUTH_EMULATOR_URL}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: ADMIN_EMAIL,
        password: SYNTHETIC_PASSWORD,
        returnSecureToken: true,
      }),
    }
  );
  if (!signInRes.ok) {
    throw new Error(`Admin emulator sign-in failed: ${signInRes.status}`);
  }
  const { idToken } = (await signInRes.json()) as { idToken: string };
  const subRes = await fetch(
    `${API_BASE_URL}/v1/platform/tenants/${TENANT_ID}/subscription`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        planCode: 'starter',
        status: 'active',
        enabledProducts: ['gym'],
      }),
    }
  );
  if (!subRes.ok) {
    throw new Error(`Enable gym product failed: ${subRes.status}`);
  }
}

test.describe('Tenant Operations Portal — End-to-End Workflow', () => {
  test.beforeAll(async () => {
    await enableGymProductForTenant();
  });

  test('full operational lifecycle: branch, plan, customer, enroll & partial pay, settle + credit, reconciliation, team, settings, audit, and mobile layout', async ({
    page,
  }) => {
    const uniqueSuffix = String(Date.now()).slice(-6);
    const branchName = `Marina Branch ${uniqueSuffix}`;
    const planName = `Quarterly Gold ${uniqueSuffix}`;
    const customerName = `Layla Hassan ${uniqueSuffix}`;
    const customerPhone = `+97150${uniqueSuffix}1`;
    const roleName = `Desk Staff ${uniqueSuffix}`;

    await page.goto('/sign-in');
    await page.getByLabel(/email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/password/i).fill(SYNTHETIC_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();

    await expect(page).toHaveURL(/\/workspaces/);
    await page.locator(`a[href="/t/${TENANT_ID}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`/t/${TENANT_ID}$`));
    await expect(
      page.getByRole('heading', { name: 'Operations Overview' })
    ).toBeVisible();

    const nav = page.locator('aside, nav').first();
    for (const label of [
      'Dashboard',
      'Members',
      'Inquiries',
      'Billing',
      'Reports',
      'Settings',
    ]) {
      await expect(
        nav.getByRole('link', { name: label, exact: true })
      ).toBeVisible();
    }
    for (const removed of [
      'Customers',
      'Plans',
      'Memberships',
      'Reminders',
      'Invoices',
      'Payments & Ledger',
      'Reconciliation',
      'Branches',
      'Team & Roles',
      'Website',
      'Audit History',
    ]) {
      await expect(
        nav.getByRole('link', { name: removed, exact: true })
      ).toHaveCount(0);
    }

    await nav.getByRole('link', { name: 'Settings', exact: true }).click();
    await page.getByRole('link', { name: 'Branches', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Branches', exact: true })
    ).toBeVisible();
    await page
      .getByRole('button', { name: /add branch/i })
      .first()
      .click();
    await page.getByLabel('Branch Name').fill(branchName);
    await page
      .getByLabel('Branch Code (optional)')
      .fill(`marina-${uniqueSuffix}`);
    await page.getByLabel('Location / Address').fill('Dubai Marina Walk 12');
    await page.getByLabel('Timezone').fill('Asia/Dubai');
    await page.getByLabel('Billing Currency').fill('AED');
    await page.getByLabel('Locale').fill('en-AE');
    await page.getByRole('button', { name: 'Create branch' }).click();
    await expect(page.locator('table').getByText(branchName)).toBeVisible();

    await page.getByRole('link', { name: 'Plans', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Membership Plans' })
    ).toBeVisible();
    await page
      .getByRole('button', { name: /new plan/i })
      .first()
      .click();
    const planBranchSelect = page.getByLabel('Branch Scope');
    const branchOption = planBranchSelect.locator('option', {
      hasText: branchName,
    });
    const branchValue = await branchOption.getAttribute('value');
    expect(branchValue).toBeTruthy();
    await planBranchSelect.selectOption(branchValue!);
    await page.getByLabel('Plan Name').fill(planName);
    await page.getByLabel('Duration (months)').fill('3');
    await page.getByLabel(/Price/).fill('300');
    await page.getByRole('button', { name: 'Create plan' }).click();
    await expect(page.locator('table').getByText(planName)).toBeVisible();

    await nav.getByRole('link', { name: 'Members', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Members', exact: true })
    ).toBeVisible();
    await page
      .getByRole('button', { name: /add member/i })
      .first()
      .click();
    await page.getByLabel('Branch', { exact: true }).selectOption(branchValue!);
    await page.getByLabel('Full name').fill(customerName);
    await page.getByLabel('Phone number').fill(customerPhone);
    await page.getByLabel('Email').fill(`layla.${uniqueSuffix}@example.com`);
    await page.getByRole('button', { name: 'Create member' }).click();
    await expect(page.locator('table').getByText(customerName)).toBeVisible();

    await page.getByRole('link', { name: customerName }).click();
    await expect(
      page.getByRole('heading', { name: customerName })
    ).toBeVisible();

    await page.getByRole('button', { name: 'Edit Member' }).click();
    await page.getByLabel('Member Code').fill(`GYM-${uniqueSuffix}`);
    await page.getByLabel('Fitness Goal').fill('Hypertrophy & mobility');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Member profile updated.')).toBeVisible();

    await page
      .getByRole('button', { name: /enroll & bill/i })
      .first()
      .click();
    const enrollPlanSelect = page.getByLabel('Membership Plan');
    const planOption = enrollPlanSelect.locator('option', {
      hasText: planName,
    });
    const planValue = await planOption.getAttribute('value');
    expect(planValue).toBeTruthy();
    await enrollPlanSelect.selectOption(planValue!);
    await page.getByLabel(/Payment Amount/).fill('100');
    await page.getByRole('button', { name: 'Confirm Enrollment' }).click();

    await page.getByRole('tab', { name: /Memberships/ }).click();
    await expect(page.locator('table').getByText(planName)).toBeVisible();
    await expect(page.getByText('AED 200.00').first()).toBeVisible();

    await page.getByRole('tab', { name: /Billing/ }).click();
    await page.getByRole('link', { name: 'View / Pay' }).first().click();
    await expect(page).toHaveURL(/\/billing\/invoices\//);
    await expect(page.getByText('partially paid')).toBeVisible();

    await page.getByRole('button', { name: /collect payment/i }).click();
    await page.getByLabel(/Amount/).fill('250');
    await page.getByLabel('Method').selectOption('card');
    await page.getByRole('button', { name: 'Record payment' }).click();
    await expect(page.getByText('paid').first()).toBeVisible();
    await expect(
      page.getByText(/Customer credit available:.*50\.00/)
    ).toBeVisible();

    await nav.getByRole('link', { name: 'Billing', exact: true }).click();
    await page.getByRole('link', { name: 'Payments', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Payments', exact: true })
    ).toBeVisible();
    await page.getByRole('button', { name: /Accounting/i }).click();
    await page.getByRole('link', { name: 'Ledger', exact: true }).click();
    await expect(page.getByText(/DR |CR /).first()).toBeVisible();

    await page
      .getByRole('link', { name: 'Reconciliation', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Financial Reconciliation' })
    ).toBeVisible();
    await expect(page.getByText('Healthy')).toBeVisible();
    await expect(
      page.getByText('All financial invariants verified')
    ).toBeVisible();

    await nav.getByRole('link', { name: 'Settings', exact: true }).click();
    await page
      .getByRole('link', { name: 'Team & Permissions', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Team, Invitations & Roles' })
    ).toBeVisible();
    await page.getByRole('button', { name: /new role/i }).click();
    await page.getByLabel('Role Name').fill(roleName);
    await page.getByRole('button', { name: 'Front Desk' }).click();
    await page.getByRole('button', { name: 'Save role' }).click();
    await page.getByRole('button', { name: 'Roles & Permissions' }).click();
    await expect(page.getByText(roleName)).toBeVisible();

    await page
      .getByRole('link', { name: 'Business Profile', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Business Profile' })
    ).toBeVisible();
    await page.getByLabel('Brand Tagline').fill('Performance Gym & Studio');
    await page.getByRole('button', { name: 'Save business profile' }).click();
    await expect(page.getByText('Business profile saved.')).toBeVisible();

    await page
      .getByRole('link', { name: 'Audit History', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Audit History' })
    ).toBeVisible();
    await expect(page.locator('table tbody tr').first()).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/t/${TENANT_ID}/customers`);
    await expect(
      page.getByRole('heading', { name: 'Members', exact: true })
    ).toBeVisible();
    const hasOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 2
    );
    expect(hasOverflow).toBe(false);
  });

  test('membership renewal, history, cancellation, manual invoice void, credit note, and refund', async ({
    page,
  }) => {
    const uniqueSuffix = String(Date.now()).slice(-6);
    const branchName = `JLT Branch ${uniqueSuffix}`;
    const planName = `Monthly Flex ${uniqueSuffix}`;
    const customerName = `Omar Khalid ${uniqueSuffix}`;
    const customerPhone = `+97155${uniqueSuffix}2`;

    await page.goto('/sign-in');
    await page.getByLabel(/email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/password/i).fill(SYNTHETIC_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/workspaces/);
    await page.locator(`a[href="/t/${TENANT_ID}"]`).first().click();

    const nav = page.locator('aside, nav').first();
    await nav.getByRole('link', { name: 'Settings', exact: true }).click();
    await page.getByRole('link', { name: 'Branches', exact: true }).click();
    await page
      .getByRole('button', { name: /add branch/i })
      .first()
      .click();
    await page.getByLabel('Branch Name').fill(branchName);
    await page.getByLabel('Branch Code (optional)').fill(`jlt-${uniqueSuffix}`);
    await page.getByLabel('Location / Address').fill('JLT Cluster D');
    await page.getByLabel('Timezone').fill('Asia/Dubai');
    await page.getByLabel('Billing Currency').fill('AED');
    await page.getByLabel('Locale').fill('en-AE');
    await page.getByRole('button', { name: 'Create branch' }).click();
    await expect(page.locator('table').getByText(branchName)).toBeVisible();

    await page.getByRole('link', { name: 'Plans', exact: true }).click();
    await page
      .getByRole('button', { name: /new plan/i })
      .first()
      .click();
    const planBranchSelect = page.getByLabel('Branch Scope');
    const branchValue = await planBranchSelect
      .locator('option', { hasText: branchName })
      .getAttribute('value');
    await planBranchSelect.selectOption(branchValue!);
    await page.getByLabel('Plan Name').fill(planName);
    await page.getByLabel('Duration (months)').fill('1');
    await page.getByLabel(/Price/).fill('200');
    await page.getByRole('button', { name: 'Create plan' }).click();
    await expect(page.locator('table').getByText(planName)).toBeVisible();

    await nav.getByRole('link', { name: 'Members', exact: true }).click();
    await page
      .getByRole('button', { name: /add member/i })
      .first()
      .click();
    await page.getByLabel('Branch', { exact: true }).selectOption(branchValue!);
    await page.getByLabel('Full name').fill(customerName);
    await page.getByLabel('Phone number').fill(customerPhone);
    await page.getByRole('button', { name: 'Create member' }).click();
    await page.getByRole('link', { name: customerName }).click();

    await page
      .getByRole('button', { name: /enroll & bill/i })
      .first()
      .click();
    const enrollPlanSelect = page.getByLabel('Membership Plan');
    const planValue = await enrollPlanSelect
      .locator('option', { hasText: planName })
      .getAttribute('value');
    await enrollPlanSelect.selectOption(planValue!);
    await page.getByRole('button', { name: 'Confirm Enrollment' }).click();
    await page.getByRole('tab', { name: /Memberships/ }).click();
    await expect(page.locator('table').getByText(planName)).toBeVisible();

    await page.getByRole('button', { name: 'Renew' }).first().click();
    await page.getByRole('button', { name: 'Confirm Renewal' }).click();
    await expect(page.locator('table').getByText('Renewals: 1')).toBeVisible();

    await page.getByRole('button', { name: 'History' }).first().click();
    await expect(page.getByText('renewed', { exact: true })).toBeVisible();

    await page.getByRole('tab', { name: /Memberships/ }).click();
    await page.getByRole('button', { name: 'Cancel' }).first().click();
    await page.getByLabel('Cancellation Reason').fill('Member traveling');
    await page.getByRole('button', { name: 'Confirm cancel' }).click();
    await expect(
      page.locator('table').getByText('canceled', { exact: true })
    ).toBeVisible();

    await page.getByRole('tab', { name: /Billing/ }).click();
    await page.getByRole('link', { name: 'View / Pay' }).first().click();
    await page.getByRole('button', { name: /credit note/i }).click();
    await page.getByLabel(/Credit Amount/).fill('50');
    await page.getByLabel('Reason').fill('Pro-rata adjustment');
    await page.getByRole('button', { name: 'Issue credit note' }).click();
    await expect(page.getByText('AED 50.00').first()).toBeVisible();

    await nav.getByRole('link', { name: 'Billing', exact: true }).click();
    await page.getByRole('link', { name: 'Invoices', exact: true }).click();
    await page.getByRole('button', { name: /issue invoice/i }).click();
    await page.getByRole('dialog').getByRole('combobox').first().click();
    await page.getByLabel('Search members').fill(customerName);
    await page.getByRole('option', { name: new RegExp(customerName) }).click();
    await page.getByLabel('Line 1 description').fill('Locker Rental');
    await page.getByLabel('Line 1 unit price').fill('40');
    await page.getByRole('button', { name: 'Issue invoice' }).click();
    await expect(page).toHaveURL(/\/billing\/invoices\//);
    await page.getByRole('button', { name: 'Void' }).click();
    await page.getByLabel('Void Reason').fill('Created in error');
    await page.getByRole('button', { name: 'Confirm void' }).click();
    await expect(page.getByText('void', { exact: true }).first()).toBeVisible();

    await page.goto(`/t/${TENANT_ID}/billing/reconciliation`);
    await expect(page.getByText('Healthy')).toBeVisible();
  });

  test('minimally privileged front-desk employee initializes workspace with branch-scoped read-only access and no admin exposure', async ({
    page,
  }) => {
    const uniqueSuffix = String(Date.now()).slice(-6);
    const signInToken = async (email: string) => {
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
      expect(res.ok).toBeTruthy();
      const body = (await res.json()) as { idToken: string };
      return body.idToken;
    };

    const ownerToken = await signInToken(OWNER_EMAIL);
    const apiPost = async <T>(
      path: string,
      body: Record<string, unknown>,
      key: string
    ): Promise<T> => {
      const res = await fetch(`${API_BASE_URL}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
          'Idempotency-Key': key,
        },
        body: JSON.stringify(body),
      });
      expect(res.ok).toBeTruthy();
      return (await res.json()) as T;
    };

    const allowedBranchName = `FD Allowed ${uniqueSuffix}`;
    const hiddenBranchName = `FD Hidden ${uniqueSuffix}`;
    const visiblePlanName = `FD Plan ${uniqueSuffix}`;
    const visibleCustomerName = `FD Visible Member ${uniqueSuffix}`;
    const hiddenCustomerName = `FD Hidden Member ${uniqueSuffix}`;

    const allowedBranch = await apiPost<{ branch: { branchId: string } }>(
      `/v1/tenants/${TENANT_ID}/branches`,
      {
        name: allowedBranchName,
        code: `fda-${uniqueSuffix}`,
        location: 'Front Desk Wing A',
        timezone: 'Asia/Dubai',
        currency: 'AED',
        locale: 'en-AE',
      },
      `fd-br-a-${uniqueSuffix}`
    );
    const hiddenBranch = await apiPost<{ branch: { branchId: string } }>(
      `/v1/tenants/${TENANT_ID}/branches`,
      {
        name: hiddenBranchName,
        code: `fdh-${uniqueSuffix}`,
        location: 'Hidden Wing B',
        timezone: 'Asia/Dubai',
        currency: 'AED',
        locale: 'en-AE',
      },
      `fd-br-b-${uniqueSuffix}`
    );

    await apiPost(
      `/v1/tenants/${TENANT_ID}/gym/plans`,
      {
        branchId: allowedBranch.branch.branchId,
        name: visiblePlanName,
        durationMonths: 1,
        priceMinor: 15000,
      },
      `fd-plan-${uniqueSuffix}`
    );

    await apiPost(
      `/v1/tenants/${TENANT_ID}/customers`,
      {
        branchId: allowedBranch.branch.branchId,
        fullName: visibleCustomerName,
        phone: `+97152${uniqueSuffix}1`,
      },
      `fd-cust-a-${uniqueSuffix}`
    );
    const hiddenCustomer = await apiPost<{ customer: { customerId: string } }>(
      `/v1/tenants/${TENANT_ID}/customers`,
      {
        branchId: hiddenBranch.branch.branchId,
        fullName: hiddenCustomerName,
        phone: `+97152${uniqueSuffix}2`,
      },
      `fd-cust-b-${uniqueSuffix}`
    );

    const minimalRole = await apiPost<{ role: { roleId: string } }>(
      `/v1/tenants/${TENANT_ID}/roles`,
      {
        name: `Minimal Front Desk ${uniqueSuffix}`,
        permissions: ['tenant:customers:read', 'gym:plans:read'],
      },
      `fd-role-${uniqueSuffix}`
    );

    const nowIso = new Date().toISOString();
    const fsBase = `${FIRESTORE_EMULATOR_URL}/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;
    const membershipDocRes = await fetch(
      `${fsBase}/tenants/${TENANT_ID}/memberships/${DUAL_UID}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner',
        },
        body: JSON.stringify({
          fields: {
            uid: { stringValue: DUAL_UID },
            tenantId: { stringValue: TENANT_ID },
            roleId: { stringValue: minimalRole.role.roleId },
            status: { stringValue: 'active' },
            scope: {
              mapValue: {
                fields: {
                  type: { stringValue: 'branches' },
                  branchIds: {
                    arrayValue: {
                      values: [{ stringValue: allowedBranch.branch.branchId }],
                    },
                  },
                },
              },
            },
            invitedByUid: { stringValue: 'syn-tenant-a-owner' },
            createdAt: { timestampValue: nowIso },
            updatedAt: { timestampValue: nowIso },
          },
        }),
      }
    );
    expect(membershipDocRes.ok).toBeTruthy();

    const discoveryDocRes = await fetch(
      `${fsBase}/users/${DUAL_UID}/tenantMemberships/${TENANT_ID}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner',
        },
        body: JSON.stringify({
          fields: {
            tenantId: { stringValue: TENANT_ID },
            staff: {
              mapValue: {
                fields: {
                  status: { stringValue: 'active' },
                  roleId: { stringValue: minimalRole.role.roleId },
                },
              },
            },
            customer: { nullValue: null },
            updatedAt: { timestampValue: nowIso },
          },
        }),
      }
    );
    expect(discoveryDocRes.ok).toBeTruthy();

    const dualToken = await signInToken(DUAL_EMAIL);
    const ctxRes = await fetch(
      `${API_BASE_URL}/v1/tenants/${TENANT_ID}/context`,
      {
        headers: { Authorization: `Bearer ${dualToken}` },
      }
    );
    expect(ctxRes.status).toBe(200);
    const ctxJson = (await ctxRes.json()) as {
      tenant: Record<string, unknown>;
      enabledProducts: string[];
      membership: {
        roleId: string;
        isOwner: boolean;
        scope: { type: string; branchIds?: string[] };
        effectivePermissions: string[];
      };
      authorizedBranches: Array<{
        branchId: string;
        name: string;
        currency: string;
      }>;
      subscriptionWarning: boolean;
    };
    expect(ctxJson.membership.isOwner).toBe(false);
    expect([...ctxJson.membership.effectivePermissions].sort()).toEqual([
      'gym:plans:read',
      'tenant:customers:read',
    ]);
    expect(ctxJson.enabledProducts).toEqual(['gym']);
    expect(ctxJson.authorizedBranches.map((b) => b.branchId)).toEqual([
      allowedBranch.branch.branchId,
    ]);
    expect('settings' in ctxJson).toBe(false);
    expect('subscription' in ctxJson).toBe(false);
    expect('activeOwnerCount' in ctxJson.tenant).toBe(false);

    await page.goto('/sign-in');
    await page.getByLabel(/email/i).fill(DUAL_EMAIL);
    await page.getByLabel(/password/i).fill(SYNTHETIC_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();

    await expect(page).toHaveURL(/\/workspaces/);
    await page.locator(`a[href="/t/${TENANT_ID}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`/t/${TENANT_ID}$`));
    await expect(
      page.getByRole('heading', { name: 'Operations Overview' })
    ).toBeVisible();

    const nav = page.locator('aside, nav').first();
    await expect(nav.getByRole('link', { name: 'Dashboard' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Members' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Settings' })).toBeVisible();
    for (const forbidden of ['Inquiries', 'Billing', 'Reports']) {
      await expect(
        nav.getByRole('link', { name: forbidden, exact: true })
      ).toHaveCount(0);
    }

    await expect(page.getByRole('link', { name: /add member/i })).toHaveCount(
      0
    );
    await expect(page.getByText('Open Receivables')).toHaveCount(0);
    await expect(page.getByText('Ledger Integrity')).toHaveCount(0);

    const headerText = (await page.locator('header').textContent()) ?? '';
    expect(headerText.includes(allowedBranchName)).toBeTruthy();
    expect(headerText.includes(hiddenBranchName)).toBeFalsy();

    await page.goto(`/t/${TENANT_ID}/customers?new=1`);
    await expect(
      page.locator('table').getByText(visibleCustomerName)
    ).toBeVisible();
    await expect(page.getByText(hiddenCustomerName)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /add member/i })).toHaveCount(
      0
    );
    await expect(
      page.getByRole('button', { name: 'Archive', exact: true })
    ).toHaveCount(0);
    await expect(page.getByText('Add member')).toHaveCount(0);

    await nav.getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/\/gym\/plans/);
    await expect(
      page.locator('table').getByText(visiblePlanName)
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /new plan/i })).toHaveCount(
      0
    );
    await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0);

    await page.goto(
      `/t/${TENANT_ID}/customers/${hiddenCustomer.customer.customerId}`
    );
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(page.getByText(hiddenCustomerName)).toHaveCount(0);

    for (const restrictedPath of [
      `/t/${TENANT_ID}/gym/reminders`,
      `/t/${TENANT_ID}/billing/invoices`,
      `/t/${TENANT_ID}/team`,
      `/t/${TENANT_ID}/settings`,
      `/t/${TENANT_ID}/audit`,
    ]) {
      await page.goto(restrictedPath);
      await expect(page.getByRole('alert').first()).toBeVisible();
    }
  });

  test('Phase 6F notifications settings, renewal reminders queue, manual WhatsApp preview, customer communications, and 6E report refinements', async ({
    page,
  }) => {
    await enableGymProductForTenant();
    const signInRes = await fetch(
      `${AUTH_EMULATOR_URL}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: OWNER_EMAIL,
          password: SYNTHETIC_PASSWORD,
          returnSecureToken: true,
        }),
      }
    );
    expect(signInRes.ok).toBeTruthy();
    const { idToken: ownerToken } = (await signInRes.json()) as {
      idToken: string;
    };

    const apiPost = async <T>(
      path: string,
      body: Record<string, unknown>,
      idempotencyKey: string
    ): Promise<T> => {
      const res = await fetch(`${API_BASE_URL}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        throw new Error(
          `POST ${path} failed: ${res.status} ${await res.text()}`
        );
      }
      return (await res.json()) as T;
    };

    const suffix = Date.now().toString(36);

    const branch = await apiPost<{ branch: { branchId: string } }>(
      `/v1/tenants/${TENANT_ID}/branches`,
      {
        name: `Reminders Branch ${suffix}`,
        code: `r-${suffix.slice(-5)}`,
        location: 'Synthetic Plaza',
        phone: '+971500008899',
        timezone: 'Asia/Dubai',
        currency: 'AED',
        locale: 'en-AE',
      },
      `p6f-br-${suffix}`
    );

    const plan = await apiPost<{ plan: { planId: string } }>(
      `/v1/tenants/${TENANT_ID}/gym/plans`,
      {
        branchId: branch.branch.branchId,
        name: `Flex Plan ${suffix}`,
        durationMonths: 1,
        priceMinor: 15000,
      },
      `p6f-plan-${suffix}`
    );

    const memberName = `Syn Reminder Member ${suffix}`;
    const customer = await apiPost<{ customer: { customerId: string } }>(
      `/v1/tenants/${TENANT_ID}/customers`,
      {
        branchId: branch.branch.branchId,
        fullName: memberName,
        phone: '+971509990101',
        email: `rem-${suffix}@synthetic.example`,
      },
      `p6f-cust-${suffix}`
    );

    await apiPost(
      `/v1/tenants/${TENANT_ID}/gym/memberships/enroll-and-bill`,
      {
        customerId: customer.customer.customerId,
        planId: plan.plan.planId,
        initialPayment: {
          amountMinor: 15000,
          method: 'upi',
        },
      },
      `p6f-enr-${suffix}`
    );

    await page.goto('/sign-in');
    await page.getByLabel(/email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/password/i).fill(SYNTHETIC_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/workspaces/);
    await page.locator(`a[href="/t/${TENANT_ID}"]`).first().click();

    await page.goto(`/t/${TENANT_ID}/settings?section=notifications`);
    await expect(
      page.getByText('Notifications & WhatsApp Settings')
    ).toBeVisible();
    await expect(
      page.getByText('WhatsApp Business API: Pending Activation')
    ).toBeVisible();
    await expect(
      page.getByText('Renewal Reminder Schedule', { exact: true })
    ).toBeVisible();

    await page.goto(`/t/${TENANT_ID}/gym/reminders`);
    await expect(
      page.getByRole('heading', { name: 'Renewal Reminders' })
    ).toBeVisible();

    await page.goto(
      `/t/${TENANT_ID}/customers/${customer.customer.customerId}`
    );
    await expect(page.getByText(memberName)).toBeVisible();
    await expect(page.getByText('WhatsApp opt-in')).toBeVisible();
    await page.getByRole('button', { name: 'WhatsApp Reminder' }).click();
    await expect(
      page.getByRole('heading', { name: 'Send Renewal Reminder via WhatsApp' })
    ).toBeVisible();
    await expect(
      page.getByText(
        /Opening WhatsApp is logged separately from confirmed delivery/i
      )
    ).toBeVisible();
    await page.getByRole('button', { name: 'Open in WhatsApp' }).click();
    await expect(
      page.getByText('WhatsApp opened — delivery not yet confirmed')
    ).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();

    await page.getByRole('tab', { name: /Activity/i }).click();
    await expect(
      page.getByText('WhatsApp opened (unconfirmed)').first()
    ).toBeVisible();

    await page.goto(`/t/${TENANT_ID}/reports`);
    await expect(
      page.getByText('Net Collections', { exact: true }).first()
    ).toBeVisible();
    await expect(page.getByText('Net Collections (Cash)')).toHaveCount(0);
  });
});
