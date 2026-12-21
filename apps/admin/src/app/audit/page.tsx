'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  RotateCcw,
  ScrollText,
  Search,
  ShieldCheck,
} from 'lucide-react';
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
  EmptyState,
  ErrorAlert,
  formatDateTime,
  Input,
  Label,
  Select,
  Skeleton,
} from '@saas/ui';
import { AdminShell } from '@/components/admin-shell';
import {
  formatAuditAction,
  formatAuditMetadataEntry,
  PLATFORM_AUDIT_ACTION_LABELS,
} from '@/lib/formatters';
import { useAdminAuth } from '@/providers/admin-auth-provider';

type AuditLogsResponse = components['schemas']['ListAuditLogsResponse'];
type ListTenantsResponse = components['schemas']['ListTenantsResponse'];

const PAGE_LIMIT = 25;

function AuditHistoryContent() {
  const { apiClient, hasPermission } = useAdminAuth();
  const canReadTenants = hasPermission('platform:tenants:read');

  const [tenantId, setTenantId] = React.useState('');
  const [actorUid, setActorUid] = React.useState('');
  const [action, setAction] = React.useState('');
  const [fromDate, setFromDate] = React.useState('');
  const [toDate, setToDate] = React.useState('');
  const [searchInput, setSearchInput] = React.useState('');
  const [debouncedSearch, setDebouncedSearch] = React.useState('');
  const [cursorStack, setCursorStack] = React.useState<
    Array<string | undefined>
  >([undefined]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setCursorStack([undefined]);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const tenantsQuery = useQuery<ListTenantsResponse, ApiClientError>({
    queryKey: platformQueryKeys.tenants({ auditFilterOptions: true }),
    enabled: canReadTenants,
    staleTime: 60_000,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/platform/tenants', {
          params: { query: { limit: 100 } },
        })
      ),
  });

  const currentCursor = cursorStack[cursorStack.length - 1];

  const auditQuery = useQuery<AuditLogsResponse, ApiClientError>({
    queryKey: platformQueryKeys.audit({
      tenantId,
      actorUid,
      action,
      fromDate,
      toDate,
      search: debouncedSearch,
      cursor: currentCursor ?? null,
    }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/platform/audit', {
          params: {
            query: {
              limit: PAGE_LIMIT,
              ...(tenantId.trim() ? { tenantId: tenantId.trim() } : {}),
              ...(actorUid.trim() ? { actorUid: actorUid.trim() } : {}),
              ...(action ? { action } : {}),
              ...(fromDate ? { from: fromDate } : {}),
              ...(toDate ? { to: toDate } : {}),
              ...(debouncedSearch ? { search: debouncedSearch } : {}),
              ...(currentCursor ? { cursor: currentCursor } : {}),
            },
          },
        })
      ),
  });

  const clearFilters = () => {
    setTenantId('');
    setActorUid('');
    setAction('');
    setFromDate('');
    setToDate('');
    setSearchInput('');
    setDebouncedSearch('');
    setCursorStack([undefined]);
  };

  const hasFilters = Boolean(
    tenantId || actorUid || action || fromDate || toDate || debouncedSearch
  );

  const entries = auditQuery.data?.data ?? [];
  const nextCursor = auditQuery.data?.page.nextCursor ?? null;
  const tenantOptions = tenantsQuery.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Platform Audit History
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Immutable trail of authorized control-plane actions across tenants,
            subscriptions, owner recovery, and operator governance.
          </p>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          Sensitive credentials & customer data redacted
        </div>
      </div>

      <Card>
        <CardContent className="space-y-4 pt-5">
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-6">
            <div className="space-y-1 lg:col-span-2">
              <Label htmlFor="audit-search">Search</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
                <Input
                  id="audit-search"
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Action, target, operator, or request ID…"
                  className="pl-8"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-tenant">Tenant</Label>
              {canReadTenants && tenantOptions.length > 0 ? (
                <Select
                  id="audit-tenant"
                  value={tenantId}
                  onChange={(event) => {
                    setTenantId(event.target.value);
                    setCursorStack([undefined]);
                  }}
                >
                  <option value="">All tenants</option>
                  {tenantOptions.map((tenant) => (
                    <option key={tenant.tenantId} value={tenant.tenantId}>
                      {tenant.name}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  id="audit-tenant"
                  value={tenantId}
                  onChange={(event) => {
                    setTenantId(event.target.value);
                    setCursorStack([undefined]);
                  }}
                  placeholder="Tenant ID"
                />
              )}
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-action">Action</Label>
              <Select
                id="audit-action"
                value={action}
                onChange={(event) => {
                  setAction(event.target.value);
                  setCursorStack([undefined]);
                }}
              >
                <option value="">All actions</option>
                {Object.entries(PLATFORM_AUDIT_ACTION_LABELS).map(
                  ([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  )
                )}
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-from">From Date</Label>
              <Input
                id="audit-from"
                type="date"
                value={fromDate}
                onChange={(event) => {
                  setFromDate(event.target.value);
                  setCursorStack([undefined]);
                }}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-to">To Date</Label>
              <Input
                id="audit-to"
                type="date"
                value={toDate}
                onChange={(event) => {
                  setToDate(event.target.value);
                  setCursorStack([undefined]);
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="w-full max-w-xs space-y-1">
              <Label htmlFor="audit-actor">Operator Account ID</Label>
              <Input
                id="audit-actor"
                value={actorUid}
                onChange={(event) => {
                  setActorUid(event.target.value);
                  setCursorStack([undefined]);
                }}
                placeholder="Filter by operator ID"
              />
            </div>

            {hasFilters ? (
              <Button variant="secondary" size="sm" onClick={clearFilters}>
                <RotateCcw className="h-3.5 w-3.5" />
                Reset filters
              </Button>
            ) : null}
          </div>

          {auditQuery.error ? (
            <ErrorAlert
              title="Unable to load audit history"
              message={auditQuery.error.message}
              code={auditQuery.error.code}
              requestId={auditQuery.error.requestId}
            />
          ) : auditQuery.isLoading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-14 w-full rounded-xl" />
              <Skeleton className="h-14 w-full rounded-xl" />
              <Skeleton className="h-14 w-full rounded-xl" />
            </div>
          ) : entries.length === 0 ? (
            <EmptyState
              icon={<ScrollText className="h-5 w-5" />}
              title="No matching audit records"
              description={
                hasFilters
                  ? 'Adjust your search criteria or date range to inspect earlier administrative events.'
                  : 'Authorized platform administrative changes will appear here.'
              }
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      <th className="pb-2.5 pr-4">Timestamp</th>
                      <th className="pb-2.5 pr-4">Action</th>
                      <th className="pb-2.5 pr-4">Operator</th>
                      <th className="pb-2.5 pr-4">Tenant / Target</th>
                      <th className="pb-2.5">Details (Redacted)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                    {entries.map((entry) => (
                      <tr key={entry.eventId}>
                        <td className="whitespace-nowrap py-3.5 pr-4 text-[var(--ink-muted)]">
                          {formatDateTime(entry.createdAt)}
                        </td>
                        <td className="py-3.5 pr-4">
                          <Badge tone="neutral">
                            {formatAuditAction(entry.action)}
                          </Badge>
                        </td>
                        <td className="py-3.5 pr-4">
                          <p className="font-medium text-[var(--ink-primary)]">
                            {entry.actorDisplayName ||
                              entry.actorEmail ||
                              entry.actorUid}
                          </p>
                          {entry.actorDisplayName && entry.actorEmail ? (
                            <p className="text-[11px] text-[var(--ink-muted)]">
                              {entry.actorEmail}
                            </p>
                          ) : null}
                        </td>
                        <td className="py-3.5 pr-4">
                          {entry.tenantId && canReadTenants ? (
                            <Link
                              href={`/tenants/${entry.tenantId}`}
                              className="font-medium text-slate-800 underline-offset-4 hover:underline"
                            >
                              {entry.tenantName || entry.tenantId}
                            </Link>
                          ) : (
                            <span className="font-medium text-[var(--ink-secondary)]">
                              {entry.tenantName ||
                                entry.tenantId ||
                                entry.targetId}
                            </span>
                          )}
                          <p className="mt-0.5 font-mono text-[11px] text-[var(--ink-muted)]">
                            Ref: {entry.requestId.slice(0, 8)}
                          </p>
                        </td>
                        <td className="py-3.5">
                          <div className="flex flex-wrap gap-1.5">
                            {Object.entries(entry.metadata).length === 0 ? (
                              <span className="text-[11px] text-[var(--ink-muted)]">
                                —
                              </span>
                            ) : (
                              Object.entries(entry.metadata).map(([k, v]) => (
                                <span
                                  key={k}
                                  className="rounded-md border border-[var(--border-hairline)] bg-[var(--surface-canvas)] px-2 py-0.5 text-[11px] text-[var(--ink-secondary)]"
                                >
                                  {formatAuditMetadataEntry(k, v)}
                                </span>
                              ))
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between border-t border-[var(--border-hairline)] pt-4">
                <p className="text-xs text-[var(--ink-muted)]">
                  Page {cursorStack.length} · Showing {entries.length} event(s)
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={cursorStack.length <= 1}
                    onClick={() =>
                      setCursorStack((prev) =>
                        prev.length > 1 ? prev.slice(0, -1) : prev
                      )
                    }
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!nextCursor}
                    onClick={() => {
                      if (nextCursor) {
                        setCursorStack((prev) => [...prev, nextCursor]);
                      }
                    }}
                  >
                    Next
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function AdminAuditPage() {
  return (
    <AdminShell requiredPermissions={['platform:audit:read']}>
      <AuditHistoryContent />
    </AdminShell>
  );
}
