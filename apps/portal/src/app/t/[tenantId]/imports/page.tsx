'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  History,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  ApiClientError,
  createIdempotencyKey,
  tenantQueryKeys,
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
  Input,
  Label,
  Select,
  Skeleton,
  Textarea,
} from '@saas/ui';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import {
  TENANT_IMPORT_DEFINITIONS,
  autoMapHeaders,
  getImportTypeLabel,
  type TenantImportTypeDefinition,
} from '@/lib/import-definitions';
import {
  buildCsvDocument,
  buildReimportableErrorCsv,
  downloadTextFile,
  downloadXlsxTemplate,
  isSystemErrorHeader,
  parseSpreadsheetFile,
  type ImportDateFormat,
  type ParsedSpreadsheetResult,
} from '@/lib/spreadsheet';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type ValidateImportResponse = components['schemas']['ValidateImportResponse'];
type ExecuteImportResponse = components['schemas']['ExecuteImportResponse'];
type ImportJobRecord = ValidateImportResponse['job'];
type GetImportJobResponse = components['schemas']['GetImportJobResponse'];

const EXCLUDE_SENTINEL = '__exclude__';

function jobStatusTone(
  status: ImportJobRecord['status']
): 'success' | 'warning' | 'brand' | 'neutral' {
  switch (status) {
    case 'completed':
      return 'success';
    case 'pending_owner_approval':
      return 'warning';
    case 'processing':
      return 'brand';
    default:
      return 'neutral';
  }
}

function jobStatusLabel(status: ImportJobRecord['status']): string {
  switch (status) {
    case 'validated':
      return 'Validated Preview';
    case 'processing':
      return 'Processing';
    case 'pending_owner_approval':
      return 'Awaiting Owner Approval';
    case 'completed':
      return 'Completed';
    default:
      return status;
  }
}

