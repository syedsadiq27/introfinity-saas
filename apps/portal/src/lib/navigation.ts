export type PermissionCheck = (permission: string) => boolean;
export type PermissionAnyCheck = (permissions: string[]) => boolean;

export type PortalNavKey =
  'dashboard' | 'members' | 'inquiries' | 'billing' | 'reports' | 'settings';

export type PortalNavDescriptor = {
  key: PortalNavKey;
  href: string;
  label: string;
  active: boolean;
};

export type SettingsSectionKey =
  | 'profile'
  | 'branches'
  | 'plans'
  | 'catalog'
  | 'team'
  | 'website'
  | 'notifications'
  | 'billing'
  | 'audit';

export type SettingsSectionItem = {
  key: SettingsSectionKey;
  label: string;
  href: string;
  description: string;
};

export type BillingSectionKey =
  | 'dues'
  | 'invoices'
  | 'payments'
  | 'credit_notes'
  | 'refunds'
  | 'historical_receipts'
  | 'ledger'
  | 'reconciliation';

export type BillingSectionItem = {
  key: BillingSectionKey;
  label: string;
  href: string;
  group: 'primary' | 'accounting';
};

export function getMemberLabels(enabledProducts: readonly string[]) {
  const isGym = enabledProducts.includes('gym');
  return {
    isGym,
    plural: isGym ? 'Members' : 'Customers',
    singular: isGym ? 'Member' : 'Customer',
    singularLower: isGym ? 'member' : 'customer',
    pluralLower: isGym ? 'members' : 'customers',
  };
}

export function getFirstPermittedBillingHref(
  tenantId: string,
  can: PermissionCheck,
  canAny: PermissionAnyCheck
): string | null {
  const base = `/t/${tenantId}`;
  if (can('tenant:invoices:read')) {
    return `${base}/billing/invoices?status=open`;
  }
  if (canAny(['tenant:payments:read', 'tenant:ledger:read'])) {
    return `${base}/billing/payments`;
  }
  if (can('tenant:billing_reconciliation:read')) {
    return `${base}/billing/reconciliation`;
  }
  return null;
}

export function getSettingsSections(
  tenantId: string,
  enabledProducts: readonly string[],
  can: PermissionCheck,
  canAny: PermissionAnyCheck
): SettingsSectionItem[] {
  const base = `/t/${tenantId}`;
  const hasGym = enabledProducts.includes('gym');
  const items: SettingsSectionItem[] = [];

  if (can('tenant:settings:read')) {
    items.push({
      key: 'profile',
      label: 'Business Profile',
      href: `${base}/settings`,
      description: 'Workspace name, timezone, currency, phone code & identity',
    });
  }
  if (can('tenant:branches:read')) {
    items.push({
      key: 'branches',
      label: 'Branches',
      href: `${base}/branches`,
      description: 'Locations, hours, currencies & branch settings',
    });
  }
  if (hasGym && can('gym:plans:read')) {
    items.push({
      key: 'plans',
      label: 'Plans',
      href: `${base}/gym/plans`,
      description: 'Membership tiers, durations & pricing',
    });
  }
  if (can('tenant:catalog:read')) {
    items.push({
      key: 'catalog',
      label: 'Products & Services',
      href: `${base}/settings/catalog`,
      description:
        'Branch-level registration fees, merchandise & add-on services',
    });
  }
  if (
    canAny([
      'tenant:memberships:read',
      'tenant:roles:read',
      'tenant:memberships:invite',
    ])
  ) {
    items.push({
      key: 'team',
      label: 'Team & Permissions',
      href: `${base}/team`,
      description: 'Staff accounts, invitations & role access',
    });
  }
  if (can('tenant:website:read')) {
    items.push({
      key: 'website',
      label: 'Website',
      href: `${base}/website`,
      description: 'Public page branding, visibility & publish controls',
    });
  }
  if (
    can('tenant:notifications:read') ||
    (hasGym && can('gym:settings:read'))
  ) {
    items.push({
      key: 'notifications',
      label: 'Notifications',
      href: `${base}/settings?section=notifications`,
      description: 'Renewal reminder schedule & WhatsApp sharing',
    });
  }
  if (hasGym && can('gym:settings:read')) {
    items.push({
      key: 'billing',
      label: 'Billing Preferences',
      href: `${base}/settings?section=billing`,
      description: 'Receipt prefix & footer text',
    });
  }
  if (can('tenant:audit:read')) {
    items.push({
      key: 'audit',
      label: 'Audit History',
      href: `${base}/audit`,
      description: 'Immutable activity & change trail',
    });
  }

  return items;
}

