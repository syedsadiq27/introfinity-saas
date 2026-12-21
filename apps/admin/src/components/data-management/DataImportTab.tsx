'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import {
  ApiClientError,
  createIdempotencyKey,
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
  Textarea,
} from '@saas/ui';
import { formatMinorCurrency } from '@/lib/formatters';
import {
  buildBatchIdempotencyKey,
  chunkImportRows,
  mergeExecutionBatches,
  mergeValidationBatches,
  type BatchedExecutionResult,
  type BatchedValidationResult,
} from '@/lib/import-batching';
import {
  autoMapHeaders,
  TENANT_IMPORT_DEFINITIONS,
  type TenantImportTypeDefinition,
  type TenantImportTypeKey,
} from '@/lib/import-definitions';
import {
  buildCsvDocument,
  buildReimportableErrorCsv,
  downloadTextFile,
  downloadXlsxTemplate,
  IMPORT_BATCH_SIZE,
  isSystemErrorHeader,
  parseSpreadsheetFile,
  type ImportDateFormat,
  type ParsedSpreadsheetResult,
} from '@/lib/spreadsheet';
import { useAdminAuth } from '@/providers/admin-auth-provider';

type ValidateImportResponse = components['schemas']['ValidateImportResponse'];
type ExecuteImportResponse = components['schemas']['ExecuteImportResponse'];
type BranchOption =
  components['schemas']['ListPlatformTenantBranchesResponse']['data'][number];

interface DataImportTabProps {
  tenantId: string;
  tenantName: string;
  enabledProducts: string[];
  branches: BranchOption[];
  defaultCountryCode?: string | null;
}

