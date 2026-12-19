'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ClipboardList } from 'lucide-react';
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
  Skeleton,
  formatDateTime,
} from '@saas/ui';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

export default function TenantAuditPage() {
  const { apiClient } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const [cursorStack, setCursorStack] = React.useState<string[]>([]);

  const currentCursor =
    cursorStack.length > 0 ? cursorStack[cursorStack.length - 1] : undefined;

  const auditQuery = useQuery({
    queryKey: keys.audit({ cursor: currentCursor, limit: 25 }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/audit', {
          params: {
            path: { tenantId },
            query: { cursor: currentCursor, limit: 25 },
          },
        })
      ),
  });

  const events = auditQuery.data?.data ?? [];
  const nextCursor = auditQuery.data?.page.nextCursor ?? null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
          Audit History
        </h1>
        <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
          Immutable log of operational, access control, and financial actions
          within this tenant.
        </p>
      </div>

      <Card>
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
              title="No audit events recorded"
              description="Actions performed across branches, customers, memberships, billing, and team settings appear here."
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
                    <th className="hidden px-5 py-3 lg:table-cell">Metadata</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {events.map((evt) => (
                    <tr key={evt.eventId}>
                      <td className="px-5 py-3.5 align-top">
                        <Badge tone="neutral">{evt.action}</Badge>
                      </td>
                      <td className="px-4 py-3.5 align-top text-xs">
                        <p className="font-medium text-[var(--ink-primary)]">
                          {evt.targetType}
                        </p>
                        <p className="font-mono text-[11px] text-[var(--ink-muted)]">
                          {evt.targetId}
                        </p>
                      </td>
                      <td className="hidden px-4 py-3.5 align-top font-mono text-xs text-[var(--ink-muted)] md:table-cell">
                        {evt.actorUid}
                      </td>
                      <td className="px-4 py-3.5 align-top text-xs text-[var(--ink-muted)]">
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
              <span>Showing {events.length} events</span>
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
