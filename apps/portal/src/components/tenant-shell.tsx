'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BarChart3,
  Building2,
  CreditCard,
  LayoutDashboard,
  LogOut,
  MapPin,
  MessageSquarePlus,
  Settings,
  Users,
} from 'lucide-react';
import { ApiClientError } from '@saas/api-client';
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
import { getPortalNavigation, type PortalNavKey } from '@/lib/navigation';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

const NAV_ICONS: Record<PortalNavKey, React.ReactNode> = {
  dashboard: <LayoutDashboard className="h-4 w-4" />,
  members: <Users className="h-4 w-4" />,
  inquiries: <MessageSquarePlus className="h-4 w-4" />,
  billing: <CreditCard className="h-4 w-4" />,
  reports: <BarChart3 className="h-4 w-4" />,
  settings: <Settings className="h-4 w-4" />,
};

export function TenantShell({ children }: { children: React.ReactNode }) {
  const { user, signOut } = useAuth();
  const { tenantId, selectedBranchId, setSelectedBranchId } =
    useTenantWorkspace();
  const {
    contextQuery,
    tenant,
    enabledProducts,
    authorizedBranches,
    subscriptionWarning,
    can,
    canAny,
  } = useTenantPermissions();
  const pathname = usePathname();
  const router = useRouter();

  const branches = authorizedBranches;
  const base = `/t/${tenantId}`;

  const navDescriptors = getPortalNavigation({
    tenantId,
    pathname,
    enabledProducts,
    can,
    canAny,
  });

  const primaryItems = navDescriptors
    .filter((item) => item.key !== 'settings')
    .map((item) => ({
      href: item.href,
      label: item.label,
      icon: NAV_ICONS[item.key],
      active: item.active,
    }));

  const settingsItem = navDescriptors.find((item) => item.key === 'settings');

  const sections: NavSection[] = [
    { title: 'Workspace', items: primaryItems },
    ...(settingsItem
      ? [
          {
            title: 'Configuration',
            items: [
              {
                href: settingsItem.href,
                label: settingsItem.label,
                icon: NAV_ICONS.settings,
                active: settingsItem.active,
              },
            ],
          },
        ]
      : []),
  ];

  const brand = (
    <Link
      href={base}
      className="flex min-w-0 items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-ring)]"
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
      {branches.length > 1 ? (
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
      ) : branches.length === 1 ? (
        <div className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--surface-canvas)] px-3 py-1 text-xs font-medium text-[var(--ink-secondary)]">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--brand-primary)]" />
          <span className="truncate">{branches[0]!.name}</span>
          <span className="shrink-0 text-[var(--ink-muted)]">
            ({branches[0]!.currency})
          </span>
        </div>
      ) : null}
    </div>
  );

  const topBarRight = (
    <div className="flex items-center gap-2">
      <Button
        asChild
        variant="ghost"
        size="sm"
        className="hidden sm:inline-flex"
      >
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
    <div
      className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]"
      title={`Workspace ID: ${tenantId}`}
    >
      <span className="truncate">{tenant?.name ?? 'Workspace'}</span>
      <Badge tone={tenant?.status === 'active' ? 'success' : 'warning'}>
        {tenant?.status === 'active' ? 'Active' : (tenant?.status ?? '—')}
      </Badge>
    </div>
  );

  if (contextQuery.isError) {
    const err = contextQuery.error;
    const apiErr = err instanceof ApiClientError ? err : null;
    return (
      <div className="mx-auto max-w-xl space-y-4 px-4 py-16">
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
      {contextQuery.isLoading ? (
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
