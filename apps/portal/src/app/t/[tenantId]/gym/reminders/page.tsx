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
  ShieldAlert,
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
  Skeleton,
  StatCard,
  formatCalendarDate,
  formatDateTime,
} from '@saas/ui';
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
      return 'Customer opted out';
    case 'customer_archived':
      return 'Customer archived';
    case 'membership_canceled':
      return 'Membership canceled';
    case 'membership_scheduled':
      return 'Membership scheduled';
    case 'missing_phone':
      return 'Missing phone';
    default:
      return reason.replace(/_/g, ' ');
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
      return { label: 'Delivered (local)', tone: 'success' };
    case 'retrying':
      return { label: 'Retrying', tone: 'warning' };
    case 'failed':
      return { label: 'Failed', tone: 'danger' };
    case 'suppressed_opted_out':
      return { label: 'Suppressed (opted out)', tone: 'neutral' };
    case 'suppressed_provider_disabled':
      return { label: 'Provider disabled', tone: 'neutral' };
    default:
      return { label: status.replace(/_/g, ' '), tone: 'brand' };
  }
}

export default function GymRemindersPage() {
  const { apiClient } = useAuth();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const [includeSuppressed, setIncludeSuppressed] = React.useState(true);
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

  const queueQuery = useQuery({
    queryKey: keys.gymReminderQueue({
      branchId: selectedBranchId ?? undefined,
      includeSuppressed,
    }),
    enabled: can('gym:memberships:read'),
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
    enabled: can('tenant:notifications:read'),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/notifications/deliveries',
          {
            params: {
              path: { tenantId },
              query: {
                branchId: selectedBranchId ?? undefined,
                limit: 20,
              },
            },
          }
        )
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Renewal Reminders & Delivery Queue
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            Branch-timezone-aware renewal reminders with opt-out suppression,
            cycle duplicate prevention, and manual WhatsApp sharing.
          </p>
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
          {can('tenant:notifications:send') ? (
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
                ? 'Dispatching…'
                : 'Run local auto-dispatch'}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 px-4 py-3 text-xs text-[var(--ink-secondary)]">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-primary)]" />
        <span>
          External WhatsApp Business API delivery is{' '}
          <strong className="text-[var(--ink-primary)]">
            disabled pending approval
          </strong>
          . Staff can initiate manual WhatsApp reminders below, or test
          automated delivery via the deterministic local adapter in{' '}
          <Link
            href={`${base}/settings`}
            className="font-medium text-[var(--brand-primary)] hover:underline"
          >
            Notification Settings
          </Link>
          .
        </span>
      </div>

      {dispatchMutation.isError ? (
        <ErrorAlert
          message={dispatchMutation.error.message}
          code={
            dispatchMutation.error instanceof ApiClientError
              ? dispatchMutation.error.code
              : undefined
          }
        />
      ) : null}

      {dispatchNotice ? (
        <div className="rounded-xl border border-emerald-300/70 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950">
          {dispatchNotice}
        </div>
      ) : null}

      {queueQuery.isError ? (
        <ErrorAlert message={queueQuery.error.message} />
      ) : queueQuery.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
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
              hint="Scheduled eligible reminders ahead"
            />
          </section>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <BellRing className="h-4 w-4 text-[var(--brand-primary)]" />
                Due Renewal Reminders Today
              </CardTitle>
              <CardDescription>
                Evaluated in each branch timezone against configured renewal
                intervals
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {queue.dueItems.length === 0 ? (
                <div className="p-6">
                  <EmptyState
                    icon={<BellRing className="h-5 w-5" />}
                    title="No renewal reminders due today"
                    description="Eligible members reaching your configured reminder intervals will appear here automatically."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                        <th className="px-5 py-3">Member & Branch</th>
                        <th className="px-4 py-3">Plan & Expiry</th>
                        <th className="px-4 py-3">Interval</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-5 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {queue.dueItems.map((item) => (
                        <tr key={item.dedupeKey}>
                          <td className="px-5 py-3.5">
                            <Link
                              href={`${base}/customers/${item.customerId}`}
                              className="font-medium text-[var(--brand-primary)] hover:underline"
                            >
                              {item.customerFullName}
                            </Link>
                            <p className="text-xs text-[var(--ink-muted)]">
                              {item.customerPhone || 'No phone'} ·{' '}
                              {item.branchName} ({item.branchTimeZone})
                            </p>
                          </td>
                          <td className="px-4 py-3.5 text-xs">
                            <p className="font-medium text-[var(--ink-primary)]">
                              {item.planName}
                            </p>
                            <p className="text-[var(--ink-muted)]">
                              Ends {formatCalendarDate(item.endDate)}
                            </p>
                          </td>
                          <td className="px-4 py-3.5">
                            <Badge tone="brand">
                              {formatOffsetLabel(item.offsetDays)}
                            </Badge>
                          </td>
                          <td className="px-4 py-3.5">
                            {item.suppressionReason ? (
                              <Badge tone="neutral">
                                Suppressed:{' '}
                                {formatSuppressionReason(
                                  item.suppressionReason
                                )}
                              </Badge>
                            ) : item.alreadySent ? (
                              <Badge tone="success">Already sent</Badge>
                            ) : (
                              <Badge tone="warning">Due today</Badge>
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            {item.eligible &&
                            can('tenant:notifications:send') ? (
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
                                Send via WhatsApp
                              </Button>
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
            <CardContent className="p-0">
              {queue.upcomingItems.length === 0 ? (
                <p className="px-5 py-6 text-sm text-[var(--ink-muted)]">
                  No upcoming renewal reminders scheduled in the next 7 days.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {queue.upcomingItems.slice(0, 20).map((item) => (
                    <div
                      key={item.dedupeKey}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm"
                    >
                      <div>
                        <Link
                          href={`${base}/customers/${item.customerId}`}
                          className="font-medium text-[var(--brand-primary)] hover:underline"
                        >
                          {item.customerFullName}
                        </Link>
                        <p className="text-xs text-[var(--ink-muted)]">
                          {item.planName} · {item.branchName} · Expires{' '}
                          {formatCalendarDate(item.endDate)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge tone="neutral">
                          {formatOffsetLabel(item.offsetDays)}
                        </Badge>
                        <span className="text-xs text-[var(--ink-muted)]">
                          Scheduled {formatCalendarDate(item.scheduledDate)}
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

      {can('tenant:notifications:read') ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Recent Delivery History & Failure Visibility
            </CardTitle>
            <CardDescription>
              Distinguishes manual WhatsApp opens from manually confirmed shares
              and local automated deliveries
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {deliveriesQuery.isError ? (
              <div className="p-5">
                <ErrorAlert message={deliveriesQuery.error.message} />
              </div>
            ) : deliveriesQuery.isLoading ? (
              <div className="p-5">
                <Skeleton className="h-24 w-full" />
              </div>
            ) : deliveries.length === 0 ? (
              <p className="px-5 py-6 text-sm text-[var(--ink-muted)]">
                No notifications recorded yet for the selected branch scope.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      <th className="px-5 py-3">Recipient & Template</th>
                      <th className="px-4 py-3">Mode</th>
                      <th className="px-4 py-3">Status & Attempts</th>
                      <th className="px-4 py-3">Timestamp</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {deliveries.map((d) => {
                      const badge = deliveryStatusBadge(d.status);
                      return (
                        <tr key={d.deliveryId}>
                          <td className="px-5 py-3 text-xs">
                            <Link
                              href={`${base}/customers/${d.customerId}`}
                              className="font-medium text-[var(--brand-primary)] hover:underline"
                            >
                              {d.customerFullName ?? d.customerId}
                            </Link>
                            <p className="text-[var(--ink-muted)]">
                              {d.templateKey.replace(/_/g, ' ')} (v
                              {d.templateVersion})
                            </p>
                            {d.lastErrorMessage ? (
                              <p className="mt-0.5 text-rose-700">
                                {d.lastErrorMessage}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 text-xs capitalize text-[var(--ink-secondary)]">
                            {d.mode.replace(/_/g, ' ')}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <Badge tone={badge.tone}>{badge.label}</Badge>
                            <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                              Attempt {d.attemptCount}/{d.maxAttempts}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-xs text-[var(--ink-muted)]">
                            {formatDateTime(d.createdAt)}
                          </td>
                          <td className="px-5 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {d.mode === 'manual_whatsapp' &&
                              d.status === 'whatsapp_opened' &&
                              can('tenant:notifications:send') ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={confirmManualMutation.isPending}
                                  onClick={() =>
                                    confirmManualMutation.mutate(d.deliveryId)
                                  }
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Confirm sent
                                </Button>
                              ) : null}
                              {d.mode === 'automated_local' &&
                              (d.status === 'failed' ||
                                d.status === 'retrying') &&
                              d.attemptCount < d.maxAttempts &&
                              can('tenant:notifications:send') ? (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={retryMutation.isPending}
                                  onClick={() =>
                                    retryMutation.mutate(d.deliveryId)
                                  }
                                >
                                  <RefreshCw className="h-3.5 w-3.5" />
                                  Retry
                                </Button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      <WhatsAppShareDialog
        open={Boolean(shareTarget)}
        onOpenChange={(next) => {
          if (!next) {
            setShareTarget(null);
          }
        }}
        tenantId={tenantId}
        customerId={shareTarget?.customerId ?? ''}
        templateKey="membership_renewal_reminder"
        contextKind="membership"
        contextId={shareTarget?.membershipId}
        dedupeKey={shareTarget?.dedupeKey}
        variables={
          shareTarget
            ? {
                planName: shareTarget.planName,
                endDate: shareTarget.endDate,
                timingPhrase: shareTarget.timingPhrase,
              }
            : undefined
        }
        title="Send Renewal Reminder via WhatsApp"
      />
    </div>
  );
}
