'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  Archive,
  BellRing,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Dumbbell,
  History,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Users,
  X,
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
  ConfirmDialog,
  Dialog,
  DialogContent,
  EmptyState,
  ErrorAlert,
  Input,
  Label,
  Select,
  Skeleton,
  formatCalendarDate,
  formatMinorCurrency,
  formatStatusLabel,
} from '@saas/ui';
import { CustomerAvatar } from '@/components/customer-avatar';
import { CollectPaymentQuickDialog } from '@/components/members/CollectPaymentQuickDialog';
import { CreateMemberDialog } from '@/components/members/CreateMemberDialog';
import { MembershipHistoryDialog } from '@/components/members/MembershipHistoryDialog';
import { RemindersQueuePanel } from '@/components/members/RemindersQueuePanel';
import { MembershipBillingDialog } from '@/components/membership-billing-dialog';
import { WhatsAppShareDialog } from '@/components/whatsapp-share-dialog';
import { useCursorPagination } from '@/hooks/use-cursor-pagination';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { getMemberLabels } from '@/lib/navigation';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

export type MembersWorkspaceMode = 'directory' | 'memberships' | 'reminders';

type MemberSegment =
  | 'all'
  | 'active'
  | 'expiring_today'
  | 'expiring_tomorrow'
  | 'expiring7'
  | 'expiring30'
  | 'expiring_month'
  | 'scheduled'
  | 'expired'
  | 'balance_due'
  | 'archived'
  | 'canceled';

const MEMBERSHIP_PRIORITY: Record<string, number> = {
  active: 5,
  scheduled: 4,
  expired: 3,
  archived: 2,
  canceled: 1,
};

function membershipTone(
  effectiveStatus: string,
  daysRemaining: number
): 'success' | 'warning' | 'danger' | 'neutral' | 'brand' {
  if (effectiveStatus === 'active') {
    return daysRemaining <= 7 ? 'warning' : 'success';
  }
  if (effectiveStatus === 'scheduled') {
    return 'brand';
  }
  if (effectiveStatus === 'expired') {
    return 'danger';
  }
  return 'neutral';
}

function membershipLabel(
  effectiveStatus: string,
  daysRemaining: number
): string {
  if (effectiveStatus === 'active') {
    if (daysRemaining === 0) {
      return 'Expires today';
    }
    if (daysRemaining === 1) {
      return 'Expires tomorrow';
    }
    if (daysRemaining <= 7) {
      return `Expiring · ${daysRemaining}d`;
    }
    return `Active · ${daysRemaining}d`;
  }
  return formatStatusLabel(effectiveStatus);
}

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

function parseInitialSegment(
  mode: MembersWorkspaceMode,
  searchParams: URLSearchParams,
  canReadCustomers: boolean
): MemberSegment {
  const expiryWindow = searchParams.get('expiryWindow');
  if (expiryWindow === 'today') return 'expiring_today';
  if (expiryWindow === 'tomorrow') return 'expiring_tomorrow';
  if (expiryWindow === '7d') return 'expiring7';
  if (expiryWindow === '30d') return 'expiring30';
  if (expiryWindow === 'this_month') return 'expiring_month';

  const status = searchParams.get('status');
  if (status === 'archived') return 'archived';

  const filter = searchParams.get('filter');
  if (
    filter === 'active' ||
    filter === 'expiring_today' ||
    filter === 'expiring_tomorrow' ||
    filter === 'expiring7' ||
    filter === 'expiring30' ||
    filter === 'expiring_month' ||
    filter === 'scheduled' ||
    filter === 'expired' ||
    filter === 'balance_due' ||
    filter === 'archived' ||
    filter === 'canceled'
  ) {
    return filter;
  }

  if (mode === 'memberships' && !canReadCustomers) {
    return 'active';
  }
  if (mode === 'memberships' && searchParams.get('planId')) {
    return 'active';
  }
  return canReadCustomers ? 'all' : 'active';
}

