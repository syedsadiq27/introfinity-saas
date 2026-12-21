'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Dumbbell,
  FileText,
  MapPin,
  MessageSquarePlus,
  Plus,
  Scale,
  Search,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { tenantQueryKeys, unwrapApiResponse } from '@saas/api-client';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Skeleton,
  StatCard,
  formatCalendarDate,
  formatMinorCurrency,
  formatStatusLabel,
} from '@saas/ui';
import { CollectionTrendChart } from '@/components/collection-trend-chart';
import { CustomerAvatar } from '@/components/customer-avatar';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { getMemberLabels } from '@/lib/navigation';
import { REPORT_STALE_TIME_MS } from '@/lib/query-defaults';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

export default function TenantDashboardPage() {
  const { apiClient } = useAuth();
  const router = useRouter();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { authorizedBranches, enabledProducts, can } = useTenantPermissions();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const labels = getMemberLabels(enabledProducts);
  const hasGymProduct = labels.isGym;

  const [quickSearch, setQuickSearch] = React.useState('');

  const canReadCustomers = can('tenant:customers:read');
  const canWriteCustomers = can('tenant:customers:write');
  const canReadMemberships = hasGymProduct && can('gym:memberships:read');
  const canReadPlans = hasGymProduct && can('gym:plans:read');
  const canReadInvoices = can('tenant:invoices:read');
  const canReadReports = can('tenant:reports:read');
  const canRecordPayments = can('tenant:payments:record');
  const canReadInquiries = can('tenant:inquiries:read');
  const canWriteBranches = can('tenant:branches:write');
  const canReadReconciliation = can('tenant:billing_reconciliation:read');

  const customersSummaryQuery = useQuery({
    queryKey: keys.customersSummary({
      branchId: selectedBranchId ?? undefined,
    }),
    enabled: canReadCustomers,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/customers/summary', {
          params: {
            path: { tenantId },
            query: { branchId: selectedBranchId ?? undefined },
          },
        })
      ),
  });

  const membershipsSummaryQuery = useQuery({
    queryKey: keys.gymMembershipsSummary({
      branchId: selectedBranchId ?? undefined,
    }),
    enabled: canReadMemberships,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/gym/memberships/summary', {
          params: {
            path: { tenantId },
            query: { branchId: selectedBranchId ?? undefined },
          },
        })
      ),
  });

  const invoicesSummaryQuery = useQuery({
    queryKey: keys.invoicesSummary({
      branchId: selectedBranchId ?? undefined,
    }),
    enabled: canReadInvoices,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/invoices/summary', {
          params: {
            path: { tenantId },
            query: { branchId: selectedBranchId ?? undefined },
          },
        })
      ),
  });

  const recentCustomersQuery = useQuery({
    queryKey: keys.customers({
      branchId: selectedBranchId ?? undefined,
      status: 'active',
      limit: 6,
    }),
    enabled: canReadCustomers,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/customers', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              status: 'active',
              limit: 6,
            },
          },
        })
      ),
  });

  const recentInvoicesQuery = useQuery({
    queryKey: keys.invoices({
      branchId: selectedBranchId ?? undefined,
      limit: 6,
    }),
    enabled: canReadInvoices,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/invoices', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              limit: 6,
            },
          },
        })
      ),
  });

  const monthlyFinancialQuery = useQuery({
    queryKey: keys.financialReport({
      period: 'monthly',
      branchId: selectedBranchId ?? undefined,
      includeHistorical: true,
    }),
    enabled: canReadReports,
    staleTime: REPORT_STALE_TIME_MS,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/billing/reports/financial',
          {
            params: {
              path: { tenantId },
              query: {
                period: 'monthly',
                branchId: selectedBranchId ?? undefined,
                includeHistorical: true,
              },
            },
          }
        )
      ),
  });

  const branches = authorizedBranches;
  const branchNameById = React.useMemo(
    () => new Map(branches.map((b) => [b.branchId, b.name])),
    [branches]
  );
  const customers = recentCustomersQuery.data?.data ?? [];
  const invoices = recentInvoicesQuery.data?.data ?? [];
  const customersSummary = customersSummaryQuery.data?.summary;
  const membershipsSummary = membershipsSummaryQuery.data?.summary;
  const invoicesSummary = invoicesSummaryQuery.data?.summary;
  const monthlyFinancial = monthlyFinancialQuery.data ?? null;

  const todayCollectionsByCurrency = React.useMemo(() => {
    if (!monthlyFinancial) {
      return [];
    }
    return monthlyFinancial.byCurrency.map((summary) => {
      const point = monthlyFinancial.trend.find(
        (pt) =>
          pt.currency === summary.currency && pt.bucket === monthlyFinancial.to
      );
      return {
        currency: summary.currency,
        netCollectionsMinor: point?.netCollectionsMinor ?? 0,
      };
    });
  }, [monthlyFinancial]);

  const base = `/t/${tenantId}`;
  const isUnconfiguredWorkspace = branches.length === 0;

  const handleQuickSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickSearch.trim();
    if (!trimmed) {
      router.push(`${base}/customers`);
      return;
    }
    router.push(`${base}/customers?q=${encodeURIComponent(trimmed)}`);
  };

  return (
    <div className="min-w-0 space-y-6 overflow-x-clip">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Operations Overview
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            {selectedBranchId
              ? `Scoped to ${branchNameById.get(selectedBranchId) ?? 'selected branch'}`
              : branches.length === 0
                ? 'Complete the setup checklist below to start operating'
                : `Across ${branches.length} active ${branches.length === 1 ? 'branch' : 'branches'}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canReadReports || canReadMemberships ? (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/reports`}>
                <BarChart3 className="h-4 w-4" />
                Reports
              </Link>
            </Button>
          ) : null}
          {canRecordPayments && !isUnconfiguredWorkspace ? (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/billing/payments`}>
                <CreditCard className="h-4 w-4" />
                Record payment
              </Link>
            </Button>
          ) : null}
          {canReadInquiries && !isUnconfiguredWorkspace ? (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/inquiries`}>
                <MessageSquarePlus className="h-4 w-4" />
                Inquiries
              </Link>
            </Button>
          ) : null}
          {canWriteCustomers && !isUnconfiguredWorkspace ? (
            <Button asChild size="sm">
              <Link href={`${base}/customers?new=1`}>
                <Plus className="h-4 w-4" />
                Add member
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      {isUnconfiguredWorkspace ? (
        <Card className="border-[var(--brand-soft-border)] bg-[var(--brand-soft)]/30">
          <CardHeader>
            <CardTitle className="text-base">
              Get your workspace ready in 3 steps
            </CardTitle>
            <CardDescription>
              Create your first branch before adding members, plans, or billing
              records.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-3">
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--brand-primary)]">
                  <MapPin className="h-4 w-4" />
                  Step 1 · Required first
                </div>
                <p className="text-sm font-semibold text-[var(--ink-primary)]">
                  Create your first branch
                </p>
                <p className="text-xs text-[var(--ink-muted)]">
                  Sets your branch location, currency, timezone, and default
                  phone country code.
                </p>
              </div>
              {canWriteBranches ? (
                <Button asChild size="sm">
                  <Link href={`${base}/branches`}>
                    Create branch
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              ) : (
                <Badge tone="neutral">
                  Ask an administrator to add a branch
                </Badge>
              )}
            </div>

            <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 opacity-90">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink-muted)]">
                  <Dumbbell className="h-4 w-4" />
                  Step 2
                </div>
                <p className="text-sm font-semibold text-[var(--ink-primary)]">
                  Set up membership plans
                </p>
                <p className="text-xs text-[var(--ink-muted)]">
                  Define monthly, quarterly, or annual plans and pricing for
                  your branch.
                </p>
              </div>
              {canReadPlans ? (
                <Button asChild variant="secondary" size="sm">
                  <Link href={`${base}/gym/plans`}>Open plans</Link>
                </Button>
              ) : null}
            </div>

            <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 opacity-90">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink-muted)]">
                  <CheckCircle2 className="h-4 w-4" />
                  Step 3
                </div>
                <p className="text-sm font-semibold text-[var(--ink-primary)]">
                  Add &amp; enroll your first member
                </p>
                <p className="text-xs text-[var(--ink-muted)]">
                  Register members, enroll them in a plan, and collect payment
                  with a receipt.
                </p>
              </div>
              {canReadCustomers ? (
                <Button asChild variant="secondary" size="sm">
                  <Link href={`${base}/customers`}>Open members</Link>
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {canReadCustomers && !isUnconfiguredWorkspace ? (
        <form
          onSubmit={handleQuickSearch}
          className="flex flex-col gap-2 sm:flex-row sm:items-center"
        >
          <div className="relative flex-1 sm:max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
            <Input
              aria-label="Quick search members"
              value={quickSearch}
              onChange={(e) => setQuickSearch(e.target.value)}
              placeholder="Quick member lookup by name, phone, or email…"
              className="pl-9"
            />
          </div>
          <Button type="submit" variant="secondary" size="sm">
            Find member
          </Button>
        </form>
      ) : null}

      {canReadReports ? (
        <section
          aria-label="Financial collections overview"
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          <Link
            href={`${base}/reports?period=daily`}
            className="block min-w-0 rounded-2xl transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-ring)]"
          >
            <StatCard
              label="Today's Collections"
              value={
                monthlyFinancialQuery.isLoading ? (
                  <Skeleton className="h-7 w-28" />
                ) : todayCollectionsByCurrency.length === 0 ? (
                  '0'
                ) : (
                  <span className="flex flex-col gap-0.5 text-lg leading-tight">
                    {todayCollectionsByCurrency.map((entry) => (
                      <span key={entry.currency}>
                        {formatMinorCurrency(
                          entry.netCollectionsMinor,
                          entry.currency
                        )}
                      </span>
                    ))}
                  </span>
                )
              }
              hint={
                monthlyFinancial
                  ? `${monthlyFinancial.to} (${monthlyFinancial.timeZone}) · View daily report`
                  : 'Net cash collected today'
              }
              icon={<Wallet className="h-4 w-4" />}
              tone="brand"
            />
          </Link>

          <Link
            href={`${base}/reports?period=monthly`}
            className="block min-w-0 rounded-2xl transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-ring)]"
          >
            <StatCard
              label="Monthly Collections"
              value={
                monthlyFinancialQuery.isLoading ? (
                  <Skeleton className="h-7 w-28" />
                ) : !monthlyFinancial ||
                  monthlyFinancial.byCurrency.length === 0 ? (
                  '0'
                ) : (
                  <span className="flex flex-col gap-0.5 text-lg leading-tight">
                    {monthlyFinancial.byCurrency.map((entry) => (
                      <span key={entry.currency}>
                        {formatMinorCurrency(
                          entry.current.netCollectionsMinor,
                          entry.currency
                        )}
                      </span>
                    ))}
                  </span>
                )
              }
              hint={
                monthlyFinancial
                  ? `${monthlyFinancial.from} to ${monthlyFinancial.to} · View monthly report`
                  : 'Month-to-date net collections'
              }
              icon={<TrendingUp className="h-4 w-4" />}
            />
          </Link>

          {canReadMemberships ? (
            <Link
              href={`${base}/gym/memberships?expiryWindow=7d`}
              className="block min-w-0 rounded-2xl transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-ring)]"
            >
              <StatCard
                label="Upcoming Renewals"
                value={
                  membershipsSummaryQuery.isLoading ? (
                    <Skeleton className="h-7 w-20" />
                  ) : (
                    `${membershipsSummary?.expiringIn7DaysCount ?? 0} in 7d`
                  )
                }
                hint={
                  membershipsSummary
                    ? `${membershipsSummary.expiringIn30DaysCount} within 30d · Review expiring`
                    : 'Memberships nearing expiry'
                }
                icon={<CalendarClock className="h-4 w-4" />}
                tone={
                  (membershipsSummary?.expiringIn7DaysCount ?? 0) > 0
                    ? 'warning'
                    : 'default'
                }
              />
            </Link>
          ) : null}
        </section>
      ) : null}

      {canReadReports &&
      monthlyFinancial &&
      monthlyFinancial.byCurrency.length > 0 ? (
        <Card className="min-w-0 overflow-hidden">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
            <div>
              <CardTitle className="text-base">
                Monthly Collection Trend
              </CardTitle>
              <CardDescription>
                {monthlyFinancial.from} to {monthlyFinancial.to} (
                {monthlyFinancial.timeZone})
              </CardDescription>
            </div>
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/reports?period=monthly`}>
                Full analytics
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {monthlyFinancial.byCurrency.map((summary) => (
              <div key={summary.currency} className="space-y-2">
                {monthlyFinancial.byCurrency.length > 1 ? (
                  <Badge tone="brand">{summary.currency}</Badge>
                ) : null}
                <CollectionTrendChart
                  points={monthlyFinancial.trend.filter(
                    (pt) => pt.currency === summary.currency
                  )}
                  currency={summary.currency}
                />
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {canReadCustomers ||
      canReadMemberships ||
      canReadInvoices ||
      canReadReconciliation ? (
        <section
          aria-label="Key operational metrics"
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          {canReadCustomers ? (
            <Link
              href={`${base}/customers`}
              className="block min-w-0 rounded-2xl transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-ring)]"
            >
              <StatCard
                label={labels.isGym ? 'Total Members' : 'Active Customers'}
                value={
                  customersSummaryQuery.isLoading ? (
                    <Skeleton className="h-7 w-16" />
                  ) : (
                    (customersSummary?.activeCount ?? 0).toLocaleString()
                  )
                }
                hint={
                  customersSummary
                    ? `${customersSummary.archivedCount} archived · ${customersSummary.linkedCount} portal linked`
                    : 'Within authorized scope'
                }
                icon={<Users className="h-4 w-4" />}
                tone="brand"
              />
            </Link>
          ) : null}
          {canReadMemberships ? (
            <Link
              href={`${base}/customers?filter=active`}
              className="block min-w-0 rounded-2xl transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-ring)]"
            >
              <StatCard
                label="Active Memberships"
                value={
                  membershipsSummaryQuery.isLoading ? (
                    <Skeleton className="h-7 w-16" />
                  ) : (
                    (membershipsSummary?.activeCount ?? 0).toLocaleString()
                  )
                }
                hint={
                  membershipsSummary
                    ? `${membershipsSummary.expiringIn7DaysCount} expiring in 7d · ${membershipsSummary.expiredCount} expired`
                    : 'Across authorized branches'
                }
                icon={<Activity className="h-4 w-4" />}
              />
            </Link>
          ) : null}
          {canReadInvoices ? (
            <Link
              href={`${base}/billing/invoices?status=open`}
              className="block min-w-0 rounded-2xl transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-ring)]"
            >
              <StatCard
                label={canReadReports ? 'Open Receivables' : 'Open Invoices'}
                value={
                  invoicesSummaryQuery.isLoading ? (
                    <Skeleton className="h-7 w-28" />
                  ) : !canReadReports ? (
                    (invoicesSummary?.openInvoiceCount ?? 0).toLocaleString()
                  ) : !invoicesSummary ||
                    invoicesSummary.openReceivablesByCurrency.length === 0 ? (
                    '0'
                  ) : (
                    <span className="flex flex-col gap-0.5 text-lg leading-tight">
                      {invoicesSummary.openReceivablesByCurrency.map(
                        (entry) => (
                          <span key={entry.currency}>
                            {formatMinorCurrency(
                              entry.amountMinor,
                              entry.currency
                            )}
                          </span>
                        )
                      )}
                    </span>
                  )
                }
                hint={
                  invoicesSummary
                    ? `${invoicesSummary.openInvoiceCount} open · ${invoicesSummary.paidInvoiceCount} paid · View open dues`
                    : 'Open invoices summary'
                }
                icon={<FileText className="h-4 w-4" />}
                tone={
                  (invoicesSummary?.openInvoiceCount ?? 0) > 0
                    ? 'warning'
                    : 'default'
                }
              />
            </Link>
          ) : null}
          {canReadReconciliation ? (
            <Link
              href={`${base}/billing/reconciliation`}
              className="block min-w-0 rounded-2xl transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-ring)]"
            >
              <StatCard
                label="Ledger Integrity"
                value="Run check"
                hint="Open on-demand financial reconciliation"
                icon={<Scale className="h-4 w-4" />}
              />
            </Link>
          ) : null}
        </section>
      ) : null}

      {canReadMemberships &&
      membershipsSummary &&
      (membershipsSummary.expiringIn7DaysCount > 0 ||
        membershipsSummary.expiringIn30DaysCount > 0) ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-950">
          <div className="flex min-w-0 items-center gap-2.5">
            <CalendarClock className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              <strong>{membershipsSummary.expiringIn7DaysCount}</strong>{' '}
              {membershipsSummary.expiringIn7DaysCount === 1
                ? 'membership expires'
                : 'memberships expire'}{' '}
              within 7 days ({membershipsSummary.expiringIn30DaysCount} within
              30 days).
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/customers?expiryWindow=today`}>
                Expiring today
              </Link>
            </Button>
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/customers?expiryWindow=7d`}>
                Review 7-day renewals
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        </div>
      ) : null}

      {branches.length > 0 ? (
        <section aria-label="Active branches" className="space-y-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            Active Branches
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {branches.map((branch) => (
              <div
                key={branch.branchId}
                className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--brand-primary)]" />
                    <p className="truncate text-sm font-medium text-[var(--ink-primary)]">
                      {branch.name}
                    </p>
                  </div>
                </div>
                <Badge tone="neutral" className="shrink-0">
                  {branch.currency}
                </Badge>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        {canReadCustomers ? (
          <Card className="min-w-0 overflow-hidden">
            <CardHeader className="flex-row items-center justify-between gap-2">
              <div className="min-w-0">
                <CardTitle>
                  {labels.isGym ? 'Recent Members' : 'Recent Customers'}
                </CardTitle>
                <CardDescription>
                  Latest active {labels.pluralLower} in your branch scope
                </CardDescription>
              </div>
              <Button asChild variant="ghost" size="sm" className="shrink-0">
                <Link href={`${base}/customers`}>
                  All
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              {recentCustomersQuery.isLoading ? (
                <div className="space-y-3 p-5">
                  <Skeleton className="h-11 w-full" />
                  <Skeleton className="h-11 w-full" />
                  <Skeleton className="h-11 w-full" />
                </div>
              ) : customers.length === 0 ? (
                <div className="p-5">
                  <EmptyState
                    icon={<Users className="h-5 w-5" />}
                    title="No members yet"
                    description={
                      isUnconfiguredWorkspace
                        ? 'Create a branch first to start adding members.'
                        : 'Add your first gym member to begin managing profiles, memberships, and billing.'
                    }
                    action={
                      canWriteCustomers && !isUnconfiguredWorkspace ? (
                        <Button asChild size="sm">
                          <Link href={`${base}/customers?new=1`}>
                            <Plus className="h-4 w-4" />
                            Add member
                          </Link>
                        </Button>
                      ) : undefined
                    }
                  />
                </div>
              ) : (
                <ul className="divide-y divide-[var(--border-hairline)]">
                  {customers.map((customer) => (
                    <li
                      key={customer.customerId}
                      className="flex min-w-0 items-center justify-between gap-3 px-4 py-3.5 sm:px-5"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <CustomerAvatar
                          tenantId={tenantId}
                          customerId={customer.customerId}
                          fullName={customer.fullName}
                          hasPhoto={Boolean(customer.photoAssetPath)}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <Link
                            href={`${base}/customers/${customer.customerId}`}
                            className="block truncate text-sm font-medium text-[var(--ink-primary)] hover:text-[var(--brand-primary)] hover:underline"
                          >
                            {customer.fullName}
                          </Link>
                          <p className="truncate text-xs text-[var(--ink-muted)]">
                            {customer.phone ??
                              customer.email ??
                              'No contact info'}
                          </p>
                        </div>
                      </div>
                      <Badge
                        tone="neutral"
                        className="max-w-[110px] shrink-0 truncate whitespace-nowrap"
                      >
                        {branchNameById.get(customer.branchId) ??
                          customer.branchId}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        ) : null}

        {canReadInvoices ? (
          <Card className="min-w-0 overflow-hidden">
            <CardHeader className="flex-row items-center justify-between gap-2">
              <div className="min-w-0">
                <CardTitle>Recent Invoices</CardTitle>
                <CardDescription>
                  Invoices and current receivable balances
                </CardDescription>
              </div>
              <Button asChild variant="ghost" size="sm" className="shrink-0">
                <Link href={`${base}/billing/invoices`}>
                  All
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              {recentInvoicesQuery.isLoading ? (
                <div className="space-y-3 p-5">
                  <Skeleton className="h-11 w-full" />
                  <Skeleton className="h-11 w-full" />
                  <Skeleton className="h-11 w-full" />
                </div>
              ) : invoices.length === 0 ? (
                <div className="p-5">
                  <EmptyState
                    icon={<FileText className="h-5 w-5" />}
                    title="No invoices issued"
                    description="Invoices issued through membership enrollment or billing will appear here."
                  />
                </div>
              ) : (
                <ul className="divide-y divide-[var(--border-hairline)]">
                  {invoices.map((invoice) => (
                    <li
                      key={invoice.invoiceId}
                      className="flex min-w-0 items-center justify-between gap-3 px-4 py-3.5 sm:px-5"
                    >
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`${base}/billing/invoices/${invoice.invoiceId}`}
                          className="block truncate font-mono text-xs font-medium text-[var(--ink-primary)] hover:text-[var(--brand-primary)] hover:underline"
                        >
                          {invoice.invoiceNumber}
                        </Link>
                        <p className="truncate text-xs text-[var(--ink-muted)]">
                          {invoice.customerSnapshot.fullName} ·{' '}
                          {formatCalendarDate(invoice.effectiveDate)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                        <div className="text-right tabular-nums">
                          <p className="text-sm font-medium text-[var(--ink-primary)]">
                            {formatMinorCurrency(
                              invoice.totalMinor,
                              invoice.currency
                            )}
                          </p>
                          {invoice.balanceDueMinor > 0 ? (
                            <p className="text-[11px] text-amber-700">
                              Due{' '}
                              {formatMinorCurrency(
                                invoice.balanceDueMinor,
                                invoice.currency
                              )}
                            </p>
                          ) : null}
                        </div>
                        <Badge
                          className="whitespace-nowrap"
                          tone={
                            invoice.status === 'paid'
                              ? 'success'
                              : invoice.status === 'void'
                                ? 'neutral'
                                : 'warning'
                          }
                        >
                          {formatStatusLabel(invoice.status)}
                        </Badge>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
