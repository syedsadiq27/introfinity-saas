'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  Lock,
} from 'lucide-react';
import {
  ApiClientError,
  fetchPlatformExportBlob,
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
  ErrorAlert,
  Input,
  Label,
  Select,
  Skeleton,
  Textarea,
} from '@saas/ui';
import { adminConfig } from '@/lib/config';
import { formatMinorCurrency } from '@/lib/formatters';
import { downloadBlobFile } from '@/lib/spreadsheet';
import { useAdminAuth } from '@/providers/admin-auth-provider';

type ListExportDatasetsResponse =
  components['schemas']['ListExportDatasetsResponse'];
type PreviewPlatformExportResponse =
  components['schemas']['PreviewPlatformExportResponse'];
type CreatePlatformExportResponse =
  components['schemas']['CreatePlatformExportResponse'];
type BranchOption =
  components['schemas']['ListPlatformTenantBranchesResponse']['data'][number];

interface DataExportTabProps {
  tenantId: string;
  tenantName: string;
  branches: BranchOption[];
}

function formatMetricLabel(metric: string): string {
  return metric.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function DataExportTab({
  tenantId,
  tenantName,
  branches,
}: DataExportTabProps) {
  const queryClient = useQueryClient();
  const { apiClient, user, handleSensitiveError } = useAdminAuth();

  const datasetsQuery = useQuery<ListExportDatasetsResponse, ApiClientError>({
    queryKey: platformQueryKeys.tenantDataExportDatasets(tenantId),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/platform/tenants/{tenantId}/data/exports/datasets',
          {
            params: { path: { tenantId } },
          }
        )
      ),
  });

  const [selectedDatasets, setSelectedDatasets] = React.useState<string[]>([]);
  const [branchId, setBranchId] = React.useState('');
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');
  const [reason, setReason] = React.useState('');
  const [preview, setPreview] =
    React.useState<PreviewPlatformExportResponse | null>(null);
  const [lastExport, setLastExport] =
    React.useState<CreatePlatformExportResponse | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const datasets = React.useMemo(
    () => datasetsQuery.data?.datasets ?? [],
    [datasetsQuery.data]
  );

  React.useEffect(() => {
    if (datasets.length > 0 && selectedDatasets.length === 0) {
      setSelectedDatasets(datasets.map((d) => d.key));
    }
  }, [datasets, selectedDatasets.length]);

  const toggleDataset = (key: string) => {
    setPreview(null);
    setSelectedDatasets((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const previewMutation = useMutation<
    PreviewPlatformExportResponse,
    ApiClientError,
    void
  >({
    mutationFn: async () => {
      if (selectedDatasets.length === 0) {
        throw new ApiClientError({
          status: 400,
          code: 'NO_DATASETS',
          message: 'Select at least one dataset to review.',
        });
      }
      return unwrapApiResponse(
        await apiClient.POST(
          '/v1/platform/tenants/{tenantId}/data/exports/preview',
          {
            params: { path: { tenantId } },
            body: {
              datasets: selectedDatasets,
              branchId: branchId || null,
              dateFrom: dateFrom || null,
              dateTo: dateTo || null,
            },
          }
        )
      );
    },
    onSuccess: (data) => {
      setPreview(data);
      setActionError(null);
    },
    onError: (err) => {
      setActionError(err.message);
    },
  });

  const exportMutation = useMutation<
    CreatePlatformExportResponse,
    ApiClientError,
    { datasets: string[]; format: 'csv' | 'xlsx' | 'zip'; tableName?: string }
  >({
    mutationFn: async (input) => {
      const trimmedReason = reason.trim();
      if (trimmedReason.length < 5) {
        throw new ApiClientError({
          status: 400,
          code: 'REASON_REQUIRED',
          message:
            'Enter an offline tenant request reference or reason (at least 5 characters) before exporting.',
        });
      }
      const artifact = unwrapApiResponse(
        await apiClient.POST('/v1/platform/tenants/{tenantId}/data/exports', {
          params: { path: { tenantId } },
          body: {
            datasets: input.datasets,
            format: input.format,
            tableName: input.tableName ?? null,
            branchId: branchId || null,
            dateFrom: dateFrom || null,
            dateTo: dateTo || null,
            reason: trimmedReason,
          },
        })
      );

      const { blob, filename } = await fetchPlatformExportBlob({
        baseUrl: adminConfig.apiBaseUrl,
        getAccessToken: async (forceRefresh) =>
          user ? user.getIdToken(Boolean(forceRefresh)) : null,
        tenantId,
        exportId: artifact.exportId,
        fallbackFileName: artifact.fileName,
      });
      downloadBlobFile(filename, blob);
      return artifact;
    },
    onSuccess: async (artifact) => {
      setLastExport(artifact);
      setActionError(null);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: platformQueryKeys.tenantDataActivity(tenantId),
        }),
        queryClient.invalidateQueries({
          queryKey: platformQueryKeys.audit(),
        }),
      ]);
    },
    onError: (err, variables) => {
      if (handleSensitiveError(err, () => exportMutation.mutate(variables))) {
        return;
      }
      setActionError(err.message);
    },
  });

  if (datasetsQuery.isLoading) {
    return <Skeleton className="h-64 w-full rounded-2xl" />;
  }

  if (datasetsQuery.error) {
    return (
      <ErrorAlert
        title="Unable to load export datasets"
        message={datasetsQuery.error.message}
        code={datasetsQuery.error.code}
      />
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>1. Select Datasets &amp; Optional Filters</CardTitle>
              <CardDescription>
                Export structured data for{' '}
                <span className="font-semibold text-[var(--ink-primary)]">
                  {tenantName}
                </span>
                . Credentials, secrets, private tokens, and unrelated platform
                metadata are strictly excluded.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setPreview(null);
                  setSelectedDatasets(datasets.map((d) => d.key));
                }}
              >
                Select All
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPreview(null);
                  setSelectedDatasets([]);
                }}
              >
                Clear
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-3 md:grid-cols-2">
            {datasets.map((dataset) => {
              const checked = selectedDatasets.includes(dataset.key);
              return (
                <label
                  key={dataset.key}
                  className={
                    checked
                      ? 'flex cursor-pointer items-start gap-3 rounded-2xl border-2 border-slate-900 bg-slate-50 p-3.5 transition'
                      : 'flex cursor-pointer items-start gap-3 rounded-2xl border border-[var(--border-hairline)] bg-white p-3.5 transition hover:border-slate-300'
                  }
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleDataset(dataset.key)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[var(--ink-primary)]">
                        {dataset.label}
                      </span>
                      <Badge tone={dataset.productKey ? 'info' : 'neutral'}>
                        {dataset.productKey
                          ? dataset.productKey.toUpperCase()
                          : 'CORE'}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-[var(--ink-muted)]">
                      {dataset.description}
                    </p>
                    <p className="mt-1.5 font-mono text-[11px] text-slate-500">
                      Tables: {dataset.tableNames.join(', ')}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>

          <div className="grid gap-4 border-t border-[var(--border-hairline)] pt-4 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="export-branch-filter">
                Branch Filter (optional)
              </Label>
              <Select
                id="export-branch-filter"
                value={branchId}
                onChange={(e) => {
                  setPreview(null);
                  setBranchId(e.target.value);
                }}
              >
                <option value="">All branches</option>
                {branches.map((branch) => (
                  <option key={branch.branchId} value={branch.branchId}>
                    {branch.name} ({branch.currency})
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="export-date-from">Date From (optional)</Label>
              <Input
                id="export-date-from"
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setPreview(null);
                  setDateFrom(e.target.value);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="export-date-to">Date To (optional)</Label>
              <Input
                id="export-date-to"
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setPreview(null);
                  setDateTo(e.target.value);
                }}
              />
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Button
              type="button"
              onClick={() => previewMutation.mutate()}
              disabled={
                previewMutation.isPending || selectedDatasets.length === 0
              }
            >
              <Eye className="h-4 w-4" />
              {previewMutation.isPending
                ? 'Calculating Scope...'
                : 'Review Record Counts & Control Totals'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {actionError ? (
        <ErrorAlert title="Export error" message={actionError} />
      ) : null}

      {preview ? (
        <Card>
          <CardHeader>
            <CardTitle>2. Review &amp; Export</CardTitle>
            <CardDescription>
              All spreadsheet cells are protected against formula injection.
              Downloads are private, authenticated, actor-bound, and expire
              after 5 minutes.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-[var(--border-hairline)] bg-slate-50/70 p-3.5">
                <p className="text-[11px] font-medium text-[var(--ink-muted)]">
                  Selected Datasets
                </p>
                <p className="mt-1 text-xl font-semibold text-[var(--ink-primary)]">
                  {preview.datasets.length}
                </p>
              </div>
              <div className="rounded-2xl border border-[var(--border-hairline)] bg-slate-50/70 p-3.5">
                <p className="text-[11px] font-medium text-[var(--ink-muted)]">
                  Total Records
                </p>
                <p className="mt-1 text-xl font-semibold text-[var(--ink-primary)]">
                  {preview.totalRecords}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
                <p className="text-[11px] font-medium text-[var(--ink-muted)]">
                  Scope
                </p>
                <p className="mt-1 text-xs font-medium text-slate-800">
                  {branchId
                    ? (branches.find((b) => b.branchId === branchId)?.name ??
                      branchId)
                    : 'All branches'}{' '}
                  · {dateFrom || 'Start'} to {dateTo || 'Present'}
                </p>
              </div>
            </div>

            {preview.financialControlTotals.length > 0 ? (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Financial Control Totals
                </h4>
                <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {preview.financialControlTotals.map((item) => (
                    <div
                      key={`${item.currency}-${item.metric}`}
                      className="rounded-2xl border border-slate-200 bg-white p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-700">
                          {formatMetricLabel(item.metric)}
                        </span>
                        <Badge tone="neutral">{item.recordCount}</Badge>
                      </div>
                      <p className="mt-1 font-mono text-base font-semibold text-slate-900">
                        {formatMinorCurrency(item.totalMinor, item.currency)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="space-y-1.5 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
              <Label htmlFor="platform-export-reason">
                Offline Request Reference / Reason *
              </Label>
              <Textarea
                id="platform-export-reason"
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Support ticket PORT-2026-019 — tenant-requested data portability package approved offline"
              />
              <div className="flex flex-wrap items-center gap-2.5 pt-2">
                <Button
                  type="button"
                  disabled={
                    exportMutation.isPending || reason.trim().length < 5
                  }
                  onClick={() =>
                    exportMutation.mutate({
                      datasets: preview.datasets.map((d) => d.key),
                      format: 'zip',
                    })
                  }
                >
                  <Archive className="h-4 w-4" />
                  {exportMutation.isPending
                    ? 'Preparing Private Download...'
                    : 'Export All Selected as ZIP'}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={
                    exportMutation.isPending || reason.trim().length < 5
                  }
                  onClick={() =>
                    exportMutation.mutate({
                      datasets: preview.datasets.map((d) => d.key),
                      format: 'xlsx',
                    })
                  }
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  Export Combined XLSX
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Individual Dataset &amp; Table Downloads
              </h4>
              <div className="overflow-x-auto rounded-2xl border border-[var(--border-hairline)]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-600">
                    <tr>
                      <th className="px-3.5 py-2.5">Dataset</th>
                      <th className="px-3.5 py-2.5">Records</th>
                      <th className="px-3.5 py-2.5">Downloads</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)] bg-white">
                    {preview.datasets.map((item) => (
                      <tr key={item.key}>
                        <td className="px-3.5 py-2.5 font-medium text-slate-900">
                          {item.label}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-slate-700">
                          {item.recordCount}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={
                                exportMutation.isPending ||
                                reason.trim().length < 5
                              }
                              onClick={() =>
                                exportMutation.mutate({
                                  datasets: [item.key],
                                  format: 'xlsx',
                                })
                              }
                            >
                              <FileSpreadsheet className="h-3.5 w-3.5" />
                              XLSX
                            </Button>
                            {item.tableNames.map((tableName) => (
                              <Button
                                key={tableName}
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={
                                  exportMutation.isPending ||
                                  reason.trim().length < 5
                                }
                                onClick={() =>
                                  exportMutation.mutate({
                                    datasets: [item.key],
                                    format: 'csv',
                                    tableName,
                                  })
                                }
                              >
                                <Download className="h-3.5 w-3.5" />
                                {item.tableNames.length === 1
                                  ? 'CSV'
                                  : `${tableName}.csv`}
                              </Button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {lastExport ? (
              <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-950">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    Downloaded {lastExport.fileName} ({lastExport.totalRecords}{' '}
                    records)
                  </p>
                  <p className="font-mono text-[11px] text-emerald-900">
                    SHA-256: {lastExport.fileFingerprint}
                  </p>
                  <p className="flex items-center gap-1 text-[11px] text-emerald-800">
                    <Lock className="h-3 w-3" />
                    Authenticated private download · expires{' '}
                    {new Date(lastExport.expiresAt).toLocaleTimeString()} ·
                    recorded in audit history.
                  </p>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
