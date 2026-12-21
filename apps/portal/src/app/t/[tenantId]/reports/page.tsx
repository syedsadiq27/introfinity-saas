'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  CalendarClock,
  Info,
  TrendingUp,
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
  ErrorAlert,
  Input,
  Label,
  Skeleton,
  StatCard,
  formatMinorCurrency,
} from '@saas/ui';
import { CollectionTrendChart } from '@/components/collection-trend-chart';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { REPORT_STALE_TIME_MS } from '@/lib/query-defaults';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type PeriodKey = 'daily' | 'weekly' | 'monthly' | 'custom';

function DeltaBadge({ percent }: { percent: number | null }) {
  if (percent === null) {
    return <Badge tone="neutral">New vs prior</Badge>;
  }
  if (percent > 0) {
    return (
      <Badge tone="success" className="gap-0.5">
        <ArrowUpRight className="h-3 w-3" />+{percent}% vs prior
      </Badge>
    );
  }
  if (percent < 0) {
    return (
      <Badge tone="warning" className="gap-0.5">
        <ArrowDownRight className="h-3 w-3" />
        {percent}% vs prior
      </Badge>
    );
  }
  return <Badge tone="neutral">0% vs prior</Badge>;
}

function formatMethodLabel(method: string): string {
  return method.replace(/_/g, ' ').toUpperCase();
}

function parsePeriod(raw: string | null): PeriodKey {
  if (raw === 'daily' || raw === 'weekly' || raw === 'monthly' || raw === 'custom') {
    return raw;
  }
  return 'monthly';
}

