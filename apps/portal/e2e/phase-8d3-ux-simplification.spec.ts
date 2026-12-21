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

test.describe('Phase 8D.3 — Tenant Portal UX Simplification', () => {
  test.beforeAll(async () => {
    await enableGymProductForTenant();
  });

  test('6-destination navigation, unified Members & 4-tab profile, Billing + Accounting switcher, Settings inheritance, and responsive layout', async ({
    page,
  }) => {
    await page.goto('/sign-in');
    await page.getByLabel(/email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/password/i).fill(SYNTHETIC_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/workspaces/);
    await page.locator(`a[href="/t/${TENANT_ID}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`/t/${TENANT_ID}$`));

    const primaryNav = page.getByRole('navigation', {
      name: 'Primary navigation',
    });
    const navLinks = primaryNav.getByRole('link');
    await expect(navLinks).toHaveCount(6);
    await expect(navLinks).toHaveText([
      'Dashboard',
      'Members',
      'Inquiries',
      'Billing',
      'Reports',
      'Settings',
    ]);

    await primaryNav.getByRole('link', { name: 'Members', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/t/${TENANT_ID}/customers`));
    await expect(page.getByRole('heading', { name: 'Members' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Reminders Queue/i })
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Expiring 7d/i })
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Balance Due/i })
    ).toBeVisible();

    await page.getByRole('button', { name: /Reminders Queue/i }).click();
    await expect(page).toHaveURL(/view=reminders/);
    await expect(
      page.getByText(/Due Renewal Reminders Today/i)
    ).toBeVisible();

    await page.goto(`/t/${TENANT_ID}/gym/memberships?expiryWindow=7d`);
    await expect(page.getByRole('heading', { name: 'Members' })).toBeVisible();

    await page.goto(`/t/${TENANT_ID}/customers`);
    const memberLinks = page.locator(
      `table a[href^="/t/${TENANT_ID}/customers/"]`
    );
    await expect(memberLinks.first()).toBeVisible();
    await memberLinks.first().click();
    await expect(page).toHaveURL(
      new RegExp(`/t/${TENANT_ID}/customers/[^/]+$`)
    );

    const profileTabs = page.getByRole('tablist', { name: 'Member profile' });
    await expect(profileTabs.getByRole('tab')).toHaveText([
      /^Overview/,
      /^Memberships/,
      /^Billing/,
      /^Activity/,
    ]);

    await page.getByRole('button', { name: 'Edit member' }).click();
    const editDialog = page.getByRole('dialog');
    await expect(
      editDialog.getByRole('heading', { name: /Edit member/i })
    ).toBeVisible();
    await expect(editDialog.getByLabel('Full Name')).toBeVisible();
    await expect(editDialog.getByLabel('Fitness Goal')).toBeVisible();
    await expect(editDialog.getByLabel('Emergency Contact')).toBeVisible();
    await editDialog.getByRole('button', { name: 'Cancel' }).click();

    await profileTabs.getByRole('tab', { name: 'Activity' }).click();
    await expect(
      page.getByRole('button', { name: 'Notes', exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /^Communications/ })
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Membership History', exact: true })
    ).toBeVisible();

    await primaryNav.getByRole('link', { name: 'Billing', exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp(`/t/${TENANT_ID}/billing/invoices\\?status=open`)
    );
    const billingNav = page.getByRole('navigation', {
      name: 'Billing sections',
    });
    await expect(
      billingNav.getByRole('link', { name: 'Outstanding Dues' })
    ).toBeVisible();
    await expect(
      billingNav.getByRole('link', { name: 'Invoices' })
    ).toBeVisible();
    await expect(
      billingNav.getByRole('link', { name: 'Payments' })
    ).toBeVisible();

    await billingNav.getByRole('link', { name: 'Invoices' }).click();
    await expect(page).toHaveURL(
      new RegExp(`/t/${TENANT_ID}/billing/invoices$`)
    );

    await page.getByRole('button', { name: /Accounting/i }).click();
    await expect(
      page.getByRole('link', { name: 'Credit Notes' })
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Refunds' })).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Historical Receipts' })
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Ledger' })).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Reconciliation' })
    ).toBeVisible();

    await page.getByRole('link', { name: 'Reconciliation' }).click();
    await expect(page).toHaveURL(
      new RegExp(`/t/${TENANT_ID}/billing/reconciliation`)
    );

    await primaryNav
      .getByRole('link', { name: 'Settings', exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`/t/${TENANT_ID}/settings`));
    const settingsNav = page.getByRole('navigation', {
      name: 'Settings sections',
    });
    await expect(settingsNav.getByRole('link')).toHaveText([
      'Business Profile',
      'Branches',
      'Plans',
      'Team & Permissions',
      'Website',
      'Notifications',
      'Billing Preferences',
      'Audit History',
    ]);

    await settingsNav.getByRole('link', { name: 'Website' }).click();
    await expect(page).toHaveURL(new RegExp(`/t/${TENANT_ID}/website`));
    await expect(
      page.getByText(/Use Business Profile default/i).first()
    ).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of [
      `/t/${TENANT_ID}`,
      `/t/${TENANT_ID}/customers`,
      `/t/${TENANT_ID}/billing/invoices?status=open`,
      `/t/${TENANT_ID}/settings`,
    ]) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow).toBeLessThanOrEqual(2);
    }
  });
});
