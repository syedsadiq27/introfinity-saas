'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  FileText,
  MapPin,
  Plus,
  Scale,
  Users,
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
  const canReadReconciliation = can('tenant:billing_reconciliation:read');

  const customersQuery = useQuery({
    queryKey: keys.customers({
      branchId: selectedBranchId ?? undefined,
      status: 'active',
      limit: 25,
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
              limit: 25,
            },
          },
        })
      ),
  });

  const membershipsQuery = useQuery({
    queryKey: keys.gymMemberships({
      branchId: selectedBranchId ?? undefined,
      limit: 25,
    }),
    enabled: canReadMemberships,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/gym/memberships', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              limit: 25,
            },
          },
        })
      ),
  });

  const invoicesQuery = useQuery({
    queryKey: keys.invoices({
      branchId: selectedBranchId ?? undefined,
      limit: 25,
    }),
    enabled: canReadInvoices,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/invoices', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              limit: 25,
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

  const branches = authorizedBranches;
  const branchNameById = React.useMemo(
    () => new Map(branches.map((b) => [b.branchId, b.name])),
    [branches]
  );
  const customers = customersQuery.data?.data ?? [];
  const memberships = membershipsQuery.data?.data ?? [];
  const invoices = invoicesQuery.data?.data ?? [];
  const reconciliation = reconciliationQuery.data?.reconciliation;

  const activeMembershipsCount = memberships.filter(
    (m) => m.effectiveStatus === 'active'
  ).length;

  const openReceivablesByCurrency = React.useMemo(() => {
    const totals = new Map<string, number>();
    for (const inv of invoices) {
      if (inv.balanceDueMinor > 0 && inv.status !== 'void') {
        totals.set(
          inv.currency,
          (totals.get(inv.currency) ?? 0) + inv.balanceDueMinor
        );
      }
    }
    return Array.from(totals.entries());
  }, [invoices]);

  const openInvoiceCount = invoices.filter(
    (inv) => inv.balanceDueMinor > 0 && inv.status !== 'void'
  ).length;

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
                customersQuery.isLoading ? (
                  <Skeleton className="h-7 w-16" />
                ) : (
                  customers.length
                )
              }
              hint={
                customersQuery.data?.page.nextCursor
                  ? '25+ in current scope'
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
                membershipsQuery.isLoading ? (
                  <Skeleton className="h-7 w-16" />
                ) : (
                  activeMembershipsCount
                )
              }
              hint={`${memberships.length} recent memberships loaded`}
              icon={<Activity className="h-4 w-4" />}
            />
          ) : null}
          {canReadInvoices ? (
            <StatCard
              label="Open Receivables"
              value={
                invoicesQuery.isLoading ? (
                  <Skeleton className="h-7 w-28" />
                ) : openReceivablesByCurrency.length === 0 ? (
                  '0'
                ) : (
                  <span className="flex flex-col gap-0.5 text-lg leading-tight">
                    {openReceivablesByCurrency.map(([currency, minor]) => (
                      <span key={currency}>
                        {formatMinorCurrency(minor, currency)}
                      </span>
                    ))}
                  </span>
                )
              }
              hint={`${openInvoiceCount} open ${openInvoiceCount === 1 ? 'invoice' : 'invoices'}`}
              icon={<FileText className="h-4 w-4" />}
              tone={openInvoiceCount > 0 ? 'warning' : 'default'}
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
              {customersQuery.isLoading ? (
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
                  {customers.slice(0, 6).map((customer) => (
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
                      <Badge tone="neutral">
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
            {invoicesQuery.isLoading ? (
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
                {invoices.slice(0, 6).map((invoice) => (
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
