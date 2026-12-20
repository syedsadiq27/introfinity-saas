'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Eye, History, RefreshCw } from 'lucide-react';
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
  Dialog,
  DialogContent,
  EmptyState,
  ErrorAlert,
  formatDateTime,
  Select,
  Skeleton,
} from '@saas/ui';
import { formatMinorCurrency } from '@/lib/formatters';
import { getImportTypeLabel } from '@/lib/import-definitions';
import {
  buildReimportableErrorCsv,
  downloadTextFile,
} from '@/lib/spreadsheet';
import { useAdminAuth } from '@/providers/admin-auth-provider';

type ActivityResponse =
  components['schemas']['ListDataMovementActivityResponse'];
type GetImportJobResponse = components['schemas']['GetImportJobResponse'];

const EXPORT_DATASET_LABELS: Record<string, string> = {
  branches_and_settings: 'Branches & Business Settings',
  customers: 'Customers',
  invoices_and_allocations: 'Invoices & Payment Allocations',
  payments_and_historical_receipts: 'Payments & Historical Receipts',
  credit_notes_refunds_opening_balances:
    'Credit Notes, Refunds & Opening Balances',
  customer_account_balances: 'Customer Account Balances',
  gym_plans_and_memberships: 'Membership Plans & Memberships',
  gym_membership_history: 'Membership History',
};

function formatDatasetLabel(datasetId: string): string {
  return EXPORT_DATASET_LABELS[datasetId] ?? getImportTypeLabel(datasetId);
}

interface DataActivityTabProps {
  tenantId: string;
}

