'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Archive,
  ArrowLeft,
  Camera,
  CheckCircle2,
  CreditCard,
  Dumbbell,
  FileText,
  History,
  Link2,
  Mail,
  MapPin,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  StickyNote,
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
  Dialog,
  DialogContent,
  EmptyState,
  ErrorAlert,
  Input,
  Label,
  Select,
  Skeleton,
  Textarea,
  formatCalendarDate,
  formatDateTime,
  formatMinorCurrency,
} from '@saas/ui';
import { CustomerAvatar } from '@/components/customer-avatar';
import { MembershipBillingDialog } from '@/components/membership-billing-dialog';
import { WhatsAppShareDialog } from '@/components/whatsapp-share-dialog';
import { useIdempotencyKey } from '@/hooks/use-idempotency-key';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { portalConfig } from '@/lib/config';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type ProfileTab =
  | 'overview'
  | 'memberships'
  | 'billing'
  | 'communications'
  | 'history'
  | 'notes';

function formatEventKind(kind: string): string {
  switch (kind) {
    case 'enrolled':
      return 'Membership enrolled';
    case 'renewed':
      return 'Membership renewed';
    case 'canceled':
      return 'Membership canceled';
    case 'expired':
      return 'Membership expired';
    default:
      return kind.replace(/_/g, ' ');
  }
}

