'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, RefreshCw, Scale } from 'lucide-react';
import {
  ApiClientError,
  tenantQueryKeys,
  unwrapApiResponse,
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
  Skeleton,
  StatCard,
  formatDateTime,
} from '@saas/ui';
import { BillingWorkspaceHeader } from '@/components/billing/BillingWorkspaceHeader';
import { REPORT_STALE_TIME_MS } from '@/lib/query-defaults';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

export default function BillingReconciliationPage() {
  const { apiClient } = useAuth();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const reconciliationQuery = useQuery({
    queryKey: keys.reconciliation({
      branchId: selectedBranchId ?? undefined,
    }),
    staleTime: REPORT_STALE_TIME_MS,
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

  const report = reconciliationQuery.data?.reconciliation;

  return (
    <div className="min-w-0 space-y-6">
      <BillingWorkspaceHeader
        activeSection="reconciliation"
        title="Financial Reconciliation"
        description="Verifies invoice projections, payment allocations, credit source provenance, and double-entry ledger balance."
        actions={
          <Button
            variant="secondary"
            size="sm"
            disabled={reconciliationQuery.isFetching}
            onClick={() => void reconciliationQuery.refetch()}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${reconciliationQuery.isFetching ? 'animate-spin' : ''}`}
            />
            Re-run check
          </Button>
        }
      />

      {reconciliationQuery.isError ? (
        <ErrorAlert
          title="Reconciliation check failed"
          message={reconciliationQuery.error.message}
          code={
            reconciliationQuery.error instanceof ApiClientError
              ? reconciliationQuery.error.code
              : undefined
          }
        />
      ) : reconciliationQuery.isLoading || !report ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : (
        <>
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard
              label="Status"
              value={
                report.healthy ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700">
                    <CheckCircle2 className="h-5 w-5" />
                    Healthy
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-rose-700">
                    <AlertTriangle className="h-5 w-5" />
                    {report.summary.issueCount} issues
                  </span>
                )
              }
              hint={`Checked ${formatDateTime(report.checkedAt)}`}
            />
            <StatCard
              label="Accounts"
              value={report.summary.accountsChecked}
              hint="Customer billing accounts"
            />
            <StatCard
              label="Invoices"
              value={report.summary.invoicesChecked}
              hint="Invoice projections verified"
            />
            <StatCard
              label="Payments"
              value={report.summary.paymentsChecked}
              hint="Payment projections verified"
            />
            <StatCard
              label="Ledger Entries"
              value={report.summary.ledgerEntriesChecked}
              hint="Double-entry journals balanced"
            />
          </section>

          <Card>
            <CardHeader>
              <CardTitle>Discrepancies</CardTitle>
              <CardDescription>
                Any ledger imbalance, projection mismatch, or credit provenance
                drift appears below.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {report.issues.length === 0 ? (
                <EmptyState
                  icon={<Scale className="h-5 w-5" />}
                  title="All financial invariants verified"
                  description="No discrepancies were found across invoices, payments, credits, or ledger entries in this scope."
                />
              ) : (
                <ul className="divide-y divide-[var(--border-hairline)]">
                  {report.issues.map((issue, idx) => (
                    <li
                      key={`${issue.resourceId}-${idx}`}
                      className="py-3 text-sm"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          tone={
                            issue.severity === 'error' ? 'danger' : 'warning'
                          }
                        >
                          {issue.severity}
                        </Badge>
                        <Badge tone="neutral">{issue.category}</Badge>
                        <span className="font-mono text-xs text-[var(--ink-muted)]">
                          {issue.resourceId}
                        </span>
                      </div>
                      <p className="mt-1 text-[var(--ink-primary)]">
                        {issue.message}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