export function DataActivityTab({ tenantId }: DataActivityTabProps) {
  const { apiClient } = useAdminAuth();
  const [actionFilter, setActionFilter] = React.useState<
    'all' | 'import' | 'export'
  >('all');
  const [inspectedJobId, setInspectedJobId] = React.useState<string | null>(
    null
  );

  const activityQuery = useQuery<ActivityResponse, ApiClientError>({
    queryKey: platformQueryKeys.tenantDataActivity(tenantId, {
      action: actionFilter,
    }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/platform/tenants/{tenantId}/data/activity', {
          params: {
            path: { tenantId },
            query: {
              action: actionFilter === 'all' ? undefined : actionFilter,
              limit: 50,
            },
          },
        })
      ),
  });

  const jobDetailQuery = useQuery<GetImportJobResponse, ApiClientError>({
    queryKey: platformQueryKeys.tenantDataImportJob(
      tenantId,
      inspectedJobId ?? ''
    ),
    enabled: Boolean(inspectedJobId),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/platform/tenants/{tenantId}/data/imports/{jobId}',
          {
            params: {
              path: { tenantId, jobId: inspectedJobId! },
            },
          }
        )
      ),
  });

  const items = activityQuery.data?.data ?? [];

  const handleDownloadJobErrors = (detail: GetImportJobResponse) => {
    const failed = detail.rows.filter((r) => r.outcome === 'failed');
    if (failed.length === 0) {
      return;
    }
    const csv = buildReimportableErrorCsv({
      headers: detail.job.headers,
      failedRows: failed.map((r) => ({
        sourceLineNumber: r.sourceLineNumber,
        originalValues: r.originalValues,
        errors: r.errors,
      })),
    });
    downloadTextFile(
      `${detail.job.importType}-${detail.job.jobId.slice(0, 8)}-failed-rows.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Append-Only Activity History</CardTitle>
              <CardDescription>
                Immutable record of every bulk data import and export performed
                for this tenant, including actor, scope, SHA-256 fingerprint,
                and offline request reference.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Select
                aria-label="Filter by operation type"
                value={actionFilter}
                onChange={(e) =>
                  setActionFilter(
                    e.target.value as 'all' | 'import' | 'export'
                  )
                }
              >
                <option value="all">All operations</option>
                <option value="import">Imports only</option>
                <option value="export">Exports only</option>
              </Select>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void activityQuery.refetch()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {activityQuery.isLoading ? (
            <Skeleton className="h-44 w-full rounded-2xl" />
          ) : activityQuery.error ? (
            <ErrorAlert
              title="Unable to load activity history"
              message={activityQuery.error.message}
              code={activityQuery.error.code}
            />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<History className="h-6 w-6" />}
              title="No data movement activity yet"
              description="Bulk imports and exports executed for this tenant will appear here permanently."
            />
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-[var(--border-hairline)]">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-3.5 py-2.5">Timestamp</th>
                    <th className="px-3.5 py-2.5">Action</th>
                    <th className="px-3.5 py-2.5">Actor</th>
                    <th className="px-3.5 py-2.5">Datasets &amp; Scope</th>
                    <th className="px-3.5 py-2.5">Records &amp; Totals</th>
                    <th className="px-3.5 py-2.5">Reason &amp; Fingerprint</th>
                    <th className="px-3.5 py-2.5">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] bg-white">
                  {items.map((item) => (
                    <tr key={item.eventId} className="align-top">
                      <td className="whitespace-nowrap px-3.5 py-3 text-slate-600">
                        {formatDateTime(item.createdAt)}
                      </td>
                      <td className="px-3.5 py-3">
                        <Badge
                          tone={item.action === 'import' ? 'info' : 'neutral'}
                        >
                          {item.action.toUpperCase()}
                          {item.format ? ` · ${item.format.toUpperCase()}` : ''}
                        </Badge>
                      </td>
                      <td className="px-3.5 py-3">
                        <p className="font-medium text-slate-900">
                          {item.actorEmail ?? item.actorUid}
                        </p>
                        {item.actorEmail ? (
                          <p className="font-mono text-[10px] text-slate-500">
                            {item.actorUid}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3.5 py-3">
                        <p className="font-medium text-slate-900">
                          {item.datasets
                            .map((d) => formatDatasetLabel(d))
                            .join(', ')}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {item.scope.branchId
                            ? `Branch: ${item.scope.branchId}`
                            : 'All branches'}
                          {item.scope.dateFrom || item.scope.dateTo
                            ? ` · ${item.scope.dateFrom ?? '...'} to ${item.scope.dateTo ?? '...'}`
                            : ''}
                        </p>
                      </td>
                      <td className="px-3.5 py-3 font-mono text-[11px]">
                        {item.action === 'import' ? (
                          <div className="space-y-0.5">
                            <p className="text-emerald-800">
                              Imported: {item.recordCounts.imported}
                            </p>
                            {item.recordCounts.alreadyImported > 0 ? (
                              <p className="text-sky-800">
                                Existing: {item.recordCounts.alreadyImported}
                              </p>
                            ) : null}
                            {item.recordCounts.failed > 0 ? (
                              <p className="text-rose-700">
                                Failed: {item.recordCounts.failed}
                              </p>
                            ) : null}
                          </div>
                        ) : (
                          <p className="text-slate-800">
                            Exported: {item.recordCounts.exported}
                          </p>
                        )}
                        {item.financialControlTotals.map((t) => (
                          <p key={t.currency} className="mt-1 text-slate-600">
                            {formatMinorCurrency(
                              t.totalAmountMinor,
                              t.currency
                            )}
                          </p>
                        ))}
                      </td>
                      <td className="max-w-xs px-3.5 py-3">
                        <p className="text-slate-800">{item.reason}</p>
                        <p className="mt-1 truncate font-mono text-[10px] text-slate-500">
                          {item.fileName} · {item.fileFingerprint.slice(0, 12)}
                        </p>
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="flex flex-col items-start gap-1.5">
                          <Badge
                            tone={
                              item.outcome === 'completed'
                                ? 'success'
                                : item.outcome === 'completed_with_errors'
                                  ? 'warning'
                                  : 'danger'
                            }
                          >
                            {item.outcome}
                          </Badge>
                          {item.action === 'import' && item.referenceId ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setInspectedJobId(item.referenceId)
                              }
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Details
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(inspectedJobId)}
        onOpenChange={(open) => {
          if (!open) {
            setInspectedJobId(null);
          }
        }}
      >
        <DialogContent
          title="Import Job Details"
          description="Row-level processing outcomes and error diagnostics."
          className="max-w-3xl"
        >
          {jobDetailQuery.isLoading ? (
            <Skeleton className="h-40 w-full rounded-xl" />
          ) : jobDetailQuery.error ? (
            <ErrorAlert
              title="Unable to load import job"
              message={jobDetailQuery.error.message}
            />
          ) : jobDetailQuery.data ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {getImportTypeLabel(jobDetailQuery.data.job.importType)}
                  </h3>
                  <p className="font-mono text-xs text-slate-500">
                    Job {jobDetailQuery.data.job.jobId} ·{' '}
                    {jobDetailQuery.data.job.fileName}
                  </p>
                </div>
                {jobDetailQuery.data.rows.some((r) => r.outcome === 'failed') ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      handleDownloadJobErrors(jobDetailQuery.data!)
                    }
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Failed Rows CSV
                  </Button>
                ) : null}
              </div>

              <div className="grid grid-cols-4 gap-2 text-xs">
                <div className="rounded-xl border border-slate-200 p-2.5">
                  <span className="text-slate-500">Total</span>
                  <p className="font-semibold">
                    {jobDetailQuery.data.job.summary.totalRecords}
                  </p>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-2.5">
                  <span className="text-emerald-700">Imported</span>
                  <p className="font-semibold text-emerald-900">
                    {jobDetailQuery.data.job.summary.importedCount}
                  </p>
                </div>
                <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-2.5">
                  <span className="text-sky-700">Existing</span>
                  <p className="font-semibold text-sky-900">
                    {jobDetailQuery.data.job.summary.alreadyImportedCount}
                  </p>
                </div>
                <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-2.5">
                  <span className="text-rose-700">Failed</span>
                  <p className="font-semibold text-rose-900">
                    {jobDetailQuery.data.job.summary.failedCount}
                  </p>
                </div>
              </div>

              <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-[11px] font-semibold uppercase text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Line</th>
                      <th className="px-3 py-2">Outcome</th>
                      <th className="px-3 py-2">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {jobDetailQuery.data.rows.map((row) => (
                      <tr key={row.sourceLineNumber}>
                        <td className="px-3 py-2 font-mono">
                          {row.sourceLineNumber}
                        </td>
                        <td className="px-3 py-2">
                          <Badge
                            tone={
                              row.outcome === 'imported'
                                ? 'success'
                                : row.outcome === 'already_imported'
                                  ? 'info'
                                  : 'danger'
                            }
                          >
                            {row.outcome}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-slate-700">
                          {row.errors.length > 0
                            ? row.errors
                                .map((e) => `${e.field}: ${e.message}`)
                                .join(' | ')
                            : Object.entries(row.createdIds)
                                .map(([k, v]) => `${k}=${v}`)
                                .join(', ') || 'OK'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
