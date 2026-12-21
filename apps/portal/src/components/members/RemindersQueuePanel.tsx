'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BellRing,
  CheckCircle2,
  Clock,
  MessageSquare,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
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
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorAlert,
  Input,
  Skeleton,
  StatCard,
  formatCalendarDate,
  formatDateTime,
  formatStatusLabel,
} from '@saas/ui';
import { MembershipBillingDialog } from '@/components/membership-billing-dialog';
import { WhatsAppShareDialog } from '@/components/whatsapp-share-dialog';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

function formatOffsetLabel(offsetDays: number): string {
  if (offsetDays === 0) {
    return 'Expiry day';
  }
  if (offsetDays < 0) {
    return `${Math.abs(offsetDays)}d before`;
  }
  return `${offsetDays}d after`;
}

function formatSuppressionReason(reason: string): string {
  switch (reason) {
    case 'already_renewed':
      return 'Already renewed';
    case 'customer_opted_out':
      return 'Opted out of WhatsApp';
    case 'customer_archived':
      return 'Member archived';
    case 'membership_canceled':
      return 'Membership canceled';
    case 'membership_scheduled':
      return 'Membership scheduled';
    case 'missing_phone':
      return 'Missing phone number';
    default:
      return formatStatusLabel(reason);
  }
}

function deliveryStatusBadge(status: string): {
  label: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral' | 'brand';
} {
  switch (status) {
    case 'whatsapp_opened':
      return { label: 'WhatsApp opened (unconfirmed)', tone: 'warning' };
    case 'manually_confirmed':
      return { label: 'Manually confirmed', tone: 'success' };
    case 'delivered':
      return { label: 'Delivered (simulated)', tone: 'success' };
    case 'retrying':
      return { label: 'Retrying', tone: 'warning' };
    case 'failed':
      return { label: 'Failed', tone: 'danger' };
    case 'suppressed_opted_out':
      return { label: 'Suppressed (opted out)', tone: 'neutral' };
    case 'suppressed_provider_disabled':
      return { label: 'Provider disabled', tone: 'neutral' };
    default:
      return { label: formatStatusLabel(status), tone: 'brand' };
  }
}