export function getFirstPermittedSettingsHref(
  tenantId: string,
  enabledProducts: readonly string[],
  can: PermissionCheck,
  canAny: PermissionAnyCheck
): string | null {
  const sections = getSettingsSections(tenantId, enabledProducts, can, canAny);
  return sections[0]?.href ?? null;
}

export function getBillingSections(
  tenantId: string,
  can: PermissionCheck,
  canAny: PermissionAnyCheck
): BillingSectionItem[] {
  const base = `/t/${tenantId}`;
  const items: BillingSectionItem[] = [];

  if (can('tenant:invoices:read')) {
    items.push({
      key: 'dues',
      label: 'Outstanding Dues',
      href: `${base}/billing/invoices?status=open`,
      group: 'primary',
    });
    items.push({
      key: 'invoices',
      label: 'Invoices',
      href: `${base}/billing/invoices`,
      group: 'primary',
    });
  }

  if (canAny(['tenant:payments:read', 'tenant:invoices:read'])) {
    items.push({
      key: 'payments',
      label: 'Payments',
      href: `${base}/billing/payments`,
      group: 'primary',
    });
  }

  if (canAny(['tenant:invoices:read', 'tenant:payments:read'])) {
    items.push({
      key: 'credit_notes',
      label: 'Credit Notes',
      href: `${base}/billing/payments?tab=credit_notes`,
      group: 'accounting',
    });
    items.push({
      key: 'refunds',
      label: 'Refunds',
      href: `${base}/billing/payments?tab=refunds`,
      group: 'accounting',
    });
  }

  if (canAny(['tenant:payments:read', 'tenant:invoices:read'])) {
    items.push({
      key: 'historical_receipts',
      label: 'Historical Receipts',
      href: `${base}/billing/payments?tab=historical_receipts`,
      group: 'accounting',
    });
  }

  if (can('tenant:ledger:read')) {
    items.push({
      key: 'ledger',
      label: 'Ledger',
      href: `${base}/billing/payments?tab=ledger`,
      group: 'accounting',
    });
  }

  if (can('tenant:billing_reconciliation:read')) {
    items.push({
      key: 'reconciliation',
      label: 'Reconciliation',
      href: `${base}/billing/reconciliation`,
      group: 'accounting',
    });
  }

  return items;
}

export function getPortalNavigation(params: {
  tenantId: string;
  pathname: string;
  enabledProducts: readonly string[];
  can: PermissionCheck;
  canAny: PermissionAnyCheck;
}): PortalNavDescriptor[] {
  const { tenantId, pathname, enabledProducts, can, canAny } = params;
  const base = `/t/${tenantId}`;
  const labels = getMemberLabels(enabledProducts);
  const items: PortalNavDescriptor[] = [
    {
      key: 'dashboard',
      href: base,
      label: 'Dashboard',
      active: pathname === base,
    },
  ];

  const canAccessMembers =
    can('tenant:customers:read') ||
    (labels.isGym && can('gym:memberships:read'));
  if (canAccessMembers) {
    const membersHref = can('tenant:customers:read')
      ? `${base}/customers`
      : `${base}/gym/memberships`;
    items.push({
      key: 'members',
      href: membersHref,
      label: labels.plural,
      active:
        pathname.startsWith(`${base}/customers`) ||
        pathname.startsWith(`${base}/gym/memberships`) ||
        pathname.startsWith(`${base}/gym/reminders`),
    });
  }

  if (can('tenant:inquiries:read')) {
    items.push({
      key: 'inquiries',
      href: `${base}/inquiries`,
      label: 'Inquiries',
      active: pathname.startsWith(`${base}/inquiries`),
    });
  }

  const billingHref = getFirstPermittedBillingHref(tenantId, can, canAny);
  if (billingHref) {
    items.push({
      key: 'billing',
      href: billingHref,
      label: 'Billing',
      active: pathname.startsWith(`${base}/billing`),
    });
  }

  if (
    can('tenant:reports:read') ||
    (labels.isGym && can('gym:memberships:read'))
  ) {
    items.push({
      key: 'reports',
      href: `${base}/reports`,
      label: 'Reports',
      active: pathname.startsWith(`${base}/reports`),
    });
  }

  const settingsHref = getFirstPermittedSettingsHref(
    tenantId,
    enabledProducts,
    can,
    canAny
  );
  if (settingsHref) {
    items.push({
      key: 'settings',
      href: settingsHref,
      label: 'Settings',
      active:
        pathname.startsWith(`${base}/settings`) ||
        pathname.startsWith(`${base}/branches`) ||
        pathname.startsWith(`${base}/gym/plans`) ||
        pathname.startsWith(`${base}/team`) ||
        pathname.startsWith(`${base}/website`) ||
        pathname.startsWith(`${base}/audit`),
    });
  }

  return items;
}
