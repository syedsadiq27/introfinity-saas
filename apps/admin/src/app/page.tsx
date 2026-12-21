'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  Layers,
  PauseCircle,
  ScrollText,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  ApiClientError,
  platformQueryKeys,
  unwrapApiResponse,
  type components,
} from '@saas/api-client';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorAlert,
  formatDateTime,
  Skeleton,
  StatCard,
} from '@saas/ui';
import { AdminShell } from '@/components/admin-shell';
import {
  formatAuditAction,
  subscriptionStatusLabel,
  subscriptionStatusTone,
} from '@/lib/formatters';
import { useAdminAuth } from '@/providers/admin-auth-provider';

type PlatformOverview = components['schemas']['PlatformOverviewResponse'];
type ListAuditLogsResponse = components['schemas']['ListAuditLogsResponse'];

function DashboardContent() {
  const { apiClient, platformMe, hasPermission } = useAdminAuth();

  const canReadTenants = hasPermission('platform:tenants:read');
  const canCreateTenants = hasPermission('platform:tenants:create');
  const canManageAdmins = hasPermission('platform:admins:manage');
  const canReadAudit = hasPermission('platform:audit:read');

  const overviewQuery = useQuery<PlatformOverview, ApiClientError>({
    queryKey: platformQueryKeys.overview(),
    enabled: canReadTenants,
    queryFn: async () =>
      unwrapApiResponse(await apiClient.GET('/v1/platform/overview')),
  });

  const recentAuditQuery = useQuery<ListAuditLogsResponse, ApiClientError>({
    queryKey: platformQueryKeys.audit({ limit: 8 }),
    enabled: canReadAudit,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/platform/audit', {
          params: { query: { limit: 8 } },
        })
      ),
  });

  const overview = overviewQuery.data;
  const recentAudit = recentAuditQuery.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Platform Overview
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Tenant onboarding health, manual subscription status, product
            adoption, and recent governance activity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canReadTenants ? (
            <Link href="/tenants">
              <Button variant="secondary" size="sm">
                <Building2 className="h-4 w-4" />
                Browse tenants
              </Button>
            </Link>
          ) : null}
          {canCreateTenants ? (
            <Link href="/tenants?new=1">
              <Button size="sm">Onboard tenant</Button>
            </Link>
          ) : null}
        </div>
      </div>

      {!canReadTenants ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-slate-700" />
              Authorized Operator Workspace
            </CardTitle>
            <CardDescription>
              Your operator profile is scoped to specific governance sections.
              Use the quick links below to access your authorized tools.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            {canManageAdmins ? (
              <Link href="/operators">
                <Button variant="secondary" size="sm">
                  <Users className="h-4 w-4" />
                  Manage Platform Operators
                </Button>
              </Link>
            ) : null}
            {canReadAudit ? (
              <Link href="/audit">
                <Button variant="secondary" size="sm">
                  <ScrollText className="h-4 w-4" />
                  Open Audit History
                </Button>
              </Link>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {canReadTenants && overviewQuery.error ? (
        <ErrorAlert
          title="Unable to load platform overview"
          message={overviewQuery.error.message}
          code={overviewQuery.error.code}
          requestId={overviewQuery.error.requestId}
        />
      ) : null}

      {canReadTenants ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {overviewQuery.isLoading || !overview ? (
            <>
              <Skeleton className="h-28 rounded-2xl" />
              <Skeleton className="h-28 rounded-2xl" />
              <Skeleton className="h-28 rounded-2xl" />
              <Skeleton className="h-28 rounded-2xl" />
            </>
          ) : (
            <>
              <Link href="/tenants" className="block rounded-xl transition-transform hover:-translate-y-0.5">
                <StatCard
                  label="Total Tenants"
                  value={String(overview.tenantCounts.total)}
                  hint={`${overview.tenantCounts.archived} archived · Click to browse`}
                  icon={<Building2 className="h-4 w-4" />}
                />
              </Link>
              <Link href="/tenants?status=active" className="block rounded-xl transition-transform hover:-translate-y-0.5">
                <StatCard
                  label="Active Tenants"
                  value={String(overview.tenantCounts.active)}
                  hint="Operational organizations"
                  icon={<CheckCircle2 className="h-4 w-4 text-emerald-600" />}
                />
              </Link>
              <Link href="/tenants?status=pending" className="block rounded-xl transition-transform hover:-translate-y-0.5">
                <StatCard
                  label="Pending Onboarding"
                  value={String(overview.tenantCounts.pending)}
                  hint="Awaiting owner acceptance"
                  icon={<Clock className="h-4 w-4 text-sky-600" />}
                />
              </Link>
              <Link href="/tenants?status=suspended" className="block rounded-xl transition-transform hover:-translate-y-0.5">
                <StatCard
                  label="Suspended"
                  value={String(overview.tenantCounts.suspended)}
                  hint="Temporarily restricted"
                  icon={<PauseCircle className="h-4 w-4 text-amber-600" />}
                />
              </Link>
            </>
          )}
        </div>
      ) : null}

      {canReadTenants && overview ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="flex flex-row items-center justify-between gap-4">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 text-slate-700" />
                  Subscription Status & Upcoming Expirations
                </CardTitle>
                <CardDescription>
                  Manual subscription health across organizations and renewals
                  due within the next 30 days.
                </CardDescription>
              </div>
              <Link
                href="/tenants"
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
              >
                All tenants
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {(
                  [
                    ['active', 'Active'],
                    ['trial', 'Trial'],
                    ['past_due', 'Past Due'],
                    ['suspended', 'Suspended'],
                    ['canceled', 'Canceled'],
                  ] as const
                ).map(([statusKey, label]) => (
                  <Link
                    key={statusKey}
                    href={`/tenants?subscriptionStatus=${statusKey}`}
                    className="block rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] px-3 py-2.5 transition-colors hover:border-slate-300 hover:bg-white"
                  >
                    <p className="text-[11px] font-medium text-[var(--ink-muted)]">
                      {label}
                    </p>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-[var(--ink-primary)]">
                      {overview.subscriptionCounts[statusKey]}
                    </p>
                  </Link>
                ))}
              </div>

              {overview.upcomingExpirations.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border-hairline)] px-4 py-6 text-center text-xs text-[var(--ink-muted)]">
                  No active or trial subscriptions are scheduled to expire
                  within the next 30 days.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                        <th className="pb-2.5 pr-4">Tenant</th>
                        <th className="pb-2.5 pr-4">Plan</th>
                        <th className="pb-2.5 pr-4">Status</th>
                        <th className="pb-2.5 pr-4">Expires</th>
                        <th className="pb-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {overview.upcomingExpirations.map((item) => (
                        <tr key={item.tenantId} className="text-xs">
                          <td className="py-3 pr-4">
                            <p className="font-medium text-[var(--ink-primary)]">
                              {item.tenantName}
                            </p>
                            <p className="text-[11px] text-[var(--ink-muted)]">
                              {item.tenantSlug}
                            </p>
                          </td>
                          <td className="py-3 pr-4 font-medium uppercase text-[var(--ink-secondary)]">
                            {item.planCode}
                          </td>
                          <td className="py-3 pr-4">
                            <Badge
                              tone={subscriptionStatusTone(
                                item.subscriptionStatus
                              )}
                            >
                              {subscriptionStatusLabel(item.subscriptionStatus)}
                            </Badge>
                          </td>
                          <td className="py-3 pr-4">
                            <span
                              className={
                                item.daysRemaining <= 0
                                  ? 'inline-flex items-center gap-1 font-semibold text-rose-700'
                                  : item.daysRemaining <= 7
                                    ? 'inline-flex items-center gap-1 font-medium text-amber-700'
                                    : 'text-[var(--ink-secondary)]'
                              }
                            >
                              {item.daysRemaining <= 7 ? (
                                <AlertTriangle className="h-3.5 w-3.5" />
                              ) : null}
                              {item.daysRemaining <= 0
                                ? `Expired ${Math.abs(item.daysRemaining)}d ago`
                                : `In ${item.daysRemaining}d`}
                            </span>
                            <p className="text-[11px] text-[var(--ink-muted)]">
                              {formatDateTime(item.effectiveUntil)}
                            </p>
                          </td>
                          <td className="py-3 text-right">
                            <Link
                              href={`/tenants/${item.tenantId}?tab=subscription`}
                              className="font-medium text-slate-800 underline-offset-4 hover:underline"
                            >
                              Manage
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-slate-700" />
                Product Adoption
              </CardTitle>
              <CardDescription>
                Registered product modules enabled across non-archived
                organizations.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {overview.productAdoption.length === 0 ? (
                <p className="text-xs text-[var(--ink-muted)]">
                  No registered product modules reported.
                </p>
              ) : (
                overview.productAdoption.map((product) => {
                  const denom = Math.max(
                    overview.tenantCounts.total -
                      overview.tenantCounts.archived,
                    1
                  );
                  const pct = Math.min(
                    100,
                    Math.round((product.enabledTenantCount / denom) * 100)
                  );
                  return (
                    <div
                      key={product.productKey}
                      className="space-y-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-[var(--ink-primary)]">
                          {product.label}
                        </span>
                        <Badge tone="brand">{pct}%</Badge>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                        <div
                          className="h-full rounded-full bg-slate-800 transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <p className="text-[11px] text-[var(--ink-muted)]">
                        {product.enabledTenantCount} enabled ·{' '}
                        {product.activeTenantCount} active operational
                      </p>
                    </div>
                  );
                })
              )}

              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-600">
                <p className="font-medium text-slate-800">
                  Product-independent control plane
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed">
                  {platformMe?.registeredProducts.length ?? 0} product module(s)
                  discovered from backend catalog. Disabling a product revokes
                  entitlements while preserving existing tenant data.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {canReadAudit ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <ScrollText className="h-4 w-4 text-slate-700" />
                Recent Platform Activity
              </CardTitle>
              <CardDescription>
                Latest audited administrative actions across tenants,
                subscriptions, and operators.
              </CardDescription>
            </div>
            <Link
              href="/audit"
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
            >
              View full audit log
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent>
            {recentAuditQuery.error ? (
              <ErrorAlert
                title="Unable to load recent platform activity"
                message={recentAuditQuery.error.message}
                code={recentAuditQuery.error.code}
                requestId={recentAuditQuery.error.requestId}
              />
            ) : recentAuditQuery.isLoading ? (
              <div className="space-y-2.5">
                <Skeleton className="h-10 w-full rounded-xl" />
                <Skeleton className="h-10 w-full rounded-xl" />
                <Skeleton className="h-10 w-full rounded-xl" />
              </div>
            ) : recentAudit.length === 0 ? (
              <EmptyState
                icon={<ScrollText className="h-5 w-5" />}
                title="No platform activity yet"
                description="Administrative actions such as tenant creation, subscription updates, and operator grants will appear here."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      <th className="pb-2.5 pr-4">When</th>
                      <th className="pb-2.5 pr-4">Action</th>
                      <th className="pb-2.5 pr-4">Target</th>
                      <th className="pb-2.5 pr-4">Operator</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                    {recentAudit.map((entry) => (
                      <tr key={entry.eventId}>
                        <td className="whitespace-nowrap py-3 pr-4 text-[var(--ink-muted)]">
                          {formatDateTime(entry.createdAt)}
                        </td>
                        <td className="py-3 pr-4">
                          <Badge tone="neutral">
                            {formatAuditAction(entry.action)}
                          </Badge>
                        </td>
                        <td className="py-3 pr-4">
                          {entry.tenantId && canReadTenants ? (
                            <Link
                              href={`/tenants/${entry.tenantId}`}
                              className="font-medium text-slate-800 underline-offset-4 hover:underline"
                            >
                              {entry.tenantName || entry.tenantId}
                            </Link>
                          ) : (
                            <span className="font-medium text-[var(--ink-secondary)]">
                              {entry.tenantName ||
                                entry.tenantId ||
                                entry.targetId}
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-4 text-[var(--ink-secondary)]">
                          {entry.actorDisplayName ||
                            entry.actorEmail ||
                            entry.actorUid}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

export default function AdminDashboardPage() {
  return (
    <AdminShell>
      <DashboardContent />
    </AdminShell>
  );
}
