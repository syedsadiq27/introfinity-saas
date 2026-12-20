'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  History,
  MessageSquare,
  Plus,
  RefreshCw,
  XCircle,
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
  Dialog,
  DialogContent,
  EmptyState,
  ErrorAlert,
  Input,
  Label,
  Skeleton,
  formatCalendarDate,
  formatDateTime,
  formatMinorCurrency,
} from '@saas/ui';
import { MembershipBillingDialog } from '@/components/membership-billing-dialog';
import { WhatsAppShareDialog } from '@/components/whatsapp-share-dialog';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type MembershipFilter =
  | 'all'
  | 'active'
  | 'expiring7'
  | 'expiring30'
  | 'scheduled'
  | 'expired'
  | 'archived'
  | 'canceled';

function parseInitialFilter(raw: string | null): MembershipFilter {
  if (
    raw === 'active' ||
    raw === 'expiring7' ||
    raw === 'expiring30' ||
    raw === 'scheduled' ||
    raw === 'expired' ||
    raw === 'archived' ||
    raw === 'canceled'
  ) {
    return raw;
  }
  return 'all';
}

function statusBadgeTone(
  effectiveStatus: string,
  daysRemaining: number
): 'success' | 'warning' | 'brand' | 'danger' | 'neutral' {
  if (effectiveStatus === 'active') {
    return daysRemaining <= 7 ? 'warning' : 'success';
  }
  if (effectiveStatus === 'scheduled') {
    return 'brand';
  }
  if (effectiveStatus === 'canceled' || effectiveStatus === 'expired') {
    return 'danger';
  }
  return 'neutral';
}