export function RemindersQueuePanel() {
  const { apiClient } = useAuth();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const [includeSuppressed, setIncludeSuppressed] = React.useState(true);
  const [searchInput, setSearchInput] = React.useState('');
  const [selectedOffset, setSelectedOffset] = React.useState<number | 'all'>(
    'all'
  );
  const [dispatchNotice, setDispatchNotice] = React.useState<string | null>(
    null
  );
  const [shareTarget, setShareTarget] = React.useState<{
    customerId: string;
    membershipId: string;
    planName: string;
    endDate: string;
    timingPhrase: string;
    dedupeKey: string;
  } | null>(null);
  const [renewTarget, setRenewTarget] = React.useState<{
    membershipId: string;
    customerId: string;
    customerFullName?: string | null;
    branchId: string;
    planId: string;
    renewalCount: number;
    effectiveStatus: string;
  } | null>(null);

  const canReadMemberships = can('gym:memberships:read');
  const canReadNotifications = can('tenant:notifications:read');
  const canSendNotifications = can('tenant:notifications:send');
  const canWriteMemberships = can('gym:memberships:write');

  const queueQuery = useQuery({
    queryKey: keys.gymReminderQueue({
      branchId: selectedBranchId ?? undefined,
      includeSuppressed,
    }),
    enabled: canReadMemberships,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/gym/reminders/queue', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              includeSuppressed: includeSuppressed ? 'true' : 'false',
            },
          },
        })
      ),
  });

  const deliveriesQuery = useQuery({
    queryKey: keys.notificationDeliveries({
      branchId: selectedBranchId ?? undefined,
      limit: 20,
    }),
    enabled: canReadNotifications,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/notifications/deliveries', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              limit: 20,
            },
          },
        })
      ),
  });

  const dispatchMutation = useMutation({
    mutationFn: async () =>
      unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/gym/reminders/dispatch', {
          params: { path: { tenantId } },
          body: {
            ...(selectedBranchId ? { branchId: selectedBranchId } : {}),
            limit: 50,
          },
        })
      ),
    onSuccess: async (res) => {
      setDispatchNotice(
        `Processed ${res.summary.processedCount}: ${res.summary.deliveredCount} delivered, ${res.summary.retryingCount} retrying, ${res.summary.failedCount} failed, ${res.summary.suppressedCount} suppressed, ${res.summary.skippedDuplicateCount} skipped duplicates.`
      );
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['tenant', tenantId, 'gym', 'reminders'],
        }),
        queryClient.invalidateQueries({
          queryKey: ['tenant', tenantId, 'notifications'],
        }),
      ]);
    },
  });

  const retryMutation = useMutation({
    mutationFn: async (deliveryId: string) =>
      unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/notifications/deliveries/{deliveryId}/retry',
          {
            params: { path: { tenantId, deliveryId } },
          }
        )
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['tenant', tenantId, 'notifications'],
      });
    },
  });

  const confirmManualMutation = useMutation({
    mutationFn: async (deliveryId: string) =>
      unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/notifications/deliveries/{deliveryId}/confirm-manual',
          {
            params: { path: { tenantId, deliveryId } },
          }
        )
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['tenant', tenantId, 'notifications'],
      });
    },
  });

  const queue = queueQuery.data?.queue ?? null;
  const deliveries = deliveriesQuery.data?.data ?? [];
  const base = `/t/${tenantId}`;

  const needle = searchInput.trim().toLowerCase();
  const filteredDueItems = React.useMemo(() => {
    if (!queue) {
      return [];
    }
    return queue.dueItems.filter((item) => {
      if (selectedOffset !== 'all' && item.offsetDays !== selectedOffset) {
        return false;
      }
      if (!needle) {
        return true;
      }
      return (
        item.customerFullName.toLowerCase().includes(needle) ||
        (item.customerPhone ?? '').toLowerCase().includes(needle) ||
        item.planName.toLowerCase().includes(needle)
      );
    });
  }, [queue, selectedOffset, needle]);

  const filteredUpcomingItems = React.useMemo(() => {
    if (!queue) {
      return [];
    }
    return queue.upcomingItems.filter((item) => {
      if (selectedOffset !== 'all' && item.offsetDays !== selectedOffset) {
        return false;
      }
      if (!needle) {
        return true;
      }
      return (
        item.customerFullName.toLowerCase().includes(needle) ||
        item.planName.toLowerCase().includes(needle)
      );
    });
  }, [queue, selectedOffset, needle]);

  const hasFilters = Boolean(needle) || selectedOffset !== 'all';

  if (!canReadMemberships && !canReadNotifications && !canSendNotifications) {
    return (
      <ErrorAlert
        title="Access restricted"
        message="You do not have permission to view or send renewal reminders."
      />
    );
  }

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs text-emerald-900">
          Automated WhatsApp delivery is{' '}
          <strong>pending provider activation</strong>. Send manual WhatsApp
          reminders below or adjust schedules in{' '}
          <Link
            href={`${base}/settings?section=notifications`}
            className="font-semibold underline underline-offset-2"
          >
            Settings → Notifications
          </Link>
          .
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-1.5 text-xs text-[var(--ink-secondary)]">
            <input
              type="checkbox"
              checked={includeSuppressed}
              onChange={(e) => setIncludeSuppressed(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[var(--brand-primary)]"
            />
            Show suppressed
          </label>
          {canSendNotifications ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={
                dispatchMutation.isPending ||
                !queue ||
                queue.summary.eligibleCount === 0
              }
              onClick={() => {
                setDispatchNotice(null);
                dispatchMutation.mutate();
              }}
            >
              <Play className="h-3.5 w-3.5" />
              {dispatchMutation.isPending
                ? 'Running dispatch…'
                : 'Run scheduled dispatch'}
            </Button>
          ) : null}
        </div>
      </div>

      {dispatchMutation.isError ? (
        <ErrorAlert
          title="Scheduled dispatch failed"
          message={dispatchMutation.error.message}
          code={
            dispatchMutation.error instanceof ApiClientError
              ? dispatchMutation.error.code
              : undefined
          }
        />
      ) : null}

      {dispatchNotice ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-3 text-xs text-[var(--ink-secondary)]">
          <span>{dispatchNotice}</span>
          <button
            type="button"
            onClick={() => setDispatchNotice(null)}
            className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {queueQuery.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : queueQuery.isError ? (
        <ErrorAlert
          title="Unable to load renewal reminders"
          message={queueQuery.error.message}
          code={
            queueQuery.error instanceof ApiClientError
              ? queueQuery.error.code
              : undefined
          }
        />
      ) : queue ? (
        <>
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Due & Eligible Today"
              value={queue.summary.eligibleCount}
              hint={`Intervals: ${queue.offsetsDays.map(formatOffsetLabel).join(', ')}`}
            />
            <StatCard
              label="Already Sent (Cycle)"
              value={queue.summary.alreadySentCount}
              hint="Duplicate reminders prevented per cycle"
            />
            <StatCard
              label="Suppressed Today"
              value={queue.summary.suppressedCount}
              hint="Renewed, canceled, archived, or opted out"
            />
            <StatCard
              label="Upcoming (Next 7 Days)"
              value={queue.summary.upcomingCount}
              hint="Scheduled follow-ups across authorized branches"
            />
          </section>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <BellRing className="h-4 w-4 text-[var(--brand-primary)]" />
                    Due Renewal Reminders Today
                  </CardTitle>
                  <CardDescription>
                    Evaluated in each branch timezone against configured renewal
                    intervals
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-52 sm:w-60">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
                    <Input
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Filter member or plan…"
                      aria-label="Filter reminders by member or plan"
                      className="h-8 pl-8 pr-7 text-xs"
                    />
                    {searchInput ? (
                      <button
                        type="button"
                        onClick={() => setSearchInput('')}
                        aria-label="Clear search"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>

                  {queue.offsetsDays.length > 1 ? (
                    <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setSelectedOffset('all')}
                        className={`cursor-pointer rounded-md px-2 py-1 font-medium transition-colors ${
                          selectedOffset === 'all'
                            ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-xs'
                            : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        All
                      </button>
                      {queue.offsetsDays.map((offset) => (
                        <button
                          key={offset}
                          type="button"
                          onClick={() => setSelectedOffset(offset)}
                          className={`cursor-pointer rounded-md px-2 py-1 font-medium transition-colors ${
                            selectedOffset === offset
                              ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-xs'
                              : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                          }`}
                        >
                          {formatOffsetLabel(offset)}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  {hasFilters ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setSearchInput('');
                        setSelectedOffset('all');
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Clear
                    </Button>
                  ) : null}
                </div>
              </div>
            </CardHeader>

            <CardContent>
              {!queue.remindersEnabled ? (
                <EmptyState
                  icon={<ShieldAlert className="h-5 w-5" />}
                  title="Renewal reminders are paused"
                  description="Enable renewal reminders under Settings → Notifications to populate the daily follow-up queue."
                />
              ) : filteredDueItems.length === 0 ? (
                <EmptyState
                  icon={<CheckCircle2 className="h-5 w-5" />}
                  title={
                    hasFilters
                      ? 'No reminders match your filter'
                      : 'No renewal reminders due today'
                  }
                  description={
                    hasFilters
                      ? 'Try clearing your search or selecting a different interval.'
                      : 'All members matching today’s reminder schedule have either renewed or been contacted.'
                  }
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                        <th className="py-2.5 pr-4">Member &amp; Branch</th>
                        <th className="py-2.5 pr-4">Plan &amp; Expiry</th>
                        <th className="py-2.5 pr-4">Interval</th>
                        <th className="py-2.5 pr-4">Status</th>
                        <th className="py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {filteredDueItems.map((item) => (
                        <tr key={item.dedupeKey}>
                          <td className="py-3 pr-4">
                            <Link
                              href={`${base}/customers/${item.customerId}`}
                              className="font-medium text-[var(--brand-primary)] hover:underline"
                            >
                              {item.customerFullName}
                            </Link>
                            <p className="text-xs text-[var(--ink-muted)]">
                              {item.customerPhone ?? 'No phone'} ·{' '}
                              {item.branchName} ({item.branchTimeZone})
                            </p>
                          </td>
                          <td className="py-3 pr-4">
                            <p className="font-medium text-[var(--ink-primary)]">
                              {item.planName}
                            </p>
                            <p className="text-xs text-[var(--ink-muted)]">
                              Ends {formatCalendarDate(item.endDate)}
                            </p>
                          </td>
                          <td className="py-3 pr-4">
                            <Badge tone="brand">
                              {formatOffsetLabel(item.offsetDays)}
                            </Badge>
                          </td>
                          <td className="py-3 pr-4">
                            {item.suppressionReason ? (
                              <Badge tone="neutral">
                                {formatSuppressionReason(
                                  item.suppressionReason
                                )}
                              </Badge>
                            ) : item.alreadySent ? (
                              <Badge tone="success">Sent for cycle</Badge>
                            ) : (
                              <Badge tone="warning">Due today</Badge>
                            )}
                          </td>
                          <td className="py-3 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              {canWriteMemberships &&
                              !item.suppressionReason ? (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() =>
                                    setRenewTarget({
                                      membershipId: item.membershipId,
                                      customerId: item.customerId,
                                      customerFullName: item.customerFullName,
                                      branchId: item.branchId,
                                      planId: item.planId,
                                      renewalCount: 0,
                                      effectiveStatus:
                                        item.offsetDays > 0
                                          ? 'expired'
                                          : 'active',
                                    })
                                  }
                                >
                                  <RefreshCw className="h-3.5 w-3.5" />
                                  Renew
                                </Button>
                              ) : null}
                              {!item.suppressionReason &&
                              canSendNotifications ? (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() =>
                                    setShareTarget({
                                      customerId: item.customerId,
                                      membershipId: item.membershipId,
                                      planName: item.planName,
                                      endDate: item.endDate,
                                      timingPhrase: item.timingPhrase,
                                      dedupeKey: item.dedupeKey,
                                    })
                                  }
                                >
                                  <MessageSquare className="h-3.5 w-3.5" />
                                  WhatsApp
                                </Button>
                              ) : null}
                              <Button asChild size="sm" variant="ghost">
                                <Link
                                  href={`${base}/customers/${item.customerId}`}
                                >
                                  Open
                                </Link>
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Clock className="h-4 w-4 text-[var(--brand-primary)]" />
                Upcoming Renewal Reminders (Next 7 Days)
              </CardTitle>
              <CardDescription>
                Eligible reminders scheduled across authorized branches
              </CardDescription>
            </CardHeader>
            <CardContent>
              {filteredUpcomingItems.length === 0 ? (
                <p className="text-sm text-[var(--ink-muted)]">
                  No upcoming renewal reminders scheduled in the next 7 days.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {filteredUpcomingItems.slice(0, 12).map((item) => (
                    <div
                      key={item.dedupeKey}
                      className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`${base}/customers/${item.customerId}`}
                          className="font-medium text-[var(--brand-primary)] hover:underline"
                        >
                          {item.customerFullName}
                        </Link>
                        <p className="text-xs text-[var(--ink-muted)]">
                          {item.planName} · {item.branchName} · Ends{' '}
                          {formatCalendarDate(item.endDate)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge tone="neutral">
                          {formatOffsetLabel(item.offsetDays)}
                        </Badge>
                        <span className="text-xs text-[var(--ink-secondary)]">
                          Due {formatCalendarDate(item.scheduledDate)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}

      {canReadNotifications ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Recent Delivery Activity
            </CardTitle>
            <CardDescription>
              Tracks staff-opened WhatsApp reminders, manual confirmations,
              opt-out suppressions, and retryable failures
            </CardDescription>
          </CardHeader>
          <CardContent>
            {deliveriesQuery.isLoading ? (
              <Skeleton className="h-28 w-full" />
            ) : deliveriesQuery.isError ? (
              <ErrorAlert message={deliveriesQuery.error.message} />
            ) : deliveries.length === 0 ? (
              <p className="text-sm text-[var(--ink-muted)]">
                No reminder or billing delivery activity logged yet.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {deliveries.map((d) => {
                  const badge = deliveryStatusBadge(d.status);
                  return (
                    <div
                      key={d.deliveryId}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                          <span className="font-medium text-[var(--ink-primary)]">
                            {formatStatusLabel(d.templateKey)}
                          </span>
                          <span className="text-xs text-[var(--ink-muted)]">
                            {formatDateTime(d.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[var(--ink-muted)]">
                          {d.recipientPhone ?? d.customerId}
                          {d.lastErrorMessage ? ` · ${d.lastErrorMessage}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        {d.status === 'whatsapp_opened' &&
                        canSendNotifications ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={confirmManualMutation.isPending}
                            onClick={() =>
                              confirmManualMutation.mutate(d.deliveryId)
                            }
                          >
                            Confirm sent
                          </Button>
                        ) : null}
                        {(d.status === 'failed' || d.status === 'retrying') &&
                        canSendNotifications ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={retryMutation.isPending}
                            onClick={() => retryMutation.mutate(d.deliveryId)}
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Retry
                          </Button>
                        ) : null}
                        <Button asChild size="sm" variant="ghost">
                          <Link href={`${base}/customers/${d.customerId}`}>
                            Member
                          </Link>
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {shareTarget ? (
        <WhatsAppShareDialog
          open={Boolean(shareTarget)}
          onOpenChange={(open) => {
            if (!open) {
              setShareTarget(null);
            }
          }}
          tenantId={tenantId}
          customerId={shareTarget.customerId}
          templateKey="membership_renewal_reminder"
          contextKind="membership"
          contextId={shareTarget.membershipId}
          dedupeKey={shareTarget.dedupeKey}
          variables={{
            planName: shareTarget.planName,
            endDate: formatCalendarDate(shareTarget.endDate),
            timingPhrase: shareTarget.timingPhrase,
          }}
          title="Send Renewal Reminder via WhatsApp"
        />
      ) : null}

      {renewTarget ? (
        <MembershipBillingDialog
          open={Boolean(renewTarget)}
          onOpenChange={(open) => {
            if (!open) {
              setRenewTarget(null);
            }
          }}
          mode="renew"
          preselectedCustomerId={renewTarget.customerId}
          preselectedCustomerName={renewTarget.customerFullName ?? undefined}
          membership={renewTarget}
        />
      ) : null}
    </div>
  );
}