export function DataImportTab({
  tenantId,
  tenantName,
  enabledProducts,
  branches,
  defaultCountryCode: initialCountryCode,
}: DataImportTabProps) {
  const queryClient = useQueryClient();
  const { apiClient, handleSensitiveError } = useAdminAuth();

  const availableDefinitions = React.useMemo(
    () =>
      TENANT_IMPORT_DEFINITIONS.filter(
        (def) => !def.requiresGymProduct || enabledProducts.includes('gym')
      ),
    [enabledProducts]
  );

  const [selectedType, setSelectedType] =
    React.useState<TenantImportTypeKey>('branches');
  const activeDef: TenantImportTypeDefinition =
    availableDefinitions.find((d) => d.key === selectedType) ??
    availableDefinitions[0]!;

  const [dateFormat, setDateFormat] =
    React.useState<ImportDateFormat>('YYYY-MM-DD');
  const [defaultBranchName, setDefaultBranchName] = React.useState('');
  const [defaultCountryCode, setDefaultCountryCode] = React.useState(
    initialCountryCode ?? '+971'
  );
  const [sourceSystem, setSourceSystem] = React.useState('');

  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [parsed, setParsed] = React.useState<ParsedSpreadsheetResult | null>(
    null
  );
  const [mapping, setMapping] = React.useState<Record<string, string>>({});
  const [excludedColumns, setExcludedColumns] = React.useState<string[]>([]);
  const [validationResult, setValidationResult] =
    React.useState<BatchedValidationResult | null>(null);
  const [executionResult, setExecutionResult] =
    React.useState<BatchedExecutionResult | null>(null);
  const [batchProgress, setBatchProgress] = React.useState<{
    phase: 'validate' | 'execute';
    current: number;
    total: number;
  } | null>(null);
  const [proceedWithValidRows, setProceedWithValidRows] = React.useState(true);
  const [reason, setReason] = React.useState('');
  const [idemKey, setIdemKey] = React.useState(() => createIdempotencyKey());
  const [formError, setFormError] = React.useState<string | null>(null);

  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const resetWorkflow = React.useCallback(() => {
    setSelectedFile(null);
    setParsed(null);
    setMapping({});
    setExcludedColumns([]);
    setValidationResult(null);
    setExecutionResult(null);
    setBatchProgress(null);
    setFormError(null);
    setIdemKey(createIdempotencyKey());
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  const handleSelectType = (nextType: TenantImportTypeKey) => {
    setSelectedType(nextType);
    resetWorkflow();
  };

  const handleParseFile = async (
    file: File,
    nextDateFormat: ImportDateFormat,
    sheetName?: string
  ) => {
    setFormError(null);
    setValidationResult(null);
    setExecutionResult(null);
    setBatchProgress(null);
    setIdemKey(createIdempotencyKey());
    const result = await parseSpreadsheetFile({
      file,
      dateFormat: nextDateFormat,
      sheetName,
    });
    setSelectedFile(file);
    setParsed(result);
    if (!result.fileError) {
      const autoMapped = autoMapHeaders(
        result.headers,
        activeDef.fields,
        isSystemErrorHeader
      );
      setMapping(autoMapped);
      setExcludedColumns(result.headers.filter((h) => isSystemErrorHeader(h)));
    }
  };

  const validateMutation = useMutation<
    BatchedValidationResult,
    ApiClientError,
    void
  >({
    mutationFn: async () => {
      if (!parsed || parsed.fileError) {
        throw new ApiClientError({
          status: 400,
          code: 'INVALID_FILE',
          message: 'Upload a valid CSV or XLSX file before validating.',
        });
      }

      const chunks = chunkImportRows(parsed.rows, IMPORT_BATCH_SIZE);
      const responses: ValidateImportResponse[] = [];
      const trimmedSourceSystem = sourceSystem.trim() || null;

      for (let i = 0; i < chunks.length; i += 1) {
        setBatchProgress({
          phase: 'validate',
          current: i + 1,
          total: chunks.length,
        });
        const batchRows = chunks[i]!;
        const batchFileName =
          chunks.length > 1
            ? `${parsed.fileName} [batch ${i + 1}/${chunks.length}]`
            : parsed.fileName;

        const payload = {
          fileName: batchFileName,
          columnMapping: {
            headers: parsed.headers,
            mapping,
            excludedColumns,
          },
          options: {
            dateFormat,
            defaultCountryCode: activeDef.supportsDefaultCountryCode
              ? defaultCountryCode.trim() || null
              : null,
            defaultBranchName: activeDef.supportsDefaultBranch
              ? defaultBranchName.trim() || null
              : null,
            sourceSystem: trimmedSourceSystem,
          },
          rows: batchRows,
        };

        if (activeDef.endpointGroup === 'gym') {
          const batchRes = unwrapApiResponse(
            await apiClient.POST(
              '/v1/platform/tenants/{tenantId}/data/gym/imports/validate',
              {
                params: { path: { tenantId } },
                body: {
                  ...payload,
                  importType: activeDef.key as
                    | 'gym_plans'
                    | 'gym_memberships'
                    | 'gym_customer_membership_register',
                },
              }
            )
          );
          responses.push(batchRes);
        } else {
          const batchRes = unwrapApiResponse(
            await apiClient.POST(
              '/v1/platform/tenants/{tenantId}/data/imports/validate',
              {
                params: { path: { tenantId } },
                body: {
                  ...payload,
                  importType: activeDef.key as
                    | 'branches'
                    | 'customers'
                    | 'historical_payments'
                    | 'opening_balances',
                },
              }
            )
          );
          responses.push(batchRes);
        }
      }

      return mergeValidationBatches(responses);
    },
    onSuccess: (data) => {
      setBatchProgress(null);
      setValidationResult(data);
      setExecutionResult(null);
      setFormError(null);
      setIdemKey(createIdempotencyKey());
    },
    onError: (err) => {
      setBatchProgress(null);
      setFormError(err.message);
    },
  });

  const executeMutation = useMutation<
    BatchedExecutionResult,
    ApiClientError,
    void
  >({
    mutationFn: async () => {
      if (!validationResult) {
        throw new ApiClientError({
          status: 400,
          code: 'NOT_VALIDATED',
          message: 'Validate the uploaded file before saving.',
        });
      }
      const trimmedReason = reason.trim();
      if (trimmedReason.length < 5) {
        throw new ApiClientError({
          status: 400,
          code: 'REASON_REQUIRED',
          message:
            'Enter an offline request reference or audit reason (at least 5 characters).',
        });
      }

      const batchJobIds = validationResult.batchJobIds;
      const responses: ExecuteImportResponse[] = [];

      for (let i = 0; i < batchJobIds.length; i += 1) {
        setBatchProgress({
          phase: 'execute',
          current: i + 1,
          total: batchJobIds.length,
        });
        const jobId = batchJobIds[i]!;
        const batchIdemKey = buildBatchIdempotencyKey(idemKey, i);
        const batchReason =
          batchJobIds.length > 1
            ? `${trimmedReason} (batch ${i + 1}/${batchJobIds.length})`
            : trimmedReason;

        if (activeDef.endpointGroup === 'gym') {
          const batchRes = unwrapApiResponse(
            await apiClient.POST(
              '/v1/platform/tenants/{tenantId}/data/gym/imports/{jobId}/execute',
              {
                params: {
                  path: { tenantId, jobId },
                  header: { 'Idempotency-Key': batchIdemKey },
                },
                body: {
                  proceedWithValidRows,
                  reason: batchReason,
                },
              }
            )
          );
          responses.push(batchRes);
        } else {
          const batchRes = unwrapApiResponse(
            await apiClient.POST(
              '/v1/platform/tenants/{tenantId}/data/imports/{jobId}/execute',
              {
                params: {
                  path: { tenantId, jobId },
                  header: { 'Idempotency-Key': batchIdemKey },
                },
                body: {
                  proceedWithValidRows,
                  reason: batchReason,
                },
              }
            )
          );
          responses.push(batchRes);
        }
      }

      return mergeExecutionBatches(responses);
    },
    onSuccess: async (data) => {
      setBatchProgress(null);
      setExecutionResult(data);
      setFormError(null);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: platformQueryKeys.tenantDataImports(tenantId),
        }),
        queryClient.invalidateQueries({
          queryKey: platformQueryKeys.tenantDataActivity(tenantId),
        }),
        queryClient.invalidateQueries({
          queryKey: platformQueryKeys.tenantDataBranches(tenantId),
        }),
        queryClient.invalidateQueries({
          queryKey: platformQueryKeys.audit(),
        }),
      ]);
    },
    onError: (err) => {
      setBatchProgress(null);
      if (handleSensitiveError(err, () => executeMutation.mutate())) {
        return;
      }
      setFormError(err.message);
    },
  });

  const handleDownloadTemplateCsv = () => {
    const headers = activeDef.fields.map((f) => f.key);
    const csv = buildCsvDocument(headers, activeDef.sampleRows);
    downloadTextFile(
      `${activeDef.key}-template.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  const handleDownloadTemplateXlsx = async () => {
    const headers = activeDef.fields.map((f) => f.key);
    await downloadXlsxTemplate(
      `${activeDef.key}-template.xlsx`,
      headers,
      activeDef.sampleRows
    );
  };

  const handleDownloadFailedRows = () => {
    const headers = executionResult?.headers ?? validationResult?.headers ?? [];
    const failedRows = executionResult
      ? executionResult.rows
          .filter((r) => r.outcome === 'failed')
          .map((r) => ({
            sourceLineNumber: r.sourceLineNumber,
            originalValues: r.originalValues,
            errors: r.errors,
          }))
      : (validationResult?.rows ?? [])
          .filter((r) => r.status === 'failed')
          .map((r) => ({
            sourceLineNumber: r.sourceLineNumber,
            originalValues: r.originalValues,
            errors: r.errors,
          }));
    if (failedRows.length === 0) {
      return;
    }
    const csv = buildReimportableErrorCsv({ headers, failedRows });
    downloadTextFile(
      `${activeDef.key}-failed-rows.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  const mappedTargetFields = new Set(Object.values(mapping).filter(Boolean));
  const missingRequiredFields = activeDef.fields.filter(
    (field) => field.required && !mappedTargetFields.has(field.key)
  );

  const plannedBatchCount = parsed
    ? Math.max(1, Math.ceil(parsed.rows.length / IMPORT_BATCH_SIZE))
    : 0;
  const failedPreviewRows =
    validationResult?.rows.filter((r) => r.status === 'failed') ?? [];
  const failedResultRows =
    executionResult?.rows.filter((r) => r.outcome === 'failed') ?? [];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>1. Select Dataset &amp; Download Template</CardTitle>
          <CardDescription>
            Choose the dataset to import into{' '}
            <span className="font-semibold text-[var(--ink-primary)]">
              {tenantName}
            </span>
            . Templates include sample values and exact column headers.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {availableDefinitions.map((def) => {
              const isSelected = def.key === activeDef.key;
              return (
                <button
                  key={def.key}
                  type="button"
                  onClick={() => handleSelectType(def.key)}
                  className={
                    isSelected
                      ? 'rounded-2xl border-2 border-slate-900 bg-slate-50 p-4 text-left transition'
                      : 'rounded-2xl border border-[var(--border-hairline)] bg-white p-4 text-left transition hover:border-slate-300 hover:bg-slate-50/60'
                  }
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[var(--ink-primary)]">
                      {def.title}
                    </span>
                    <Badge tone={isSelected ? 'info' : 'neutral'}>
                      {def.category}
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-muted)]">
                    {def.description}
                  </p>
                </button>
              );
            })}
          </div>

          {activeDef.financialNotice ? (
            <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-950">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <p className="leading-relaxed">{activeDef.financialNotice}</p>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleDownloadTemplateCsv}
            >
              <Download className="h-3.5 w-3.5" />
              Download CSV Template
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleDownloadTemplateXlsx()}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Download XLSX Template
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>2. Upload File &amp; Parsing Options</CardTitle>
          <CardDescription>
            Supports CSV and XLSX files (max 10 MB, up to 10,000 records; files
            over {IMPORT_BATCH_SIZE} rows are automatically split into atomic{' '}
            {IMPORT_BATCH_SIZE}-record batches while preserving exact source
            line diagnostics).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="import-date-format">Source Date Format</Label>
              <Select
                id="import-date-format"
                value={dateFormat}
                onChange={(e) => {
                  const next = e.target.value as ImportDateFormat;
                  setDateFormat(next);
                  if (selectedFile) {
                    void handleParseFile(
                      selectedFile,
                      next,
                      parsed?.selectedSheet ?? undefined
                    );
                  }
                }}
              >
                <option value="YYYY-MM-DD">YYYY-MM-DD (ISO)</option>
                <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                <option value="MM/DD/YYYY">MM/DD/YYYY</option>
              </Select>
            </div>

            {activeDef.supportsDefaultBranch ? (
              <div className="space-y-1.5">
                <Label htmlFor="import-default-branch">
                  Default Branch (optional)
                </Label>
                <Select
                  id="import-default-branch"
                  value={defaultBranchName}
                  onChange={(e) => setDefaultBranchName(e.target.value)}
                >
                  <option value="">Use branch column in file</option>
                  {branches
                    .filter((b) => b.status === 'active')
                    .map((branch) => (
                      <option key={branch.branchId} value={branch.name}>
                        {branch.name} ({branch.currency})
                      </option>
                    ))}
                </Select>
              </div>
            ) : null}

            {activeDef.supportsDefaultCountryCode ? (
              <div className="space-y-1.5">
                <Label htmlFor="import-country-code">
                  Default Phone Country Code
                </Label>
                <Input
                  id="import-country-code"
                  value={defaultCountryCode}
                  onChange={(e) => setDefaultCountryCode(e.target.value)}
                  placeholder="+971"
                />
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="import-source-system">
                Source System (optional)
              </Label>
              <Input
                id="import-source-system"
                value={sourceSystem}
                onChange={(e) => setSourceSystem(e.target.value)}
                placeholder="e.g. fit-n-fast-legacy"
                maxLength={80}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-4">
            <input
              ref={fileInputRef}
              id="platform-import-file-input"
              aria-label="Upload CSV or Excel import file"
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  void handleParseFile(file, dateFormat);
                }
              }}
              className="block w-full max-w-md text-xs text-slate-700 file:mr-3 file:rounded-xl file:border-0 file:bg-slate-900 file:px-3.5 file:py-2 file:text-xs file:font-semibold file:text-white hover:file:bg-slate-800"
            />
            {parsed && !parsed.fileError ? (
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                <Badge tone="success">
                  {parsed.rows.length} record
                  {parsed.rows.length === 1 ? '' : 's'}
                </Badge>
                {plannedBatchCount > 1 ? (
                  <Badge tone="info">
                    {plannedBatchCount} automatic batches (max{' '}
                    {IMPORT_BATCH_SIZE}/batch)
                  </Badge>
                ) : null}
                <Badge tone="neutral">{parsed.format.toUpperCase()}</Badge>
                {parsed.sheetNames.length > 1 ? (
                  <Select
                    aria-label="Select worksheet"
                    value={parsed.selectedSheet ?? ''}
                    onChange={(e) => {
                      if (selectedFile) {
                        void handleParseFile(
                          selectedFile,
                          dateFormat,
                          e.target.value
                        );
                      }
                    }}
                  >
                    {parsed.sheetNames.map((name) => (
                      <option key={name} value={name}>
                        Sheet: {name}
                      </option>
                    ))}
                  </Select>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={resetWorkflow}
                >
                  Clear
                </Button>
              </div>
            ) : null}
          </div>

          {parsed?.fileError ? (
            <ErrorAlert title="File error" message={parsed.fileError} />
          ) : null}
        </CardContent>
      </Card>

      {parsed && !parsed.fileError ? (
        <Card>
          <CardHeader>
            <CardTitle>3. Column Mapping &amp; Validation</CardTitle>
            <CardDescription>
              Verify each uploaded column maps to the right target field.
              Validation runs without writing records to the tenant database.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="overflow-x-auto rounded-2xl border border-[var(--border-hairline)]">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-3.5 py-2.5">Source Column</th>
                    <th className="px-3.5 py-2.5">Sample Value</th>
                    <th className="px-3.5 py-2.5">Target Field</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] bg-white">
                  {parsed.headers.map((header) => {
                    const isExcluded = excludedColumns.includes(header);
                    const sample = parsed.rows[0]?.values[header] ?? '';
                    return (
                      <tr key={header}>
                        <td className="px-3.5 py-2.5 font-mono text-slate-900">
                          {header}
                          {isSystemErrorHeader(header) ? (
                            <span className="ml-2 text-[10px] font-sans text-slate-500">
                              (diagnostic)
                            </span>
                          ) : null}
                        </td>
                        <td className="max-w-xs truncate px-3.5 py-2.5 text-slate-600">
                          {sample || '—'}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <Select
                            aria-label={`Map column ${header}`}
                            value={
                              isExcluded
                                ? '__exclude__'
                                : (mapping[header] ?? '')
                            }
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === '__exclude__' || val === '') {
                                setMapping((prev) => {
                                  const next = { ...prev };
                                  delete next[header];
                                  return next;
                                });
                                setExcludedColumns((prev) =>
                                  val === '__exclude__'
                                    ? [...new Set([...prev, header])]
                                    : prev.filter((h) => h !== header)
                                );
                              } else {
                                setExcludedColumns((prev) =>
                                  prev.filter((h) => h !== header)
                                );
                                setMapping((prev) => ({
                                  ...prev,
                                  [header]: val,
                                }));
                              }
                            }}
                          >
                            <option value="__exclude__">Ignore column</option>
                            {activeDef.fields.map((field) => (
                              <option key={field.key} value={field.key}>
                                {field.label}
                                {field.required ? ' *' : ''}
                              </option>
                            ))}
                          </Select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {missingRequiredFields.length > 0 ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Unmapped required fields:{' '}
                  <strong>
                    {missingRequiredFields.map((f) => f.label).join(', ')}
                  </strong>
                </span>
              </div>
            ) : null}

            <div className="flex items-center gap-3">
              <Button
                type="button"
                onClick={() => validateMutation.mutate()}
                disabled={validateMutation.isPending}
              >
                <Upload className="h-4 w-4" />
                {validateMutation.isPending
                  ? batchProgress?.phase === 'validate' &&
                    batchProgress.total > 1
                    ? `Validating batch ${batchProgress.current} of ${batchProgress.total}...`
                    : 'Validating...'
                  : plannedBatchCount > 1
                    ? `Validate Upload (${plannedBatchCount} Batches)`
                    : 'Validate Upload'}
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {formError ? (
        <ErrorAlert title="Import error" message={formError} />
      ) : null}

      {validationResult ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>4. Validation Preview &amp; Save</CardTitle>
                <CardDescription>
                  {validationResult.batchCount > 1 ? (
                    <>
                      {validationResult.batchCount} validated batch jobs ·{' '}
                      <span className="font-mono">
                        {validationResult.batchJobIds[0]}
                      </span>{' '}
                      …{' '}
                      <span className="font-mono">
                        {
                          validationResult.batchJobIds[
                            validationResult.batchJobIds.length - 1
                          ]
                        }
                      </span>
                    </>
                  ) : (
                    <>
                      Job{' '}
                      <span className="font-mono">
                        {validationResult.batchJobIds[0]}
                      </span>{' '}
                      · SHA-256{' '}
                      <span className="font-mono">
                        {(validationResult.fileFingerprints[0] ?? '').slice(
                          0,
                          12
                        )}
                      </span>
                    </>
                  )}
                </CardDescription>
              </div>
              {failedPreviewRows.length > 0 ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleDownloadFailedRows}
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Failed Rows CSV
                </Button>
              ) : null}
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-2xl border border-[var(--border-hairline)] bg-slate-50/70 p-3.5">
                <p className="text-[11px] font-medium text-[var(--ink-muted)]">
                  Total Records
                </p>
                <p className="mt-1 text-xl font-semibold text-[var(--ink-primary)]">
                  {validationResult.summary.totalRecords}
                </p>
              </div>
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5">
                <p className="text-[11px] font-medium text-emerald-800">
                  Ready to Import
                </p>
                <p className="mt-1 text-xl font-semibold text-emerald-950">
                  {validationResult.summary.readyCount}
                </p>
              </div>
              <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-3.5">
                <p className="text-[11px] font-medium text-sky-800">
                  Already Imported
                </p>
                <p className="mt-1 text-xl font-semibold text-sky-950">
                  {validationResult.summary.alreadyImportedCount}
                </p>
              </div>
              <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-3.5">
                <p className="text-[11px] font-medium text-rose-800">
                  Failed Validation
                </p>
                <p className="mt-1 text-xl font-semibold text-rose-950">
                  {validationResult.summary.failedCount}
                </p>
              </div>
            </div>

            {validationResult.financialControlTotals.length > 0 ? (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Financial Control Totals (Ready Rows)
                </h4>
                <div className="grid gap-3 md:grid-cols-2">
                  {validationResult.financialControlTotals.map((total) => (
                    <div
                      key={total.currency}
                      className="rounded-2xl border border-slate-200 bg-white p-3.5 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">
                          {total.currency}
                        </span>
                        <Badge tone="neutral">{total.rowCount} rows</Badge>
                      </div>
                      <dl className="mt-2 space-y-1 text-slate-600">
                        <div className="flex justify-between">
                          <dt>Total Gross Amount</dt>
                          <dd className="font-mono font-semibold text-slate-900">
                            {formatMinorCurrency(
                              total.totalAmountMinor,
                              total.currency
                            )}
                          </dd>
                        </div>
                        {total.receivableMinor > 0 ? (
                          <div className="flex justify-between">
                            <dt>Opening Receivables (Customer Owes)</dt>
                            <dd className="font-mono text-amber-800">
                              {formatMinorCurrency(
                                total.receivableMinor,
                                total.currency
                              )}
                            </dd>
                          </div>
                        ) : null}
                        {total.customerCreditMinor > 0 ? (
                          <div className="flex justify-between">
                            <dt>Opening Customer Credits (Prepaid)</dt>
                            <dd className="font-mono text-emerald-800">
                              {formatMinorCurrency(
                                total.customerCreditMinor,
                                total.currency
                              )}
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {validationResult.columnErrors.length > 0 ? (
              <ErrorAlert
                title="Column mapping errors"
                message={validationResult.columnErrors
                  .map((e) => `${e.field}: ${e.message}`)
                  .join(' | ')}
              />
            ) : null}

            {failedPreviewRows.length > 0 ? (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-rose-700">
                  Validation Errors ({failedPreviewRows.length})
                </h4>
                <div className="max-h-72 overflow-y-auto rounded-2xl border border-rose-200">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-rose-50 text-[11px] font-semibold uppercase text-rose-900">
                      <tr>
                        <th className="px-3 py-2">Line</th>
                        <th className="px-3 py-2">Field</th>
                        <th className="px-3 py-2">Actionable Error</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-rose-100 bg-white">
                      {failedPreviewRows.map((row) => (
                        <tr key={row.sourceLineNumber}>
                          <td className="px-3 py-2 font-mono text-slate-700">
                            {row.sourceLineNumber}
                          </td>
                          <td className="px-3 py-2 font-mono text-rose-800">
                            {row.errors.map((e) => e.field).join(', ')}
                          </td>
                          <td className="px-3 py-2 text-slate-700">
                            {row.errors.map((e) => e.message).join(' | ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {!executionResult && validationResult.columnErrors.length === 0 ? (
              <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="space-y-1.5">
                  <Label htmlFor="platform-import-reason">
                    Offline Request Reference / Reason *
                  </Label>
                  <Textarea
                    id="platform-import-reason"
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. Onboarding ticket ONB-2026-042 — verified legacy customer & opening balance migration"
                  />
                  <p className="text-[11px] text-[var(--ink-muted)]">
                    Recorded permanently in both the Platform Audit Log and this
                    tenant&apos;s append-only Data Movement Activity History.
                  </p>
                </div>

                {failedPreviewRows.length > 0 ? (
                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={proceedWithValidRows}
                      onChange={(e) =>
                        setProceedWithValidRows(e.target.checked)
                      }
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    Proceed with valid rows only (failed rows will remain
                    uncommitted and downloadable for correction-only retry)
                  </label>
                ) : null}

                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    onClick={() => executeMutation.mutate()}
                    disabled={
                      executeMutation.isPending ||
                      reason.trim().length < 5 ||
                      (failedPreviewRows.length > 0 && !proceedWithValidRows)
                    }
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {executeMutation.isPending
                      ? batchProgress?.phase === 'execute' &&
                        batchProgress.total > 1
                        ? `Saving batch ${batchProgress.current} of ${batchProgress.total}...`
                        : 'Saving Records...'
                      : validationResult.batchCount > 1
                        ? `Save to ${tenantName} (${validationResult.batchCount} Batches)`
                        : `Save to ${tenantName}`}
                  </Button>
                </div>
              </div>
            ) : null}

            {executionResult ? (
              <div className="space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-5 w-5 text-emerald-700" />
                    <span className="text-sm font-semibold text-emerald-950">
                      Import Complete ({executionResult.status}
                      {executionResult.batchCount > 1
                        ? ` · ${executionResult.batchCount} batches`
                        : ''}
                      )
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {failedResultRows.length > 0 ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={handleDownloadFailedRows}
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download Failed Rows CSV ({failedResultRows.length})
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={resetWorkflow}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Start Another Import
                    </Button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-4 text-xs">
                  <div className="rounded-xl bg-white p-3">
                    <span className="text-slate-500">Submitted</span>
                    <p className="mt-0.5 text-lg font-semibold text-slate-900">
                      {executionResult.summary.totalRecords}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white p-3">
                    <span className="text-emerald-700">Imported</span>
                    <p className="mt-0.5 text-lg font-semibold text-emerald-900">
                      {executionResult.summary.importedCount}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white p-3">
                    <span className="text-sky-700">Previously Imported</span>
                    <p className="mt-0.5 text-lg font-semibold text-sky-900">
                      {executionResult.summary.alreadyImportedCount}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white p-3">
                    <span className="text-rose-700">Failed</span>
                    <p className="mt-0.5 text-lg font-semibold text-rose-900">
                      {executionResult.summary.failedCount}
                    </p>
                  </div>
                </div>

                {failedResultRows.length > 0 ? (
                  <div className="max-h-64 overflow-y-auto rounded-xl border border-rose-200 bg-white">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-rose-50 text-[11px] font-semibold uppercase text-rose-900">
                        <tr>
                          <th className="px-3 py-2">Line</th>
                          <th className="px-3 py-2">Field</th>
                          <th className="px-3 py-2">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-rose-100">
                        {failedResultRows.map((row) => (
                          <tr key={row.sourceLineNumber}>
                            <td className="px-3 py-2 font-mono">
                              {row.sourceLineNumber}
                            </td>
                            <td className="px-3 py-2 font-mono text-rose-800">
                              {row.errors.map((e) => e.field).join(', ')}
                            </td>
                            <td className="px-3 py-2 text-slate-700">
                              {row.errors.map((e) => e.message).join(' | ')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