export default function GymMembershipsPage() {
  const { apiClient } = useAuth();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can } = useTenantPermissions();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const [filter, setFilter] = React.useState<MembershipFilter>(() =>
    parseInitialFilter(searchParams.get('filter'))
  );
  const [cursorStack, setCursorStack] = React.useState<string[]>([]);
  const [enrollOpen, setEnrollOpen] = React.useState(false);
  const [renewTarget, setRenewTarget] = React.useState<{
    membershipId: string;
    customerId: string;
    customerFullName?: string | null;
    branchId: string;
    planId: string;
    renewalCount: number;
    effectiveStatus: string;
  } | null>(null);
  const [cancelTargetId, setCancelTargetId] = React.useState<string | null>(
    null
  );
  const [cancelReason, setCancelReason] = React.useState('');
  const [historyTargetId, setHistoryTargetId] = React.useState<string | null>(
    null
  );
  const [waReminderTarget, setWaReminderTarget] = React.useState<{
    customerId: string;
    membershipId: string;
    planName: string;
    endDate: string;
    timingPhrase: string;
  } | null>(null);

  function buildTimingPhrase(effectiveStatus: string, daysRemaining: number) {
    if (effectiveStatus === 'expired') {
      return 'has expired';
    }
    if (daysRemaining === 0) {
      return 'expires today';
    }
    if (daysRemaining === 1) {
      return 'expires tomorrow';
    }
    return `expires in ${daysRemaining} days`;
  }

  React.useEffect(() => {
    const paramFilter = searchParams.get('filter');
    if (paramFilter) {
      setFilter(parseInitialFilter(paramFilter));
    }
  }, [searchParams]);

  const currentCursor =
    cursorStack.length > 0 ? cursorStack[cursorStack.length - 1] : undefined;

  React.useEffect(() => {
    setCursorStack([]);
  }, [selectedBranchId, filter]);

  const branchesQuery = useQuery({
    queryKey: keys.branches({ status: 'active' }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/branches', {
          params: { path: { tenantId }, query: { status: 'active', limit: 50 } },
        })
      ),
  });

  const summaryQuery = useQuery({
    queryKey: keys.gymMembershipsSummary({
      branchId: selectedBranchId ?? undefined,
    }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/gym/memberships/summary', {
          params: {
            path: { tenantId },
            query: { branchId: selectedBranchId ?? undefined },
          },
        })
      ),
  });

  const apiEffectiveStatus =
    filter === 'active' ||
    filter === 'scheduled' ||
    filter === 'expired' ||
    filter === 'archived' ||
    filter === 'canceled'
      ? filter
      : undefined;
  const apiExpiringWithinDays =
    filter === 'expiring7' ? 7 : filter === 'expiring30' ? 30 : undefined;

  const membershipsQuery = useQuery({
    queryKey: keys.gymMemberships({
      branchId: selectedBranchId ?? undefined,
      effectiveStatus: apiEffectiveStatus,
      expiringWithinDays: apiExpiringWithinDays,
      cursor: currentCursor,
      limit: 20,
    }),
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/gym/memberships', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              effectiveStatus: apiEffectiveStatus,
              expiringWithinDays: apiExpiringWithinDays,
              cursor: currentCursor,
              limit: 20,
            },
          },
        })
      ),
  });

  const historyQuery = useQuery({
    queryKey: keys.gymMembershipHistory(historyTargetId ?? 'none'),
    enabled: Boolean(historyTargetId),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/gym/memberships/{membershipId}/history',
          {
            params: {
              path: { tenantId, membershipId: historyTargetId! },
              query: { limit: 50 },
            },
          }
        )
      ),
  });

  const cancelMutation = useMutation({
    mutationFn: async () =>
      unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/gym/memberships/{membershipId}/cancel',
          {
            params: { path: { tenantId, membershipId: cancelTargetId! } },
            body: { reason: cancelReason.trim() || null },
          }
        )
      ),
    onSuccess: async () => {
      setCancelTargetId(null);
      setCancelReason('');
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  const branchNameById = React.useMemo(
    () =>
      new Map(
        (branchesQuery.data?.data ?? []).map((b) => [b.branchId, b.name])
      ),
    [branchesQuery.data]
  );

  const memberships = membershipsQuery.data?.data ?? [];
  const nextCursor = membershipsQuery.data?.page.nextCursor ?? null;
  const summary = summaryQuery.data?.summary;
  const base = `/t/${tenantId}`;
  const canWrite = can('gym:memberships:write');

  const filterTabs: Array<{
    id: MembershipFilter;
    label: string;
    count?: number;
  }> = [
    { id: 'all', label: 'All', count: summary?.totalCount },
    { id: 'active', label: 'Active', count: summary?.activeCount },
    {
      id: 'expiring7',
      label: 'Expiring 7d',
      count: summary?.expiringIn7DaysCount,
    },
    {
      id: 'expiring30',
      label: 'Expiring 30d',
      count: summary?.expiringIn30DaysCount,
    },
    { id: 'scheduled', label: 'Scheduled', count: summary?.scheduledCount },
    { id: 'expired', label: 'Expired', count: summary?.expiredCount },
    { id: 'archived', label: 'Archived', count: summary?.archivedCount },
    { id: 'canceled', label: 'Canceled', count: summary?.canceledCount },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Memberships
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            Track active cycles, upcoming expiries, and renewals with integrated
            checkout billing.
          </p>
        </div>
        {canWrite ? (
          <Button size="sm" onClick={() => setEnrollOpen(true)}>
            <Plus className="h-4 w-4" />
            Enroll & Bill
          </Button>
        ) : null}
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="flex flex-wrap gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5">
            {filterTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  filter === tab.id
                    ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-2xs'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {tab.label}
                {typeof tab.count === 'number' ? (
                  <span className="ml-1.5 tabular-nums text-[var(--ink-muted)]">
                    {tab.count}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>

        {membershipsQuery.isError ? (
          <div className="p-5">
            <ErrorAlert
              title="Unable to load memberships"
              message={membershipsQuery.error.message}
              code={
                membershipsQuery.error instanceof ApiClientError
                  ? membershipsQuery.error.code
                  : undefined
              }
            />
          </div>
        ) : membershipsQuery.isLoading ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : memberships.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Activity className="h-5 w-5" />}
              title="No memberships found"
              description={
                filter === 'all'
                  ? 'Enroll a customer into an active plan to start tracking membership cycles.'
                  : 'No memberships match this filter in the current branch scope.'
              }
              action={
                canWrite && filter === 'all' ? (
                  <Button size="sm" onClick={() => setEnrollOpen(true)}>
                    <Plus className="h-4 w-4" />
                    Enroll & Bill
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Member & Plan</th>
                    <th className="px-4 py-3">Branch</th>
                    <th className="px-4 py-3">Period</th>
                    <th className="px-4 py-3">Price</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {memberships.map((m) => (
                    <tr
                      key={m.membershipId}
                      className="transition-colors hover:bg-[var(--surface-canvas)]/60"
                    >
                      <td className="px-5 py-3.5">
                        <Link
                          href={`${base}/customers/${m.customerId}`}
                          className="font-medium text-[var(--ink-primary)] hover:text-[var(--brand-primary)] hover:underline"
                        >
                          {m.customerFullName || m.customerId}
                        </Link>
                        <p className="text-xs text-[var(--ink-muted)]">
                          <span className="font-medium text-[var(--ink-secondary)]">
                            {m.planSnapshot.name}
                          </span>
                          {m.customerPhone ? (
                            <span className="ml-1.5 font-mono">
                              · {m.customerPhone}
                            </span>
                          ) : null}
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge tone="neutral">
                          {branchNameById.get(m.branchId) ?? m.branchId}
                        </Badge>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[var(--ink-secondary)]">
                        <p className="tabular-nums">
                          {formatCalendarDate(m.startDate)} →{' '}
                          {formatCalendarDate(m.endDate)}
                        </p>
                        <p className="text-[11px] text-[var(--ink-muted)]">
                          {m.effectiveStatus === 'active'
                            ? `${m.daysRemaining} ${m.daysRemaining === 1 ? 'day' : 'days'} left · `
                            : ''}
                          Renewals: {m.renewalCount}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-xs font-medium tabular-nums">
                        {formatMinorCurrency(
                          m.planSnapshot.priceMinor,
                          m.planSnapshot.currency
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge
                          tone={statusBadgeTone(
                            m.effectiveStatus,
                            m.daysRemaining
                          )}
                        >
                          {m.effectiveStatus === 'active' &&
                          m.daysRemaining <= 7
                            ? `expiring (${m.daysRemaining}d)`
                            : m.effectiveStatus}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setHistoryTargetId(m.membershipId)}
                          >
                            <History className="h-3.5 w-3.5" />
                            History
                          </Button>
                          {canWrite &&
                          m.effectiveStatus !== 'canceled' &&
                          m.effectiveStatus !== 'archived' ? (
                            <>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                  setRenewTarget({
                                    membershipId: m.membershipId,
                                    customerId: m.customerId,
                                    customerFullName: m.customerFullName,
                                    branchId: m.branchId,
                                    planId: m.planId,
                                    renewalCount: m.renewalCount,
                                    effectiveStatus: m.effectiveStatus,
                                  })
                                }
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                                Renew
                              </Button>
                              {can('tenant:notifications:send') ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    setWaReminderTarget({
                                      customerId: m.customerId,
                                      membershipId: m.membershipId,
                                      planName: m.planSnapshot.name,
                                      endDate: m.endDate,
                                      timingPhrase: buildTimingPhrase(
                                        m.effectiveStatus,
                                        m.daysRemaining
                                      ),
                                    })
                                  }
                                >
                                  <MessageSquare className="h-3.5 w-3.5" />
                                  WhatsApp
                                </Button>
                              ) : null}
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  cancelMutation.reset();
                                  setCancelTargetId(m.membershipId);
                                }}
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                Cancel
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="divide-y divide-[var(--border-hairline)] md:hidden">
              {memberships.map((m) => (
                <div key={m.membershipId} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link
                        href={`${base}/customers/${m.customerId}`}
                        className="block truncate text-sm font-semibold text-[var(--ink-primary)] hover:text-[var(--brand-primary)]"
                      >
                        {m.customerFullName || m.customerId}
                      </Link>
                      <p className="truncate text-xs text-[var(--ink-secondary)]">
                        {m.planSnapshot.name} ·{' '}
                        {formatMinorCurrency(
                          m.planSnapshot.priceMinor,
                          m.planSnapshot.currency
                        )}
                      </p>
                    </div>
                    <Badge
                      tone={statusBadgeTone(m.effectiveStatus, m.daysRemaining)}
                      className="shrink-0"
                    >
                      {m.effectiveStatus === 'active' && m.daysRemaining <= 7
                        ? `${m.daysRemaining}d left`
                        : m.effectiveStatus}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-canvas)] px-3 py-2 text-xs text-[var(--ink-muted)]">
                    <span className="tabular-nums">
                      {formatCalendarDate(m.startDate)} →{' '}
                      {formatCalendarDate(m.endDate)}
                    </span>
                    <span>
                      {branchNameById.get(m.branchId) ?? m.branchId}
                    </span>
                  </div>

                  <div className="flex flex-wrap justify-end gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setHistoryTargetId(m.membershipId)}
                    >
                      <History className="h-3.5 w-3.5" />
                      History
                    </Button>
                    {canWrite &&
                    m.effectiveStatus !== 'canceled' &&
                    m.effectiveStatus !== 'archived' ? (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            setRenewTarget({
                              membershipId: m.membershipId,
                              customerId: m.customerId,
                              customerFullName: m.customerFullName,
                              branchId: m.branchId,
                              planId: m.planId,
                              renewalCount: m.renewalCount,
                              effectiveStatus: m.effectiveStatus,
                            })
                          }
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Renew
                        </Button>
                        {can('tenant:notifications:send') ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setWaReminderTarget({
                                customerId: m.customerId,
                                membershipId: m.membershipId,
                                planName: m.planSnapshot.name,
                                endDate: m.endDate,
                                timingPhrase: buildTimingPhrase(
                                  m.effectiveStatus,
                                  m.daysRemaining
                                ),
                              })
                            }
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                            WhatsApp
                          </Button>
                        ) : null}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            cancelMutation.reset();
                            setCancelTargetId(m.membershipId);
                          }}
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Cancel
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] px-4 py-3 text-xs text-[var(--ink-muted)] sm:px-5">
              <span>
                Page {cursorStack.length + 1} · Showing {memberships.length}{' '}
                {memberships.length === 1 ? 'record' : 'records'}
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

      <MembershipBillingDialog
        open={enrollOpen}
        onOpenChange={setEnrollOpen}
        mode="enroll"
      />

      {renewTarget ? (
        <MembershipBillingDialog
          open={Boolean(renewTarget)}
          onOpenChange={(next) => {
            if (!next) {
              setRenewTarget(null);
            }
          }}
          mode="renew"
          preselectedCustomerName={renewTarget.customerFullName ?? undefined}
          membership={renewTarget}
        />
      ) : null}

      <Dialog
        open={Boolean(cancelTargetId)}
        onOpenChange={(next) => {
          if (!next) {
            setCancelTargetId(null);
          }
        }}
      >
        <DialogContent
          title="Cancel membership"
          description="Marks the membership as canceled without altering immutable billing invoices."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              cancelMutation.mutate();
            }}
            className="space-y-4"
          >
            {cancelMutation.isError ? (
              <ErrorAlert message={cancelMutation.error.message} />
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="m-cancel-reason">Cancellation Reason</Label>
              <Input
                id="m-cancel-reason"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Member request"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setCancelTargetId(null)}
              >
                Keep active
              </Button>
              <Button
                type="submit"
                variant="danger"
                size="sm"
                disabled={cancelMutation.isPending}
              >
                {cancelMutation.isPending ? 'Canceling…' : 'Confirm cancel'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(historyTargetId)}
        onOpenChange={(next) => {
          if (!next) {
            setHistoryTargetId(null);
          }
        }}
      >
        <DialogContent
          title="Membership History"
          description="Audit timeline of enrollment, renewals, and cancellation."
          className="max-h-[85vh] max-w-lg overflow-y-auto"
        >
          {historyQuery.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : historyQuery.isError ? (
            <ErrorAlert message={historyQuery.error.message} />
          ) : (historyQuery.data?.data ?? []).length === 0 ? (
            <p className="text-sm text-[var(--ink-muted)]">
              No history entries found.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]">
              {(historyQuery.data?.data ?? []).map((evt) => (
                <li key={evt.eventId} className="py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone="neutral">{evt.kind.replace(/_/g, ' ')}</Badge>
                    <span className="text-[var(--ink-muted)]">
                      {formatDateTime(evt.createdAt)}
                    </span>
                  </div>
                  {evt.periodStart || evt.periodEnd ? (
                    <p className="mt-1.5 text-[var(--ink-secondary)]">
                      Period: {formatCalendarDate(evt.periodStart)} →{' '}
                      {formatCalendarDate(evt.periodEnd)}
                    </p>
                  ) : null}
                  {evt.reason ? (
                    <p className="mt-0.5 text-[var(--ink-muted)]">
                      Reason: {evt.reason}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>

      <WhatsAppShareDialog
        open={Boolean(waReminderTarget)}
        onOpenChange={(next) => {
          if (!next) {
            setWaReminderTarget(null);
          }
        }}
        tenantId={tenantId}
        customerId={waReminderTarget?.customerId ?? ''}
        templateKey="membership_renewal_reminder"
        contextKind="membership"
        contextId={waReminderTarget?.membershipId}
        variables={
          waReminderTarget
            ? {
                planName: waReminderTarget.planName,
                endDate: waReminderTarget.endDate,
                timingPhrase: waReminderTarget.timingPhrase,
              }
            : undefined
        }
        title="Send Renewal Reminder via WhatsApp"
      />
    </div>
  );
}