export default function TenantDataImportPage() {
  const { apiClient } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const queryClient = useQueryClient();
  const {
    enabledProducts,
    authorizedBranches,
    isOwner,
    scope,
    can,
    isResolved,
  } = useTenantPermissions();

  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const hasGym = enabledProducts.includes('gym');

  const availableDefinitions = React.useMemo(
    () =>
      TENANT_IMPORT_DEFINITIONS.filter((def) => {
        if (def.requiresGymProduct && !hasGym) {
          return false;
        }
        if (def.key === 'branches' && scope?.type !== 'tenant') {
          return false;
        }
        return def.requiredPermissions.every((perm) => can(perm));
      }),
    [can, hasGym, scope]
  );

  const [activeTab, setActiveTab] = React.useState<'wizard' | 'history'>(
    'wizard'
  );
  const [selectedType, setSelectedType] =
    React.useState<TenantImportTypeDefinition | null>(null);
  const [rawFile, setRawFile] = React.useState<File | null>(null);
  const [parsedFile, setParsedFile] =
    React.useState<ParsedSpreadsheetResult | null>(null);
  const [dateFormat, setDateFormat] =
    React.useState<ImportDateFormat>('YYYY-MM-DD');
  const [defaultCountryCode, setDefaultCountryCode] = React.useState('+971');
  const [defaultBranchName, setDefaultBranchName] = React.useState('');
  const [columnMapping, setColumnMapping] = React.useState<
    Record<string, string>
  >({});
  const [excludedColumns, setExcludedColumns] = React.useState<string[]>([]);
  const [validationResult, setValidationResult] =
    React.useState<ValidateImportResponse | null>(null);
  const [executionResult, setExecutionResult] =
    React.useState<ExecuteImportResponse | null>(null);
  const [proceedWithValidRows, setProceedWithValidRows] = React.useState(true);
  const [approvalConfirmed, setApprovalConfirmed] = React.useState(false);
  const [approvalReason, setApprovalReason] = React.useState('');
  const [wizardError, setWizardError] = React.useState<string | null>(null);
  const [selectedHistoryJobId, setSelectedHistoryJobId] = React.useState<
    string | null
  >(null);

  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (authorizedBranches.length === 1 && !defaultBranchName) {
      setDefaultBranchName(authorizedBranches[0]?.name ?? '');
    }
  }, [authorizedBranches, defaultBranchName]);

  const historyQuery = useQuery({
    queryKey: keys.imports({ limit: 30 }),
    enabled: isResolved && activeTab === 'history',
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/imports', {
          params: {
            path: { tenantId },
            query: { limit: 30 },
          },
        })
      ),
  });

  const historyDetailQuery = useQuery<GetImportJobResponse>({
    queryKey: keys.importJob(selectedHistoryJobId ?? 'none'),
    enabled: Boolean(selectedHistoryJobId),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/imports/{jobId}', {
          params: {
            path: { tenantId, jobId: selectedHistoryJobId! },
          },
        })
      ),
  });

  const resetWizardFile = () => {
    setRawFile(null);
    setParsedFile(null);
    setColumnMapping({});
    setExcludedColumns([]);
    setValidationResult(null);
    setExecutionResult(null);
    setWizardError(null);
    setApprovalConfirmed(false);
    setApprovalReason('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const applyParsedFile = (
    parsed: ParsedSpreadsheetResult,
    definition: TenantImportTypeDefinition
  ) => {
    setParsedFile(parsed);
    setValidationResult(null);
    setExecutionResult(null);
    setWizardError(null);
    if (!parsed.fileError && parsed.headers.length > 0) {
      setColumnMapping(
        autoMapHeaders(parsed.headers, definition.fields, isSystemErrorHeader)
      );
      setExcludedColumns([]);
    }
  };

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    if (!file || !selectedType) {
      return;
    }
    setRawFile(file);
    const parsed = await parseSpreadsheetFile({ file, dateFormat });
    applyParsedFile(parsed, selectedType);
  };

  const handleSheetChange = async (sheetName: string) => {
    if (!rawFile || !selectedType) {
      return;
    }
    const parsed = await parseSpreadsheetFile({
      file: rawFile,
      dateFormat,
      sheetName,
    });
    applyParsedFile(parsed, selectedType);
  };

  const handleDateFormatChange = async (nextFormat: ImportDateFormat) => {
    setDateFormat(nextFormat);
    setValidationResult(null);
    setExecutionResult(null);
    if (rawFile && selectedType && parsedFile?.format === 'xlsx') {
      const parsed = await parseSpreadsheetFile({
        file: rawFile,
        dateFormat: nextFormat,
        sheetName: parsedFile.selectedSheet ?? undefined,
      });
      applyParsedFile(parsed, selectedType);
    }
  };

  const handleColumnSelection = (header: string, value: string) => {
    setValidationResult(null);
    setExecutionResult(null);
    if (value === EXCLUDE_SENTINEL) {
      setColumnMapping((prev) => {
        const next = { ...prev };
        delete next[header];
        return next;
      });
      setExcludedColumns((prev) =>
        prev.includes(header) ? prev : [...prev, header]
      );
      return;
    }
    setExcludedColumns((prev) => prev.filter((item) => item !== header));
    if (!value) {
      setColumnMapping((prev) => {
        const next = { ...prev };
        delete next[header];
        return next;
      });
      return;
    }
    setColumnMapping((prev) => ({ ...prev, [header]: value }));
  };

  const unmappedHeaders = React.useMemo(() => {
    if (!parsedFile || parsedFile.fileError) {
      return [];
    }
    return parsedFile.headers.filter(
      (header) =>
        !isSystemErrorHeader(header) &&
        !columnMapping[header] &&
        !excludedColumns.includes(header)
    );
  }, [parsedFile, columnMapping, excludedColumns]);

  const validateMutation = useMutation({
    mutationFn: async () => {
      if (!selectedType || !parsedFile || parsedFile.fileError) {
        throw new Error('Select an import type and upload a valid file first.');
      }
      const payload = {
        fileName: parsedFile.fileName,
        columnMapping: {
          headers: parsedFile.headers,
          mapping: columnMapping,
          excludedColumns,
        },
        options: {
          dateFormat,
          defaultCountryCode: selectedType.supportsDefaultCountryCode
            ? defaultCountryCode.trim() || null
            : null,
          defaultBranchName: selectedType.supportsDefaultBranch
            ? defaultBranchName.trim() || null
            : null,
        },
        rows: parsedFile.rows,
      };

      if (selectedType.endpointGroup === 'gym') {
        const res = await apiClient.POST(
          '/v1/tenants/{tenantId}/gym/imports/validate',
          {
            params: { path: { tenantId } },
            body: {
              ...payload,
              importType: selectedType.key as
                | 'gym_plans'
                | 'gym_memberships'
                | 'gym_customer_membership_register',
            },
          }
        );
        return unwrapApiResponse(res);
      }

      const res = await apiClient.POST(
        '/v1/tenants/{tenantId}/imports/validate',
        {
          params: { path: { tenantId } },
          body: {
            ...payload,
            importType: selectedType.key as
              | 'branches'
              | 'customers'
              | 'historical_payments'
              | 'opening_balances',
          },
        }
      );
      return unwrapApiResponse(res);
    },
    onSuccess: (data) => {
      setValidationResult(data);
      setExecutionResult(null);
      setWizardError(null);
    },
    onError: (err) => {
      setWizardError(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unable to validate import rows.'
      );
    },
  });

  const executeMutation = useMutation({
    mutationFn: async () => {
      if (!selectedType || !validationResult) {
        throw new Error('Validate your file before executing the import.');
      }
      const jobId = validationResult.job.jobId;
      const idemKey = createIdempotencyKey();

      if (selectedType.endpointGroup === 'gym') {
        const res = await apiClient.POST(
          '/v1/tenants/{tenantId}/gym/imports/{jobId}/execute',
          {
            params: {
              path: { tenantId, jobId },
              header: { 'Idempotency-Key': idemKey },
            },
            body: { proceedWithValidRows },
          }
        );
        return unwrapApiResponse(res);
      }

      const res = await apiClient.POST(
        '/v1/tenants/{tenantId}/imports/{jobId}/execute',
        {
          params: {
            path: { tenantId, jobId },
            header: { 'Idempotency-Key': idemKey },
          },
          body: { proceedWithValidRows },
        }
      );
      return unwrapApiResponse(res);
    },
    onSuccess: (data) => {
      setExecutionResult(data);
      setWizardError(null);
      void queryClient.invalidateQueries({ queryKey: keys.imports() });
      void queryClient.invalidateQueries({ queryKey: keys.branches() });
      void queryClient.invalidateQueries({ queryKey: keys.customers() });
      void queryClient.invalidateQueries({ queryKey: keys.gymPlans() });
      void queryClient.invalidateQueries({ queryKey: keys.gymMemberships() });
      void queryClient.invalidateQueries({
        queryKey: keys.historicalReceipts(),
      });
    },
    onError: (err) => {
      setWizardError(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unable to execute import.'
      );
    },
  });

  const approveMutation = useMutation({
    mutationFn: async (targetJobId: string) => {
      if (!approvalConfirmed) {
        throw new Error(
          'Explicitly confirm opening balance verification before approving.'
        );
      }
      if (approvalReason.trim().length < 5) {
        throw new Error(
          'Provide an audit verification reason (at least 5 characters).'
        );
      }
      const res = await apiClient.POST(
        '/v1/tenants/{tenantId}/imports/{jobId}/approve',
        {
          params: {
            path: { tenantId, jobId: targetJobId },
            header: { 'Idempotency-Key': createIdempotencyKey() },
          },
          body: {
            confirmApproval: true,
            approvalReason: approvalReason.trim(),
          },
        }
      );
      return unwrapApiResponse(res);
    },
    onSuccess: (data) => {
      setExecutionResult(data);
      setApprovalConfirmed(false);
      setApprovalReason('');
      setWizardError(null);
      void queryClient.invalidateQueries({ queryKey: keys.imports() });
      if (selectedHistoryJobId) {
        void queryClient.invalidateQueries({
          queryKey: keys.importJob(selectedHistoryJobId),
        });
      }
      void queryClient.invalidateQueries({ queryKey: keys.ledger() });
      void queryClient.invalidateQueries({ queryKey: keys.reconciliation() });
    },
    onError: (err) => {
      setWizardError(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unable to approve opening balances.'
      );
    },
  });

  const downloadTemplateCsv = (def: TenantImportTypeDefinition) => {
    const headers = def.fields.map((field) => field.key);
    const csv = buildCsvDocument(headers, def.sampleRows);
    downloadTextFile(
      `${def.key}-import-template.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  const downloadTemplateXlsx = async (def: TenantImportTypeDefinition) => {
    const headers = def.fields.map((field) => field.key);
    await downloadXlsxTemplate(
      `${def.key}-import-template.xlsx`,
      headers,
      def.sampleRows
    );
  };

  const downloadFailedRowsFromExecution = (
    headers: string[],
    fileName: string,
    rows: ExecuteImportResponse['rows']
  ) => {
    const failed = rows.filter((row) => row.outcome === 'failed');
    if (failed.length === 0) {
      return;
    }
    const csv = buildReimportableErrorCsv({
      headers,
      failedRows: failed,
    });
    const baseName = fileName.replace(/\.(csv|xlsx)$/i, '');
    downloadTextFile(
      `${baseName}-failed-rows.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  const downloadFailedRowsFromPreview = (
    headers: string[],
    fileName: string,
    rows: ValidateImportResponse['rows']
  ) => {
    const failed = rows.filter((row) => row.status === 'failed');
    if (failed.length === 0) {
      return;
    }
    const csv = buildReimportableErrorCsv({
      headers,
      failedRows: failed,
    });
    const baseName = fileName.replace(/\.(csv|xlsx)$/i, '');
    downloadTextFile(
      `${baseName}-validation-errors.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  if (!isResolved) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Data Import
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Import business records from CSV or Excel (.xlsx) with strict
            validation, column mapping, atomic row processing, and full audit
            accounting.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant={activeTab === 'wizard' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => {
              setActiveTab('wizard');
              setSelectedHistoryJobId(null);
            }}
          >
            <Upload className="h-4 w-4" />
            New Import
          </Button>
          <Button
            variant={activeTab === 'history' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setActiveTab('history')}
          >
            <History className="h-4 w-4" />
            Import History
          </Button>
        </div>
      </div>

      {wizardError ? (
        <ErrorAlert title="Import notice" message={wizardError} />
      ) : null}

      {activeTab === 'wizard' ? (
        availableDefinitions.length === 0 ? (
          <EmptyState
            icon={<ShieldAlert className="h-6 w-6" />}
            title="No import permissions assigned"
            description="Your current role does not include write permissions for any importable record types. Contact your organization owner for access."
          />
        ) : !selectedType ? (
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Step 1 · Select Record Type to Import</CardTitle>
                <CardDescription>
                  Every submitted row is either imported atomically, identified
                  as already imported on retry, or returned with exact source
                  line errors. Existing records are never silently overwritten.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {availableDefinitions.map((def) => (
                    <div
                      key={def.key}
                      className="flex flex-col justify-between rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-xs transition hover:border-slate-400"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone="neutral">{def.category}</Badge>
                          {def.key === 'opening_balances' ? (
                            <Badge tone="warning">Owner approval</Badge>
                          ) : null}
                        </div>
                        <h3 className="text-base font-semibold text-[var(--ink-primary)]">
                          {def.title}
                        </h3>
                        <p className="text-xs leading-relaxed text-[var(--ink-muted)]">
                          {def.description}
                        </p>
                      </div>

                      <div className="mt-4 space-y-2 border-t border-[var(--border-hairline)] pt-3">
                        <Button
                          className="w-full"
                          size="sm"
                          onClick={() => {
                            setSelectedType(def);
                            resetWizardFile();
                          }}
                        >
                          Select & continue
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => downloadTemplateCsv(def)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-secondary)] hover:underline"
                          >
                            <Download className="h-3 w-3" />
                            CSV template
                          </button>
                          <span className="text-[var(--ink-muted)]">·</span>
                          <button
                            type="button"
                            onClick={() => {
                              void downloadTemplateXlsx(def);
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-secondary)] hover:underline"
                          >
                            <FileSpreadsheet className="h-3 w-3" />
                            Excel template
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-3">
              <div className="flex items-center gap-3">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSelectedType(null);
                    resetWizardFile();
                  }}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Change type
                </Button>
                <div>
                  <p className="text-sm font-semibold text-[var(--ink-primary)]">
                    {selectedType.title}
                  </p>
                  <p className="text-xs text-[var(--ink-muted)]">
                    {selectedType.description}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => downloadTemplateCsv(selectedType)}
                >
                  <Download className="h-3.5 w-3.5" />
                  CSV template
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void downloadTemplateXlsx(selectedType);
                  }}
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Excel (.xlsx) template
                </Button>
              </div>
            </div>

            {selectedType.financialNotice ? (
              <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <p className="font-semibold">Financial Integrity Safeguard</p>
                  <p className="mt-0.5 leading-relaxed">
                    {selectedType.financialNotice}
                  </p>
                </div>
              </div>
            ) : null}

            <Card>
              <CardHeader>
                <CardTitle>
                  Step 2 · Upload File & Explicit Parsing Options
                </CardTitle>
                <CardDescription>
                  Upload a .csv or .xlsx file (up to 5 MB and 500 records per
                  batch). Re-uploading a downloaded failed-rows CSV
                  automatically ignores system error columns.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="import-date-format">Date Format</Label>
                    <Select
                      id="import-date-format"
                      value={dateFormat}
                      onChange={(event) => {
                        void handleDateFormatChange(
                          event.target.value as ImportDateFormat
                        );
                      }}
                    >
                      <option value="YYYY-MM-DD">
                        YYYY-MM-DD (2026-12-31)
                      </option>
                      <option value="DD/MM/YYYY">
                        DD/MM/YYYY (31/12/2026)
                      </option>
                      <option value="MM/DD/YYYY">
                        MM/DD/YYYY (12/31/2026)
                      </option>
                    </Select>
                  </div>

                  {selectedType.supportsDefaultCountryCode ? (
                    <div className="space-y-1.5">
                      <Label htmlFor="import-country-code">
                        Default Country Calling Code
                      </Label>
                      <Input
                        id="import-country-code"
                        value={defaultCountryCode}
                        onChange={(event) => {
                          setDefaultCountryCode(event.target.value);
                          setValidationResult(null);
                        }}
                        placeholder="+971 or +91"
                      />
                    </div>
                  ) : null}

                  {selectedType.supportsDefaultBranch ? (
                    <div className="space-y-1.5">
                      <Label htmlFor="import-default-branch">
                        Default Branch (Optional)
                      </Label>
                      <Select
                        id="import-default-branch"
                        value={defaultBranchName}
                        onChange={(event) => {
                          setDefaultBranchName(event.target.value);
                          setValidationResult(null);
                        }}
                      >
                        <option value="">
                          Use branchName column from file
                        </option>
                        {authorizedBranches.map((branch) => (
                          <option key={branch.branchId} value={branch.name}>
                            {branch.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  ) : null}
                </div>

                <div className="rounded-2xl border border-dashed border-slate-300 bg-[var(--surface-canvas)] p-6 text-center">
                  <input
                    ref={fileInputRef}
                    id="tenant-import-file"
                    type="file"
                    accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={(event) => {
                      void handleFileChange(event);
                    }}
                    className="sr-only"
                  />
                  <Upload className="mx-auto h-6 w-6 text-slate-500" />
                  <p className="mt-2 text-sm font-medium text-[var(--ink-primary)]">
                    {parsedFile
                      ? `${parsedFile.fileName} (${parsedFile.rows.length} record${parsedFile.rows.length === 1 ? '' : 's'})`
                      : 'Choose a CSV or Excel (.xlsx) file'}
                  </p>
                  <p className="mt-1 text-xs text-[var(--ink-muted)]">
                    Original line numbers are preserved across quoted multiline
                    cells.
                  </p>
                  <div className="mt-3 flex items-center justify-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {parsedFile ? 'Choose another file' : 'Select file'}
                    </Button>
                    {parsedFile ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={resetWizardFile}
                      >
                        Clear
                      </Button>
                    ) : null}
                  </div>
                </div>

                {parsedFile?.format === 'xlsx' &&
                parsedFile.sheetNames.length > 1 ? (
                  <div className="max-w-xs space-y-1.5">
                    <Label htmlFor="import-sheet">Excel Worksheet</Label>
                    <Select
                      id="import-sheet"
                      value={parsedFile.selectedSheet ?? ''}
                      onChange={(event) => {
                        void handleSheetChange(event.target.value);
                      }}
                    >
                      {parsedFile.sheetNames.map((sheet) => (
                        <option key={sheet} value={sheet}>
                          {sheet}
                        </option>
                      ))}
                    </Select>
                  </div>
                ) : null}

                {parsedFile?.fileError ? (
                  <ErrorAlert
                    title="File parsing error"
                    message={parsedFile.fileError}
                  />
                ) : null}
              </CardContent>
            </Card>

            {parsedFile && !parsedFile.fileError ? (
              <Card>
                <CardHeader>
                  <CardTitle>Step 3 · Review & Adjust Column Mapping</CardTitle>
                  <CardDescription>
                    Every column in your file must be mapped to a supported
                    field or explicitly excluded. System-generated error columns
                    from previous failed-row downloads are ignored
                    automatically.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[var(--surface-subtle)] text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                        <tr>
                          <th className="px-3 py-2 font-medium">File Column</th>
                          <th className="px-3 py-2 font-medium">
                            Sample Value
                          </th>
                          <th className="px-3 py-2 font-medium">
                            Target Field
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)] bg-white">
                        {parsedFile.headers.map((header) => {
                          const isSystem = isSystemErrorHeader(header);
                          const sampleVal =
                            parsedFile.rows[0]?.values[header] ?? '';
                          const currentVal = excludedColumns.includes(header)
                            ? EXCLUDE_SENTINEL
                            : (columnMapping[header] ?? '');

                          return (
                            <tr key={header}>
                              <td className="px-3 py-2 font-mono font-medium text-[var(--ink-primary)]">
                                {header}
                              </td>
                              <td className="max-w-[220px] truncate px-3 py-2 text-[var(--ink-muted)]">
                                {sampleVal || '—'}
                              </td>
                              <td className="px-3 py-2">
                                {isSystem ? (
                                  <Badge tone="neutral">
                                    Auto-ignored error metadata
                                  </Badge>
                                ) : (
                                  <Select
                                    aria-label={`Map column ${header}`}
                                    value={currentVal}
                                    onChange={(event) =>
                                      handleColumnSelection(
                                        header,
                                        event.target.value
                                      )
                                    }
                                    className="max-w-xs"
                                  >
                                    <option value="">
                                      — Select field (required) —
                                    </option>
                                    <option value={EXCLUDE_SENTINEL}>
                                      Explicitly exclude this column
                                    </option>
                                    {selectedType.fields.map((field) => (
                                      <option key={field.key} value={field.key}>
                                        {field.label}
                                        {field.required ? ' *' : ''} (
                                        {field.key})
                                      </option>
                                    ))}
                                  </Select>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {unmappedHeaders.length > 0 ? (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                      <span>
                        Unmapped column(s):{' '}
                        <span className="font-mono font-semibold">
                          {unmappedHeaders.join(', ')}
                        </span>
                        . Map each column or explicitly exclude it before
                        validation.
                      </span>
                    </div>
                  ) : null}

                  <div className="flex items-center justify-end">
                    <Button
                      onClick={() => validateMutation.mutate()}
                      disabled={
                        validateMutation.isPending || unmappedHeaders.length > 0
                      }
                    >
                      {validateMutation.isPending
                        ? 'Validating records…'
                        : `Validate ${parsedFile.rows.length} record${parsedFile.rows.length === 1 ? '' : 's'}`}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ) : null}

            {validationResult && !executionResult ? (
              <Card>
                <CardHeader>
                  <CardTitle>
                    Step 4 · Validation Preview & Confirmation
                  </CardTitle>
                  <CardDescription>
                    Review normalized values, warnings, and row-level errors
                    before committing records.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {validationResult.columnErrors.length > 0 ? (
                    <div className="space-y-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950">
                      <p className="font-semibold">
                        Column Mapping Errors — fix mapping before executing
                      </p>
                      {validationResult.columnErrors.map((err, idx) => (
                        <p key={`${err.field}-${idx}`}>
                          <span className="font-mono font-semibold">
                            [{err.code}]
                          </span>{' '}
                          {err.field}: {err.message}
                        </p>
                      ))}
                    </div>
                  ) : null}

                  <div className="grid gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3">
                      <p className="text-xs text-[var(--ink-muted)]">
                        Total Records
                      </p>
                      <p className="mt-1 text-xl font-semibold tabular-nums">
                        {validationResult.job.summary.totalRecords}
                      </p>
                    </div>
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                      <p className="text-xs text-emerald-800">
                        Ready to Import
                      </p>
                      <p className="mt-1 text-xl font-semibold tabular-nums text-emerald-900">
                        {validationResult.job.summary.readyCount}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <p className="text-xs text-slate-700">
                        Previously Imported
                      </p>
                      <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">
                        {validationResult.job.summary.alreadyImportedCount}
                      </p>
                    </div>
                    <div className="rounded-xl border border-rose-200 bg-rose-50 p-3">
                      <p className="text-xs text-rose-800">Failed Validation</p>
                      <p className="mt-1 text-xl font-semibold tabular-nums text-rose-900">
                        {validationResult.job.summary.failedCount}
                      </p>
                    </div>
                  </div>

                  {validationResult.job.summary.failedCount > 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950">
                      <span>
                        {validationResult.job.summary.failedCount} record(s)
                        failed validation and will not be imported.
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          downloadFailedRowsFromPreview(
                            validationResult.job.headers,
                            validationResult.job.fileName,
                            validationResult.rows
                          )
                        }
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download failed rows (CSV)
                      </Button>
                    </div>
                  ) : null}

                  <div className="max-h-96 overflow-auto rounded-xl border border-[var(--border-hairline)]">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-[var(--surface-subtle)] text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                        <tr>
                          <th className="px-3 py-2 font-medium">Line</th>
                          <th className="px-3 py-2 font-medium">Status</th>
                          <th className="px-3 py-2 font-medium">
                            Normalized Preview / Original Data
                          </th>
                          <th className="px-3 py-2 font-medium">
                            Errors & Warnings
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)] bg-white">
                        {validationResult.rows.map((row) => (
                          <tr key={row.sourceLineNumber}>
                            <td className="px-3 py-2 font-mono text-[var(--ink-muted)]">
                              Line {row.sourceLineNumber}
                            </td>
                            <td className="px-3 py-2">
                              {row.status === 'ready' ? (
                                <Badge tone="success">Ready</Badge>
                              ) : row.status === 'already_imported' ? (
                                <Badge tone="neutral">Already Imported</Badge>
                              ) : (
                                <Badge tone="danger">Failed</Badge>
                              )}
                            </td>
                            <td className="px-3 py-2 text-[var(--ink-secondary)]">
                              <div className="flex flex-wrap gap-1.5">
                                {Object.entries(
                                  row.normalized ?? row.originalValues
                                )
                                  .filter(
                                    ([k, v]) =>
                                      v !== null &&
                                      v !== '' &&
                                      !isSystemErrorHeader(k) &&
                                      !k.endsWith('Id')
                                  )
                                  .slice(0, 5)
                                  .map(([k, v]) => (
                                    <span
                                      key={k}
                                      className="rounded-md bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px]"
                                    >
                                      <span className="font-medium">{k}:</span>{' '}
                                      {typeof v === 'object'
                                        ? JSON.stringify(v)
                                        : String(v)}
                                    </span>
                                  ))}
                              </div>
                            </td>
                            <td className="px-3 py-2 space-y-1">
                              {row.errors.map((err, idx) => (
                                <p
                                  key={`${err.field}-${idx}`}
                                  className="text-rose-700"
                                >
                                  <span className="font-mono font-semibold">
                                    [{err.code}]
                                  </span>{' '}
                                  <span className="font-medium">
                                    {err.field}:
                                  </span>{' '}
                                  {err.message}
                                </p>
                              ))}
                              {row.warnings.map((warn, idx) => (
                                <p key={idx} className="text-amber-800">
                                  {warn}
                                </p>
                              ))}
                              {row.errors.length === 0 &&
                              row.warnings.length === 0 ? (
                                <span className="text-[var(--ink-muted)]">
                                  —
                                </span>
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {validationResult.job.summary.failedCount > 0 &&
                  validationResult.job.summary.readyCount > 0 ? (
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ink-secondary)]">
                      <input
                        type="checkbox"
                        checked={proceedWithValidRows}
                        onChange={(event) =>
                          setProceedWithValidRows(event.target.checked)
                        }
                        className="h-4 w-4 rounded border-slate-300"
                      />
                      Import the {validationResult.job.summary.readyCount} valid
                      record(s) and return the{' '}
                      {validationResult.job.summary.failedCount} failed
                      record(s) in the downloadable error report.
                    </label>
                  ) : null}

                  <div className="flex items-center justify-end gap-2">
                    <Button
                      variant="secondary"
                      onClick={() => setValidationResult(null)}
                    >
                      Edit mapping
                    </Button>
                    <Button
                      disabled={
                        executeMutation.isPending ||
                        validationResult.columnErrors.length > 0 ||
                        (validationResult.job.summary.readyCount === 0 &&
                          validationResult.job.summary.alreadyImportedCount ===
                            0) ||
                        (!proceedWithValidRows &&
                          validationResult.job.summary.failedCount > 0)
                      }
                      onClick={() => executeMutation.mutate()}
                    >
                      {executeMutation.isPending
                        ? 'Importing…'
                        : selectedType.key === 'opening_balances'
                          ? `Stage ${validationResult.job.summary.readyCount} record(s) for Owner approval`
                          : `Confirm & import ${validationResult.job.summary.readyCount} valid record(s)`}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ) : null}

            {executionResult ? (
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="flex items-center gap-2">
                        {executionResult.job.status ===
                        'pending_owner_approval' ? (
                          <Clock className="h-5 w-5 text-amber-600" />
                        ) : (
                          <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                        )}
                        Step 5 · Import Summary & Audit Record
                      </CardTitle>
                      <CardDescription>
                        Job ID:{' '}
                        <span className="font-mono">
                          {executionResult.job.jobId}
                        </span>{' '}
                        · Status: {jobStatusLabel(executionResult.job.status)}
                      </CardDescription>
                    </div>
                    <Badge tone={jobStatusTone(executionResult.job.status)}>
                      {jobStatusLabel(executionResult.job.status)}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3">
                      <p className="text-xs text-[var(--ink-muted)]">
                        Total Records
                      </p>
                      <p className="mt-1 text-xl font-semibold tabular-nums">
                        {executionResult.job.summary.totalRecords}
                      </p>
                    </div>
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                      <p className="text-xs text-emerald-800">
                        {executionResult.job.status === 'pending_owner_approval'
                          ? 'Staged for Approval'
                          : 'Successfully Imported'}
                      </p>
                      <p className="mt-1 text-xl font-semibold tabular-nums text-emerald-900">
                        {executionResult.job.status === 'pending_owner_approval'
                          ? executionResult.job.summary.readyCount
                          : executionResult.job.summary.importedCount}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <p className="text-xs text-slate-700">
                        Previously Imported (Retry)
                      </p>
                      <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">
                        {executionResult.job.summary.alreadyImportedCount}
                      </p>
                    </div>
                    <div className="rounded-xl border border-rose-200 bg-rose-50 p-3">
                      <p className="text-xs text-rose-800">Failed Records</p>
                      <p className="mt-1 text-xl font-semibold tabular-nums text-rose-900">
                        {executionResult.job.summary.failedCount}
                      </p>
                    </div>
                  </div>

                  {executionResult.job.status === 'pending_owner_approval' ? (
                    <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                      <p className="text-sm font-semibold text-amber-950">
                        Mandatory Tenant Owner Approval Required
                      </p>
                      <p className="text-xs leading-relaxed text-amber-900">
                        Verified opening balances post directly to the immutable
                        double-entry financial ledger without fabricating fake
                        invoices or payments. Review the staged records below
                        before approving.
                      </p>
                      {isOwner ? (
                        <div className="space-y-3 pt-1">
                          <div className="space-y-1.5">
                            <Label htmlFor="owner-approval-reason">
                              Verification & Audit Reason
                            </Label>
                            <Textarea
                              id="owner-approval-reason"
                              rows={2}
                              value={approvalReason}
                              onChange={(event) =>
                                setApprovalReason(event.target.value)
                              }
                              placeholder="e.g. Reconciled against closing trial balance dated 2026-12-01"
                            />
                          </div>
                          <label className="flex cursor-pointer items-start gap-2 text-xs font-medium text-amber-950">
                            <input
                              type="checkbox"
                              checked={approvalConfirmed}
                              onChange={(event) =>
                                setApprovalConfirmed(event.target.checked)
                              }
                              className="mt-0.5 h-4 w-4 rounded border-amber-400"
                            />
                            <span>
                              I confirm as Tenant Owner that these opening
                              balances are verified and authorize posting
                              balanced ledger entries.
                            </span>
                          </label>
                          <Button
                            disabled={approveMutation.isPending}
                            onClick={() =>
                              approveMutation.mutate(executionResult.job.jobId)
                            }
                          >
                            <ShieldCheck className="h-4 w-4" />
                            {approveMutation.isPending
                              ? 'Posting approved opening balances…'
                              : 'Approve & post opening balances'}
                          </Button>
                        </div>
                      ) : (
                        <p className="text-xs font-medium text-amber-950">
                          Only an active Tenant Owner can approve this batch.
                          The Owner can open this job under Import History to
                          review and approve.
                        </p>
                      )}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {executionResult.job.summary.failedCount > 0 ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            downloadFailedRowsFromExecution(
                              executionResult.job.headers,
                              executionResult.job.fileName,
                              executionResult.rows
                            )
                          }
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download failed records CSV (
                          {executionResult.job.summary.failedCount})
                        </Button>
                      ) : null}
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={resetWizardFile}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Upload corrected file / retry
                      </Button>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setActiveTab('history');
                        setSelectedHistoryJobId(executionResult.job.jobId);
                      }}
                    >
                      View in Import History
                    </Button>
                  </div>

                  <div className="max-h-80 overflow-auto rounded-xl border border-[var(--border-hairline)]">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-[var(--surface-subtle)] text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                        <tr>
                          <th className="px-3 py-2 font-medium">Line</th>
                          <th className="px-3 py-2 font-medium">Outcome</th>
                          <th className="px-3 py-2 font-medium">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)] bg-white">
                        {executionResult.rows.map((row) => (
                          <tr key={row.sourceLineNumber}>
                            <td className="px-3 py-2 font-mono text-[var(--ink-muted)]">
                              Line {row.sourceLineNumber}
                            </td>
                            <td className="px-3 py-2">
                              {row.outcome === 'imported' ? (
                                <Badge tone="success">Imported</Badge>
                              ) : row.outcome === 'already_imported' ? (
                                <Badge tone="neutral">
                                  Previously Imported
                                </Badge>
                              ) : (
                                <Badge tone="danger">Failed</Badge>
                              )}
                            </td>
                            <td className="px-3 py-2 space-y-1">
                              {row.errors.map((err, idx) => (
                                <p key={idx} className="text-rose-700">
                                  <span className="font-mono font-semibold">
                                    [{err.code}]
                                  </span>{' '}
                                  {err.field}: {err.message}
                                </p>
                              ))}
                              {row.warnings.map((warn, idx) => (
                                <p key={idx} className="text-amber-800">
                                  {warn}
                                </p>
                              ))}
                              {row.outcome === 'imported' &&
                              row.errors.length === 0 ? (
                                <span className="text-emerald-800">
                                  Record committed atomically.
                                </span>
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            ) : null}
          </div>
        )
      ) : (
        <div className="space-y-6">
          {selectedHistoryJobId ? (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelectedHistoryJobId(null)}
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Back to history
                    </Button>
                    <CardTitle className="mt-2">
                      {historyDetailQuery.data
                        ? `${getImportTypeLabel(historyDetailQuery.data.job.importType)} · ${historyDetailQuery.data.job.fileName}`
                        : 'Loading import batch…'}
                    </CardTitle>
                  </div>
                  {historyDetailQuery.data ? (
                    <Badge
                      tone={jobStatusTone(historyDetailQuery.data.job.status)}
                    >
                      {jobStatusLabel(historyDetailQuery.data.job.status)}
                    </Badge>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {historyDetailQuery.isLoading ? (
                  <Skeleton className="h-40 w-full rounded-xl" />
                ) : historyDetailQuery.error ? (
                  <ErrorAlert
                    title="Unable to load import job"
                    message={
                      historyDetailQuery.error instanceof ApiClientError
                        ? historyDetailQuery.error.message
                        : 'Request failed.'
                    }
                  />
                ) : historyDetailQuery.data ? (
                  <>
                    <div className="grid gap-3 sm:grid-cols-4">
                      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3">
                        <p className="text-xs text-[var(--ink-muted)]">Total</p>
                        <p className="mt-1 text-lg font-semibold tabular-nums">
                          {historyDetailQuery.data.job.summary.totalRecords}
                        </p>
                      </div>
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                        <p className="text-xs text-emerald-800">Imported</p>
                        <p className="mt-1 text-lg font-semibold tabular-nums text-emerald-900">
                          {historyDetailQuery.data.job.summary.importedCount}
                        </p>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                        <p className="text-xs text-slate-700">
                          Previously Imported
                        </p>
                        <p className="mt-1 text-lg font-semibold tabular-nums text-slate-900">
                          {
                            historyDetailQuery.data.job.summary
                              .alreadyImportedCount
                          }
                        </p>
                      </div>
                      <div className="rounded-xl border border-rose-200 bg-rose-50 p-3">
                        <p className="text-xs text-rose-800">Failed</p>
                        <p className="mt-1 text-lg font-semibold tabular-nums text-rose-900">
                          {historyDetailQuery.data.job.summary.failedCount}
                        </p>
                      </div>
                    </div>

                    {historyDetailQuery.data.job.status ===
                      'pending_owner_approval' && isOwner ? (
                      <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                        <p className="text-sm font-semibold text-amber-950">
                          Approve Staged Opening Balances
                        </p>
                        <Textarea
                          rows={2}
                          value={approvalReason}
                          onChange={(event) =>
                            setApprovalReason(event.target.value)
                          }
                          placeholder="Verification reason for audit log"
                        />
                        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-amber-950">
                          <input
                            type="checkbox"
                            checked={approvalConfirmed}
                            onChange={(event) =>
                              setApprovalConfirmed(event.target.checked)
                            }
                            className="h-4 w-4"
                          />
                          I approve posting these opening balances as Tenant
                          Owner.
                        </label>
                        <Button
                          size="sm"
                          disabled={approveMutation.isPending}
                          onClick={() =>
                            approveMutation.mutate(
                              historyDetailQuery.data.job.jobId
                            )
                          }
                        >
                          <ShieldCheck className="h-4 w-4" />
                          Approve & post
                        </Button>
                      </div>
                    ) : null}

                    {historyDetailQuery.data.rows.some(
                      (r) => r.outcome === 'failed'
                    ) ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          downloadFailedRowsFromExecution(
                            historyDetailQuery.data.job.headers,
                            historyDetailQuery.data.job.fileName,
                            historyDetailQuery.data.rows
                          )
                        }
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download failed records CSV
                      </Button>
                    ) : null}

                    <div className="max-h-96 overflow-auto rounded-xl border border-[var(--border-hairline)]">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 bg-[var(--surface-subtle)] text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                          <tr>
                            <th className="px-3 py-2 font-medium">Line</th>
                            <th className="px-3 py-2 font-medium">Outcome</th>
                            <th className="px-3 py-2 font-medium">Errors</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-hairline)] bg-white">
                          {(historyDetailQuery.data.rows.length > 0
                            ? historyDetailQuery.data.rows
                            : historyDetailQuery.data.previewRows.map((p) => ({
                                sourceLineNumber: p.sourceLineNumber,
                                outcome:
                                  p.status === 'already_imported'
                                    ? 'already_imported'
                                    : p.status === 'ready'
                                      ? 'imported'
                                      : 'failed',
                                errors: p.errors,
                              }))
                          ).map((row) => (
                            <tr key={row.sourceLineNumber}>
                              <td className="px-3 py-2 font-mono text-[var(--ink-muted)]">
                                Line {row.sourceLineNumber}
                              </td>
                              <td className="px-3 py-2">
                                {row.outcome === 'imported' ? (
                                  <Badge tone="success">Imported</Badge>
                                ) : row.outcome === 'already_imported' ? (
                                  <Badge tone="neutral">
                                    Previously Imported
                                  </Badge>
                                ) : (
                                  <Badge tone="danger">Failed</Badge>
                                )}
                              </td>
                              <td className="px-3 py-2">
                                {row.errors.length === 0 ? (
                                  <span className="text-[var(--ink-muted)]">
                                    —
                                  </span>
                                ) : (
                                  row.errors.map((err, idx) => (
                                    <p key={idx} className="text-rose-700">
                                      <span className="font-mono font-semibold">
                                        [{err.code}]
                                      </span>{' '}
                                      {err.field}: {err.message}
                                    </p>
                                  ))
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : null}
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader>
                <CardTitle>Import History & Audit Trail</CardTitle>
                <CardDescription>
                  Every import batch is recorded with total, imported,
                  previously imported, and failed record counts.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {historyQuery.isLoading ? (
                  <Skeleton className="h-48 w-full rounded-xl" />
                ) : historyQuery.error ? (
                  <ErrorAlert
                    title="Unable to load import history"
                    message={
                      historyQuery.error instanceof ApiClientError
                        ? historyQuery.error.message
                        : 'Request failed.'
                    }
                  />
                ) : (historyQuery.data?.data ?? []).length === 0 ? (
                  <EmptyState
                    icon={<XCircle className="h-6 w-6" />}
                    title="No data imports yet"
                    description="Start a new CSV or Excel import to bring branches, customers, plans, memberships, historical receipts, or verified opening balances into this workspace."
                  />
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[var(--surface-subtle)] text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                        <tr>
                          <th className="px-3 py-2 font-medium">When</th>
                          <th className="px-3 py-2 font-medium">Import Type</th>
                          <th className="px-3 py-2 font-medium">File</th>
                          <th className="px-3 py-2 font-medium">Status</th>
                          <th className="px-3 py-2 font-medium">Summary</th>
                          <th className="px-3 py-2 text-right font-medium">
                            Action
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)] bg-white">
                        {(historyQuery.data?.data ?? []).map((job) => (
                          <tr key={job.jobId}>
                            <td className="px-3 py-2.5 text-[var(--ink-muted)]">
                              {formatDateTime(job.createdAt)}
                            </td>
                            <td className="px-3 py-2.5 font-medium text-[var(--ink-primary)]">
                              {getImportTypeLabel(job.importType)}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[var(--ink-secondary)]">
                              {job.fileName}
                            </td>
                            <td className="px-3 py-2.5">
                              <Badge tone={jobStatusTone(job.status)}>
                                {jobStatusLabel(job.status)}
                              </Badge>
                            </td>
                            <td className="px-3 py-2.5 tabular-nums text-[var(--ink-secondary)]">
                              {job.summary.totalRecords} total ·{' '}
                              <span className="text-emerald-700">
                                {job.summary.importedCount} imported
                              </span>{' '}
                              · {job.summary.alreadyImportedCount} retry ·{' '}
                              <span className="text-rose-700">
                                {job.summary.failedCount} failed
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                  setSelectedHistoryJobId(job.jobId)
                                }
                              >
                                Details
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