export default function ReportsPage() {
  const { apiClient } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { enabledProducts, can } = useTenantPermissions();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const hasGymProduct = enabledProducts.includes('gym');
  const canReadFinancials = can('tenant:reports:read');
  const canReadMemberships = hasGymProduct && can('gym:memberships:read');

  const todayIso = React.useMemo(
    () => new Date().toISOString().slice(0, 10),
    []
  );
  const monthStartIso = React.useMemo(
    () => `${todayIso.slice(0, 7)}-01`,
    [todayIso]
  );

  const [period, setPeriod] = React.useState<PeriodKey>(() =>
    parsePeriod(searchParams.get('period'))
  );
  const [customFrom, setCustomFrom] = React.useState(
    () => searchParams.get('from') || monthStartIso
  );
  const [customTo, setCustomTo] = React.useState(
    () => searchParams.get('to') || todayIso
  );
  const [includeHistorical, setIncludeHistorical] = React.useState(true);

  React.useEffect(() => {
    const params = new URLSearchParams();
    if (period !== 'monthly') {
      params.set('period', period);
    }
    if (period === 'custom') {
      if (customFrom) {
        params.set('from', customFrom);
      }
      if (customTo) {
        params.set('to', customTo);
      }
    }
    const qs = params.toString();
    router.replace(qs ? `/t/${tenantId}/reports?${qs}` : `/t/${tenantId}/reports`, {
      scroll: false,
    });
  }, [period, customFrom, customTo, router, tenantId]);

  const queryParams = React.useMemo(
    () => ({
      period,
      from: period === 'custom' ? customFrom : undefined,
      to: period === 'custom' ? customTo : undefined,
      branchId: selectedBranchId ?? undefined,
    }),
    [period, customFrom, customTo, selectedBranchId]
  );

  const financialQuery = useQuery({
    queryKey: keys.financialReport({ ...queryParams, includeHistorical }),
    enabled:
      canReadFinancials &&
      (period !== 'custom' || Boolean(customFrom && customTo)),
    staleTime: REPORT_STALE_TIME_MS,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/billing/reports/financial',
          {
            params: {
              path: { tenantId },
              query: {
                ...queryParams,
                includeHistorical,
              },
            },
          }
        )
      ),
  });

  const membershipQuery = useQuery({
    queryKey: keys.gymMembershipAnalytics(queryParams),
    enabled:
      canReadMemberships &&
      (period !== 'custom' || Boolean(customFrom && customTo)),
    staleTime: REPORT_STALE_TIME_MS,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/gym/analytics/memberships',
          {
            params: {
              path: { tenantId },
              query: queryParams,
            },
          }
        )
      ),
  });

  const financial = financialQuery.data ?? null;
  const memberships = membershipQuery.data ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Reports & Analytics
          </h1>
          <p className="text-sm text-muted-foreground">
            Server-side financial reporting, payment collections vs earned
            revenue, and membership lifecycle analytics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['daily', 'weekly', 'monthly', 'custom'] as const).map((item) => (
            <Button
              key={item}
              type="button"
              size="sm"
              variant={period === item ? 'primary' : 'secondary'}
              onClick={() => setPeriod(item)}
              className="capitalize"
            >
              {item}
            </Button>
          ))}
        </div>
      </div>

      <Card>
        <CardContent className="flex flex-col gap-4 pt-5 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
          {period === 'custom' ? (
            <div className="grid grid-cols-2 gap-3 sm:flex sm:items-end">
              <div className="space-y-1">
                <Label htmlFor="report-from">From</Label>
                <Input
                  id="report-from"
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="report-to">To</Label>
                <Input
                  id="report-to"
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                />
              </div>
            </div>
          ) : (
            <div className="text-sm text-muted-foreground">
              {financial ? (
                <span>
                  Window:{' '}
                  <strong className="text-foreground">
                    {financial.from} to {financial.to}
                  </strong>{' '}
                  ({financial.timeZone}) · Prior:{' '}
                  <span>
                    {financial.previousFrom} to {financial.previousTo}
                  </span>
                </span>
              ) : memberships ? (
                <span>
                  Window:{' '}
                  <strong className="text-foreground">
                    {memberships.from} to {memberships.to}
                  </strong>{' '}
                  ({memberships.timeZone})
                </span>
              ) : (
                <span>Loading reporting window…</span>
              )}
            </div>
          )}

          {canReadFinancials ? (
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={includeHistorical}
                onChange={(e) => setIncludeHistorical(e.target.checked)}
                className="h-4 w-4 rounded border-input accent-primary"
              />
              <span>Include legacy historical receipts in collections</span>
            </label>
          ) : null}
        </CardContent>
      </Card>

      {!canReadFinancials && !canReadMemberships ? (
        <EmptyState
          icon={<BarChart3 className="h-8 w-8" />}
          title="No reporting access"
          description="Your role does not include billing or membership analytics permissions."
        />
      ) : null}

      {canReadFinancials ? (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                Financial Report
              </h2>
              <p className="text-xs text-muted-foreground">
                Grouped strictly by ISO currency — amounts in different
                currencies are never combined.
              </p>
            </div>
            <Link
              href={`/t/${tenantId}/billing/payments`}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Payments & Receipts
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {financialQuery.error ? (
            <ErrorAlert message={financialQuery.error.message} />
          ) : financialQuery.isLoading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-28 w-full rounded-2xl" />
              ))}
            </div>
          ) : financial && financial.byCurrency.length === 0 ? (
            <EmptyState
              icon={<TrendingUp className="h-7 w-7" />}
              title="No financial activity in scope"
              description="No invoices, payments, or historical receipts exist for the selected branch and period."
            />
          ) : financial ? (
            <div className="space-y-5">
              {financial.byCurrency.map((summary) => {
                const currencyTrend = financial.trend.filter(
                  (pt) => pt.currency === summary.currency
                );
                return (
                  <div key={summary.currency} className="space-y-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="brand">{summary.currency}</Badge>
                      <DeltaBadge
                        percent={summary.deltas.netCollectionsDeltaPercent}
                      />
                      <span className="text-xs text-muted-foreground">
                        Prior net collections:{' '}
                        {formatMinorCurrency(
                          summary.previous.netCollectionsMinor,
                          summary.currency
                        )}
                      </span>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <StatCard
                        label="Net Collections"
                        value={formatMinorCurrency(
                          summary.current.netCollectionsMinor,
                          summary.currency
                        )}
                        hint={`Gross ${formatMinorCurrency(summary.current.grossCollectionsMinor, summary.currency)} − Refunds ${formatMinorCurrency(summary.current.refundsMinor, summary.currency)}`}
                      />
                      <StatCard
                        label="Collection Sources"
                        value={`${summary.current.operationalPaymentCount + summary.current.historicalReceiptCount} receipts`}
                        hint={`Operational: ${formatMinorCurrency(summary.current.operationalCollectionsMinor, summary.currency)} · Historical: ${formatMinorCurrency(summary.current.historicalCollectionsMinor, summary.currency)}`}
                      />
                      <StatCard
                        label="Invoiced vs Earned Revenue"
                        value={formatMinorCurrency(
                          summary.current.recognizedEarnedRevenueMinor,
                          summary.currency
                        )}
                        hint={`Recognized earned (pre-tax) · Invoiced gross: ${formatMinorCurrency(summary.current.invoicedMinor, summary.currency)}`}
                      />
                      <Link
                        href={`/t/${tenantId}/billing/invoices?status=open`}
                        className="group block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <StatCard
                          label="Outstanding Dues"
                          value={formatMinorCurrency(
                            summary.outstandingDuesMinor,
                            summary.currency
                          )}
                          hint={`${summary.openInvoiceCount} open invoice(s) — view dues →`}
                          className="transition-colors group-hover:border-[var(--brand-primary)]/40"
                        />
                      </Link>
                    </div>

                    <div className="grid gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 text-sm sm:grid-cols-4">
                      <div>
                        <div className="text-xs text-muted-foreground">
                          Discounts Applied
                        </div>
                        <div className="mt-0.5 font-semibold">
                          {formatMinorCurrency(
                            summary.current.discountsMinor,
                            summary.currency
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-muted-foreground">
                          Taxes Invoiced
                        </div>
                        <div className="mt-0.5 font-semibold">
                          {formatMinorCurrency(
                            summary.current.taxesMinor,
                            summary.currency
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-muted-foreground">
                          Credit Notes
                        </div>
                        <div className="mt-0.5 font-semibold">
                          {formatMinorCurrency(
                            summary.current.creditNotesMinor,
                            summary.currency
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-muted-foreground">
                          Refunds Issued
                        </div>
                        <div className="mt-0.5 font-semibold">
                          {formatMinorCurrency(
                            summary.current.refundsMinor,
                            summary.currency
                          )}
                        </div>
                      </div>
                    </div>

                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-base">
                          Collection Trend ({summary.currency})
                        </CardTitle>
                        <CardDescription>
                          {financial.bucketGranularity === 'day'
                            ? 'Daily collections split by operational payments vs legacy historical receipts'
                            : 'Monthly collections split by operational payments vs legacy historical receipts'}
                        </CardDescription>
                      </CardHeader>
                      <CardContent>
                        <CollectionTrendChart
                          points={currencyTrend}
                          currency={summary.currency}
                        />
                      </CardContent>
                    </Card>
                  </div>
                );
              })}

              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      Payment Method Breakdown
                    </CardTitle>
                    <CardDescription>
                      Explicit separation of operational payments and legacy
                      historical receipts
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {financial.paymentMethods.length === 0 ? (
                      <p className="py-4 text-sm text-muted-foreground">
                        No collections recorded in this window.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {financial.paymentMethods.map((row) => (
                          <div
                            key={`${row.currency}-${row.method}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] px-3 py-2.5 text-sm"
                          >
                            <div>
                              <div className="font-medium">
                                {formatMethodLabel(row.method)}
                                <span className="ml-2 text-xs text-muted-foreground">
                                  ({row.totalCount} txn)
                                </span>
                              </div>
                              <div className="text-xs text-muted-foreground">
                                Op:{' '}
                                {formatMinorCurrency(
                                  row.operationalMinor,
                                  row.currency
                                )}{' '}
                                ({row.operationalCount}) · Historical:{' '}
                                {formatMinorCurrency(
                                  row.historicalMinor,
                                  row.currency
                                )}{' '}
                                ({row.historicalCount})
                              </div>
                            </div>
                            <div className="font-semibold">
                              {formatMinorCurrency(
                                row.totalMinor,
                                row.currency
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      Branch-wise Comparison
                    </CardTitle>
                    <CardDescription>
                      Net collections, prior-period delta, earned revenue, and
                      open dues per branch
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {financial.byBranch.length === 0 ? (
                      <p className="py-4 text-sm text-muted-foreground">
                        No branches in scope.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {financial.byBranch.map((branch) => (
                          <div
                            key={branch.branchId}
                            className="rounded-xl border border-[var(--border-hairline)] p-3 text-sm"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="font-medium">
                                {branch.branchName}
                                {branch.branchCode ? (
                                  <span className="ml-1.5 text-xs text-muted-foreground">
                                    ({branch.branchCode})
                                  </span>
                                ) : null}
                              </div>
                              <DeltaBadge
                                percent={branch.netCollectionsDeltaPercent}
                              />
                            </div>
                            <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                              <div>
                                <div className="text-muted-foreground">
                                  Net Collected
                                </div>
                                <div className="font-semibold">
                                  {formatMinorCurrency(
                                    branch.netCollectionsMinor,
                                    branch.currency
                                  )}
                                </div>
                              </div>
                              <div>
                                <div className="text-muted-foreground">
                                  Historical
                                </div>
                                <div className="font-medium">
                                  {formatMinorCurrency(
                                    branch.historicalCollectionsMinor,
                                    branch.currency
                                  )}
                                </div>
                              </div>
                              <div>
                                <div className="text-muted-foreground">
                                  Earned Rev.
                                </div>
                                <div className="font-medium">
                                  {formatMinorCurrency(
                                    branch.recognizedEarnedRevenueMinor,
                                    branch.currency
                                  )}
                                </div>
                              </div>
                              <div>
                                <div className="text-muted-foreground">
                                  Open Dues
                                </div>
                                <div className="font-medium">
                                  {formatMinorCurrency(
                                    branch.outstandingDuesMinor,
                                    branch.currency
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              <div className="flex items-start gap-2 rounded-xl border border-[var(--border-hairline)] bg-muted/30 p-3 text-xs text-muted-foreground">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-foreground/70" />
                <div className="space-y-1">
                  <p>
                    Collections reflect payments received in this period; earned
                    revenue reflects pre-tax invoiced services net of credit
                    notes.
                  </p>
                  <p>
                    Migrated historical receipts are included only when the
                    toggle above is enabled and remain separate from live
                    receivables.
                  </p>
                </div>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {canReadMemberships ? (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                Membership Analytics
              </h2>
              <p className="text-xs text-muted-foreground">
                Enrollments, renewals, expiration radar, and plan/branch
                distribution.
              </p>
            </div>
            <Link
              href={`/t/${tenantId}/gym/memberships`}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Manage memberships
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {membershipQuery.error ? (
            <ErrorAlert message={membershipQuery.error.message} />
          ) : membershipQuery.isLoading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-28 w-full rounded-2xl" />
              ))}
            </div>
          ) : memberships ? (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard
                  label="Verified New Enrollments"
                  value={memberships.activity.newEnrollments}
                  hint={
                    memberships.activity.importedMembershipStarts > 0
                      ? `Prior: ${memberships.activity.previousNewEnrollments} · Imported starts: ${memberships.activity.importedMembershipStarts}`
                      : `Prior period: ${memberships.activity.previousNewEnrollments}`
                  }
                />
                <StatCard
                  label="Verified Renewals"
                  value={memberships.activity.renewals}
                  hint={
                    memberships.activity.historicalRenewals > 0
                      ? `Prior: ${memberships.activity.previousRenewals} · Historical: ${memberships.activity.historicalRenewals}`
                      : `Prior period: ${memberships.activity.previousRenewals}`
                  }
                />
                <Link
                  href={`/t/${tenantId}/gym/memberships?filter=active`}
                  className="group block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <StatCard
                    label="Active Memberships"
                    value={memberships.snapshot.activeCount}
                    hint={`${memberships.snapshot.expiredCount} expired · ${memberships.snapshot.archivedCount} archived →`}
                    className="transition-colors group-hover:border-[var(--brand-primary)]/40"
                  />
                </Link>
                <Card className="p-4">
                  <p className="text-xs font-medium text-[var(--ink-muted)]">
                    Expiring Radar
                  </p>
                  <Link
                    href={`/t/${tenantId}/gym/memberships?expiryWindow=today`}
                    className="mt-1 inline-block text-2xl font-semibold tracking-tight text-[var(--ink-primary)] hover:text-[var(--brand-primary)] hover:underline"
                  >
                    {memberships.snapshot.expiringTodayCount} today
                  </Link>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
                    <Link
                      href={`/t/${tenantId}/gym/memberships?expiryWindow=7d`}
                      className="font-medium text-[var(--brand-primary)] hover:underline"
                    >
                      {memberships.snapshot.expiringIn7DaysCount} within 7d
                    </Link>
                    <span>·</span>
                    <Link
                      href={`/t/${tenantId}/gym/memberships?expiryWindow=30d`}
                      className="font-medium text-[var(--brand-primary)] hover:underline"
                    >
                      {memberships.snapshot.expiringIn30DaysCount} within 30d
                    </Link>
                  </div>
                </Card>
              </div>

              {memberships.dataQuality.excludedMissingStartDateCount > 0 ||
              memberships.activity.importedMembershipStarts > 0 ? (
                <div className="flex items-start gap-2 rounded-xl border border-amber-300/70 bg-amber-50/70 p-3 text-xs text-amber-950">
                  <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <span>{memberships.dataQuality.note}</span>
                </div>
              ) : null}

              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      Plan-wise Breakdown
                    </CardTitle>
                    <CardDescription>
                      Active members, renewals, and upcoming expiries per plan
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {memberships.byPlan.length === 0 ? (
                      <p className="py-4 text-sm text-muted-foreground">
                        No membership plans in scope.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {memberships.byPlan.map((plan) => (
                          <Link
                            key={plan.planId}
                            href={`/t/${tenantId}/gym/memberships?planId=${encodeURIComponent(plan.planId)}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] px-3 py-2.5 text-sm transition-colors hover:border-[var(--brand-primary)]/40 hover:bg-[var(--surface-canvas)]/60"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate font-medium">
                                  {plan.planName}
                                </span>
                                {plan.branchName ? (
                                  <Badge tone="neutral" className="text-[10px]">
                                    {plan.branchName}
                                  </Badge>
                                ) : null}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {plan.durationMonths} mo ·{' '}
                                {plan.expiringIn7DaysCount} expiring 7d ·{' '}
                                {plan.expiredCount} expired
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="font-semibold">
                                {plan.activeCount} active
                              </div>
                              <div className="text-xs text-muted-foreground">
                                +{plan.newEnrollmentsInPeriod} new ·{' '}
                                {plan.renewalsInPeriod} renewed
                                {plan.importedStartsInPeriod > 0
                                  ? ` · ${plan.importedStartsInPeriod} imported`
                                  : ''}
                              </div>
                            </div>
                          </Link>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      Branch-wise Membership Breakdown
                    </CardTitle>
                    <CardDescription>
                      Active, expiring, and expired member distribution by
                      branch
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {memberships.byBranch.length === 0 ? (
                      <p className="py-4 text-sm text-muted-foreground">
                        No branches in scope.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {memberships.byBranch.map((branch) => (
                          <div
                            key={branch.branchId}
                            className="rounded-xl border border-[var(--border-hairline)] p-3 text-sm"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium">
                                {branch.branchName}
                              </span>
                              <Badge tone="brand">
                                {branch.activeCount} active
                              </Badge>
                            </div>
                            <div className="mt-2 grid grid-cols-3 gap-2 text-xs text-muted-foreground">
                              <div>
                                Today:{' '}
                                <strong className="text-foreground">
                                  {branch.expiringTodayCount}
                                </strong>
                              </div>
                              <div>
                                7d:{' '}
                                <strong className="text-foreground">
                                  {branch.expiringIn7DaysCount}
                                </strong>
                              </div>
                              <div>
                                30d:{' '}
                                <strong className="text-foreground">
                                  {branch.expiringIn30DaysCount}
                                </strong>
                              </div>
                              <div>
                                Expired:{' '}
                                <strong className="text-foreground">
                                  {branch.expiredCount}
                                </strong>
                              </div>
                              <div>
                                New:{' '}
                                <strong className="text-foreground">
                                  {branch.newEnrollmentsInPeriod}
                                </strong>
                              </div>
                              <div>
                                Renewed:{' '}
                                <strong className="text-foreground">
                                  {branch.renewalsInPeriod}
                                </strong>
                              </div>
                              {branch.importedStartsInPeriod > 0 ? (
                                <div>
                                  Imported:{' '}
                                  <strong className="text-foreground">
                                    {branch.importedStartsInPeriod}
                                  </strong>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
