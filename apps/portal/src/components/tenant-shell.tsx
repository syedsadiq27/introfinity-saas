'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Building2,
  ClipboardList,
  CreditCard,
  Dumbbell,
  FileText,
  LayoutDashboard,
  LogOut,
  MapPin,
  Scale,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import {
  ApiClientError,
  tenantQueryKeys,
  unwrapApiResponse,
} from '@saas/api-client';
import {
  AppShell,
  Badge,
  Button,
  ErrorAlert,
  Select,
  Skeleton,
  SubscriptionWarningBanner,
  getInitials,
  type NavSection,
} from '@saas/ui';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

export function TenantShell({ children }: { children: React.ReactNode }) {
  const { user, apiClient, signOut } = useAuth();
  const { tenantId, selectedBranchId, setSelectedBranchId } =
    useTenantWorkspace();
  const { can, canAny } = useTenantPermissions();
  const pathname = usePathname();
  const router = useRouter();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const overviewQuery = useQuery({
    queryKey: keys.overview(),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}', {
          params: { path: { tenantId } },
        })
      ),
  });

  const subscriptionQuery = useQuery({
    queryKey: keys.subscription(),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/subscription', {
          params: { path: { tenantId } },
        })
      ),
  });

  const branchesQuery = useQuery({
    queryKey: keys.branches(),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/branches', {
          params: { path: { tenantId }, query: { status: 'active', limit: 50 } },
        })
      ),
  });

  const tenant = overviewQuery.data?.tenant;
  const subscriptionWarning =
    overviewQuery.data?.subscriptionWarning ??
    subscriptionQuery.data?.subscriptionWarning ??
    false;
  const enabledProducts =
    subscriptionQuery.data?.subscription?.enabledProducts ?? [];
  const hasGymProduct =
    enabledProducts.length === 0 || enabledProducts.includes('gym');
  const branches = branchesQuery.data?.data ?? [];

  const base = `/t/${tenantId}`;
  const operationsItems = [
    {
      href: base,
      label: 'Dashboard',
      icon: <LayoutDashboard className="h-4 w-4" />,
      active: pathname === base,
    },
    ...(can('tenant:customers:read')
      ? [
          {
            href: `${base}/customers`,
            label: 'Customers',
            icon: <Users className="h-4 w-4" />,
            active: pathname.startsWith(`${base}/customers`),
          },
        ]
      : []),
  ];

  const gymItems = hasGymProduct
    ? [
        ...(can('gym:plans:read')
          ? [
              {
                href: `${base}/gym/plans`,
                label: 'Plans',
                icon: <Dumbbell className="h-4 w-4" />,
                active: pathname.startsWith(`${base}/gym/plans`),
              },
            ]
          : []),
        ...(can('gym:memberships:read')
          ? [
              {
                href: `${base}/gym/memberships`,
                label: 'Memberships',
                icon: <Activity className="h-4 w-4" />,
                active: pathname.startsWith(`${base}/gym/memberships`),
              },
            ]
          : []),
      ]
    : [];

  const billingItems = [
    ...(can('tenant:invoices:read')
      ? [
          {
            href: `${base}/billing/invoices`,
            label: 'Invoices',
            icon: <FileText className="h-4 w-4" />,
            active: pathname.startsWith(`${base}/billing/invoices`),
          },
        ]
      : []),
    ...(canAny([
      'tenant:payments:read',
      'tenant:invoices:read',
      'tenant:ledger:read',
    ])
      ? [
          {
            href: `${base}/billing/payments`,
            label: 'Payments & Ledger',
            icon: <CreditCard className="h-4 w-4" />,
            active: pathname.startsWith(`${base}/billing/payments`),
          },
        ]
      : []),
    ...(can('tenant:billing_reconciliation:read')
      ? [
          {
            href: `${base}/billing/reconciliation`,
            label: 'Reconciliation',
            icon: <Scale className="h-4 w-4" />,
            active: pathname.startsWith(`${base}/billing/reconciliation`),
          },
        ]
      : []),
  ];

  const adminItems = [
    ...(can('tenant:branches:read')
      ? [
          {
            href: `${base}/branches`,
            label: 'Branches',
            icon: <MapPin className="h-4 w-4" />,
            active: pathname.startsWith(`${base}/branches`),
          },
        ]
      : []),
    ...(canAny([
      'tenant:memberships:read',
      'tenant:roles:read',
      'tenant:memberships:invite',
    ])
      ? [
          {
            href: `${base}/team`,
            label: 'Team & Roles',
            icon: <ShieldCheck className="h-4 w-4" />,
            active: pathname.startsWith(`${base}/team`),
          },
        ]
      : []),
    ...(canAny(['tenant:settings:read', 'gym:settings:read'])
      ? [
          {
            href: `${base}/settings`,
            label: 'Settings',
            icon: <Settings className="h-4 w-4" />,
            active: pathname.startsWith(`${base}/settings`),
          },
        ]
      : []),
    ...(can('tenant:audit:read')
      ? [
          {
            href: `${base}/audit`,
            label: 'Audit History',
            icon: <ClipboardList className="h-4 w-4" />,
            active: pathname.startsWith(`${base}/audit`),
          },
        ]
      : []),
  ];

  const sections: NavSection[] = [
    { title: 'Operations', items: operationsItems },
    ...(gymItems.length > 0 ? [{ title: 'Gym', items: gymItems }] : []),
    ...(billingItems.length > 0 ? [{ title: 'Billing', items: billingItems }] : []),
    ...(adminItems.length > 0
      ? [{ title: 'Administration', items: adminItems }]
      : []),
  ];

  const brand = (
    <Link
      href={base}
      className="flex min-w-0 items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-ring)] rounded-lg"
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--brand-primary)] text-xs font-semibold text-white">
        {getInitials(tenant?.name ?? tenantId)}
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold tracking-tight text-[var(--ink-primary)]">
          {tenant?.name ?? 'Loading…'}
        </p>
        <p className="truncate font-mono text-[11px] text-[var(--ink-muted)]">
          {tenant?.slug ?? tenantId}
        </p>
      </div>
    </Link>
  );

  const topBarLeft = (
    <div className="flex min-w-0 items-center gap-2.5">
      <div className="flex items-center gap-1.5">
        <MapPin className="hidden h-3.5 w-3.5 text-[var(--ink-muted)] sm:block" />
        <label htmlFor="branch-scope-select" className="sr-only">
          Filter by branch
        </label>
        <Select
          id="branch-scope-select"
          aria-label="Filter by branch"
          value={selectedBranchId ?? ''}
          onChange={(e) => setSelectedBranchId(e.target.value || null)}
          className="h-8 w-44 text-xs sm:w-52"
        >
          <option value="">All authorized branches</option>
          {branches.map((branch) => (
            <option key={branch.branchId} value={branch.branchId}>
              {branch.name} ({branch.currency})
            </option>
          ))}
        </Select>
      </div>
      {subscriptionQuery.data?.subscription?.planCode ? (
        <Badge tone="neutral" className="hidden md:inline-flex">
          <Wallet className="h-3 w-3" />
          {subscriptionQuery.data.subscription.planCode}
        </Badge>
      ) : null}
    </div>
  );

  const topBarRight = (
    <div className="flex items-center gap-2">
      <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
        <Link href="/workspaces">
          <Building2 className="h-3.5 w-3.5" />
          Workspaces
        </Link>
      </Button>
      <span className="hidden max-w-44 truncate text-xs text-[var(--ink-muted)] md:inline">
        {user?.email}
      </span>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => {
          void signOut().then(() => router.replace('/sign-in'));
        }}
      >
        <LogOut className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Sign out</span>
      </Button>
    </div>
  );

  const sidebarFooter = (
    <div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
      <span className="truncate font-mono">{tenantId}</span>
      <Badge tone={tenant?.status === 'active' ? 'success' : 'warning'}>
        {tenant?.status ?? '—'}
      </Badge>
    </div>
  );

  if (overviewQuery.isError) {
    const err = overviewQuery.error;
    const apiErr = err instanceof ApiClientError ? err : null;
    return (
      <div className="mx-auto max-w-xl px-4 py-16 space-y-4">
        <ErrorAlert
          title="Unable to open tenant workspace"
          message={
            apiErr?.message ??
            (err instanceof Error ? err.message : 'Access denied')
          }
          code={apiErr?.code}
          requestId={apiErr?.requestId}
        />
        <Button asChild variant="secondary" size="sm">
          <Link href="/workspaces">Back to workspaces</Link>
        </Button>
      </div>
    );
  }

  return (
    <AppShell
      brand={brand}
      sections={sections}
      renderLink={(item, className, onNavigate) => (
        <Link href={item.href} className={className} onClick={onNavigate}>
          <span className="flex items-center gap-2.5 truncate">
            {item.icon}
            <span className="truncate">{item.label}</span>
          </span>
          {item.badge ? <Badge tone="neutral">{item.badge}</Badge> : null}
        </Link>
      )}
      topBarLeft={topBarLeft}
      topBarRight={topBarRight}
      banner={subscriptionWarning ? <SubscriptionWarningBanner /> : null}
      sidebarFooter={sidebarFooter}
    >
      {overviewQuery.isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-8 w-56" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        </div>
      ) : (
        children
      )}
    </AppShell>
  );
}
