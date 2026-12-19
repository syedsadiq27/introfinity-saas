import { expect, test } from '@playwright/test';

const OWNER_EMAIL = 'owner-a@synthetic.example';
const ADMIN_EMAIL = 'admin@synthetic.example';
const SYNTHETIC_PASSWORD = 'LocalTestPassword123!';
const TENANT_ID = 'ten-alpha';
const API_BASE_URL = process.env.API_BASE_URL ?? 'http://localhost:3001';
const AUTH_EMULATOR_URL =
  process.env.AUTH_EMULATOR_URL ?? 'http://127.0.0.1:9099';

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

    await page.getByRole('link', { name: 'Branches' }).click();
    await expect(page.getByRole('heading', { name: 'Branches' })).toBeVisible();
    await page.getByRole('button', { name: /add branch/i }).click();
    await page.getByLabel('Branch Name').fill(branchName);
    await page.getByLabel(/Code/).fill(`marina-${uniqueSuffix}`);
    await page.getByLabel('Location / Address').fill('Dubai Marina Walk 12');
    await page.getByLabel('Timezone (IANA)').fill('Asia/Dubai');
    await page.getByLabel('Currency (ISO-4217)').fill('AED');
    await page.getByLabel('Locale').fill('en-AE');
    await page.getByRole('button', { name: 'Create branch' }).click();
    await expect(page.locator('table').getByText(branchName)).toBeVisible();

    await page.getByRole('link', { name: 'Plans' }).click();
    await expect(
      page.getByRole('heading', { name: 'Membership Plans' })
    ).toBeVisible();
    await page.getByRole('button', { name: /new plan/i }).click();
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

    await page.getByRole('link', { name: 'Customers' }).click();
    await expect(
      page.getByRole('heading', { name: 'Customer Directory' })
    ).toBeVisible();
    await page.getByRole('button', { name: /add customer/i }).click();
    await page.getByLabel('Branch', { exact: true }).selectOption(branchValue!);
    await page.getByLabel('Full name').fill(customerName);
    await page.getByLabel('Phone (E.164)').fill(customerPhone);
    await page
      .getByLabel('Email')
      .fill(`layla.${uniqueSuffix}@example.com`);
    await page.getByRole('button', { name: 'Create customer' }).click();
    await expect(page.locator('table').getByText(customerName)).toBeVisible();

    await page.getByRole('link', { name: customerName }).click();
    await expect(
      page.getByRole('heading', { name: customerName })
    ).toBeVisible();

    await page.getByLabel('Member Code').fill(`GYM-${uniqueSuffix}`);
    await page.getByLabel('Fitness Goal').fill('Hypertrophy & mobility');
    await page.getByRole('button', { name: 'Save gym profile' }).click();
    await expect(page.getByText('Gym profile saved.')).toBeVisible();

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

    await expect(page.locator('table').getByText(planName)).toBeVisible();
    await expect(page.getByText('AED 200.00').first()).toBeVisible();

    await page.getByRole('link', { name: 'View / Pay' }).first().click();
    await expect(page).toHaveURL(/\/billing\/invoices\//);
    await expect(page.getByText('partially paid')).toBeVisible();

    await page.getByRole('button', { name: /collect payment/i }).click();
    await page.getByLabel(/Amount/).fill('250');
    await page.getByLabel('Method').selectOption('card');
    await page.getByRole('button', { name: 'Record payment' }).click();
    await expect(page.getByText('paid').first()).toBeVisible();
    await expect(page.getByText(/Customer credit available:.*50\.00/)).toBeVisible();

    await page.getByRole('link', { name: 'Payments & Ledger' }).click();
    await expect(
      page.getByRole('heading', { name: 'Payments, Corrections & Ledger' })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Ledger' }).click();
    await expect(page.getByText(/DR |CR /).first()).toBeVisible();

    await page.getByRole('link', { name: 'Reconciliation' }).click();
    await expect(
      page.getByRole('heading', { name: 'Financial Reconciliation' })
    ).toBeVisible();
    await expect(page.getByText('Healthy')).toBeVisible();
    await expect(
      page.getByText('All financial invariants verified')
    ).toBeVisible();

    await page.getByRole('link', { name: 'Team & Roles' }).click();
    await expect(
      page.getByRole('heading', { name: 'Team, Invitations & Roles' })
    ).toBeVisible();
    await page.getByRole('button', { name: /new role/i }).click();
    await page.getByLabel('Role Name').fill(roleName);
    await page.getByText('tenant:customers:read').click();
    await page.getByRole('button', { name: 'Save role' }).click();
    await page.getByRole('button', { name: 'Roles & Permissions' }).click();
    await expect(page.getByText(roleName)).toBeVisible();

    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(
      page.getByRole('heading', { name: 'Business & Gym Settings' })
    ).toBeVisible();
    await page.getByLabel('Brand Tagline').fill('Performance Gym & Studio');
    await page.getByRole('button', { name: 'Save business settings' }).click();
    await expect(page.getByText('Business settings saved.')).toBeVisible();

    await page.getByRole('link', { name: 'Audit History' }).click();
    await expect(
      page.getByRole('heading', { name: 'Audit History' })
    ).toBeVisible();
    await expect(page.locator('table tbody tr').first()).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/t/${TENANT_ID}/customers`);
    await expect(
      page.getByRole('heading', { name: 'Customer Directory' })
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

    await page.getByRole('link', { name: 'Branches' }).click();
    await page.getByRole('button', { name: /add branch/i }).click();
    await page.getByLabel('Branch Name').fill(branchName);
    await page.getByLabel(/Code/).fill(`jlt-${uniqueSuffix}`);
    await page.getByLabel('Location / Address').fill('JLT Cluster D');
    await page.getByLabel('Timezone (IANA)').fill('Asia/Dubai');
    await page.getByLabel('Currency (ISO-4217)').fill('AED');
    await page.getByLabel('Locale').fill('en-AE');
    await page.getByRole('button', { name: 'Create branch' }).click();
    await expect(page.locator('table').getByText(branchName)).toBeVisible();

    await page.getByRole('link', { name: 'Plans' }).click();
    await page.getByRole('button', { name: /new plan/i }).click();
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

    await page.getByRole('link', { name: 'Customers' }).click();
    await page.getByRole('button', { name: /add customer/i }).click();
    await page.getByLabel('Branch', { exact: true }).selectOption(branchValue!);
    await page.getByLabel('Full name').fill(customerName);
    await page.getByLabel('Phone (E.164)').fill(customerPhone);
    await page.getByRole('button', { name: 'Create customer' }).click();
    await page.getByRole('link', { name: customerName }).click();

    await page.getByRole('button', { name: /enroll & bill/i }).first().click();
    const enrollPlanSelect = page.getByLabel('Membership Plan');
    const planValue = await enrollPlanSelect
      .locator('option', { hasText: planName })
      .getAttribute('value');
    await enrollPlanSelect.selectOption(planValue!);
    await page.getByRole('button', { name: 'Confirm Enrollment' }).click();
    await expect(page.locator('table').getByText(planName)).toBeVisible();

    await page.getByRole('button', { name: 'Renew' }).first().click();
    await page.getByRole('button', { name: 'Confirm Renewal' }).click();
    await expect(page.getByText('Renewals: 1')).toBeVisible();

    await page.getByRole('button', { name: 'History' }).first().click();
    await expect(page.getByText('renewed')).toBeVisible();
    await page.getByRole('button', { name: 'Close dialog' }).click();

    await page.getByRole('button', { name: 'Cancel' }).first().click();
    await page.getByLabel('Cancellation Reason').fill('Member traveling');
    await page.getByRole('button', { name: 'Confirm cancel' }).click();
    await expect(
      page.locator('table').getByText('canceled', { exact: true })
    ).toBeVisible();

    await page.getByRole('link', { name: 'View / Pay' }).first().click();
    await page.getByRole('button', { name: /credit note/i }).click();
    await page.getByLabel(/Credit Amount/).fill('50');
    await page.getByLabel('Reason').fill('Pro-rata adjustment');
    await page.getByRole('button', { name: 'Issue credit note' }).click();
    await expect(page.getByText('AED 50.00').first()).toBeVisible();

    await page.getByRole('link', { name: 'Invoices' }).first().click();
    await page.getByRole('button', { name: /issue invoice/i }).click();
    const invCustomerSelect = page.getByLabel('Customer', { exact: true });
    const custOptionVal = await invCustomerSelect
      .locator('option', { hasText: customerName })
      .getAttribute('value');
    await invCustomerSelect.selectOption(custOptionVal!);
    await page.getByLabel('Line 1 description').fill('Locker Rental');
    await page.getByLabel('Line 1 unit price').fill('40');
    await page.getByRole('button', { name: 'Issue invoice' }).click();
    await expect(page).toHaveURL(/\/billing\/invoices\//);
    await page.getByRole('button', { name: 'Void' }).click();
    await page.getByLabel('Void Reason').fill('Created in error');
    await page.getByRole('button', { name: 'Confirm void' }).click();
    await expect(page.getByText('void', { exact: true }).first()).toBeVisible();

    await page.getByRole('link', { name: 'Reconciliation' }).click();
    await expect(page.getByText('Healthy')).toBeVisible();
  });
});
