'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  ApiClientError,
  tenantQueryKeys,
  unwrapApiResponse,
} from '@saas/api-client';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorAlert,
  Input,
  Skeleton,
  formatAuditActionLabel,
  formatDateTime,
  formatStatusLabel,
} from '@saas/ui';
import { SettingsSectionNav } from '@/components/settings/SettingsSectionNav';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

export default function TenantAuditPage() {
  const { apiClient } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { tenantId } = useTenantWorkspace();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const [searchInput, setSearchInput] = React.useState(
    () => searchParams.get('search') ?? ''
  );
  const [appliedSearch, setAppliedSearch] = React.useState(() =>
    (searchParams.get('search') ?? '').trim()
  );
  const [actionFilter, setActionFilter] = React.useState(
    () => searchParams.get('action') ?? ''
  );
  const [fromDate, setFromDate] = React.useState(
    () => searchParams.get('from') ?? ''
  );
  const [toDate, setToDate] = React.useState(
    () => searchParams.get('to') ?? ''
  );
  const [cursorStack, setCursorStack] = React.useState<string[]>([]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedSearch(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  React.useEffect(() => {
    const params = new URLSearchParams();
    if (appliedSearch) {
      params.set('search', appliedSearch);
    }
    if (actionFilter.trim()) {
      params.set('action', actionFilter.trim());
    }
    if (fromDate) {
      params.set('from', fromDate);
    }
    if (toDate) {
      params.set('to', toDate);
    }
    const qs = params.toString();
    router.replace(qs ? `/t/${tenantId}/audit?${qs}` : `/t/${tenantId}/audit`, {
      scroll: false,
    });
  }, [appliedSearch, actionFilter, fromDate, toDate, router, tenantId]);

  React.useEffect(() => {
    setCursorStack([]);
  }, [appliedSearch, actionFilter, fromDate, toDate]);

  const currentCursor =
    cursorStack.length > 0 ? cursorStack[cursorStack.length - 1] : undefined;

  const auditQuery = useQuery({
    queryKey: keys.audit({
      search: appliedSearch || undefined,
      action: actionFilter.trim() || undefined,
      from: fromDate || undefined,
      to: toDate || undefined,
      cursor: currentCursor,
      limit: 25,
    }),
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/audit', {
          params: {
            path: { tenantId },
            query: {
              search: appliedSearch || undefined,
              action: actionFilter.trim() || undefined,
              from: fromDate || undefined,
              to: toDate || undefined,
              cursor: currentCursor,
              limit: 25,
            },
          },
        })
      ),
  });

  const events = auditQuery.data?.data ?? [];
  const nextCursor = auditQuery.data?.page.nextCursor ?? null;
  const hasFilters =
    Boolean(appliedSearch) ||
    Boolean(actionFilter.trim()) ||
    Boolean(fromDate) ||
    Boolean(toDate);

  return (
    <div className="min-w-0 space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
          Audit History
        </h1>
        <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
          Immutable log of operational, access control, and financial actions
          within this workspace.
        </p>
      </div>

      <SettingsSectionNav activeSection="audit" />

      <Card className="min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--ink-muted)]" />
            <Input
              aria-label="Search audit events"
              placeholder="Search action, actor, target…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="h-9 pl-8 pr-7 text-xs"
            />
            {searchInput ? (
              <button
                type="button"
                aria-label="Clear audit search"
                onClick={() => {
                  setSearchInput('');
                  setAppliedSearch('');
                }}
                className="absolute right-2 top-2.5 cursor-pointer text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <Input
            aria-label="Filter by exact action code"
            placeholder="Action (e.g. billing.payment.recorded)"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="h-9 w-full text-xs sm:w-56"
          />

          <div className="flex items-center gap-1.5">
            <Input
              aria-label="From date"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-9 text-xs"
            />
            <span className="text-xs text-[var(--ink-muted)]">to</span>
            <Input
              aria-label="To date"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-9 text-xs"
            />
          </div>

          {hasFilters ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearchInput('');
                setAppliedSearch('');
                setActionFilter('');
                setFromDate('');
                setToDate('');
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Clear filters
            </Button>
          ) : null}
        </div>

        {auditQuery.isError ? (
          <div className="p-5">
            <ErrorAlert
              title="Unable to load audit history"
              message={auditQuery.error.message}
              code={
                auditQuery.error instanceof ApiClientError
                  ? auditQuery.error.code
                  : undefined
              }
            />
          </div>
        ) : auditQuery.isLoading ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : events.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<ClipboardList className="h-5 w-5" />}
              title="No audit events found"
              description={
                hasFilters
                  ? 'No audit events match your active filters.'
                  : 'Actions performed across branches, members, memberships, billing, and team settings appear here.'
              }
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Action</th>
                    <th className="px-4 py-3">Target</th>
                    <th className="hidden px-4 py-3 md:table-cell">Actor</th>
                    <th className="px-4 py-3">Timestamp</th>
                    <th className="hidden px-5 py-3 lg:table-cell">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {events.map((evt) => (
                    <tr key={evt.eventId}>
                      <td className="px-5 py-3.5 align-top">
                        <Badge tone="neutral">
                          {formatAuditActionLabel(evt.action)}
                        </Badge>
                        <p className="mt-1 font-mono text-[10px] text-[var(--ink-muted)]">
                          {evt.action}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 align-top text-xs">
                        <p className="font-medium text-[var(--ink-primary)]">
                          {formatStatusLabel(evt.targetType)}
                        </p>
                        <p className="font-mono text-[11px] text-[var(--ink-muted)]">
                          {evt.targetId}
                        </p>
                      </td>
                      <td className="hidden px-4 py-3.5 align-top text-xs md:table-cell">
                        <p className="font-medium text-[var(--ink-primary)]">
                          {evt.actorDisplayName ||
                            evt.actorEmail ||
                            evt.actorUid}
                        </p>
                        {evt.actorEmail && evt.actorDisplayName ? (
                          <p className="text-[11px] text-[var(--ink-muted)]">
                            {evt.actorEmail}
                          </p>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 align-top text-xs text-[var(--ink-muted)]">
                        {formatDateTime(evt.createdAt)}
                      </td>
                      <td className="hidden px-5 py-3.5 align-top lg:table-cell">
                        {evt.metadata &&
                        Object.keys(evt.metadata).length > 0 ? (
                          <details className="text-xs">
                            <summary className="cursor-pointer text-[var(--brand-primary)]">
                              Details
                            </summary>
                            <pre className="mt-1 max-w-xs overflow-x-auto rounded bg-[var(--surface-canvas)] p-2 font-mono text-[10px] text-[var(--ink-secondary)]">
                              {JSON.stringify(evt.metadata, null, 2)}
                            </pre>
                          </details>
                        ) : (
                          <span className="text-xs text-[var(--ink-muted)]">
                            —
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-5 py-3 text-xs text-[var(--ink-muted)]">
              <span>
                Page {cursorStack.length + 1} · Showing {events.length} events
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={cursorStack.length === 0}
                  onClick={() => setCursorStack((prev) => prev.slice(0, -1))}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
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
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
