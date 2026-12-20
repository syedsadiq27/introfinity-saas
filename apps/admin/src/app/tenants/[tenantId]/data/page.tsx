'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  Database,
  Download,
  History,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  ApiClientError,
  platformQueryKeys,
  unwrapApiResponse,
  type components,
} from '@saas/api-client';
import { Badge, ErrorAlert, Skeleton } from '@saas/ui';
import { AdminShell } from '@/components/admin-shell';
import { DataActivityTab } from '@/components/data-management/DataActivityTab';
import { DataExportTab } from '@/components/data-management/DataExportTab';
import { DataImportTab } from '@/components/data-management/DataImportTab';
import { tenantStatusLabel, tenantStatusTone } from '@/lib/formatters';
import { useAdminAuth } from '@/providers/admin-auth-provider';

type TenantSummary = components['schemas']['PlatformTenantSummaryResponse'];
type BranchesResponse =
  components['schemas']['ListPlatformTenantBranchesResponse'];

type DataTabKey = 'import' | 'export' | 'activity';

function TenantDataManagementContent() {
  const params = useParams<{ tenantId: string }>();
  const searchParams = useSearchParams();
  const tenantId = params.tenantId;
  const { apiClient, hasPermission } = useAdminAuth();

  const canImport = hasPermission('platform:data:import');
  const canExport = hasPermission('platform:data:export');

  const defaultTab: DataTabKey = canImport
    ? 'import'
    : canExport
      ? 'export'
      : 'activity';

  const tabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = React.useState<DataTabKey>(
    tabParam === 'import' && canImport
      ? 'import'
      : tabParam === 'export' && canExport
        ? 'export'
        : tabParam === 'activity'
          ? 'activity'
          : defaultTab
  );

  const summaryQuery = useQuery<TenantSummary, ApiClientError>({
    queryKey: platformQueryKeys.tenant(tenantId),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/platform/tenants/{tenantId}', {
          params: { path: { tenantId } },
        })
      ),
  });

  const branchesQuery = useQuery<BranchesResponse, ApiClientError>({
    queryKey: platformQueryKeys.tenantDataBranches(tenantId),
    enabled: Boolean(summaryQuery.data) && (canImport || canExport),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/platform/tenants/{tenantId}/data/branches', {
          params: { path: { tenantId } },
        })
      ),
  });

  if (!canImport && !canExport) {
    return (
      <div className="space-y-4">
        <Link
          href={`/tenants/${tenantId}`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Tenant
        </Link>
        <ErrorAlert
          title="Permission required"
          message="Your platform operator account requires platform:data:import or platform:data:export permission to access Tenant Data Management."
        />
      </div>
    );
  }

  if (summaryQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-7 w-72" />
        <Skeleton className="h-44 w-full rounded-2xl" />
      </div>
    );
  }

  if (summaryQuery.error || !summaryQuery.data) {
    return (
      <div className="space-y-4">
        <Link
          href="/tenants"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Tenant Directory
        </Link>
        <ErrorAlert
          title="Unable to load tenant"
          message={summaryQuery.error?.message ?? 'Tenant not found.'}
          code={summaryQuery.error?.code}
        />
      </div>
    );
  }

  const { tenant, subscription } = summaryQuery.data;
  const enabledProducts = subscription?.enabledProducts ?? [];
  const branches = branchesQuery.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <Link href="/tenants" className="hover:text-slate-900">
            Tenants
          </Link>
          <span>/</span>
          <Link
            href={`/tenants/${tenant.tenantId}`}
            className="hover:text-slate-900"
          >
            {tenant.name}
          </Link>
          <span>/</span>
          <span className="font-medium text-slate-900">Data Management</span>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Database className="h-5 w-5 text-slate-700" />
              <h1 className="text-2xl font-semibold tracking-tight text-[var(--ink-primary)]">
                Data Management — {tenant.name}
              </h1>
              <Badge tone={tenantStatusTone(tenant.status)}>
                {tenantStatusLabel(tenant.status)}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              Platform-authorized bulk data movement scoped exclusively to{' '}
              <span className="font-mono font-semibold text-slate-800">
                {tenant.tenantId}
              </span>{' '}
              ({tenant.slug}). All actions require fresh authentication, a
              recorded offline request reference, and append-only audit logging.
            </p>
          </div>
          <Link
            href={`/tenants/${tenant.tenantId}`}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Manage Tenant
          </Link>
        </div>

        <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50/80 px-4 py-2.5 text-xs text-slate-700">
          <ShieldCheck className="h-4 w-4 shrink-0 text-slate-700" />
          <span>
            Controlled data-access boundary active: operations are locked to{' '}
            <strong>{tenant.name}</strong>. Tenant owners and staff cannot
            execute bulk imports or exports.
          </span>
        </div>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-[var(--border-hairline)]">
        {canImport ? (
          <button
            type="button"
            onClick={() => setActiveTab('import')}
            className={
              activeTab === 'import'
                ? 'inline-flex items-center gap-1.5 border-b-2 border-slate-900 px-4 py-2.5 text-sm font-semibold text-slate-900'
                : 'inline-flex items-center gap-1.5 border-b-2 border-transparent px-4 py-2.5 text-sm font-medium text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }
          >
            <Upload className="h-4 w-4" />
            Import
          </button>
        ) : null}

        {canExport ? (
          <button
            type="button"
            onClick={() => setActiveTab('export')}
            className={
              activeTab === 'export'
                ? 'inline-flex items-center gap-1.5 border-b-2 border-slate-900 px-4 py-2.5 text-sm font-semibold text-slate-900'
                : 'inline-flex items-center gap-1.5 border-b-2 border-transparent px-4 py-2.5 text-sm font-medium text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }
          >
            <Download className="h-4 w-4" />
            Export
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => setActiveTab('activity')}
          className={
            activeTab === 'activity'
              ? 'inline-flex items-center gap-1.5 border-b-2 border-slate-900 px-4 py-2.5 text-sm font-semibold text-slate-900'
              : 'inline-flex items-center gap-1.5 border-b-2 border-transparent px-4 py-2.5 text-sm font-medium text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
          }
        >
          <History className="h-4 w-4" />
          Activity History
        </button>
      </div>

      {activeTab === 'import' && canImport ? (
        <DataImportTab
          tenantId={tenant.tenantId}
          tenantName={tenant.name}
          enabledProducts={enabledProducts}
          branches={branches}
        />
      ) : null}

      {activeTab === 'export' && canExport ? (
        <DataExportTab
          tenantId={tenant.tenantId}
          tenantName={tenant.name}
          branches={branches}
        />
      ) : null}

      {activeTab === 'activity' ? (
        <DataActivityTab tenantId={tenant.tenantId} />
      ) : null}
    </div>
  );
}

export default function TenantDataManagementPage() {
  return (
    <AdminShell>
      <React.Suspense
        fallback={<Skeleton className="h-64 w-full rounded-2xl" />}
      >
        <TenantDataManagementContent />
      </React.Suspense>
    </AdminShell>
  );
}
