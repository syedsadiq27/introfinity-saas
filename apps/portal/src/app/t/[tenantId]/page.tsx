'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  FileText,
  MapPin,
  Plus,
  Scale,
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
  Skeleton,
  StatCard,
  formatCalendarDate,
  formatMinorCurrency,
} from '@saas/ui';
import { CollectionTrendChart } from '@/components/collection-trend-chart';
import { CustomerAvatar } from '@/components/customer-avatar';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

export default function TenantDashboardPage() {
  const { apiClient } = useAuth();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { authorizedBranches, enabledProducts, can } = useTenantPermissions();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const hasGymProduct = enabledProducts.includes('gym');

  const canReadCustomers = can('tenant:customers:read');
  const canWriteCustomers = can('tenant:customers:write');
  const canReadMemberships = hasGymProduct && can('gym:memberships:read');
  const canReadInvoices = can('tenant:invoices:read');
  const canReadPayments = can('tenant:payments:read');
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

  const reconciliationQuery = useQuery({
    queryKey: keys.reconciliation({
      branchId: selectedBranchId ?? undefined,
    }),
    enabled: canReadReconciliation,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/reconciliation', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
            },
          },
        })
      ),
  });

  const todayFinancialQuery = useQuery({
    queryKey: keys.financialReport({
      period: 'daily',
      branchId: selectedBranchId ?? undefined,
      includeHistorical: true,
    }),
    enabled: canReadPayments,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/reports/financial', {
          params: {
            path: { tenantId },
            query: {
              period: 'daily',
              branchId: selectedBranchId ?? undefined,
              includeHistorical: true,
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
    enabled: canReadPayments,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/reports/financial', {
          params: {
            path: { tenantId },
            query: {
              period: 'monthly',
              branchId: selectedBranchId ?? undefined,
              includeHistorical: true,
            },
          },
        })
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
  const reconciliation = reconciliationQuery.data?.reconciliation;
  const todayFinancial = todayFinancialQuery.data ?? null;
  const monthlyFinancial = monthlyFinancialQuery.data ?? null;

  const base = `/t/${tenantId}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Operations Overview
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            {selectedBranchId
              ? `Scoped to ${branchNameById.get(selectedBranchId) ?? selectedBranchId}`
              : `Across ${branches.length} active ${branches.length === 1 ? 'branch' : 'branches'}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canReadPayments || canReadMemberships ? (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/reports`}>
                <BarChart3 className="h-4 w-4" />
                Reports
              </Link>
            </Button>
          ) : null}
          {canReadCustomers ? (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/customers`}>View directory</Link>
            </Button>
          ) : null}
          {canWriteCustomers ? (
            <Button asChild size="sm">
              <Link href={`${base}/customers?new=1`}>
                <Plus className="h-4 w-4" />
                Add customer
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      {canReadPayments ? (
        <section
          aria-label="Financial collections overview"
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          <Link
            href={`${base}/reports`}
            className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-ring)]"
          >
            <StatCard
              label="Today's Collections"
              value={
                todayFinancialQuery.isLoading ? (
                  <Skeleton className="h-7 w-28" />
                ) : !todayFinancial || todayFinancial.byCurrency.length === 0 ? (
                  '0'
                ) : (
                  <span className="flex flex-col gap-0.5 text-lg leading-tight">
                    {todayFinancial.byCurrency.map((entry) => (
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
                todayFinancial
                  ? `${todayFinancial.from} (${todayFinancial.timeZone}) · Click for reports`
                  : 'Net cash collected today'
              }
              icon={<Wallet className="h-4 w-4" />}
              tone="brand"
            />
          </Link>

          <Link
            href={`${base}/reports`}
            className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-ring)]"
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
                  ? `${monthlyFinancial.from} to ${monthlyFinancial.to}`
                  : 'Month-to-date net collections'
              }
              icon={<TrendingUp className="h-4 w-4" />}
            />
          </Link>

          {canReadMemberships ? (
            <Link
              href={`${base}/gym/memberships?filter=expiring7`}
              className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-ring)]"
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
                    ? `${membershipsSummary.expiringIn30DaysCount} within 30d · Review list`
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

      {canReadPayments &&
      monthlyFinancial &&
      monthlyFinancial.byCurrency.length > 0 ? (
        <Card>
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
              <Link href={`${base}/reports`}>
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
            <StatCard
              label="Active Customers"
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
          ) : null}
          {canReadMemberships ? (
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
          ) : null}
          {canReadInvoices ? (
            <StatCard
              label="Open Receivables"
              value={
                invoicesSummaryQuery.isLoading ? (
                  <Skeleton className="h-7 w-28" />
                ) : !invoicesSummary ||
                  invoicesSummary.openReceivablesByCurrency.length === 0 ? (
                  '0'
                ) : (
                  <span className="flex flex-col gap-0.5 text-lg leading-tight">
                    {invoicesSummary.openReceivablesByCurrency.map((entry) => (
                      <span key={entry.currency}>
                        {formatMinorCurrency(entry.amountMinor, entry.currency)}
                      </span>
                    ))}
                  </span>
                )
              }
              hint={
                invoicesSummary
                  ? `${invoicesSummary.openInvoiceCount} open · ${invoicesSummary.paidInvoiceCount} paid`
                  : 'Receivables summary'
              }
              icon={<FileText className="h-4 w-4" />}
              tone={
                (invoicesSummary?.openInvoiceCount ?? 0) > 0
                  ? 'warning'
                  : 'default'
              }
            />
          ) : null}
          {canReadReconciliation ? (
            <StatCard
              label="Ledger Integrity"
              value={
                reconciliationQuery.isLoading ? (
                  <Skeleton className="h-7 w-24" />
                ) : reconciliation?.healthy ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700">
                    <CheckCircle2 className="h-5 w-5" />
                    Healthy
                  </span>
                ) : (
                  `${reconciliation?.summary.issueCount ?? 0} issues`
                )
              }
              hint={
                reconciliation
                  ? `${reconciliation.summary.ledgerEntriesChecked} entries verified`
                  : 'Reconciliation check'
              }
              icon={<Scale className="h-4 w-4" />}
            />
          ) : null}
        </section>
      ) : null}

      {canReadMemberships &&
      membershipsSummary &&
      (membershipsSummary.expiringIn7DaysCount > 0 ||
        membershipsSummary.expiringIn30DaysCount > 0) ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-950">
          <div className="flex items-center gap-2.5">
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
          <Button asChild variant="secondary" size="sm">
            <Link href={`${base}/gym/memberships?filter=expiring7`}>
              Review renewals
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </Button>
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
                className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--brand-primary)]" />
                    <p className="truncate text-sm font-medium text-[var(--ink-primary)]">
                      {branch.name}
                    </p>
                  </div>
                </div>
                <Badge tone="neutral">{branch.currency}</Badge>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        {canReadCustomers ? (
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <div>
                <CardTitle>Recent Customers</CardTitle>
                <CardDescription>
                  Latest active members in your branch scope
                </CardDescription>
              </div>
              <Button asChild variant="ghost" size="sm">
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
                    title="No customers yet"
                    description="Add your first gym member to begin managing profiles, memberships, and billing."
                    action={
                      canWriteCustomers ? (
                        <Button asChild size="sm">
                          <Link href={`${base}/customers?new=1`}>
                            <Plus className="h-4 w-4" />
                            Add customer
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
                      className="flex items-center justify-between gap-3 px-5 py-3.5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <CustomerAvatar
                          tenantId={tenantId}
                          customerId={customer.customerId}
                          fullName={customer.fullName}
                          hasPhoto={Boolean(customer.photoAssetPath)}
                          size="sm"
                        />
                        <div className="min-w-0">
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
                      <Badge tone="neutral" className="shrink-0">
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
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <div>
                <CardTitle>Recent Invoices</CardTitle>
                <CardDescription>
                  Immutable invoices and current receivable balances
                </CardDescription>
              </div>
              <Button asChild variant="ghost" size="sm">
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
                      className="flex items-center justify-between gap-3 px-5 py-3.5"
                    >
                      <div className="min-w-0">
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
                      <div className="flex shrink-0 items-center gap-3">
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
                          tone={
                            invoice.status === 'paid'
                              ? 'success'
                              : invoice.status === 'void'
                                ? 'neutral'
                                : 'warning'
                          }
                        >
                          {invoice.status.replace('_', ' ')}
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
