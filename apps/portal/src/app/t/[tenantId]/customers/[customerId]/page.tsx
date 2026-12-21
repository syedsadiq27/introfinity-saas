'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowLeft,
  Camera,
  CreditCard,
  Dumbbell,
  Link2,
  Mail,
  MapPin,
  MessageSquare,
  Pencil,
  Phone,
  RefreshCw,
  RotateCcw,
  Unlink,
  XCircle,
} from 'lucide-react';
import {
  ApiClientError,
  tenantQueryKeys,
  unwrapApiResponse,
  uploadCustomerPhoto,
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
  Skeleton,
  formatCalendarDate,
  formatMinorCurrency,
} from '@saas/ui';
import { CustomerAvatar } from '@/components/customer-avatar';
import { CollectPaymentQuickDialog } from '@/components/members/CollectPaymentQuickDialog';
import { EditMemberDialog } from '@/components/members/profile/EditMemberDialog';
import { MemberActivityTab } from '@/components/members/profile/MemberActivityTab';
import { MemberBillingTab } from '@/components/members/profile/MemberBillingTab';
import { MembershipBillingDialog } from '@/components/membership-billing-dialog';
import { WhatsAppShareDialog } from '@/components/whatsapp-share-dialog';
import { useIdempotencyKey } from '@/hooks/use-idempotency-key';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { portalConfig } from '@/lib/config';
import { getMemberLabels } from '@/lib/navigation';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type ProfileTab = 'overview' | 'memberships' | 'billing' | 'activity';

