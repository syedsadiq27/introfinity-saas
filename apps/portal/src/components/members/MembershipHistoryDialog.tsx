'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { tenantQueryKeys, unwrapApiResponse } from '@saas/api-client';
import {
  Badge,
  Dialog,
  DialogContent,
  ErrorAlert,
  Skeleton,
  formatCalendarDate,
  formatDateTime,
  formatStatusLabel,
} from '@saas/ui';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

export function MembershipHistoryDialog({
  membershipId,
  onClose,
}: {
  membershipId: string | null;
  onClose: () => void;
}) {
  const { apiClient } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const historyQuery = useQuery({
    queryKey: keys.gymMembershipHistory(membershipId ?? 'none'),
    enabled: Boolean(membershipId),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/gym/memberships/{membershipId}/history',
          {
            params: {
              path: { tenantId, membershipId: membershipId! },
              query: { limit: 50 },
            },
          }
        )
      ),
  });

  return (
    <Dialog open={Boolean(membershipId)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Membership history"
        description="Chronological enrollment, renewal, and cancellation events for this cycle."
      >
        {historyQuery.isLoading ? (
          <Skeleton className="h-32 w-full" />
        ) : historyQuery.isError ? (
          <ErrorAlert message={historyQuery.error.message} />
        ) : (historyQuery.data?.data ?? []).length === 0 ? (
          <p className="text-sm text-[var(--ink-muted)]">No events recorded.</p>
        ) : (
          <div className="max-h-96 space-y-2.5 overflow-y-auto pr-1">
            {(historyQuery.data?.data ?? []).map((ev) => (
              <div
                key={ev.eventId}
                className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)]/60 p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <Badge
                    tone={
                      ev.kind === 'canceled'
                        ? 'danger'
                        : ev.kind === 'renewed'
                          ? 'brand'
                          : 'success'
                    }
                  >
                    {formatStatusLabel(ev.kind)}
                  </Badge>
                  <span className="text-[var(--ink-muted)]">
                    {formatDateTime(ev.createdAt)}
                  </span>
                </div>
                {ev.planSnapshot ? (
                  <p className="mt-1.5 font-medium text-[var(--ink-primary)]">
                    {ev.planSnapshot.name}
                  </p>
                ) : null}
                {ev.periodStart && ev.periodEnd ? (
                  <p className="mt-0.5 text-[var(--ink-secondary)]">
                    {formatCalendarDate(ev.periodStart)} →{' '}
                    {formatCalendarDate(ev.periodEnd)}
                  </p>
                ) : null}
                {ev.reason ? (
                  <p className="mt-1 text-[var(--ink-muted)]">
                    Reason: {ev.reason}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