export default function CustomerDetailPage() {
  const params = useParams<{ tenantId: string; customerId: string }>();
  const customerId = params.customerId;
  const { apiClient, getAccessToken } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const { can, authorizedBranches } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const linkIdem = useIdempotencyKey();

  const [activeTab, setActiveTab] = React.useState<ProfileTab>('overview');
  const [photoRev, setPhotoRev] = React.useState(0);
  const [photoError, setPhotoError] = React.useState<string | null>(null);
  const [statusNotice, setStatusNotice] = React.useState<string | null>(null);

  const [editProfileOpen, setEditProfileOpen] = React.useState(false);
  const [editGymOpen, setEditGymOpen] = React.useState(false);
  const [editingNotes, setEditingNotes] = React.useState(false);
  const [linkDialogOpen, setLinkDialogOpen] = React.useState(false);
  const [linkEmail, setLinkEmail] = React.useState('');

  const [enrollOpen, setEnrollOpen] = React.useState(false);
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
  const branches = authorizedBranches;
  const branch = branches.find((b) => b.branchId === customer?.branchId);

  const gymProfileQuery = useQuery({
    queryKey: keys.customerGymProfile(customerId),
    enabled: Boolean(customer) && can('gym:customers:read'),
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
    enabled: Boolean(customer) && can('gym:memberships:read'),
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

  const memberships = React.useMemo(
    () => membershipsQuery.data?.data ?? [],
    [membershipsQuery.data]
  );

  React.useEffect(() => {
    if (!selectedHistoryMembershipId && memberships.length > 0) {
      setSelectedHistoryMembershipId(memberships[0].membershipId);
    }
  }, [memberships, selectedHistoryMembershipId]);

  const activeHistoryMembershipId =
    selectedHistoryMembershipId ?? memberships[0]?.membershipId ?? null;

  const historyQuery = useQuery({
    queryKey: keys.gymMembershipHistory(activeHistoryMembershipId ?? 'none'),
    enabled:
      Boolean(activeHistoryMembershipId) &&
      activeTab === 'history' &&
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

  const [fullName, setFullName] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [branchId, setBranchId] = React.useState('');
  const [whatsappOptIn, setWhatsappOptIn] = React.useState(true);
  const [waReminderOpen, setWaReminderOpen] = React.useState(false);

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

  const retryNotificationMutation = useMutation({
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

  const confirmManualNotificationMutation = useMutation({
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

  React.useEffect(() => {
    if (customer) {
      setFullName(customer.fullName);
      setPhone(customer.phone ?? '');
      setEmail(customer.email ?? '');
      setBranchId(customer.branchId);
      setWhatsappOptIn(
        customer.communicationPreferences?.whatsappOptIn ?? true
      );
      setLinkEmail(customer.email ?? '');
    }
  }, [customer]);

  const [memberCode, setMemberCode] = React.useState('');
  const [emergencyContactName, setEmergencyContactName] = React.useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = React.useState('');
  const [fitnessGoal, setFitnessGoal] = React.useState('');
  const [healthNotes, setHealthNotes] = React.useState('');

  React.useEffect(() => {
    const profile = gymProfileQuery.data?.profile;
    if (profile) {
      setMemberCode(profile.memberCode ?? '');
      setEmergencyContactName(profile.emergencyContactName ?? '');
      setEmergencyContactPhone(profile.emergencyContactPhone ?? '');
      setFitnessGoal(profile.fitnessGoal ?? '');
      setHealthNotes(profile.healthNotes ?? '');
    }
  }, [gymProfileQuery.data]);

  const updateCustomerMutation = useMutation({
    mutationFn: async () =>
      unwrapApiResponse(
        await apiClient.PATCH('/v1/tenants/{tenantId}/customers/{customerId}', {
          params: { path: { tenantId, customerId } },
          body: {
            fullName: fullName.trim(),
            phone: phone.trim(),
            email: email.trim() ? email.trim() : null,
            branchId,
            communicationPreferences: {
              whatsappOptIn,
            },
          },
        })
      ),
    onSuccess: async () => {
      setEditProfileOpen(false);
      setStatusNotice('Member profile updated.');
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  const updateGymProfileMutation = useMutation({
    mutationFn: async () =>
      unwrapApiResponse(
        await apiClient.PATCH(
          '/v1/tenants/{tenantId}/gym/customers/{customerId}/profile',
          {
            params: { path: { tenantId, customerId } },
            body: {
              memberCode: memberCode.trim()
                ? memberCode.trim().toUpperCase()
                : null,
              emergencyContactName: emergencyContactName.trim() || null,
              emergencyContactPhone: emergencyContactPhone.trim() || null,
              fitnessGoal: fitnessGoal.trim() || null,
              healthNotes: healthNotes.trim() || null,
            },
          }
        )
      ),
    onSuccess: async () => {
      setEditGymOpen(false);
      setEditingNotes(false);
      setStatusNotice('Gym profile saved.');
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
          title="Unable to load member"
          message={apiErr?.message ?? 'Member not found'}
          code={apiErr?.code}
          requestId={apiErr?.requestId}
        />
        <Button asChild variant="secondary" size="sm">
          <Link href={`/t/${tenantId}/customers`}>
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to customers
          </Link>
        </Button>
      </div>
    );
  }

  const invoices = invoicesQuery.data?.data ?? [];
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
  const base = `/t/${tenantId}`;

  const communications = communicationsQuery.data?.data ?? [];

  const tabs: Array<{ id: ProfileTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Overview' },
    ...(can('gym:memberships:read')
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
    ...(can('tenant:notifications:read')
      ? [
          {
            id: 'communications' as const,
            label: 'Communications',
            count: communications.length,
          },
        ]
      : []),
    ...(can('gym:memberships:read')
      ? [{ id: 'history' as const, label: 'History' }]
      : []),
    ...(can('gym:customers:read')
      ? [{ id: 'notes' as const, label: 'Notes' }]
      : []),
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <Link
          href={`${base}/customers`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Customers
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
                <span>
                  Member since{' '}
                  {formatCalendarDate(
                    customer.dateJoined ?? customer.createdAt
                  )}
                </span>
                <Badge
                  tone={
                    customer.communicationPreferences?.whatsappOptIn !== false
                      ? 'success'
                      : 'danger'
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
            {customer.status === 'active' &&
            can('tenant:notifications:send') &&
            primaryRenewableMembership ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setWaReminderOpen(true)}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                WhatsApp Reminder
              </Button>
            ) : null}
            {customer.status === 'active' &&
            can('gym:memberships:write') &&
            primaryRenewableMembership ? (
              <Button
                size="sm"
                onClick={() =>
                  setRenewTarget({
                    membershipId: primaryRenewableMembership.membershipId,
                    customerId: primaryRenewableMembership.customerId,
                    branchId: primaryRenewableMembership.branchId,
                    planId: primaryRenewableMembership.planId,
                    renewalCount: primaryRenewableMembership.renewalCount,
                    effectiveStatus: primaryRenewableMembership.effectiveStatus,
                  })
                }
              >
                <RefreshCw className="h-4 w-4" />
                {primaryRenewableMembership.effectiveStatus === 'expired'
                  ? 'Renew expired plan'
                  : 'Renew membership'}
              </Button>
            ) : customer.status === 'active' && can('gym:memberships:write') ? (
              <Button size="sm" onClick={() => setEnrollOpen(true)}>
                <Plus className="h-4 w-4" />
                Enroll & Bill
              </Button>
            ) : null}
            {customer.status === 'active' &&
            openInvoice &&
            can('tenant:payments:write') ? (
              <Button asChild variant="secondary" size="sm">
                <Link
                  href={`/t/${tenantId}/billing/invoices/${openInvoice.invoiceId}`}
                >
                  <CreditCard className="h-3.5 w-3.5" />
                  Collect payment
                </Link>
              </Button>
            ) : null}
            {can('tenant:customers:write') && customer.status === 'active' ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  updateCustomerMutation.reset();
                  setEditProfileOpen(true);
                }}
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit profile
              </Button>
            ) : null}
            {can('tenant:customers:write') ? (
              customer.status === 'active' ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={transitionMutation.isPending}
                  onClick={() => transitionMutation.mutate('archive')}
                >
                  <Archive className="h-3.5 w-3.5" />
                  Archive
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={transitionMutation.isPending}
                  onClick={() => transitionMutation.mutate('restore')}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restore customer
                </Button>
              )
            ) : null}
          </div>
        </div>
      </div>

      {photoError ? (
        <ErrorAlert title="Photo upload failed" message={photoError} />
      ) : null}
      {statusNotice ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-xs font-medium text-emerald-800 hover:underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="grid divide-y divide-[var(--border-hairline)] rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="p-4 sm:px-5">
          <p className="text-xs font-medium text-[var(--ink-muted)]">
            Active Membership
          </p>
          {membershipsQuery.isLoading ? (
            <Skeleton className="mt-1.5 h-6 w-36" />
          ) : activeMembership ? (
            <div className="mt-1">
              <p className="truncate text-base font-semibold text-[var(--ink-primary)]">
                {activeMembership.planSnapshot.name}
              </p>
              <p className="text-xs text-[var(--ink-muted)]">
                Through {formatCalendarDate(activeMembership.endDate)}
              </p>
            </div>
          ) : (
            <p className="mt-1 text-base font-medium text-[var(--ink-muted)]">
              No active plan
            </p>
          )}
        </div>

        <div className="p-4 sm:px-5">
          <p className="text-xs font-medium text-[var(--ink-muted)]">
            Balance Due
          </p>
          {balanceQuery.isLoading ? (
            <Skeleton className="mt-1.5 h-6 w-24" />
          ) : balance ? (
            <div className="mt-1">
              <p
                className={`text-base font-semibold tabular-nums ${
                  balance.receivableMinor > 0
                    ? 'text-amber-700'
                    : 'text-[var(--ink-primary)]'
                }`}
              >
                {formatMinorCurrency(balance.receivableMinor, balance.currency)}
              </p>
              <p className="text-xs text-[var(--ink-muted)]">
                {balance.receivableMinor > 0
                  ? 'Open invoice balance'
                  : 'All settled'}
              </p>
            </div>
          ) : (
            <p className="mt-1 text-base font-medium text-[var(--ink-muted)]">
              —
            </p>
          )}
        </div>

        <div className="p-4 sm:px-5">
          <p className="text-xs font-medium text-[var(--ink-muted)]">
            Account Credit
          </p>
          {balanceQuery.isLoading ? (
            <Skeleton className="mt-1.5 h-6 w-24" />
          ) : balance ? (
            <div className="mt-1">
              <p
                className={`text-base font-semibold tabular-nums ${
                  balance.creditBalanceMinor > 0
                    ? 'text-emerald-700'
                    : 'text-[var(--ink-primary)]'
                }`}
              >
                {formatMinorCurrency(
                  balance.creditBalanceMinor,
                  balance.currency
                )}
              </p>
              <p className="text-xs text-[var(--ink-muted)]">
                {balance.creditBalanceMinor > 0
                  ? 'Available for future billing'
                  : 'No credit balance'}
              </p>
            </div>
          ) : (
            <p className="mt-1 text-base font-medium text-[var(--ink-muted)]">
              —
            </p>
          )}
        </div>
      </div>

      <div className="border-b border-[var(--border-hairline)]">
        <nav
          aria-label="Member profile sections"
          className="-mb-px flex gap-1 overflow-x-auto"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--brand-primary)] text-[var(--ink-primary)]'
                    : 'border-transparent text-[var(--ink-muted)] hover:border-[var(--border-subtle)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {tab.label}
                {typeof tab.count === 'number' ? (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${
                      active
                        ? 'bg-[var(--brand-subtle)] text-[var(--brand-primary)]'
                        : 'bg-[var(--surface-subtle)] text-[var(--ink-muted)]'
                    }`}
                  >
                    {tab.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>

      {activeTab === 'overview' ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5">
            <div className="flex items-center justify-between gap-2 pb-4">
              <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                Contact & Account
              </h2>
              {can('tenant:customers:write') && customer.status === 'active' ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    updateCustomerMutation.reset();
                    setEditProfileOpen(true);
                  }}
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
                  {customer.phone ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[var(--ink-muted)]">Email</dt>
                <dd className="font-medium text-[var(--ink-primary)]">
                  {customer.email ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[var(--ink-muted)]">Home Branch</dt>
                <dd className="font-medium text-[var(--ink-primary)]">
                  {branch?.name ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[var(--ink-muted)]">Member Since</dt>
                <dd className="font-medium text-[var(--ink-primary)]">
                  {formatCalendarDate(
                    customer.dateJoined ?? customer.createdAt
                  )}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-[var(--ink-muted)]">Member Portal</dt>
                <dd className="flex items-center gap-2">
                  <Badge tone={customer.linkedUid ? 'brand' : 'neutral'}>
                    {customer.linkedUid ? 'Linked' : 'Not linked'}
                  </Badge>
                  {can('tenant:customers:write') &&
                  customer.status === 'active' ? (
                    customer.linkedUid ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={unlinkMutation.isPending}
                        onClick={() => unlinkMutation.mutate()}
                      >
                        <Unlink className="h-3.5 w-3.5" />
                        Unlink
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          linkInviteMutation.reset();
                          setLinkDialogOpen(true);
                        }}
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        Invite
                      </Button>
                    )
                  ) : null}
                </dd>
              </div>
            </dl>
          </section>

          {can('gym:customers:read') ? (
            <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5">
              <div className="flex items-center justify-between gap-2 pb-4">
                <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                  Gym Profile
                </h2>
                {can('gym:customers:write') ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      updateGymProfileMutation.reset();
                      setEditGymOpen(true);
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Edit gym profile
                  </Button>
                ) : null}
              </div>
              {gymProfileQuery.isLoading ? (
                <div className="space-y-2.5">
                  <Skeleton className="h-8 w-full" />
                  <Skeleton className="h-8 w-full" />
                  <Skeleton className="h-8 w-full" />
                </div>
              ) : (
                <dl className="divide-y divide-[var(--border-hairline)] text-sm">
                  <div className="flex justify-between gap-4 py-2.5">
                    <dt className="text-[var(--ink-muted)]">Member Code</dt>
                    <dd className="font-mono text-xs font-medium text-[var(--ink-primary)]">
                      {gymProfile?.memberCode ?? '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 py-2.5">
                    <dt className="text-[var(--ink-muted)]">Fitness Goal</dt>
                    <dd className="text-right font-medium text-[var(--ink-primary)]">
                      {gymProfile?.fitnessGoal ?? '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 py-2.5">
                    <dt className="text-[var(--ink-muted)]">
                      Emergency Contact
                    </dt>
                    <dd className="text-right font-medium text-[var(--ink-primary)]">
                      {gymProfile?.emergencyContactName ?? '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 py-2.5">
                    <dt className="text-[var(--ink-muted)]">Emergency Phone</dt>
                    <dd className="font-medium text-[var(--ink-primary)]">
                      {gymProfile?.emergencyContactPhone ?? '—'}
                    </dd>
                  </div>
                </dl>
              )}
            </section>
          ) : null}
        </div>
      ) : null}

      {activeTab === 'memberships' ? (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
              Memberships
            </h2>
            {can('gym:memberships:write') && customer.status === 'active' ? (
              <Button size="sm" onClick={() => setEnrollOpen(true)}>
                <Plus className="h-4 w-4" />
                Enroll & Bill
              </Button>
            ) : null}
          </div>

          {membershipsQuery.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-16 w-full rounded-xl" />
            </div>
          ) : memberships.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-6">
              <EmptyState
                icon={<Dumbbell className="h-5 w-5" />}
                title="No memberships yet"
                description="Enroll this member in a plan to begin their membership."
                action={
                  can('gym:memberships:write') &&
                  customer.status === 'active' ? (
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
              <div className="hidden overflow-x-auto rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] md:block">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      <th className="px-5 py-3">Plan</th>
                      <th className="px-4 py-3">Period</th>
                      <th className="px-4 py-3">Price</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {memberships.map((m) => (
                      <tr key={m.membershipId}>
                        <td className="px-5 py-3.5">
                          <p className="font-medium text-[var(--ink-primary)]">
                            {m.planSnapshot.name}
                          </p>
                          <p className="text-xs text-[var(--ink-muted)]">
                            {m.planSnapshot.durationMonths}{' '}
                            {m.planSnapshot.durationMonths === 1
                              ? 'month'
                              : 'months'}
                            {m.renewalCount > 0
                              ? ` · Renewals: ${m.renewalCount}`
                              : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-[var(--ink-secondary)]">
                          {formatCalendarDate(m.startDate)} –{' '}
                          {formatCalendarDate(m.endDate)}
                        </td>
                        <td className="px-4 py-3.5 font-medium tabular-nums">
                          {formatMinorCurrency(
                            m.planSnapshot.priceMinor,
                            m.planSnapshot.currency
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <Badge
                            tone={
                              m.effectiveStatus === 'active'
                                ? 'success'
                                : m.effectiveStatus === 'scheduled'
                                  ? 'brand'
                                  : m.effectiveStatus === 'canceled'
                                    ? 'danger'
                                    : 'neutral'
                            }
                          >
                            {m.effectiveStatus}
                          </Badge>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setSelectedHistoryMembershipId(m.membershipId);
                                setActiveTab('history');
                              }}
                            >
                              <History className="h-3.5 w-3.5" />
                              History
                            </Button>
                            {can('gym:memberships:write') &&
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
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => {
                                    setCancelTargetId(m.membershipId);
                                    setCancelReason('');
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

              <div className="space-y-3 md:hidden">
                {memberships.map((m) => (
                  <div
                    key={m.membershipId}
                    className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-semibold text-[var(--ink-primary)]">
                          {m.planSnapshot.name}
                        </p>
                        <p className="text-xs text-[var(--ink-muted)]">
                          {formatCalendarDate(m.startDate)} –{' '}
                          {formatCalendarDate(m.endDate)}
                        </p>
                      </div>
                      <Badge
                        tone={
                          m.effectiveStatus === 'active'
                            ? 'success'
                            : m.effectiveStatus === 'scheduled'
                              ? 'brand'
                              : m.effectiveStatus === 'canceled'
                                ? 'danger'
                                : 'neutral'
                        }
                      >
                        {m.effectiveStatus}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between text-xs text-[var(--ink-secondary)]">
                      <span>
                        {m.planSnapshot.durationMonths} mo
                        {m.renewalCount > 0
                          ? ` · Renewals: ${m.renewalCount}`
                          : ''}
                      </span>
                      <span className="text-sm font-semibold tabular-nums text-[var(--ink-primary)]">
                        {formatMinorCurrency(
                          m.planSnapshot.priceMinor,
                          m.planSnapshot.currency
                        )}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2 border-t border-[var(--border-hairline)] pt-3">
                      {can('gym:memberships:write') &&
                      m.effectiveStatus !== 'canceled' &&
                      m.effectiveStatus !== 'archived' ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            setRenewTarget({
                              membershipId: m.membershipId,
                              customerId: m.customerId,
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
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setSelectedHistoryMembershipId(m.membershipId);
                          setActiveTab('history');
                        }}
                      >
                        <History className="h-3.5 w-3.5" />
                        History
                      </Button>
                      {can('gym:memberships:write') &&
                      m.effectiveStatus !== 'canceled' &&
                      m.effectiveStatus !== 'archived' ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setCancelTargetId(m.membershipId);
                            setCancelReason('');
                          }}
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Cancel
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      ) : null}

      {activeTab === 'billing' ? (
        <section className="space-y-4">
          <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
            Invoices
          </h2>

          {invoicesQuery.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-14 w-full rounded-xl" />
              <Skeleton className="h-14 w-full rounded-xl" />
            </div>
          ) : invoices.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-6">
              <EmptyState
                icon={<FileText className="h-5 w-5" />}
                title="No invoices yet"
                description="Invoices from membership enrollments or billing appear here."
              />
            </div>
          ) : (
            <>
              <div className="hidden overflow-x-auto rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] md:block">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      <th className="px-5 py-3">Invoice</th>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Total</th>
                      <th className="px-4 py-3">Balance Due</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {invoices.map((inv) => (
                      <tr key={inv.invoiceId}>
                        <td className="px-5 py-3.5 font-mono text-xs font-medium text-[var(--ink-primary)]">
                          {inv.invoiceNumber}
                        </td>
                        <td className="px-4 py-3.5 text-xs text-[var(--ink-muted)]">
                          {formatCalendarDate(inv.effectiveDate)}
                        </td>
                        <td className="px-4 py-3.5 font-medium tabular-nums">
                          {formatMinorCurrency(inv.totalMinor, inv.currency)}
                        </td>
                        <td className="px-4 py-3.5 tabular-nums">
                          {formatMinorCurrency(
                            inv.balanceDueMinor,
                            inv.currency
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <Badge
                            tone={
                              inv.status === 'paid'
                                ? 'success'
                                : inv.status === 'void'
                                  ? 'neutral'
                                  : 'warning'
                            }
                          >
                            {inv.status.replace('_', ' ')}
                          </Badge>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <Button asChild variant="ghost" size="sm">
                            <Link
                              href={`${base}/billing/invoices/${inv.invoiceId}`}
                            >
                              View / Pay
                            </Link>
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="space-y-3 md:hidden">
                {invoices.map((inv) => (
                  <div
                    key={inv.invoiceId}
                    className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-mono text-xs font-semibold text-[var(--ink-primary)]">
                          {inv.invoiceNumber}
                        </p>
                        <p className="text-xs text-[var(--ink-muted)]">
                          {formatCalendarDate(inv.effectiveDate)}
                        </p>
                      </div>
                      <Badge
                        tone={
                          inv.status === 'paid'
                            ? 'success'
                            : inv.status === 'void'
                              ? 'neutral'
                              : 'warning'
                        }
                      >
                        {inv.status.replace('_', ' ')}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between text-sm tabular-nums">
                      <span className="text-xs text-[var(--ink-muted)]">
                        Total{' '}
                        <strong className="text-[var(--ink-primary)]">
                          {formatMinorCurrency(inv.totalMinor, inv.currency)}
                        </strong>
                      </span>
                      {inv.balanceDueMinor > 0 ? (
                        <span className="text-xs font-medium text-amber-700">
                          Due{' '}
                          {formatMinorCurrency(
                            inv.balanceDueMinor,
                            inv.currency
                          )}
                        </span>
                      ) : null}
                    </div>
                    <Button
                      asChild
                      variant="secondary"
                      size="sm"
                      className="w-full"
                    >
                      <Link href={`${base}/billing/invoices/${inv.invoiceId}`}>
                        View / Pay
                      </Link>
                    </Button>
                  </div>
                ))}
              </div>
            </>
          )}

          {can('tenant:payments:read') ? (
            <div className="space-y-3 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                    Historical Receipts (Legacy · Read-Only)
                  </h2>
                  <p className="text-xs text-[var(--ink-muted)]">
                    Migrated pre-cutover receipts preserved for reference only.
                    Excluded from operational balance, credits, refunds, and
                    ledger.
                  </p>
                </div>
                <Badge tone="neutral">
                  {(historicalReceiptsQuery.data?.data ?? []).length} legacy
                </Badge>
              </div>

              {historicalReceiptsQuery.isError ? (
                <ErrorAlert message={historicalReceiptsQuery.error.message} />
              ) : historicalReceiptsQuery.isLoading ? (
                <Skeleton className="h-14 w-full rounded-xl" />
              ) : (historicalReceiptsQuery.data?.data ?? []).length === 0 ? (
                <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5 text-xs text-[var(--ink-muted)]">
                  No migrated historical receipts recorded for this member.
                </div>
              ) : (
                <>
                  <div className="hidden overflow-x-auto rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] md:block">
                    <table className="w-full border-collapse text-left text-sm">
                      <thead>
                        <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                          <th className="px-5 py-3">Legacy Receipt</th>
                          <th className="px-4 py-3">Paid Date</th>
                          <th className="px-4 py-3">Period</th>
                          <th className="px-4 py-3">Method</th>
                          <th className="px-4 py-3 text-right">Amount Paid</th>
                          <th className="px-5 py-3 text-right">Source</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)]">
                        {(historicalReceiptsQuery.data?.data ?? []).map((r) => (
                          <tr key={r.receiptId}>
                            <td className="px-5 py-3.5">
                              <p className="font-mono text-xs font-medium text-[var(--ink-primary)]">
                                {r.legacyTransactionId ?? r.legacyPaymentId}
                              </p>
                              {r.legacyMembershipSnapshot?.planName ? (
                                <p className="text-xs text-[var(--ink-muted)]">
                                  {r.legacyMembershipSnapshot.planName}
                                </p>
                              ) : null}
                            </td>
                            <td className="px-4 py-3.5 text-xs text-[var(--ink-muted)]">
                              {formatCalendarDate(r.effectiveDate)}
                            </td>
                            <td className="px-4 py-3.5 text-xs text-[var(--ink-muted)]">
                              {formatCalendarDate(r.periodStart)} →{' '}
                              {formatCalendarDate(r.periodEnd)}
                            </td>
                            <td className="px-4 py-3.5 text-xs uppercase text-[var(--ink-secondary)]">
                              {r.method.replace('_', ' ')}
                            </td>
                            <td className="px-4 py-3.5 text-right font-medium tabular-nums">
                              {formatMinorCurrency(
                                r.amountPaidMinor,
                                r.currency
                              )}
                            </td>
                            <td className="px-5 py-3.5 text-right">
                              <Badge tone="neutral">Legacy · Read-only</Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="space-y-3 md:hidden">
                    {(historicalReceiptsQuery.data?.data ?? []).map((r) => (
                      <div
                        key={r.receiptId}
                        className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-mono text-xs font-semibold text-[var(--ink-primary)]">
                              {r.legacyTransactionId ?? r.legacyPaymentId}
                            </p>
                            <p className="text-xs text-[var(--ink-muted)]">
                              {formatCalendarDate(r.effectiveDate)} ·{' '}
                              <span className="uppercase">
                                {r.method.replace('_', ' ')}
                              </span>
                            </p>
                          </div>
                          <Badge tone="neutral">Legacy</Badge>
                        </div>
                        <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
                          <span>
                            {formatCalendarDate(r.periodStart)} →{' '}
                            {formatCalendarDate(r.periodEnd)}
                          </span>
                          <span className="text-sm font-semibold tabular-nums text-[var(--ink-primary)]">
                            {formatMinorCurrency(r.amountPaidMinor, r.currency)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : null}
        </section>
      ) : null}

      {activeTab === 'communications' ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                Communication History
              </h2>
              <p className="text-xs text-[var(--ink-muted)]">
                Tracks manual WhatsApp shares (distinguishing WhatsApp opens
                from confirmed sends) and local automated deliveries.
              </p>
            </div>
            {customer.status === 'active' &&
            can('tenant:notifications:send') &&
            primaryRenewableMembership ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setWaReminderOpen(true)}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Send WhatsApp Reminder
              </Button>
            ) : null}
          </div>

          {communicationsQuery.isError ? (
            <ErrorAlert message={communicationsQuery.error.message} />
          ) : communicationsQuery.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : communications.length === 0 ? (
            <EmptyState
              icon={<MessageSquare className="h-5 w-5" />}
              title="No communications recorded"
              description="Manual WhatsApp shares, receipt links, and automated reminders for this member will appear here."
            />
          ) : (
            <div className="space-y-2.5">
              {communications.map((d) => (
                <div
                  key={d.deliveryId}
                  className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold capitalize text-[var(--ink-primary)]">
                        {d.templateKey.replace(/_/g, ' ')}{' '}
                        <span className="font-normal text-[var(--ink-muted)]">
                          · {d.mode.replace(/_/g, ' ')} (v{d.templateVersion})
                        </span>
                      </p>
                      <p className="text-[11px] text-[var(--ink-muted)]">
                        {formatDateTime(d.createdAt)} · Attempt {d.attemptCount}
                        /{d.maxAttempts}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        tone={
                          d.status === 'delivered' ||
                          d.status === 'manually_confirmed'
                            ? 'success'
                            : d.status === 'failed'
                              ? 'danger'
                              : d.status === 'whatsapp_opened' ||
                                  d.status === 'retrying'
                                ? 'warning'
                                : 'neutral'
                        }
                      >
                        {d.status === 'whatsapp_opened'
                          ? 'WhatsApp opened (unconfirmed)'
                          : d.status === 'manually_confirmed'
                            ? 'Manually confirmed'
                            : d.status.replace(/_/g, ' ')}
                      </Badge>
                      {d.mode === 'manual_whatsapp' &&
                      d.status === 'whatsapp_opened' &&
                      can('tenant:notifications:send') ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={confirmManualNotificationMutation.isPending}
                          onClick={() =>
                            confirmManualNotificationMutation.mutate(
                              d.deliveryId
                            )
                          }
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Confirm sent
                        </Button>
                      ) : null}
                      {d.mode === 'automated_local' &&
                      (d.status === 'failed' || d.status === 'retrying') &&
                      d.attemptCount < d.maxAttempts &&
                      can('tenant:notifications:send') ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={retryNotificationMutation.isPending}
                          onClick={() =>
                            retryNotificationMutation.mutate(d.deliveryId)
                          }
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Retry
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  <p className="whitespace-pre-line rounded-xl bg-[var(--surface-canvas)]/70 p-2.5 text-xs text-[var(--ink-secondary)]">
                    {d.messageBody}
                  </p>
                  {d.lastErrorMessage ? (
                    <p className="text-xs text-rose-700">
                      Error: {d.lastErrorMessage}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {activeTab === 'history' ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
              Membership Timeline
            </h2>
            {memberships.length > 1 ? (
              <Select
                aria-label="Select membership history"
                value={activeHistoryMembershipId ?? ''}
                onChange={(e) => setSelectedHistoryMembershipId(e.target.value)}
                className="h-8 w-56 text-xs"
              >
                {memberships.map((m) => (
                  <option key={m.membershipId} value={m.membershipId}>
                    {m.planSnapshot.name} ({formatCalendarDate(m.startDate)})
                  </option>
                ))}
              </Select>
            ) : null}
          </div>

          {!activeHistoryMembershipId ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-6">
              <EmptyState
                icon={<Activity className="h-5 w-5" />}
                title="No activity yet"
                description="Enrollment, renewal, and cancellation events appear here."
              />
            </div>
          ) : historyQuery.isLoading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-14 w-full rounded-xl" />
              <Skeleton className="h-14 w-full rounded-xl" />
            </div>
          ) : (historyQuery.data?.data ?? []).length === 0 ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-6">
              <EmptyState
                icon={<Activity className="h-5 w-5" />}
                title="No events recorded"
                description="Lifecycle updates for this membership appear here."
              />
            </div>
          ) : (
            <ol className="divide-y divide-[var(--border-hairline)] rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)]">
              {(historyQuery.data?.data ?? []).map((ev) => (
                <li
                  key={ev.eventId}
                  className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge tone="neutral">{ev.kind}</Badge>
                      <span className="text-sm font-medium text-[var(--ink-primary)]">
                        {formatEventKind(ev.kind)}
                      </span>
                    </div>
                    {ev.periodStart && ev.periodEnd ? (
                      <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                        {formatCalendarDate(ev.periodStart)} –{' '}
                        {formatCalendarDate(ev.periodEnd)}
                      </p>
                    ) : null}
                    {ev.reason ? (
                      <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
                        {ev.reason}
                      </p>
                    ) : null}
                  </div>
                  <span className="text-xs text-[var(--ink-muted)]">
                    {formatDateTime(ev.createdAt)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      ) : null}

      {activeTab === 'notes' ? (
        <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
              Health & Training Notes
            </h2>
            {can('gym:customers:write') && !editingNotes ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  updateGymProfileMutation.reset();
                  setEditingNotes(true);
                }}
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit notes
              </Button>
            ) : null}
          </div>

          {editingNotes ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                updateGymProfileMutation.mutate();
              }}
              className="space-y-3"
            >
              {updateGymProfileMutation.isError ? (
                <ErrorAlert message={updateGymProfileMutation.error.message} />
              ) : null}
              <Textarea
                aria-label="Health & Training Notes"
                rows={5}
                value={healthNotes}
                onChange={(e) => setHealthNotes(e.target.value)}
                placeholder="Injuries, medical considerations, or coaching preferences…"
              />
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setHealthNotes(gymProfile?.healthNotes ?? '');
                    setEditingNotes(false);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={updateGymProfileMutation.isPending}
                >
                  {updateGymProfileMutation.isPending
                    ? 'Saving…'
                    : 'Save notes'}
                </Button>
              </div>
            </form>
          ) : gymProfile?.healthNotes ? (
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--ink-secondary)]">
              {gymProfile.healthNotes}
            </p>
          ) : (
            <EmptyState
              icon={<StickyNote className="h-5 w-5" />}
              title="No notes added"
              description="Record injuries, allergies, or training preferences for coaches."
              action={
                can('gym:customers:write') ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setEditingNotes(true)}
                  >
                    <Plus className="h-4 w-4" />
                    Add note
                  </Button>
                ) : undefined
              }
            />
          )}
        </section>
      ) : null}

      <Dialog open={editProfileOpen} onOpenChange={setEditProfileOpen}>
        <DialogContent title="Edit Member Profile">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateCustomerMutation.mutate();
            }}
            className="space-y-4"
          >
            {updateCustomerMutation.isError ? (
              <ErrorAlert message={updateCustomerMutation.error.message} />
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="edit-full-name">Full Name</Label>
              <Input
                id="edit-full-name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="edit-phone">Phone</Label>
                <Input
                  id="edit-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-email">Email</Label>
                <Input
                  id="edit-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-branch">Home Branch</Label>
              <Select
                id="edit-branch"
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
              >
                {branches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </div>
            <label className="flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 px-3 py-2 text-xs text-[var(--ink-primary)]">
              <input
                type="checkbox"
                checked={whatsappOptIn}
                onChange={(e) => setWhatsappOptIn(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[var(--brand-primary)]"
              />
              Customer opted in to WhatsApp reminders & receipts
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setEditProfileOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={updateCustomerMutation.isPending}
              >
                {updateCustomerMutation.isPending ? 'Saving…' : 'Save changes'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={editGymOpen} onOpenChange={setEditGymOpen}>
        <DialogContent title="Edit Gym Profile">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateGymProfileMutation.mutate();
            }}
            className="space-y-4"
          >
            {updateGymProfileMutation.isError ? (
              <ErrorAlert message={updateGymProfileMutation.error.message} />
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="gym-member-code">Member Code</Label>
                <Input
                  id="gym-member-code"
                  value={memberCode}
                  onChange={(e) => setMemberCode(e.target.value)}
                  placeholder="GYM-001"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gym-fitness-goal">Fitness Goal</Label>
                <Input
                  id="gym-fitness-goal"
                  value={fitnessGoal}
                  onChange={(e) => setFitnessGoal(e.target.value)}
                  placeholder="Strength & conditioning"
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="gym-ec-name">Emergency Contact</Label>
                <Input
                  id="gym-ec-name"
                  value={emergencyContactName}
                  onChange={(e) => setEmergencyContactName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gym-ec-phone">Emergency Phone</Label>
                <Input
                  id="gym-ec-phone"
                  value={emergencyContactPhone}
                  onChange={(e) => setEmergencyContactPhone(e.target.value)}
                  placeholder="+971505550199"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setEditGymOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={updateGymProfileMutation.isPending}
              >
                {updateGymProfileMutation.isPending
                  ? 'Saving…'
                  : 'Save gym profile'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <MembershipBillingDialog
        open={enrollOpen}
        onOpenChange={setEnrollOpen}
        mode="enroll"
        preselectedCustomerId={customerId}
        preselectedCustomerName={customer.fullName}
        onCompleted={() => setActiveTab('memberships')}
      />

      <MembershipBillingDialog
        open={Boolean(renewTarget)}
        onOpenChange={(next) => {
          if (!next) {
            setRenewTarget(null);
          }
        }}
        mode="renew"
        preselectedCustomerName={customer.fullName}
        membership={renewTarget ?? undefined}
      />

      <Dialog
        open={Boolean(cancelTargetId)}
        onOpenChange={(next) => {
          if (!next) {
            setCancelTargetId(null);
          }
        }}
      >
        <DialogContent title="Cancel Membership">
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
              <Label htmlFor="cancel-reason">Cancellation Reason</Label>
              <Input
                id="cancel-reason"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Member relocating"
                required
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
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

      <Dialog open={linkDialogOpen} onOpenChange={setLinkDialogOpen}>
        <DialogContent title="Invite to Member Portal">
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
              <Label htmlFor="link-email">Member Email</Label>
              <Input
                id="link-email"
                type="email"
                value={linkEmail}
                onChange={(e) => setLinkEmail(e.target.value)}
                required
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setLinkDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={linkInviteMutation.isPending}
              >
                {linkInviteMutation.isPending ? 'Sending…' : 'Send invitation'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <WhatsAppShareDialog
        open={waReminderOpen}
        onOpenChange={setWaReminderOpen}
        tenantId={tenantId}
        customerId={customer.customerId}
        templateKey="membership_renewal_reminder"
        contextKind="membership"
        contextId={primaryRenewableMembership?.membershipId}
        variables={
          primaryRenewableMembership
            ? {
                planName: primaryRenewableMembership.planSnapshot.name,
                endDate: primaryRenewableMembership.endDate,
                timingPhrase:
                  primaryRenewableMembership.effectiveStatus === 'expired'
                    ? 'has expired'
                    : primaryRenewableMembership.daysRemaining === 0
                      ? 'expires today'
                      : primaryRenewableMembership.daysRemaining === 1
                        ? 'expires tomorrow'
                        : `expires in ${primaryRenewableMembership.daysRemaining} days`,
              }
            : undefined
        }
        title="Send Renewal Reminder via WhatsApp"
      />
    </div>
  );
}