export default function CustomerDetailPage() {
  const params = useParams<{ tenantId: string; customerId: string }>();
  const customerId = params.customerId;
  const { apiClient, getAccessToken } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const { can, authorizedBranches, enabledProducts } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const linkIdem = useIdempotencyKey();
  const labels = getMemberLabels(enabledProducts);

  const [activeTab, setActiveTab] = React.useState<ProfileTab>('overview');
  const [photoRev, setPhotoRev] = React.useState(0);
  const [photoError, setPhotoError] = React.useState<string | null>(null);
  const [statusNotice, setStatusNotice] = React.useState<string | null>(null);

  const [editMemberOpen, setEditMemberOpen] = React.useState(false);
  const [linkDialogOpen, setLinkDialogOpen] = React.useState(false);
  const [linkEmail, setLinkEmail] = React.useState('');
  const [archiveConfirmOpen, setArchiveConfirmOpen] = React.useState(false);
  const [enrollOpen, setEnrollOpen] = React.useState(false);
  const [waReminderOpen, setWaReminderOpen] = React.useState(false);
  const [waInvoiceShare, setWaInvoiceShare] = React.useState<{
    invoiceId: string;
    invoiceNumber: string;
    dueFormatted: string;
  } | null>(null);
  const [collectTarget, setCollectTarget] = React.useState<{
    invoiceId?: string;
    amountMinor?: number;
    currency?: string;
  } | null>(null);
  const [renewTarget, setRenewTarget] = React.useState<{
    membershipId: string;
    customerId: string;
    branchId: string;
    planId: string;
    renewalCount: number;
    effectiveStatus: string;
  } | null>(null);
  const [cancelTargetId, setCancelTargetId] = React.useState<string | null>(
    null
  );
  const [cancelReason, setCancelReason] = React.useState('');
  const [selectedHistoryMembershipId, setSelectedHistoryMembershipId] =
    React.useState<string | null>(null);

  const customerQuery = useQuery({
    queryKey: keys.customer(customerId),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/customers/{customerId}', {
          params: { path: { tenantId, customerId } },
        })
      ),
  });

  const customer = customerQuery.data?.customer ?? null;
  const branch = authorizedBranches.find(
    (b) => b.branchId === customer?.branchId
  );

  React.useEffect(() => {
    if (customer?.email) {
      setLinkEmail(customer.email);
    }
  }, [customer?.email]);

  const gymProfileQuery = useQuery({
    queryKey: keys.customerGymProfile(customerId),
    enabled: Boolean(customer) && labels.isGym && can('gym:customers:read'),
    retry: false,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/gym/customers/{customerId}/profile',
          {
            params: { path: { tenantId, customerId } },
          }
        )
      ),
  });

  const balanceQuery = useQuery({
    queryKey: keys.customerBalance(customerId, {
      branchId: customer?.branchId,
      currency: branch?.currency,
    }),
    enabled: Boolean(customer && branch) && can('tenant:ledger:read'),
    retry: false,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/billing/accounts/{customerId}/balance',
          {
            params: {
              path: { tenantId, customerId },
              query: {
                branchId: customer!.branchId,
                currency: branch!.currency,
              },
            },
          }
        )
      ),
  });

  const membershipsQuery = useQuery({
    queryKey: keys.gymMemberships({ customerId, limit: 25 }),
    enabled: Boolean(customer) && labels.isGym && can('gym:memberships:read'),
    retry: false,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/gym/memberships', {
          params: { path: { tenantId }, query: { customerId, limit: 25 } },
        })
      ),
  });

  const invoicesQuery = useQuery({
    queryKey: keys.invoices({ customerId, limit: 25 }),
    enabled: Boolean(customer) && can('tenant:invoices:read'),
    retry: false,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/invoices', {
          params: { path: { tenantId }, query: { customerId, limit: 25 } },
        })
      ),
  });

  const historicalReceiptsQuery = useQuery({
    queryKey: keys.historicalReceipts({ customerId, limit: 50 }),
    enabled: Boolean(customer) && can('tenant:payments:read'),
    retry: false,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/billing/historical-receipts',
          {
            params: { path: { tenantId }, query: { customerId, limit: 50 } },
          }
        )
      ),
  });

  const communicationsQuery = useQuery({
    queryKey: keys.notificationDeliveries({ customerId, limit: 30 }),
    enabled: Boolean(customer) && can('tenant:notifications:read'),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/notifications/deliveries', {
          params: {
            path: { tenantId },
            query: { customerId, limit: 30 },
          },
        })
      ),
  });

  const memberships = React.useMemo(
    () => membershipsQuery.data?.data ?? [],
    [membershipsQuery.data]
  );

  React.useEffect(() => {
    if (!selectedHistoryMembershipId && memberships.length > 0) {
      setSelectedHistoryMembershipId(memberships[0]!.membershipId);
    }
  }, [memberships, selectedHistoryMembershipId]);

  const activeHistoryMembershipId =
    selectedHistoryMembershipId ?? memberships[0]?.membershipId ?? null;

  const historyQuery = useQuery({
    queryKey: keys.gymMembershipHistory(activeHistoryMembershipId ?? 'none'),
    enabled:
      Boolean(activeHistoryMembershipId) &&
      activeTab === 'activity' &&
      labels.isGym &&
      can('gym:memberships:read'),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/gym/memberships/{membershipId}/history',
          {
            params: {
              path: { tenantId, membershipId: activeHistoryMembershipId! },
              query: { limit: 50 },
            },
          }
        )
      ),
  });

  const saveNotesMutation = useMutation({
    mutationFn: async (nextNotes: string) =>
      unwrapApiResponse(
        await apiClient.PATCH(
          '/v1/tenants/{tenantId}/gym/customers/{customerId}/profile',
          {
            params: { path: { tenantId, customerId } },
            body: {
              healthNotes: nextNotes.trim() || null,
            },
          }
        )
      ),
    onSuccess: async () => {
      setStatusNotice('Notes saved.');
      await queryClient.invalidateQueries({
        queryKey: keys.customerGymProfile(customerId),
      });
    },
  });

  const transitionMutation = useMutation({
    mutationFn: async (action: 'archive' | 'restore') => {
      if (action === 'archive') {
        return unwrapApiResponse(
          await apiClient.POST(
            '/v1/tenants/{tenantId}/customers/{customerId}/archive',
            { params: { path: { tenantId, customerId } } }
          )
        );
      }
      return unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/customers/{customerId}/restore',
          { params: { path: { tenantId, customerId } } }
        )
      );
    },
    onSuccess: async () => {
      setArchiveConfirmOpen(false);
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  const photoMutation = useMutation({
    mutationFn: async (file: File) =>
      uploadCustomerPhoto({
        baseUrl: portalConfig.apiBaseUrl,
        getAccessToken,
        tenantId,
        customerId,
        file,
      }),
    onSuccess: async () => {
      setPhotoError(null);
      setPhotoRev((r) => r + 1);
      await queryClient.invalidateQueries({
        queryKey: keys.customer(customerId),
      });
    },
    onError: (err) => {
      setPhotoError(err instanceof Error ? err.message : 'Photo upload failed');
    },
  });

  const linkInviteMutation = useMutation({
    mutationFn: async () => {
      const body = { recipientEmail: linkEmail.trim() };
      const idempotencyKey = linkIdem.resolveKey({ customerId, body });
      return unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/customers/{customerId}/link-invitation',
          {
            params: {
              path: { tenantId, customerId },
              header: { 'Idempotency-Key': idempotencyKey },
            },
            body,
          }
        )
      );
    },
    onSuccess: async () => {
      linkIdem.resetKey();
      setLinkDialogOpen(false);
      setStatusNotice(`Portal invitation sent to ${linkEmail.trim()}.`);
      await queryClient.invalidateQueries({
        queryKey: keys.customer(customerId),
      });
    },
  });

  const unlinkMutation = useMutation({
    mutationFn: async () =>
      unwrapApiResponse(
        await apiClient.DELETE(
          '/v1/tenants/{tenantId}/customers/{customerId}/link',
          { params: { path: { tenantId, customerId } } }
        )
      ),
    onSuccess: async () => {
      setStatusNotice('Member portal access unlinked.');
      await queryClient.invalidateQueries({
        queryKey: keys.customer(customerId),
      });
    },
  });

  const cancelMembershipMutation = useMutation({
    mutationFn: async () => {
      if (!cancelTargetId) {
        throw new Error('Missing membership reference');
      }
      return unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/gym/memberships/{membershipId}/cancel',
          {
            params: { path: { tenantId, membershipId: cancelTargetId } },
            body: { reason: cancelReason.trim() },
          }
        )
      );
    },
    onSuccess: async () => {
      setCancelTargetId(null);
      setCancelReason('');
      setStatusNotice('Membership canceled.');
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  const retryNotificationMutation = useMutation({
    mutationFn: async (deliveryId: string) =>
      unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/notifications/deliveries/{deliveryId}/retry',
          { params: { path: { tenantId, deliveryId } } }
        )
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['tenant', tenantId, 'notifications'],
      });
    },
  });

  const confirmManualNotificationMutation = useMutation({
    mutationFn: async (deliveryId: string) =>
      unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/notifications/deliveries/{deliveryId}/confirm-manual',
          { params: { path: { tenantId, deliveryId } } }
        )
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['tenant', tenantId, 'notifications'],
      });
    },
  });

  if (customerQuery.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-24 w-full rounded-2xl" />
        <Skeleton className="h-20 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }

  if (customerQuery.isError || !customer) {
    const err = customerQuery.error;
    const apiErr = err instanceof ApiClientError ? err : null;
    return (
      <div className="space-y-4">
        <ErrorAlert
          title={`Unable to load ${labels.singularLower}`}
          message={apiErr?.message ?? `${labels.singular} not found`}
          code={apiErr?.code}
          requestId={apiErr?.requestId}
        />
        <Button asChild variant="secondary" size="sm">
          <Link href={`/t/${tenantId}/customers`}>
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to {labels.pluralLower}
          </Link>
        </Button>
      </div>
    );
  }

  const base = `/t/${tenantId}`;
  const invoices = invoicesQuery.data?.data ?? [];
  const historicalReceipts = historicalReceiptsQuery.data?.data ?? [];
  const communications = communicationsQuery.data?.data ?? [];
  const balance = balanceQuery.data?.balance ?? null;
  const gymProfile = gymProfileQuery.data?.profile ?? null;
  const activeMembership =
    memberships.find((m) => m.effectiveStatus === 'active') ??
    memberships.find((m) => m.effectiveStatus === 'scheduled') ??
    null;
  const primaryRenewableMembership =
    activeMembership ??
    memberships.find((m) => m.effectiveStatus === 'expired') ??
    null;
  const openInvoice =
    invoices.find((inv) => inv.balanceDueMinor > 0 && inv.status !== 'void') ??
    null;
  const totalOpenDueMinor =
    balance?.receivableMinor ??
    invoices.reduce(
      (sum, inv) =>
        inv.status === 'void' ? sum : sum + (inv.balanceDueMinor ?? 0),
      0
    );
  const currency =
    balance?.currency ?? openInvoice?.currency ?? branch?.currency ?? 'INR';

  const canEditAny =
    can('tenant:customers:write') ||
    (labels.isGym && can('gym:customers:write'));
  const canReadMemberships = labels.isGym && can('gym:memberships:read');
  const canWriteMemberships = labels.isGym && can('gym:memberships:write');
  const canRecordPayments = can('tenant:payments:record');
  const canSendNotifications = can('tenant:notifications:send');

  const tabs: Array<{ id: ProfileTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Overview' },
    ...(canReadMemberships
      ? [
          {
            id: 'memberships' as const,
            label: 'Memberships',
            count: memberships.length,
          },
        ]
      : []),
    ...(can('tenant:invoices:read')
      ? [{ id: 'billing' as const, label: 'Billing', count: invoices.length }]
      : []),
    ...(can('tenant:notifications:read') ||
    canReadMemberships ||
    (labels.isGym && can('gym:customers:read'))
      ? [
          {
            id: 'activity' as const,
            label: 'Activity',
            count: communications.length || undefined,
          },
        ]
      : []),
  ];

  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-4">
        <Link
          href={`${base}/customers`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {labels.plural}
        </Link>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-4">
            <div className="relative shrink-0">
              <CustomerAvatar
                tenantId={tenantId}
                customerId={customer.customerId}
                fullName={customer.fullName}
                hasPhoto={Boolean(customer.photoAssetPath)}
                photoVersion={`${customer.updatedAt}-${photoRev}`}
                size="lg"
              />
              {can('tenant:customers:write') && customer.status === 'active' ? (
                <label
                  htmlFor="customer-photo-upload"
                  title="Update photo"
                  className="absolute -bottom-1 -right-1 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--ink-secondary)] shadow-xs hover:text-[var(--ink-primary)]"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <input
                    id="customer-photo-upload"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    disabled={photoMutation.isPending}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        photoMutation.mutate(file);
                        e.target.value = '';
                      }
                    }}
                  />
                </label>
              ) : null}
            </div>

            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-semibold tracking-tight text-[var(--ink-primary)]">
                  {customer.fullName}
                </h1>
                <Badge
                  tone={customer.status === 'active' ? 'success' : 'neutral'}
                >
                  {customer.status}
                </Badge>
                {gymProfile?.memberCode ? (
                  <Badge tone="neutral" className="font-mono">
                    {gymProfile.memberCode}
                  </Badge>
                ) : null}
                {customer.linkedUid ? (
                  <Badge tone="brand">Portal Active</Badge>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--ink-muted)]">
                {branch ? (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" />
                    {branch.name}
                  </span>
                ) : null}
                {customer.phone ? (
                  <span className="inline-flex items-center gap-1">
                    <Phone className="h-3.5 w-3.5" />
                    {customer.phone}
                  </span>
                ) : null}
                {customer.email ? (
                  <span className="inline-flex items-center gap-1">
                    <Mail className="h-3.5 w-3.5" />
                    {customer.email}
                  </span>
                ) : null}
                <span>Joined {formatCalendarDate(customer.dateJoined)}</span>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <Badge
                  tone={
                    customer.communicationPreferences?.whatsappOptIn !== false
                      ? 'success'
                      : 'neutral'
                  }
                >
                  {customer.communicationPreferences?.whatsappOptIn !== false
                    ? 'WhatsApp opt-in'
                    : 'WhatsApp opted out'}
                </Badge>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canWriteMemberships && customer.status === 'active' ? (
              <Button size="sm" onClick={() => setEnrollOpen(true)}>
                <Dumbbell className="h-4 w-4" />
                Enroll &amp; Bill
              </Button>
            ) : null}
            {openInvoice && canRecordPayments ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setCollectTarget({
                    invoiceId: openInvoice.invoiceId,
                    amountMinor: openInvoice.balanceDueMinor,
                    currency: openInvoice.currency,
                  })
                }
              >
                <CreditCard className="h-4 w-4" />
                Collect Due
              </Button>
            ) : null}
            {primaryRenewableMembership && canSendNotifications ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setWaReminderOpen(true)}
              >
                <MessageSquare className="h-4 w-4" />
                WhatsApp Reminder
              </Button>
            ) : null}
            {canEditAny ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setEditMemberOpen(true)}
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit Member
              </Button>
            ) : null}
            {can('tenant:customers:write') ? (
              customer.status === 'active' ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                  onClick={() => setArchiveConfirmOpen(true)}
                >
                  <Archive className="h-3.5 w-3.5" />
                  Archive
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={transitionMutation.isPending}
                  onClick={() => transitionMutation.mutate('restore')}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restore
                </Button>
              )
            ) : null}
          </div>
        </div>
      </div>

      {photoError ? <ErrorAlert message={photoError} /> : null}
      {statusNotice ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-emerald-700 hover:underline"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs font-medium text-[var(--ink-muted)]">
            Active Membership
          </p>
          {activeMembership ? (
            <div className="mt-1 space-y-0.5">
              <p className="text-base font-semibold text-[var(--ink-primary)]">
                {activeMembership.planSnapshot.name}
              </p>
              <p className="text-xs text-[var(--ink-muted)]">
                {activeMembership.effectiveStatus === 'scheduled'
                  ? `Starts ${formatCalendarDate(activeMembership.startDate)}`
                  : `Ends ${formatCalendarDate(activeMembership.endDate)} · ${activeMembership.daysRemaining}d left`}
              </p>
            </div>
          ) : (
            <p className="mt-1 text-base font-semibold text-[var(--ink-secondary)]">
              No active plan
            </p>
          )}
        </Card>

        <Card className="p-4">
          <p className="text-xs font-medium text-[var(--ink-muted)]">
            Balance Due
          </p>
          <p
            className={`mt-1 text-xl font-semibold tabular-nums ${
              totalOpenDueMinor > 0
                ? 'text-amber-700'
                : 'text-[var(--ink-primary)]'
            }`}
          >
            {formatMinorCurrency(totalOpenDueMinor, currency)}
          </p>
          <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
            {totalOpenDueMinor > 0
              ? 'Open invoices awaiting payment'
              : 'All settled'}
          </p>
        </Card>

        <Card className="p-4">
          <p className="text-xs font-medium text-[var(--ink-muted)]">
            Account Credit
          </p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-[var(--ink-primary)]">
            {formatMinorCurrency(balance?.creditBalanceMinor ?? 0, currency)}
          </p>
          <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
            {(balance?.creditBalanceMinor ?? 0) > 0
              ? 'Available for future invoices'
              : 'No credit balance'}
          </p>
        </Card>
      </div>

      <div
        role="tablist"
        aria-label="Member profile"
        className="flex flex-wrap items-center gap-1 border-b border-[var(--border-hairline)]"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`inline-flex cursor-pointer items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors ${
              activeTab === tab.id
                ? 'border-[var(--brand-primary)] text-[var(--brand-primary)]'
                : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {tab.label}
            {tab.count !== undefined ? (
              <span className="rounded-full bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--ink-secondary)]">
                {tab.count}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {activeTab === 'overview' ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-5">
            <div className="flex items-center justify-between gap-2 pb-3">
              <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                Member Details
              </h2>
              {canEditAny ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setEditMemberOpen(true)}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </Button>
              ) : null}
            </div>
            <dl className="divide-y divide-[var(--border-hairline)] text-sm">
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[var(--ink-muted)]">Phone</dt>
                <dd className="font-medium text-[var(--ink-primary)]">
                  {customer.phone || '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[var(--ink-muted)]">Email</dt>
                <dd className="font-medium text-[var(--ink-primary)]">
                  {customer.email || '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[var(--ink-muted)]">Home Branch</dt>
                <dd className="font-medium text-[var(--ink-primary)]">
                  {branch?.name ?? customer.branchId}
                </dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[var(--ink-muted)]">Member Since</dt>
                <dd className="font-medium text-[var(--ink-primary)]">
                  {formatCalendarDate(customer.dateJoined)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-[var(--ink-muted)]">Member Portal</dt>
                <dd className="flex items-center gap-2">
                  {customer.linkedUid ? (
                    <>
                      <Badge tone="brand">Linked</Badge>
                      {can('tenant:customers:write') ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={unlinkMutation.isPending}
                          onClick={() => unlinkMutation.mutate()}
                        >
                          <Unlink className="h-3.5 w-3.5" />
                          Unlink
                        </Button>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <Badge tone="neutral">Not linked</Badge>
                      {can('tenant:customers:write') ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setLinkDialogOpen(true)}
                        >
                          <Link2 className="h-3.5 w-3.5" />
                          Invite
                        </Button>
                      ) : null}
                    </>
                  )}
                </dd>
              </div>
            </dl>
          </Card>

          {labels.isGym && can('gym:customers:read') ? (
            <Card className="p-5">
              <div className="flex items-center justify-between gap-2 pb-3">
                <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                  Training &amp; Emergency Profile
                </h2>
                {canEditAny ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setEditMemberOpen(true)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Edit
                  </Button>
                ) : null}
              </div>
              <dl className="divide-y divide-[var(--border-hairline)] text-sm">
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[var(--ink-muted)]">Member Code</dt>
                  <dd className="font-mono font-medium text-[var(--ink-primary)]">
                    {gymProfile?.memberCode || '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[var(--ink-muted)]">Fitness Goal</dt>
                  <dd className="font-medium text-[var(--ink-primary)]">
                    {gymProfile?.fitnessGoal || '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[var(--ink-muted)]">Emergency Contact</dt>
                  <dd className="font-medium text-[var(--ink-primary)]">
                    {gymProfile?.emergencyContactName || '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[var(--ink-muted)]">Emergency Phone</dt>
                  <dd className="font-medium text-[var(--ink-primary)]">
                    {gymProfile?.emergencyContactPhone || '—'}
                  </dd>
                </div>
              </dl>
            </Card>
          ) : null}
        </div>
      ) : null}

      {activeTab === 'memberships' ? (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                Membership Cycles ({memberships.length})
              </h2>
              <p className="text-xs text-[var(--ink-muted)]">
                Active, scheduled, expired, and historical plans for this member
              </p>
            </div>
            {canWriteMemberships && customer.status === 'active' ? (
              <Button size="sm" onClick={() => setEnrollOpen(true)}>
                <Dumbbell className="h-3.5 w-3.5" />
                Enroll &amp; Bill
              </Button>
            ) : null}
          </div>

          {membershipsQuery.isLoading ? (
            <div className="p-4">
              <Skeleton className="h-24 w-full" />
            </div>
          ) : memberships.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Dumbbell className="h-5 w-5" />}
                title="No memberships yet"
                description="Enroll this member in a plan to start tracking their cycle and billing."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[660px] text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/60 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-4 py-2.5">Plan</th>
                    <th className="px-4 py-2.5">Period</th>
                    <th className="px-4 py-2.5 text-right">Price</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {memberships.map((m) => (
                    <tr key={m.membershipId}>
                      <td className="px-4 py-3">
                        <p className="font-medium text-[var(--ink-primary)]">
                          {m.planSnapshot.name}
                        </p>
                        <p className="text-xs text-[var(--ink-muted)]">
                          Renewals: {m.renewalCount}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--ink-secondary)]">
                        {formatCalendarDate(m.startDate)} →{' '}
                        {formatCalendarDate(m.endDate)}
                      </td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums">
                        {formatMinorCurrency(
                          m.planSnapshot.priceMinor,
                          m.planSnapshot.currency
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={
                            m.effectiveStatus === 'active'
                              ? 'success'
                              : m.effectiveStatus === 'scheduled'
                                ? 'brand'
                                : m.effectiveStatus === 'expired'
                                  ? 'danger'
                                  : 'neutral'
                          }
                        >
                          {m.effectiveStatus}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {canWriteMemberships &&
                          (m.effectiveStatus === 'active' ||
                            m.effectiveStatus === 'expired') ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                setRenewTarget({
                                  membershipId: m.membershipId,
                                  customerId: customer.customerId,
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
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setSelectedHistoryMembershipId(m.membershipId);
                              setActiveTab('activity');
                            }}
                          >
                            History
                          </Button>
                          {canWriteMemberships &&
                          (m.effectiveStatus === 'active' ||
                            m.effectiveStatus === 'scheduled') ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                              onClick={() => setCancelTargetId(m.membershipId)}
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              Cancel
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : null}

      {activeTab === 'billing' ? (
        <MemberBillingTab
          tenantId={tenantId}
          customerId={customer.customerId}
          invoices={invoices}
          invoicesLoading={invoicesQuery.isLoading}
          historicalReceipts={historicalReceipts}
          canRecordPayments={canRecordPayments}
          canSendNotifications={canSendNotifications}
          onCollectInvoice={(inv) =>
            setCollectTarget({
              invoiceId: inv.invoiceId,
              amountMinor: inv.balanceDueMinor,
              currency: inv.currency,
            })
          }
          onShareInvoice={(inv) =>
            setWaInvoiceShare({
              invoiceId: inv.invoiceId,
              invoiceNumber: inv.invoiceNumber,
              dueFormatted: formatMinorCurrency(
                inv.balanceDueMinor,
                inv.currency
              ),
            })
          }
        />
      ) : null}

      {activeTab === 'activity' ? (
        <MemberActivityTab
          canReadNotes={labels.isGym && can('gym:customers:read')}
          canWriteNotes={labels.isGym && can('gym:health_notes:write')}
          healthNotes={gymProfile?.healthNotes ?? ''}
          savingNotes={saveNotesMutation.isPending}
          onSaveNotes={(nextNotes) => saveNotesMutation.mutate(nextNotes)}
          canReadCommunications={can('tenant:notifications:read')}
          canSendNotifications={canSendNotifications}
          communications={communications}
          communicationsLoading={communicationsQuery.isLoading}
          onConfirmManual={(id) => confirmManualNotificationMutation.mutate(id)}
          onRetryDelivery={(id) => retryNotificationMutation.mutate(id)}
          canReadMemberships={canReadMemberships}
          memberships={memberships}
          selectedHistoryMembershipId={activeHistoryMembershipId}
          onSelectHistoryMembershipId={setSelectedHistoryMembershipId}
          historyEvents={historyQuery.data?.data ?? []}
          historyLoading={historyQuery.isLoading}
        />
      ) : null}

      <EditMemberDialog
        open={editMemberOpen}
        onOpenChange={setEditMemberOpen}
        customer={customer}
        gymProfile={gymProfile}
        onSaved={(msg) => setStatusNotice(msg)}
      />

      {canWriteMemberships ? (
        <>
          <MembershipBillingDialog
            open={enrollOpen}
            onOpenChange={setEnrollOpen}
            mode="enroll"
            preselectedCustomerId={customer.customerId}
            preselectedCustomerName={customer.fullName}
          />
          {renewTarget ? (
            <MembershipBillingDialog
              open={Boolean(renewTarget)}
              onOpenChange={(open) => !open && setRenewTarget(null)}
              mode="renew"
              preselectedCustomerId={customer.customerId}
              preselectedCustomerName={customer.fullName}
              membership={renewTarget}
            />
          ) : null}
        </>
      ) : null}

      {collectTarget ? (
        <CollectPaymentQuickDialog
          open={Boolean(collectTarget)}
          onOpenChange={(open) => !open && setCollectTarget(null)}
          customerId={customer.customerId}
          customerName={customer.fullName}
          branchId={customer.branchId}
          preselectedInvoiceId={collectTarget.invoiceId}
          initialAmountMinor={collectTarget.amountMinor}
          currency={collectTarget.currency}
        />
      ) : null}

      {primaryRenewableMembership ? (
        <WhatsAppShareDialog
          open={waReminderOpen}
          onOpenChange={setWaReminderOpen}
          tenantId={tenantId}
          customerId={customer.customerId}
          templateKey="membership_renewal_reminder"
          contextKind="membership"
          contextId={primaryRenewableMembership.membershipId}
          variables={{
            planName: primaryRenewableMembership.planSnapshot.name,
            endDate: formatCalendarDate(primaryRenewableMembership.endDate),
            timingPhrase:
              primaryRenewableMembership.effectiveStatus === 'expired'
                ? 'has expired'
                : `ends on ${formatCalendarDate(primaryRenewableMembership.endDate)}`,
          }}
          title="Send Renewal Reminder via WhatsApp"
        />
      ) : null}

      {waInvoiceShare ? (
        <WhatsAppShareDialog
          open={Boolean(waInvoiceShare)}
          onOpenChange={(open) => !open && setWaInvoiceShare(null)}
          tenantId={tenantId}
          customerId={customer.customerId}
          templateKey="invoice_summary"
          contextKind="invoice"
          contextId={waInvoiceShare.invoiceId}
          includeDocumentShare
          documentKind="invoice"
          documentId={waInvoiceShare.invoiceId}
          variables={{
            invoiceNumber: waInvoiceShare.invoiceNumber,
            balanceDue: waInvoiceShare.dueFormatted,
          }}
          title="Share Invoice via WhatsApp"
        />
      ) : null}

      <Dialog open={linkDialogOpen} onOpenChange={setLinkDialogOpen}>
        <DialogContent
          title="Invite to Member Portal"
          description="Send a portal invitation so this member can view their plans and invoices."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              linkInviteMutation.mutate();
            }}
            className="space-y-4"
          >
            {linkInviteMutation.isError ? (
              <ErrorAlert message={linkInviteMutation.error.message} />
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="portal-link-email">Recipient Email</Label>
              <Input
                id="portal-link-email"
                type="email"
                required
                value={linkEmail}
                onChange={(e) => setLinkEmail(e.target.value)}
                placeholder="member@example.com"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setLinkDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={linkInviteMutation.isPending}>
                {linkInviteMutation.isPending ? 'Sending…' : 'Send invitation'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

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
          description="End this membership cycle. Financial history and invoices remain preserved."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              cancelMembershipMutation.mutate();
            }}
            className="space-y-4"
          >
            {cancelMembershipMutation.isError ? (
              <ErrorAlert message={cancelMembershipMutation.error.message} />
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="profile-cancel-reason">Cancellation Reason</Label>
              <Input
                id="profile-cancel-reason"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Member traveling / requested cancellation"
                required
              />
            </div>
            <div className="flex justify-end gap-2">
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
                disabled={cancelMembershipMutation.isPending}
              >
                {cancelMembershipMutation.isPending
                  ? 'Canceling…'
                  : 'Confirm cancel'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={archiveConfirmOpen}
        onOpenChange={setArchiveConfirmOpen}
        title={`Archive ${customer.fullName}?`}
        description="Archived members are hidden from active lists and excluded from renewal reminders. You can restore them anytime."
        confirmLabel={`Archive ${labels.singularLower}`}
        variant="danger"
        loading={transitionMutation.isPending}
        onConfirm={() => transitionMutation.mutate('archive')}
      />
    </div>
  );
}