export function MembersWorkspace({ mode }: { mode: MembersWorkspaceMode }) {
  const { apiClient } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can, canAny, authorizedBranches, enabledProducts } =
    useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const labels = getMemberLabels(enabledProducts);
  const base = `/t/${tenantId}`;
  const canReadCustomers = can('tenant:customers:read');
  const canWriteCustomers = can('tenant:customers:write');
  const canReadInvoices = can('tenant:invoices:read');
  const canRecordPayments = can('tenant:payments:record');
  const canReadMemberships = labels.isGym && can('gym:memberships:read');
  const canWriteMemberships = labels.isGym && can('gym:memberships:write');
  const canReadPlans = labels.isGym && can('gym:plans:read');
  const canViewReminders =
    labels.isGym &&
    canAny(['tenant:notifications:read', 'tenant:notifications:send']);
  const canSendNotifications = can('tenant:notifications:send');

  const [activeView, setActiveView] = React.useState<'directory' | 'reminders'>(
    () =>
      mode === 'reminders' || searchParams.get('view') === 'reminders'
        ? 'reminders'
        : 'directory'
  );

  const [segment, setSegment] = React.useState<MemberSegment>(() =>
    parseInitialSegment(mode, searchParams, canReadCustomers)
  );
  const [planIdFilter, setPlanIdFilter] = React.useState(
    () => searchParams.get('planId') ?? ''
  );
  const [searchInput, setSearchInput] = React.useState(
    () => searchParams.get('q') ?? ''
  );
  const appliedSearch = useDebouncedValue(searchInput.trim(), 280);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [enrollOpen, setEnrollOpen] = React.useState(false);
  const [enrollTarget, setEnrollTarget] = React.useState<{
    customerId: string;
    fullName: string;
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
  const [collectTarget, setCollectTarget] = React.useState<{
    customerId: string;
    customerName: string;
    branchId?: string;
    invoiceId?: string;
    amountMinor?: number;
    currency?: string;
  } | null>(null);
  const [waReminderTarget, setWaReminderTarget] = React.useState<{
    customerId: string;
    membershipId?: string;
    planName?: string;
    endDate?: string;
    timingPhrase?: string;
    invoiceId?: string;
    invoiceNumber?: string;
    dueFormatted?: string;
  } | null>(null);
  const [archiveTarget, setArchiveTarget] = React.useState<{
    customerId: string;
    fullName: string;
  } | null>(null);
  const [cancelTargetId, setCancelTargetId] = React.useState<string | null>(
    null
  );
  const [cancelReason, setCancelReason] = React.useState('');
  const [historyTargetId, setHistoryTargetId] = React.useState<string | null>(
    null
  );

  React.useEffect(() => {
    if (searchParams.get('new') === '1' && canWriteCustomers) {
      setCreateOpen(true);
    }
  }, [searchParams, canWriteCustomers]);

  const isDirectoryQuery =
    activeView === 'directory' &&
    (segment === 'all' || segment === 'archived') &&
    !planIdFilter &&
    canReadCustomers;

  const isBalanceDueQuery =
    activeView === 'directory' && segment === 'balance_due' && canReadInvoices;

  const isMembershipQuery =
    activeView === 'directory' &&
    !isDirectoryQuery &&
    !isBalanceDueQuery &&
    canReadMemberships;

  const pagination = useCursorPagination(
    `${selectedBranchId ?? ''}|${activeView}|${segment}|${planIdFilter}|${appliedSearch}`
  );

  React.useEffect(() => {
    if (mode === 'reminders') {
      return;
    }
    const params = new URLSearchParams();
    if (activeView === 'reminders') {
      params.set('view', 'reminders');
    } else {
      if (segment === 'expiring_today') {
        params.set('expiryWindow', 'today');
      } else if (segment === 'expiring_tomorrow') {
        params.set('expiryWindow', 'tomorrow');
      } else if (segment === 'expiring7') {
        params.set('expiryWindow', '7d');
      } else if (segment === 'expiring30') {
        params.set('expiryWindow', '30d');
      } else if (segment === 'expiring_month') {
        params.set('expiryWindow', 'this_month');
      } else if (segment === 'archived') {
        params.set('status', 'archived');
      } else if (segment !== 'all') {
        params.set('filter', segment);
      }
      if (planIdFilter) {
        params.set('planId', planIdFilter);
      }
      if (appliedSearch) {
        params.set('q', appliedSearch);
      }
    }
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [
    mode,
    activeView,
    segment,
    planIdFilter,
    appliedSearch,
    router,
    pathname,
  ]);

  const branchNameById = React.useMemo(
    () => new Map(authorizedBranches.map((b) => [b.branchId, b.name])),
    [authorizedBranches]
  );

  const customersSummaryQuery = useQuery({
    queryKey: keys.customersSummary({
      branchId: selectedBranchId ?? undefined,
    }),
    enabled: canReadCustomers,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/customers/summary', {
          params: {
            path: { tenantId },
            query: { branchId: selectedBranchId ?? undefined },
          },
        })
      ),
  });

  const membershipsSummaryQuery = useQuery({
    queryKey: keys.gymMembershipsSummary({
      branchId: selectedBranchId ?? undefined,
    }),
    enabled: canReadMemberships,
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

  const invoicesSummaryQuery = useQuery({
    queryKey: keys.invoicesSummary({
      branchId: selectedBranchId ?? undefined,
    }),
    enabled: canReadInvoices,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/invoices/summary', {
          params: {
            path: { tenantId },
            query: { branchId: selectedBranchId ?? undefined },
          },
        })
      ),
  });

  const reminderBadgeQuery = useQuery({
    queryKey: keys.gymReminderQueue({
      branchId: selectedBranchId ?? undefined,
      includeSuppressed: false,
    }),
    enabled: canViewReminders && canReadMemberships,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/gym/reminders/queue', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              includeSuppressed: 'false',
            },
          },
        })
      ),
  });

  const plansQuery = useQuery({
    queryKey: keys.gymPlans({
      branchId: selectedBranchId ?? undefined,
      status: 'active',
      limit: 100,
    }),
    enabled: canReadPlans,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/gym/plans', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              status: 'active',
              limit: 100,
            },
          },
        })
      ),
  });

  const customersQuery = useQuery({
    queryKey: keys.customers({
      branchId: selectedBranchId ?? undefined,
      status: segment === 'archived' ? 'archived' : 'active',
      q: appliedSearch || undefined,
      includeBalances: canReadInvoices,
      cursor: pagination.currentCursor,
      limit: 15,
    }),
    enabled: isDirectoryQuery,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/customers', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              status: segment === 'archived' ? 'archived' : 'active',
              q: appliedSearch || undefined,
              ...(canReadInvoices ? { includeBalances: 'true' as const } : {}),
              cursor: pagination.currentCursor,
              limit: 15,
            },
          },
        })
      ),
  });

  const customers = React.useMemo(
    () => customersQuery.data?.data ?? [],
    [customersQuery.data]
  );
  const customerIdsCsv = React.useMemo(
    () => customers.map((c) => c.customerId).join(','),
    [customers]
  );

  const membershipsBatchQuery = useQuery({
    queryKey: keys.gymMemberships({
      branchId: selectedBranchId ?? undefined,
      customerIds: customerIdsCsv,
      limit: 100,
    }),
    enabled: isDirectoryQuery && canReadMemberships && customers.length > 0,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/gym/memberships', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              customerIds: customerIdsCsv,
              limit: 100,
            },
          },
        })
      ),
  });

  const membershipByCustomerId = React.useMemo(() => {
    const map = new Map<
      string,
      NonNullable<typeof membershipsBatchQuery.data>['data'][number]
    >();
    for (const m of membershipsBatchQuery.data?.data ?? []) {
      const existing = map.get(m.customerId);
      if (!existing) {
        map.set(m.customerId, m);
        continue;
      }
      const nextPrio = MEMBERSHIP_PRIORITY[m.effectiveStatus] ?? 0;
      const prevPrio = MEMBERSHIP_PRIORITY[existing.effectiveStatus] ?? 0;
      if (
        nextPrio > prevPrio ||
        (nextPrio === prevPrio && m.endDate > existing.endDate)
      ) {
        map.set(m.customerId, m);
      }
    }
    return map;
  }, [membershipsBatchQuery.data]);

  const apiEffectiveStatus =
    segment === 'active' ||
    segment === 'scheduled' ||
    segment === 'expired' ||
    segment === 'archived' ||
    segment === 'canceled'
      ? segment
      : undefined;

  const apiExpiryWindow =
    segment === 'expiring_today'
      ? ('today' as const)
      : segment === 'expiring_tomorrow'
        ? ('tomorrow' as const)
        : segment === 'expiring7'
          ? ('7d' as const)
          : segment === 'expiring30'
            ? ('30d' as const)
            : segment === 'expiring_month'
              ? ('this_month' as const)
              : undefined;

  const membershipsQuery = useQuery({
    queryKey: keys.gymMemberships({
      branchId: selectedBranchId ?? undefined,
      planId: planIdFilter || undefined,
      q: appliedSearch || undefined,
      effectiveStatus: apiEffectiveStatus,
      expiryWindow: apiExpiryWindow,
      cursor: pagination.currentCursor,
      limit: 20,
    }),
    enabled: isMembershipQuery,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/gym/memberships', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              planId: planIdFilter || undefined,
              q: appliedSearch || undefined,
              effectiveStatus: apiEffectiveStatus,
              expiryWindow: apiExpiryWindow,
              cursor: pagination.currentCursor,
              limit: 20,
            },
          },
        })
      ),
  });

  const openInvoicesQuery = useQuery({
    queryKey: keys.invoices({
      branchId: selectedBranchId ?? undefined,
      status: 'open',
      q: appliedSearch || undefined,
      cursor: pagination.currentCursor,
      limit: 20,
    }),
    enabled: isBalanceDueQuery,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/invoices', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              status: 'open',
              q: appliedSearch || undefined,
              cursor: pagination.currentCursor,
              limit: 20,
            },
          },
        })
      ),
  });

  const transitionMutation = useMutation({
    mutationFn: async (params: {
      customerId: string;
      action: 'archive' | 'restore';
    }) => {
      if (params.action === 'archive') {
        return unwrapApiResponse(
          await apiClient.POST(
            '/v1/tenants/{tenantId}/customers/{customerId}/archive',
            {
              params: { path: { tenantId, customerId: params.customerId } },
            }
          )
        );
      }
      return unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/customers/{customerId}/restore',
          {
            params: { path: { tenantId, customerId: params.customerId } },
          }
        )
      );
    },
    onSuccess: async () => {
      setArchiveTarget(null);
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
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

  if (mode === 'reminders' && !canViewReminders) {
    return (
      <ErrorAlert
        title="Access restricted"
        message="You do not have permission to view renewal reminders."
      />
    );
  }

  if (!canReadCustomers && !canReadMemberships) {
    return (
      <ErrorAlert
        title="Access restricted"
        message={`You do not have permission to view ${labels.pluralLower}.`}
      />
    );
  }

  const customersSummary = customersSummaryQuery.data?.summary;
  const membershipsSummary = membershipsSummaryQuery.data?.summary;
  const invoicesSummary = invoicesSummaryQuery.data?.summary;
  const dueRemindersCount =
    reminderBadgeQuery.data?.queue.summary.eligibleCount ?? 0;
  const plans = plansQuery.data?.data ?? [];

  const segmentPills: Array<{
    id: MemberSegment;
    label: string;
    count?: number;
  }> = [
    ...(canReadCustomers
      ? [
          {
            id: 'all' as const,
            label: 'All',
            count: customersSummary?.activeCount,
          },
        ]
      : []),
    ...(canReadMemberships
      ? [
          {
            id: 'active' as const,
            label: 'Active',
            count: membershipsSummary?.activeCount,
          },
          { id: 'expiring_today' as const, label: 'Expiring Today' },
          { id: 'expiring_tomorrow' as const, label: 'Tomorrow' },
          {
            id: 'expiring7' as const,
            label: 'Expiring 7d',
            count: membershipsSummary?.expiringIn7DaysCount,
          },
          {
            id: 'expiring30' as const,
            label: 'Expiring 30d',
            count: membershipsSummary?.expiringIn30DaysCount,
          },
          { id: 'expiring_month' as const, label: 'This Month' },
          {
            id: 'scheduled' as const,
            label: 'Scheduled',
            count: membershipsSummary?.scheduledCount,
          },
          {
            id: 'expired' as const,
            label: 'Expired',
            count: membershipsSummary?.expiredCount,
          },
        ]
      : []),
    ...(canReadInvoices
      ? [
          {
            id: 'balance_due' as const,
            label: 'Balance Due',
            count: invoicesSummary?.openInvoiceCount,
          },
        ]
      : []),
    ...(canReadCustomers
      ? [
          {
            id: 'archived' as const,
            label: 'Archived',
            count: customersSummary?.archivedCount,
          },
        ]
      : []),
    ...(canReadMemberships
      ? [
          {
            id: 'canceled' as const,
            label: 'Canceled',
            count: membershipsSummary?.canceledCount,
          },
        ]
      : []),
  ];

  const hasFilters =
    segment !== (canReadCustomers ? 'all' : 'active') ||
    Boolean(planIdFilter) ||
    Boolean(appliedSearch);

  const nextCursor = isDirectoryQuery
    ? (customersQuery.data?.page.nextCursor ?? null)
    : isBalanceDueQuery
      ? (openInvoicesQuery.data?.page.nextCursor ?? null)
      : (membershipsQuery.data?.page.nextCursor ?? null);

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            {activeView === 'reminders' ? 'Renewal Reminders' : labels.plural}
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            {activeView === 'reminders'
              ? 'Follow up with members due for renewal using branch-local schedules and WhatsApp.'
              : labels.isGym
                ? 'Search members, track active & expiring plans, collect dues, and send reminders from one directory.'
                : 'Search and manage customer records, balances, and profiles.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canWriteMemberships && activeView === 'directory' ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setEnrollOpen(true)}
            >
              <Dumbbell className="h-4 w-4" />
              Enroll &amp; Bill
            </Button>
          ) : null}
          {canWriteCustomers ? (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              Add {labels.singularLower}
            </Button>
          ) : null}
        </div>
      </div>

      {canViewReminders ? (
        <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={() => setActiveView('directory')}
            className={`inline-flex cursor-pointer items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors ${
              activeView === 'directory'
                ? 'border-[var(--brand-primary)] text-[var(--brand-primary)]'
                : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Users className="h-4 w-4" />
            {labels.plural} Directory
          </button>
          <button
            type="button"
            onClick={() => setActiveView('reminders')}
            className={`inline-flex cursor-pointer items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors ${
              activeView === 'reminders'
                ? 'border-[var(--brand-primary)] text-[var(--brand-primary)]'
                : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <BellRing className="h-4 w-4" />
            Reminders Queue
            {dueRemindersCount > 0 ? (
              <Badge tone="warning">{dueRemindersCount}</Badge>
            ) : null}
          </button>
        </div>
      ) : null}

      {activeView === 'reminders' ? (
        <RemindersQueuePanel />
      ) : (
        <Card className="overflow-hidden">
          <div className="space-y-3 border-b border-[var(--border-hairline)] p-4">
            <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[var(--surface-subtle)] p-1">
              {segmentPills.map((pill) => {
                const active = segment === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => {
                      setSegment(pill.id);
                      if (
                        pill.id === 'all' ||
                        pill.id === 'archived' ||
                        pill.id === 'balance_due'
                      ) {
                        setPlanIdFilter('');
                      }
                    }}
                    className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-xs'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {pill.label}
                    {pill.count !== undefined ? (
                      <span className="ml-1.5 text-[11px] opacity-70">
                        {pill.count}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
                <Input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search name, phone, or email…"
                  aria-label="Directory search"
                  className="h-9 pl-8 pr-8 text-xs"
                />
                {searchInput ? (
                  <button
                    type="button"
                    onClick={() => setSearchInput('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>

              {canReadPlans && plans.length > 0 && segment !== 'balance_due' ? (
                <Select
                  aria-label="Filter by plan"
                  value={planIdFilter}
                  onChange={(e) => {
                    const nextPlan = e.target.value;
                    setPlanIdFilter(nextPlan);
                    if (
                      nextPlan &&
                      (segment === 'all' || segment === 'archived')
                    ) {
                      setSegment('active');
                    }
                  }}
                  className="h-9 w-48 text-xs"
                >
                  <option value="">All plans</option>
                  {plans.map((p) => (
                    <option key={p.planId} value={p.planId}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              ) : null}

              {hasFilters ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSegment(canReadCustomers ? 'all' : 'active');
                    setPlanIdFilter('');
                    setSearchInput('');
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Clear filters
                </Button>
              ) : null}
            </div>
          </div>

          {isDirectoryQuery ? (
            customersQuery.isError ? (
              <div className="p-4">
                <ErrorAlert
                  message={customersQuery.error.message}
                  code={
                    customersQuery.error instanceof ApiClientError
                      ? customersQuery.error.code
                      : undefined
                  }
                />
              </div>
            ) : customersQuery.isLoading ? (
              <div className="space-y-3 p-4">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : customers.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<Users className="h-5 w-5" />}
                  title={
                    appliedSearch
                      ? `No ${labels.pluralLower} match "${appliedSearch}"`
                      : segment === 'archived'
                        ? `No archived ${labels.pluralLower}`
                        : `No ${labels.pluralLower} yet`
                  }
                  description={
                    appliedSearch
                      ? 'Try searching by full name, phone digits, or email address.'
                      : segment === 'archived'
                        ? `Archived ${labels.pluralLower} appear here and can be restored anytime.`
                        : `Add your first ${labels.singularLower} to start managing memberships and billing.`
                  }
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[740px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/60 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      <th className="px-4 py-2.5">{labels.singular}</th>
                      <th className="px-4 py-2.5">Contact</th>
                      {canReadMemberships ? (
                        <th className="px-4 py-2.5">Membership</th>
                      ) : null}
                      {canReadInvoices ? (
                        <th className="px-4 py-2.5 text-right">Due</th>
                      ) : null}
                      <th className="px-4 py-2.5">Branch</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {customers.map((customer) => {
                      const mem = membershipByCustomerId.get(
                        customer.customerId
                      );
                      const dueMinor = customer.openReceivableMinor ?? 0;
                      const dueCurrency =
                        customer.openReceivableCurrency ?? 'INR';
                      const canRenewHere =
                        canWriteMemberships &&
                        mem &&
                        (mem.effectiveStatus === 'active' ||
                          mem.effectiveStatus === 'expired');

                      return (
                        <tr
                          key={customer.customerId}
                          className="transition-colors hover:bg-[var(--surface-canvas)]/50"
                        >
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3">
                              <CustomerAvatar
                                tenantId={tenantId}
                                customerId={customer.customerId}
                                fullName={customer.fullName}
                                hasPhoto={Boolean(customer.photoAssetPath)}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <Link
                                  href={`${base}/customers/${customer.customerId}`}
                                  className="block truncate font-medium text-[var(--ink-primary)] hover:text-[var(--brand-primary)] hover:underline"
                                >
                                  {customer.fullName}
                                </Link>
                                <p className="text-xs text-[var(--ink-muted)]">
                                  Joined{' '}
                                  {formatCalendarDate(customer.dateJoined)}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-mono text-xs text-[var(--ink-primary)]">
                              {customer.phone}
                            </p>
                            {customer.email ? (
                              <p className="max-w-[200px] truncate text-xs text-[var(--ink-muted)]">
                                {customer.email}
                              </p>
                            ) : null}
                          </td>
                          {canReadMemberships ? (
                            <td className="px-4 py-3">
                              {mem ? (
                                <div className="space-y-0.5">
                                  <Badge
                                    tone={membershipTone(
                                      mem.effectiveStatus,
                                      mem.daysRemaining
                                    )}
                                  >
                                    {membershipLabel(
                                      mem.effectiveStatus,
                                      mem.daysRemaining
                                    )}
                                  </Badge>
                                  <p className="max-w-[180px] truncate text-xs text-[var(--ink-muted)]">
                                    {mem.planSnapshot.name} ·{' '}
                                    {formatCalendarDate(mem.endDate)}
                                  </p>
                                </div>
                              ) : (
                                <Badge tone="neutral">No plan</Badge>
                              )}
                            </td>
                          ) : null}
                          {canReadInvoices ? (
                            <td className="px-4 py-3 text-right font-medium tabular-nums">
                              {dueMinor > 0 ? (
                                <span className="text-amber-700">
                                  {formatMinorCurrency(dueMinor, dueCurrency)}
                                </span>
                              ) : (
                                <span className="text-[var(--ink-muted)]">
                                  —
                                </span>
                              )}
                            </td>
                          ) : null}
                          <td className="px-4 py-3">
                            <Badge tone="neutral">
                              <span className="max-w-[130px] truncate">
                                {branchNameById.get(customer.branchId) ??
                                  customer.branchId}
                              </span>
                            </Badge>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {dueMinor > 0 && canRecordPayments ? (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() =>
                                    setCollectTarget({
                                      customerId: customer.customerId,
                                      customerName: customer.fullName,
                                      branchId: customer.branchId,
                                      amountMinor: dueMinor,
                                      currency: dueCurrency,
                                    })
                                  }
                                >
                                  <CreditCard className="h-3.5 w-3.5" />
                                  Collect
                                </Button>
                              ) : null}

                              {segment === 'all' ? (
                                canRenewHere && mem ? (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() =>
                                      setRenewTarget({
                                        membershipId: mem.membershipId,
                                        customerId: customer.customerId,
                                        customerFullName: customer.fullName,
                                        branchId: mem.branchId,
                                        planId: mem.planId,
                                        renewalCount: mem.renewalCount,
                                        effectiveStatus: mem.effectiveStatus,
                                      })
                                    }
                                  >
                                    Renew
                                  </Button>
                                ) : canWriteMemberships &&
                                  customer.status === 'active' ? (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() =>
                                      setEnrollTarget({
                                        customerId: customer.customerId,
                                        fullName: customer.fullName,
                                      })
                                    }
                                  >
                                    Enroll
                                  </Button>
                                ) : null
                              ) : null}

                              {mem &&
                              canSendNotifications &&
                              (mem.effectiveStatus === 'active' ||
                                mem.effectiveStatus === 'expired') ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  aria-label={`Send WhatsApp reminder to ${customer.fullName}`}
                                  title="WhatsApp reminder"
                                  onClick={() =>
                                    setWaReminderTarget({
                                      customerId: customer.customerId,
                                      membershipId: mem.membershipId,
                                      planName: mem.planSnapshot.name,
                                      endDate: mem.endDate,
                                      timingPhrase: buildTimingPhrase(
                                        mem.effectiveStatus,
                                        mem.daysRemaining
                                      ),
                                    })
                                  }
                                >
                                  <MessageSquare className="h-3.5 w-3.5" />
                                </Button>
                              ) : null}

                              <Button asChild size="sm" variant="ghost">
                                <Link
                                  href={`${base}/customers/${customer.customerId}`}
                                >
                                  Open
                                </Link>
                              </Button>

                              {canWriteCustomers ? (
                                customer.status === 'active' ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`Archive ${customer.fullName}`}
                                    title={`Archive ${customer.fullName}`}
                                    className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                    onClick={() =>
                                      setArchiveTarget({
                                        customerId: customer.customerId,
                                        fullName: customer.fullName,
                                      })
                                    }
                                  >
                                    <Archive className="h-3.5 w-3.5" />
                                  </Button>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={transitionMutation.isPending}
                                    onClick={() =>
                                      transitionMutation.mutate({
                                        customerId: customer.customerId,
                                        action: 'restore',
                                      })
                                    }
                                  >
                                    Restore
                                  </Button>
                                )
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : isBalanceDueQuery ? (
            openInvoicesQuery.isError ? (
              <div className="p-4">
                <ErrorAlert message={openInvoicesQuery.error.message} />
              </div>
            ) : openInvoicesQuery.isLoading ? (
              <div className="space-y-3 p-4">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : (openInvoicesQuery.data?.data ?? []).length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<CreditCard className="h-5 w-5" />}
                  title="No outstanding balances"
                  description="All member invoices in this scope are fully settled."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/60 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      <th className="px-4 py-2.5">{labels.singular}</th>
                      <th className="px-4 py-2.5">Invoice</th>
                      <th className="px-4 py-2.5">Branch</th>
                      <th className="px-4 py-2.5 text-right">Total</th>
                      <th className="px-4 py-2.5 text-right">Balance Due</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {(openInvoicesQuery.data?.data ?? []).map((inv) => {
                      const memberName =
                        inv.customerSnapshot?.fullName ?? inv.customerId;
                      return (
                        <tr
                          key={inv.invoiceId}
                          className="transition-colors hover:bg-[var(--surface-canvas)]/50"
                        >
                          <td className="px-4 py-3">
                            <Link
                              href={`${base}/customers/${inv.customerId}`}
                              className="font-medium text-[var(--ink-primary)] hover:text-[var(--brand-primary)] hover:underline"
                            >
                              {memberName}
                            </Link>
                            <p className="text-xs text-[var(--ink-muted)]">
                              {formatCalendarDate(inv.effectiveDate)}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <Link
                              href={`${base}/billing/invoices/${inv.invoiceId}`}
                              className="font-mono text-xs font-medium text-[var(--brand-primary)] hover:underline"
                            >
                              {inv.invoiceNumber}
                            </Link>
                            <div className="mt-0.5">
                              <Badge
                                tone={
                                  inv.status === 'partially_paid'
                                    ? 'warning'
                                    : 'neutral'
                                }
                              >
                                {formatStatusLabel(inv.status)}
                              </Badge>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone="neutral">
                              {branchNameById.get(inv.branchId) ?? inv.branchId}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-[var(--ink-secondary)]">
                            {formatMinorCurrency(inv.totalMinor, inv.currency)}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums text-amber-700">
                            {formatMinorCurrency(
                              inv.balanceDueMinor,
                              inv.currency
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {canRecordPayments ? (
                                <Button
                                  size="sm"
                                  onClick={() =>
                                    setCollectTarget({
                                      customerId: inv.customerId,
                                      customerName: memberName,
                                      branchId: inv.branchId,
                                      invoiceId: inv.invoiceId,
                                      amountMinor: inv.balanceDueMinor,
                                      currency: inv.currency,
                                    })
                                  }
                                >
                                  <CreditCard className="h-3.5 w-3.5" />
                                  Collect
                                </Button>
                              ) : null}
                              {canSendNotifications ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  aria-label={`Send WhatsApp invoice reminder for ${memberName}`}
                                  onClick={() =>
                                    setWaReminderTarget({
                                      customerId: inv.customerId,
                                      invoiceId: inv.invoiceId,
                                      invoiceNumber: inv.invoiceNumber,
                                      dueFormatted: formatMinorCurrency(
                                        inv.balanceDueMinor,
                                        inv.currency
                                      ),
                                    })
                                  }
                                >
                                  <MessageSquare className="h-3.5 w-3.5" />
                                </Button>
                              ) : null}
                              <Button asChild size="sm" variant="ghost">
                                <Link
                                  href={`${base}/customers/${inv.customerId}`}
                                >
                                  Open
                                </Link>
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : membershipsQuery.isError ? (
            <div className="p-4">
              <ErrorAlert message={membershipsQuery.error.message} />
            </div>
          ) : membershipsQuery.isLoading ? (
            <div className="space-y-3 p-4">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : (membershipsQuery.data?.data ?? []).length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Dumbbell className="h-5 w-5" />}
                title="No memberships match this filter"
                description="Try switching segment filters or clearing your search query."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/60 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-4 py-2.5">
                      {labels.singular} &amp; Plan
                    </th>
                    <th className="px-4 py-2.5">Branch</th>
                    <th className="px-4 py-2.5">Period</th>
                    <th className="px-4 py-2.5 text-right">Price</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {(membershipsQuery.data?.data ?? []).map((m) => {
                    const memberName = m.customerFullName ?? m.customerId;
                    return (
                      <tr
                        key={m.membershipId}
                        className="transition-colors hover:bg-[var(--surface-canvas)]/50"
                      >
                        <td className="px-4 py-3">
                          <Link
                            href={`${base}/customers/${m.customerId}`}
                            className="font-medium text-[var(--ink-primary)] hover:text-[var(--brand-primary)] hover:underline"
                          >
                            {memberName}
                          </Link>
                          <p className="text-xs text-[var(--ink-muted)]">
                            {m.planSnapshot.name}
                            {m.customerPhone ? ` · ${m.customerPhone}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone="neutral">
                            {branchNameById.get(m.branchId) ?? m.branchId}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-xs text-[var(--ink-secondary)]">
                          <p>
                            {formatCalendarDate(m.startDate)} →{' '}
                            {formatCalendarDate(m.endDate)}
                          </p>
                          <p className="text-[var(--ink-muted)]">
                            Renewals: {m.renewalCount}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right font-medium tabular-nums">
                          {formatMinorCurrency(
                            m.planSnapshot.priceMinor,
                            m.planSnapshot.currency
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            tone={membershipTone(
                              m.effectiveStatus,
                              m.daysRemaining
                            )}
                          >
                            {membershipLabel(
                              m.effectiveStatus,
                              m.daysRemaining
                            )}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {canWriteMemberships &&
                            (m.effectiveStatus === 'active' ||
                              m.effectiveStatus === 'expired') ? (
                              <Button
                                size="sm"
                                variant="secondary"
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
                            ) : null}
                            {canSendNotifications &&
                            (m.effectiveStatus === 'active' ||
                              m.effectiveStatus === 'expired') ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-label={`Send WhatsApp reminder to ${memberName}`}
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
                              size="sm"
                              variant="ghost"
                              onClick={() => setHistoryTargetId(m.membershipId)}
                            >
                              <History className="h-3.5 w-3.5" />
                              History
                            </Button>
                            {canWriteMemberships &&
                            (m.effectiveStatus === 'active' ||
                              m.effectiveStatus === 'scheduled') ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                onClick={() =>
                                  setCancelTargetId(m.membershipId)
                                }
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                Cancel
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

          {pagination.hasPrev || nextCursor ? (
            <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-4 py-3 text-xs text-[var(--ink-muted)]">
              <span>Page {pagination.pageNumber}</span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!pagination.hasPrev}
                  onClick={pagination.goPrev}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!nextCursor}
                  onClick={() => pagination.goNext(nextCursor)}
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ) : null}
        </Card>
      )}

      <CreateMemberDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreatedAndEnroll={(c) => setEnrollTarget(c)}
      />

      {canWriteMemberships ? (
        <>
          <MembershipBillingDialog
            open={enrollOpen}
            onOpenChange={setEnrollOpen}
            mode="enroll"
          />
          {enrollTarget ? (
            <MembershipBillingDialog
              open={Boolean(enrollTarget)}
              onOpenChange={(open) => !open && setEnrollTarget(null)}
              mode="enroll"
              preselectedCustomerId={enrollTarget.customerId}
              preselectedCustomerName={enrollTarget.fullName}
            />
          ) : null}
          {renewTarget ? (
            <MembershipBillingDialog
              open={Boolean(renewTarget)}
              onOpenChange={(open) => !open && setRenewTarget(null)}
              mode="renew"
              preselectedCustomerId={renewTarget.customerId}
              preselectedCustomerName={
                renewTarget.customerFullName ?? undefined
              }
              membership={renewTarget}
            />
          ) : null}
        </>
      ) : null}

      {collectTarget ? (
        <CollectPaymentQuickDialog
          open={Boolean(collectTarget)}
          onOpenChange={(open) => !open && setCollectTarget(null)}
          customerId={collectTarget.customerId}
          customerName={collectTarget.customerName}
          branchId={collectTarget.branchId}
          preselectedInvoiceId={collectTarget.invoiceId}
          initialAmountMinor={collectTarget.amountMinor}
          currency={collectTarget.currency}
        />
      ) : null}

      {waReminderTarget ? (
        <WhatsAppShareDialog
          open={Boolean(waReminderTarget)}
          onOpenChange={(open) => !open && setWaReminderTarget(null)}
          tenantId={tenantId}
          customerId={waReminderTarget.customerId}
          templateKey={
            waReminderTarget.invoiceId
              ? 'invoice_summary'
              : 'membership_renewal_reminder'
          }
          contextKind={waReminderTarget.invoiceId ? 'invoice' : 'membership'}
          contextId={
            waReminderTarget.invoiceId ?? waReminderTarget.membershipId
          }
          includeDocumentShare={Boolean(waReminderTarget.invoiceId)}
          documentKind={waReminderTarget.invoiceId ? 'invoice' : undefined}
          documentId={waReminderTarget.invoiceId}
          variables={
            waReminderTarget.invoiceId
              ? {
                  invoiceNumber: waReminderTarget.invoiceNumber ?? '',
                  balanceDue: waReminderTarget.dueFormatted ?? '',
                }
              : {
                  planName: waReminderTarget.planName ?? '',
                  endDate: waReminderTarget.endDate
                    ? formatCalendarDate(waReminderTarget.endDate)
                    : '',
                  timingPhrase: waReminderTarget.timingPhrase ?? '',
                }
          }
          title={
            waReminderTarget.invoiceId
              ? 'Share Invoice via WhatsApp'
              : 'Send Renewal Reminder via WhatsApp'
          }
        />
      ) : null}

      <MembershipHistoryDialog
        membershipId={historyTargetId}
        onClose={() => setHistoryTargetId(null)}
      />

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onOpenChange={(open) => !open && setArchiveTarget(null)}
        title={`Archive ${archiveTarget?.fullName ?? labels.singularLower}?`}
        description="Archived records are hidden from the active directory and excluded from reminders. You can restore them anytime."
        confirmLabel={`Archive ${labels.singularLower}`}
        variant="danger"
        loading={transitionMutation.isPending}
        onConfirm={() => {
          if (archiveTarget) {
            transitionMutation.mutate({
              customerId: archiveTarget.customerId,
              action: 'archive',
            });
          }
        }}
      />

      <Dialog
        open={Boolean(cancelTargetId)}
        onOpenChange={(open) => {
          if (!open) {
            setCancelTargetId(null);
            setCancelReason('');
          }
        }}
      >
        <DialogContent
          title="Cancel membership"
          description="Ends this active or scheduled membership cycle. Existing invoices and payment records remain intact."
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
              <Label htmlFor="cancel-mem-reason">Cancellation Reason</Label>
              <Input
                id="cancel-mem-reason"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Member relocating / requested cancellation"
                required
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setCancelTargetId(null);
                  setCancelReason('');
                }}
              >
                Keep active
              </Button>
              <Button
                type="submit"
                variant="danger"
                disabled={cancelMutation.isPending}
              >
                {cancelMutation.isPending ? 'Canceling…' : 'Confirm cancel'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
