'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import { ApiClientError, unwrapApiResponse } from '@saas/api-client';
import { Badge, Button, Dialog, DialogContent, ErrorAlert } from '@saas/ui';
import {
  buildErrorReportCsv,
  buildSampleCsvTemplate,
  buildSampleJsonTemplate,
  parseBulkTenantImport,
  type BulkImportParseResult,
  type ParsedBulkTenantRow,
} from '@/lib/bulk-tenant-import';
import { useAdminAuth } from '@/providers/admin-auth-provider';

type RowExecutionStatus = 'pending' | 'running' | 'created' | 'failed';

type RowExecutionResult = {
  status: RowExecutionStatus;
  tenantId?: string;
  error?: string;
};

type BulkImportTenantsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCompleted: () => void;
};

function downloadTextFile(
  fileName: string,
  content: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function BulkImportTenantsDialog({
  open,
  onOpenChange,
  onCompleted,
}: BulkImportTenantsDialogProps) {
  const { apiClient, platformMe, handleSensitiveError } = useAdminAuth();
  const registeredProducts = React.useMemo(
    () => (platformMe?.registeredProducts ?? []).map((item) => item.key),
    [platformMe]
  );

  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = React.useState<string | null>(null);
  const [parseResult, setParseResult] =
    React.useState<BulkImportParseResult | null>(null);
  const [results, setResults] = React.useState<
    Record<number, RowExecutionResult>
  >({});
  const [running, setRunning] = React.useState(false);
  const [completed, setCompleted] = React.useState(false);
  const [runError, setRunError] = React.useState<string | null>(null);

  const resetState = () => {
    setFileName(null);
    setParseResult(null);
    setResults({});
    setRunning(false);
    setCompleted(false);
    setRunError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleFileSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    const text = await file.text();
    const parsed = parseBulkTenantImport(file.name, text, registeredProducts);
    setFileName(file.name);
    setParseResult(parsed);
    setResults({});
    setCompleted(false);
    setRunError(null);
  };

  const validRows = React.useMemo(
    () =>
      (parseResult?.rows ?? []).filter(
        (
          row
        ): row is ParsedBulkTenantRow & {
          payload: NonNullable<ParsedBulkTenantRow['payload']>;
        } => row.payload !== null
      ),
    [parseResult]
  );

  const invalidRows = React.useMemo(
    () => (parseResult?.rows ?? []).filter((row) => row.payload === null),
    [parseResult]
  );

  const executeImport = async () => {
    if (validRows.length === 0 || running) {
      return;
    }

    setRunning(true);
    setCompleted(false);
    setRunError(null);

    const batchId =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}`;

    const nextResults: Record<number, RowExecutionResult> = {};
    for (const row of validRows) {
      nextResults[row.rowNumber] = { status: 'pending' };
    }
    setResults({ ...nextResults });

    let createdCount = 0;

    for (const row of validRows) {
      nextResults[row.rowNumber] = { status: 'running' };
      setResults({ ...nextResults });

      try {
        const res = await apiClient.POST('/v1/platform/tenants', {
          params: {
            header: {
              'Idempotency-Key': `bulk-import-${batchId}-row-${row.rowNumber}`,
            },
          },
          body: row.payload,
        });
        const created = unwrapApiResponse(res);
        createdCount += 1;
        nextResults[row.rowNumber] = {
          status: 'created',
          tenantId: created.tenant.tenantId,
        };
      } catch (err) {
        if (
          err instanceof ApiClientError &&
          err.code === 'FRESH_AUTH_REQUIRED'
        ) {
          setRunning(false);
          setRunError(
            'Recent sign-in verification is required before continuing this bulk import.'
          );
          handleSensitiveError(err, () => {
            void executeImport();
          });
          return;
        }
        nextResults[row.rowNumber] = {
          status: 'failed',
          error:
            err instanceof ApiClientError
              ? err.message
              : 'Unable to onboard this organization.',
        };
      }

      setResults({ ...nextResults });
    }

    setRunning(false);
    setCompleted(true);
    if (createdCount > 0) {
      onCompleted();
    }
  };

  const createdCount = Object.values(results).filter(
    (item) => item.status === 'created'
  ).length;
  const failedExecutionCount = Object.values(results).filter(
    (item) => item.status === 'failed'
  ).length;
  const processedCount = createdCount + failedExecutionCount;

  const downloadableFailures = React.useMemo(() => {
    if (!parseResult) {
      return [];
    }
    const items: Array<{
      rowNumber: number;
      displayName: string;
      displaySlug: string;
      displayOwnerEmail: string;
      reason: string;
    }> = [];

    for (const row of parseResult.rows) {
      if (row.errors.length > 0) {
        items.push({
          rowNumber: row.rowNumber,
          displayName: row.displayName,
          displaySlug: row.displaySlug,
          displayOwnerEmail: row.displayOwnerEmail,
          reason: row.errors.join(' '),
        });
      } else {
        const execResult = results[row.rowNumber];
        if (execResult?.status === 'failed') {
          items.push({
            rowNumber: row.rowNumber,
            displayName: row.displayName,
            displaySlug: row.displaySlug,
            displayOwnerEmail: row.displayOwnerEmail,
            reason: execResult.error ?? 'Import failed',
          });
        }
      }
    }
    return items;
  }, [parseResult, results]);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!running) {
          if (!nextOpen) {
            resetState();
          }
          onOpenChange(nextOpen);
        }
      }}
    >
      <DialogContent
        title="Bulk Import Tenants"
        description="Upload a CSV or JSON file to onboard multiple organizations in one audited batch. Each valid row creates a tenant and issues an initial owner onboarding invitation."
        className="max-h-[90vh] max-w-3xl overflow-y-auto"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3.5">
            <div className="flex items-center gap-2.5 text-xs text-[var(--ink-secondary)]">
              <FileSpreadsheet className="h-4 w-4 text-slate-700" />
              <span>
                Need a starting file? Download a template pre-formatted for
                tenant onboarding.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  downloadTextFile(
                    'tenant-bulk-import-template.csv',
                    buildSampleCsvTemplate(registeredProducts),
                    'text/csv;charset=utf-8'
                  )
                }
              >
                <Download className="h-3.5 w-3.5" />
                CSV template
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  downloadTextFile(
                    'tenant-bulk-import-template.json',
                    buildSampleJsonTemplate(registeredProducts),
                    'application/json;charset=utf-8'
                  )
                }
              >
                <Download className="h-3.5 w-3.5" />
                JSON template
              </Button>
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-center">
            <input
              ref={fileInputRef}
              id="bulk-import-file"
              type="file"
              accept=".csv,.json,text/csv,application/json"
              onChange={(event) => {
                void handleFileSelected(event);
              }}
              disabled={running}
              className="sr-only"
            />
            <Upload className="mx-auto h-6 w-6 text-slate-500" />
            <p className="mt-2 text-sm font-medium text-[var(--ink-primary)]">
              {fileName ? fileName : 'Select a CSV or JSON file to validate'}
            </p>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              Supports up to 200 tenants per batch. Platform administration only
              imports organization metadata and never imports tenant business
              records.
            </p>
            <div className="mt-3 flex items-center justify-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={running}
                onClick={() => fileInputRef.current?.click()}
              >
                {fileName ? 'Choose another file' : 'Choose file'}
              </Button>
              {fileName ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={running}
                  onClick={resetState}
                >
                  Clear
                </Button>
              ) : null}
            </div>
          </div>

          {parseResult?.fileError ? (
            <ErrorAlert
              title="Unable to read import file"
              message={parseResult.fileError}
            />
          ) : null}

          {runError ? (
            <ErrorAlert title="Import paused" message={runError} />
          ) : null}

          {parseResult && !parseResult.fileError ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="neutral">
                    {parseResult.format.toUpperCase()} ·{' '}
                    {parseResult.rows.length} row(s)
                  </Badge>
                  <Badge tone="success">{validRows.length} valid</Badge>
                  {invalidRows.length > 0 ? (
                    <Badge tone="danger">{invalidRows.length} invalid</Badge>
                  ) : null}
                  {completed ? (
                    <Badge tone="brand">{createdCount} onboarded</Badge>
                  ) : null}
                </div>

                {downloadableFailures.length > 0 ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      downloadTextFile(
                        'tenant-import-errors.csv',
                        buildErrorReportCsv(downloadableFailures),
                        'text/csv;charset=utf-8'
                      )
                    }
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download error report ({downloadableFailures.length})
                  </Button>
                ) : null}
              </div>

              {running || completed ? (
                <div className="space-y-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3">
                  <div className="flex items-center justify-between text-xs font-medium text-[var(--ink-secondary)]">
                    <span>
                      {running
                        ? `Onboarding organizations (${processedCount} of ${validRows.length})…`
                        : `Batch complete: ${createdCount} onboarded, ${failedExecutionCount} failed.`}
                    </span>
                    <span className="tabular-nums">
                      {validRows.length > 0
                        ? Math.round((processedCount / validRows.length) * 100)
                        : 100}
                      %
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full rounded-full bg-slate-800 transition-all"
                      style={{
                        width: `${
                          validRows.length > 0
                            ? Math.round(
                                (processedCount / validRows.length) * 100
                              )
                            : 100
                        }%`,
                      }}
                    />
                  </div>
                </div>
              ) : null}

              <div className="max-h-72 overflow-auto rounded-xl border border-[var(--border-hairline)]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-[var(--surface-subtle)] text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Row</th>
                      <th className="px-3 py-2 font-medium">Organization</th>
                      <th className="px-3 py-2 font-medium">Owner Email</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)] bg-white">
                    {parseResult.rows.map((row) => {
                      const exec = results[row.rowNumber];
                      return (
                        <tr key={row.rowNumber}>
                          <td className="px-3 py-2 font-mono text-[var(--ink-muted)]">
                            #{row.rowNumber}
                          </td>
                          <td className="px-3 py-2">
                            <p className="font-medium text-[var(--ink-primary)]">
                              {row.displayName}
                            </p>
                            <p className="font-mono text-[11px] text-[var(--ink-muted)]">
                              {row.displaySlug}
                            </p>
                          </td>
                          <td className="px-3 py-2 text-[var(--ink-secondary)]">
                            {row.displayOwnerEmail}
                          </td>
                          <td className="px-3 py-2">
                            {row.errors.length > 0 ? (
                              <div className="flex items-start gap-1.5 text-rose-700">
                                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                <span>{row.errors.join(' ')}</span>
                              </div>
                            ) : exec?.status === 'created' ? (
                              <div className="flex items-center gap-2">
                                <Badge tone="success">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Onboarded
                                </Badge>
                                {exec.tenantId ? (
                                  <Link
                                    href={`/tenants/${exec.tenantId}`}
                                    className="font-medium text-slate-900 underline"
                                  >
                                    Open
                                  </Link>
                                ) : null}
                              </div>
                            ) : exec?.status === 'failed' ? (
                              <div className="flex items-start gap-1.5 text-rose-700">
                                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                <span>{exec.error}</span>
                              </div>
                            ) : exec?.status === 'running' ? (
                              <Badge tone="brand">Onboarding…</Badge>
                            ) : (
                              <Badge tone="neutral">Ready</Badge>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              disabled={running}
              onClick={() => {
                resetState();
                onOpenChange(false);
              }}
            >
              {completed ? 'Done' : 'Cancel'}
            </Button>
            {!completed ? (
              <Button
                type="button"
                disabled={
                  running ||
                  !parseResult ||
                  Boolean(parseResult.fileError) ||
                  validRows.length === 0
                }
                onClick={() => {
                  void executeImport();
                }}
              >
                <Upload className="h-4 w-4" />
                {running
                  ? 'Importing…'
                  : `Import ${validRows.length} valid tenant${validRows.length === 1 ? '' : 's'}`}
              </Button>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
