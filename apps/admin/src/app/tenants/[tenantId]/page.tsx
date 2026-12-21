'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Database,
  KeyRound,
  Mail,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  ApiClientError,
  createIdempotencyKey,
  platformQueryKeys,
  unwrapApiResponse,
  type components,
} from '@saas/api-client';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  EmptyState,
  ErrorAlert,
  formatDateTime,
  Input,
  Label,
  Select,
  Skeleton,
  Textarea,
} from '@saas/ui';
import { AdminShell } from '@/components/admin-shell';
import {
  dateInputToEndOfDayIso,
  formatAuditAction,
  formatAuditMetadataEntry,
  invitationKindLabel,
  invitationStatusTone,
  subscriptionStatusLabel,
  subscriptionStatusTone,
  tenantStatusLabel,
  tenantStatusTone,
  toDateInputValue,
} from '@/lib/formatters';
import { useAdminAuth } from '@/providers/admin-auth-provider';

type TenantSummary = components['schemas']['PlatformTenantSummaryResponse'];
type OwnerInvitationsResponse =
  components['schemas']['ListOwnerInvitationsResponse'];
type AuditLogsResponse = components['schemas']['ListAuditLogsResponse'];
type SubscriptionStatus =
  'trial' | 'active' | 'past_due' | 'suspended' | 'canceled';

type TabKey = 'overview' | 'subscription' | 'owners';

function TenantDetailContent() {
  const params = useParams<{ tenantId: string }>();
  const searchParams = useSearchParams();
  const tenantId = params.tenantId;
  const queryClient = useQueryClient();
  const { apiClient, platformMe, hasPermission, handleSensitiveError } =
    useAdminAuth();

  const canLifecycle = hasPermission('platform:tenants:lifecycle');
  const canSubWrite = hasPermission('platform:subscriptions:write');
  const canCreate = hasPermission('platform:tenants:create');
  const canRecover = hasPermission('platform:tenants:recover_owner');
  const canDataManagement =
    hasPermission('platform:data:import') ||
    hasPermission('platform:data:export');
  const registeredProducts = platformMe?.registeredProducts ?? [];

  const initialTabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = React.useState<TabKey>(
    initialTabParam === 'subscription' || initialTabParam === 'owners'
      ? initialTabParam
      : 'overview'
  );

  const [lifecycleModal, setLifecycleModal] = React.useState<{
    targetStatus: 'active' | 'suspended' | 'archived';
    title: string;
    description: string;
  } | null>(null);
  const [lifecycleReason, setLifecycleReason] = React.useState('');
  const [lifecycleError, setLifecycleError] = React.useState<string | null>(
    null
  );

  const [planCode, setPlanCode] = React.useState('starter');
  const [subStatus, setSubStatus] = React.useState<SubscriptionStatus>('trial');
  const [effectiveUntilDate, setEffectiveUntilDate] = React.useState('');
  const [enabledProducts, setEnabledProducts] = React.useState<string[]>([]);
  const [confirmDisableProducts, setConfirmDisableProducts] =
    React.useState(false);
  const [subError, setSubError] = React.useState<string | null>(null);
  const [subSuccess, setSubSuccess] = React.useState<string | null>(null);

  const [reissueEmail, setReissueEmail] = React.useState('');
  const [reissueIdemKey, setReissueIdemKey] = React.useState(() =>
    createIdempotencyKey()
  );
  const [reissueError, setReissueError] = React.useState<string | null>(null);
  const [reissueSuccess, setReissueSuccess] = React.useState<string | null>(
    null
  );

  const [recoveryEmail, setRecoveryEmail] = React.useState('');
  const [recoveryNote, setRecoveryNote] = React.useState('');
  const [recoveryConfirmed, setRecoveryConfirmed] = React.useState(false);
  const [recoveryIdemKey, setRecoveryIdemKey] = React.useState(() =>
    createIdempotencyKey()
  );
  const [recoveryError, setRecoveryError] = React.useState<string | null>(null);
  const [recoverySuccess, setRecoverySuccess] = React.useState<string | null>(
    null
  );

  const summaryQuery = useQuery<TenantSummary, ApiClientError>({
    queryKey: platformQueryKeys.tenant(tenantId),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/platform/tenants/{tenantId}', {
          params: { path: { tenantId } },
        })
      ),
  });

  const invitationsQuery = useQuery<OwnerInvitationsResponse, ApiClientError>({
    queryKey: platformQueryKeys.tenantOwnerInvitations(tenantId),
    enabled: Boolean(summaryQuery.data),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/platform/tenants/{tenantId}/owner-invitations',
          {
            params: { path: { tenantId } },
          }
        )
      ),
  });

  const subHistoryQuery = useQuery<AuditLogsResponse, ApiClientError>({
    queryKey: platformQueryKeys.tenantSubscriptionHistory(tenantId),
    enabled: Boolean(summaryQuery.data),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/platform/tenants/{tenantId}/subscription-history',
          {
            params: { path: { tenantId }, query: { limit: 25 } },
          }
        )
      ),
  });

  const currentSubscription = summaryQuery.data?.subscription ?? null;
  const previousEnabledProducts = React.useMemo(
    () => currentSubscription?.enabledProducts ?? [],
    [currentSubscription]
  );

  React.useEffect(() => {
    if (currentSubscription) {
      setPlanCode(currentSubscription.planCode);
      setSubStatus(currentSubscription.status);
      setEffectiveUntilDate(
        toDateInputValue(currentSubscription.effectiveUntil)
      );
      setEnabledProducts(currentSubscription.enabledProducts);
      setConfirmDisableProducts(false);
    }
  }, [currentSubscription]);

  const productsBeingDisabled = React.useMemo(
    () =>
      previousEnabledProducts.filter((key) => !enabledProducts.includes(key)),
    [previousEnabledProducts, enabledProducts]
  );

  const refreshTenantQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: platformQueryKeys.tenant(tenantId),
      }),
      queryClient.invalidateQueries({
        queryKey: platformQueryKeys.tenantOwnerInvitations(tenantId),
      }),
      queryClient.invalidateQueries({
        queryKey: platformQueryKeys.tenantSubscriptionHistory(tenantId),
      }),
      queryClient.invalidateQueries({ queryKey: ['platform', 'tenants'] }),
      queryClient.invalidateQueries({ queryKey: platformQueryKeys.overview() }),
      queryClient.invalidateQueries({ queryKey: ['platform', 'audit'] }),
    ]);
  };

  const lifecycleMutation = useMutation({
    mutationFn: async () => {
      if (!lifecycleModal) {
        throw new Error('No lifecycle transition selected');
      }
      return unwrapApiResponse(
        await apiClient.POST('/v1/platform/tenants/{tenantId}/lifecycle', {
          params: { path: { tenantId } },
          body: {
            status: lifecycleModal.targetStatus,
            ...(lifecycleReason.trim()
              ? { reason: lifecycleReason.trim() }
              : {}),
          },
        })
      );
    },
    onSuccess: async () => {
      await refreshTenantQueries();
      setLifecycleModal(null);
      setLifecycleReason('');
      setLifecycleError(null);
    },
    onError: (err) => {
      if (handleSensitiveError(err, () => lifecycleMutation.mutate())) {
        return;
      }
      setLifecycleError(
        err instanceof Error ? err.message : 'Unable to update tenant status.'
      );
    },
  });

  const subscriptionMutation = useMutation({
    mutationFn: async () =>
      unwrapApiResponse(
        await apiClient.PUT('/v1/platform/tenants/{tenantId}/subscription', {
          params: { path: { tenantId } },
          body: {
            planCode: planCode.trim(),
            status: subStatus,
            enabledProducts,
            effectiveUntil: dateInputToEndOfDayIso(effectiveUntilDate),
          },
        })
      ),
    onSuccess: async () => {
      await refreshTenantQueries();
      setSubError(null);
      setConfirmDisableProducts(false);
      setSubSuccess(
        'Subscription and product entitlements updated and logged.'
      );
    },
    onError: (err) => {
      if (handleSensitiveError(err, () => subscriptionMutation.mutate())) {
        return;
      }
      setSubSuccess(null);
      setSubError(
        err instanceof Error ? err.message : 'Unable to update subscription.'
      );
    },
  });

  const reissueMutation = useMutation({
    mutationFn: async () =>
      unwrapApiResponse(
        await apiClient.POST(
          '/v1/platform/tenants/{tenantId}/invitations/owner',
          {
            params: {
              path: { tenantId },
              header: { 'Idempotency-Key': reissueIdemKey },
            },
            body: {
              kind: 'owner_bootstrap',
              recipientEmail: reissueEmail.trim().toLowerCase(),
            },
          }
        )
      ),
    onSuccess: async () => {
      await refreshTenantQueries();
      setReissueError(null);
      setReissueEmail('');
      setReissueIdemKey(createIdempotencyKey());
      setReissueSuccess(
        'Owner onboarding invitation reissued. Previous pending onboarding links have been superseded.'
      );
    },
    onError: (err) => {
      if (handleSensitiveError(err, () => reissueMutation.mutate())) {
        return;
      }
      setReissueSuccess(null);
      setReissueError(
        err instanceof Error
          ? err.message
          : 'Unable to reissue onboarding invitation.'
      );
    },
  });

  const recoveryMutation = useMutation({
    mutationFn: async () =>
      unwrapApiResponse(
        await apiClient.POST(
          '/v1/platform/tenants/{tenantId}/invitations/owner',
          {
            params: {
              path: { tenantId },
              header: { 'Idempotency-Key': recoveryIdemKey },
            },
            body: {
              kind: 'owner_recovery',
              recipientEmail: recoveryEmail.trim().toLowerCase(),
              verificationNote: recoveryNote.trim(),
            },
          }
        )
      ),
    onSuccess: async () => {
      await refreshTenantQueries();
      setRecoveryError(null);
      setRecoveryEmail('');
      setRecoveryNote('');
      setRecoveryConfirmed(false);
      setRecoveryIdemKey(createIdempotencyKey());
      setRecoverySuccess(
        'Audited owner recovery invitation issued and recorded in the platform audit trail.'
      );
    },
    onError: (err) => {
      if (handleSensitiveError(err, () => recoveryMutation.mutate())) {
        return;
      }
      setRecoverySuccess(null);
      setRecoveryError(
        err instanceof Error
          ? err.message
          : 'Unable to issue owner recovery invitation.'
      );
    },
  });

  if (summaryQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-44 w-full rounded-2xl" />
      </div>
    );
  }

  if (summaryQuery.error || !summaryQuery.data) {
    return (
      <div className="space-y-4">
        <Link
          href="/tenants"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Tenant Directory
        </Link>
        <ErrorAlert
          title="Unable to load tenant details"
          message={summaryQuery.error?.message ?? 'Tenant not found.'}
          code={summaryQuery.error?.code}
          requestId={summaryQuery.error?.requestId}
        />
      </div>
    );
  }

  const { tenant, settings, subscription } = summaryQuery.data;
  const invitations = invitationsQuery.data?.data ?? [];
  const subscriptionHistory = subHistoryQuery.data?.data ?? [];

  const handleSubscriptionSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setSubError(null);
    setSubSuccess(null);
    if (!planCode.trim()) {
      setSubError('Enter a plan name or code.');
      return;
    }
    if (productsBeingDisabled.length > 0 && !confirmDisableProducts) {
      setSubError(
        'Confirm product deactivation before saving. Existing tenant data is preserved when a product is disabled.'
      );
      return;
    }
    subscriptionMutation.mutate();
  };

  const handleReissueSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setReissueError(null);
    setReissueSuccess(null);
    if (!reissueEmail.trim()) {
      setReissueError('Enter the owner email address.');
      return;
    }
    reissueMutation.mutate();
  };

  const handleRecoverySubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setRecoveryError(null);
    setRecoverySuccess(null);
    if (!recoveryEmail.trim()) {
      setRecoveryError('Enter the verified owner email address.');
      return;
    }
    if (recoveryNote.trim().length < 5) {
      setRecoveryError(
        'Provide a non-personal verification reference (for example, a support ticket ID and verification method).'
      );
      return;
    }
    if (!recoveryConfirmed) {
      setRecoveryError(
        'Confirm that identity verification has been completed before issuing owner recovery.'
      );
      return;
    }
    recoveryMutation.mutate();
  };

  const productLabel = (key: string) =>
    registeredProducts.find((item) => item.key === key)?.label ?? key;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Link
          href="/tenants"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Tenant Directory
        </Link>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-[var(--ink-primary)]">
                {tenant.name}
              </h1>
              <Badge tone={tenantStatusTone(tenant.status)}>
                {tenantStatusLabel(tenant.status)}
              </Badge>
              {subscription ? (
                <Badge tone={subscriptionStatusTone(subscription.status)}>
                  {subscription.planCode.toUpperCase()} ·{' '}
                  {subscriptionStatusLabel(subscription.status)}
                </Badge>
              ) : null}
            </div>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              Web identifier: <span className="font-mono">{tenant.slug}</span> ·
              Tenant ID: <span className="font-mono">{tenant.tenantId}</span> ·
              Active owners: {tenant.activeOwnerCount}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canDataManagement ? (
              <Link
                href={`/tenants/${tenant.tenantId}/data`}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 shadow-xs transition hover:border-slate-300 hover:bg-slate-50"
              >
                <Database className="h-3.5 w-3.5 text-slate-600" />
                Data Management
              </Link>
            ) : null}

            {canLifecycle ? (
              <div className="flex flex-wrap items-center gap-2 border-l border-[var(--border-hairline)] pl-3">
                {tenant.status === 'active' ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setLifecycleReason('');
                      setLifecycleError(null);
                      setLifecycleModal({
                        targetStatus: 'suspended',
                        title: `Suspend ${tenant.name}`,
                        description:
                          'Suspending pauses tenant operations immediately. Owners can still view their subscription status.',
                      });
                    }}
                  >
                    <PauseCircle className="h-4 w-4 text-amber-600" />
                    Suspend
                  </Button>
                ) : null}

                {tenant.status === 'suspended' ||
                tenant.status === 'archived' ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setLifecycleReason('');
                      setLifecycleError(null);
                      setLifecycleModal({
                        targetStatus: 'active',
                        title: `Reactivate ${tenant.name}`,
                        description:
                          'Restores active operational status. Requires at least one active tenant owner and an audit reason when restoring from archive.',
                      });
                    }}
                  >
                    <PlayCircle className="h-4 w-4 text-emerald-600" />
                    Reactivate
                  </Button>
                ) : null}

                {tenant.status !== 'archived' ? (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setLifecycleReason('');
                      setLifecycleError(null);
                      setLifecycleModal({
                        targetStatus: 'archived',
                        title: `Archive ${tenant.name}`,
                        description:
                          tenant.status === 'pending'
                            ? 'Archiving a pending tenant cancels onboarding and revokes all pending owner invitations.'
                            : 'Archiving locks tenant access while preserving data for audit and potential restoration.',
                      });
                    }}
                  >
                    <Archive className="h-4 w-4" />
                    Archive
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border-hairline)]">
        {(
          [
            ['overview', 'Overview & Lifecycle'],
            ['subscription', 'Subscription & Products'],
            ['owners', 'Owner Access & Recovery'],
          ] as const
        ).map(([tabKey, label]) => (
          <button
            key={tabKey}
            type="button"
            onClick={() => setActiveTab(tabKey)}
            className={
              activeTab === tabKey
                ? 'border-b-2 border-slate-900 px-4 py-2.5 text-sm font-semibold text-slate-900'
                : 'border-b-2 border-transparent px-4 py-2.5 text-sm font-medium text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }
          >
            {label}
          </button>
        ))}
        {canDataManagement ? (
          <Link
            href={`/tenants/${tenant.tenantId}/data`}
            className="inline-flex items-center gap-1.5 border-b-2 border-transparent px-4 py-2.5 text-sm font-medium text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
          >
            <Database className="h-3.5 w-3.5" />
            Data Management
          </Link>
        ) : null}
      </div>

      {activeTab === 'overview' ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Organization Metadata</CardTitle>
              <CardDescription>
                Control-plane identity and localization defaults.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <dl className="divide-y divide-[var(--border-hairline)] text-xs">
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[var(--ink-muted)]">Display Name</dt>
                  <dd className="font-medium text-[var(--ink-primary)]">
                    {settings?.displayName ?? tenant.name}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[var(--ink-muted)]">Web Identifier</dt>
                  <dd className="font-mono text-[var(--ink-primary)]">
                    {tenant.slug}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[var(--ink-muted)]">Default Timezone</dt>
                  <dd className="font-medium text-[var(--ink-primary)]">
                    {settings?.timezone ?? 'UTC'}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[var(--ink-muted)]">Default Currency</dt>
                  <dd className="font-medium text-[var(--ink-primary)]">
                    {settings?.currency ?? 'USD'}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[var(--ink-muted)]">Default Locale</dt>
                  <dd className="font-medium text-[var(--ink-primary)]">
                    {settings?.locale ?? 'en-US'}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[var(--ink-muted)]">Created</dt>
                  <dd className="text-[var(--ink-secondary)]">
                    {formatDateTime(tenant.createdAt)}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[var(--ink-muted)]">Last Updated</dt>
                  <dd className="text-[var(--ink-secondary)]">
                    {formatDateTime(tenant.updatedAt)}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-slate-700" />
                Tenant Isolation & Privacy Boundary
              </CardTitle>
              <CardDescription>
                Platform administration manages lifecycle, billing entitlement,
                verified owner recovery, and controlled data movement.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs leading-relaxed text-[var(--ink-secondary)]">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <p className="font-semibold text-slate-900">
                  No Impersonation or Unrestricted Browsing
                </p>
                <p className="mt-1">
                  Platform operators cannot impersonate tenant users or browse
                  operational workspaces. Bulk data imports and portability
                  exports require explicit permissions, fresh authentication,
                  tenant scoping, and an audited offline request reference.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <p className="font-semibold text-slate-900">
                  Active Product Modules
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(subscription?.enabledProducts ?? []).length === 0 ? (
                    <Badge tone="neutral">No product modules enabled</Badge>
                  ) : (
                    subscription?.enabledProducts.map((key) => (
                      <Badge key={key} tone="brand">
                        {productLabel(key)}
                      </Badge>
                    ))
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {activeTab === 'subscription' ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-slate-700" />
                Manual Subscription & Product Entitlements
              </CardTitle>
              <CardDescription>
                Assign plan tier, lifecycle status, validity date, and enabled
                product modules.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubscriptionSubmit} className="space-y-4">
                {subError ? (
                  <ErrorAlert
                    title="Unable to update subscription"
                    message={subError}
                  />
                ) : null}
                {subSuccess ? (
                  <div
                    role="status"
                    className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                    {subSuccess}
                  </div>
                ) : null}

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="sub-plan-code">Plan Name / Code</Label>
                    <Input
                      id="sub-plan-code"
                      value={planCode}
                      onChange={(event) => setPlanCode(event.target.value)}
                      disabled={!canSubWrite}
                      placeholder="starter, growth, pro"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="sub-status">Subscription Status</Label>
                    <Select
                      id="sub-status"
                      value={subStatus}
                      onChange={(event) =>
                        setSubStatus(event.target.value as SubscriptionStatus)
                      }
                      disabled={!canSubWrite}
                    >
                      <option value="trial">Trial</option>
                      <option value="active">Active</option>
                      <option value="past_due">Past Due</option>
                      <option value="suspended">Suspended</option>
                      <option value="canceled">Canceled</option>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="sub-effective-until">
                    Valid Through Date (Optional)
                  </Label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="sub-effective-until"
                      type="date"
                      value={effectiveUntilDate}
                      onChange={(event) =>
                        setEffectiveUntilDate(event.target.value)
                      }
                      disabled={!canSubWrite}
                    />
                    {effectiveUntilDate && canSubWrite ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setEffectiveUntilDate('')}
                      >
                        Clear
                      </Button>
                    ) : null}
                  </div>
                  <p className="text-[11px] text-[var(--ink-muted)]">
                    Leave empty for an open-ended manual agreement.
                  </p>
                </div>

                <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-4">
                  <p className="text-xs font-semibold text-[var(--ink-primary)]">
                    Registered Product Modules
                  </p>
                  <p className="text-[11px] text-[var(--ink-muted)]">
                    Enabling a module grants product permissions to authorized
                    tenant roles. Disabling a module revokes active access while
                    preserving all existing tenant records.
                  </p>

                  <div className="grid gap-2 pt-1 sm:grid-cols-2">
                    {registeredProducts.map((product) => {
                      const checked = enabledProducts.includes(product.key);
                      return (
                        <label
                          key={product.key}
                          className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2.5 text-xs font-medium text-[var(--ink-primary)]"
                        >
                          <span className="flex items-center gap-2.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!canSubWrite}
                              onChange={() => {
                                setConfirmDisableProducts(false);
                                setEnabledProducts((prev) =>
                                  prev.includes(product.key)
                                    ? prev.filter(
                                        (item) => item !== product.key
                                      )
                                    : [...prev, product.key]
                                );
                              }}
                              className="h-4 w-4 rounded border-slate-300 text-slate-900"
                            />
                            <span>{product.label}</span>
                          </span>
                          <Badge tone={checked ? 'success' : 'neutral'}>
                            {checked ? 'Enabled' : 'Disabled'}
                          </Badge>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {productsBeingDisabled.length > 0 && canSubWrite ? (
                  <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
                    <p className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-4 w-4 text-amber-700" />
                      Product deactivation notice
                    </p>
                    <p>
                      Disabling{' '}
                      <span className="font-semibold">
                        {productsBeingDisabled.map(productLabel).join(', ')}
                      </span>{' '}
                      will immediately revoke active access and pending
                      product-scoped invitations for this tenant. All existing
                      tenant data remains safely preserved and can be restored
                      by re-enabling the module later.
                    </p>
                    <label className="flex cursor-pointer items-center gap-2 pt-1 font-medium">
                      <input
                        type="checkbox"
                        checked={confirmDisableProducts}
                        onChange={(event) =>
                          setConfirmDisableProducts(event.target.checked)
                        }
                        className="h-4 w-4 rounded border-amber-400"
                      />
                      I confirm disabling the selected product module(s)
                    </label>
                  </div>
                ) : null}

                {canSubWrite ? (
                  <div className="flex items-center justify-end pt-1">
                    <Button
                      type="submit"
                      disabled={subscriptionMutation.isPending}
                    >
                      {subscriptionMutation.isPending
                        ? 'Saving changes…'
                        : 'Save subscription & entitlements'}
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs text-[var(--ink-muted)]">
                    Read-only view. Your operator role does not permit
                    subscription modifications.
                  </p>
                )}
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Entitlement Change History</CardTitle>
              <CardDescription>
                Audited subscription and product updates for this tenant.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {subHistoryQuery.isLoading ? (
                <div className="space-y-2.5">
                  <Skeleton className="h-14 w-full rounded-xl" />
                  <Skeleton className="h-14 w-full rounded-xl" />
                </div>
              ) : subscriptionHistory.length === 0 ? (
                <EmptyState
                  icon={<CreditCard className="h-5 w-5" />}
                  title="No subscription history yet"
                  description="Plan changes and product module updates will appear in this timeline."
                />
              ) : (
                <ul className="space-y-3">
                  {subscriptionHistory.map((item) => (
                    <li
                      key={item.eventId}
                      className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Badge tone="neutral">
                          {formatAuditAction(item.action)}
                        </Badge>
                        <span className="text-[11px] text-[var(--ink-muted)]">
                          {formatDateTime(item.createdAt)}
                        </span>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {Object.entries(item.metadata).map(([k, v]) => (
                          <span
                            key={k}
                            className="rounded-md border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-0.5 text-[11px] text-[var(--ink-secondary)]"
                          >
                            {formatAuditMetadataEntry(k, v)}
                          </span>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {activeTab === 'owners' ? (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-slate-700" />
                Owner Onboarding & Recovery Invitations
              </CardTitle>
              <CardDescription>
                Shows owner bootstrap and verified recovery invitations only.
                Staff invitations remain isolated within the tenant workspace.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {invitationsQuery.isLoading ? (
                <Skeleton className="h-24 w-full rounded-xl" />
              ) : invitations.length === 0 ? (
                <EmptyState
                  icon={<Mail className="h-5 w-5" />}
                  title="No owner invitations recorded"
                  description="Issued owner onboarding and recovery invitations for this tenant appear here."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                        <th className="pb-2.5 pr-4">Recipient</th>
                        <th className="pb-2.5 pr-4">Workflow</th>
                        <th className="pb-2.5 pr-4">Status</th>
                        <th className="pb-2.5 pr-4">Issued</th>
                        <th className="pb-2.5">Expires</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                      {invitations.map((inv) => (
                        <tr key={inv.invitationId}>
                          <td className="py-3 pr-4 font-medium text-[var(--ink-primary)]">
                            {inv.recipientEmail}
                          </td>
                          <td className="py-3 pr-4 text-[var(--ink-secondary)]">
                            {invitationKindLabel(inv.kind)}
                          </td>
                          <td className="py-3 pr-4">
                            <Badge tone={invitationStatusTone(inv.status)}>
                              {inv.status}
                            </Badge>
                          </td>
                          <td className="whitespace-nowrap py-3 pr-4 text-[var(--ink-muted)]">
                            {formatDateTime(inv.createdAt)}
                          </td>
                          <td className="whitespace-nowrap py-3 text-[var(--ink-muted)]">
                            {formatDateTime(inv.expiresAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            {canCreate ? (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <RefreshCw className="h-4 w-4 text-slate-700" />
                    Reissue Initial Onboarding Invitation
                  </CardTitle>
                  <CardDescription>
                    For tenants still awaiting initial owner activation.
                    Supersedes any prior pending onboarding invite.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {tenant.status !== 'pending' ? (
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3.5 text-xs text-[var(--ink-muted)]">
                      Onboarding invitations can only be reissued while a tenant
                      is in Pending Onboarding status. For an active or
                      suspended tenant that lost owner access, use the Verified
                      Owner Recovery workflow.
                    </div>
                  ) : (
                    <form onSubmit={handleReissueSubmit} className="space-y-4">
                      {reissueError ? (
                        <ErrorAlert
                          title="Unable to reissue invitation"
                          message={reissueError}
                        />
                      ) : null}
                      {reissueSuccess ? (
                        <div
                          role="status"
                          className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
                        >
                          {reissueSuccess}
                        </div>
                      ) : null}

                      <div className="space-y-1.5">
                        <Label htmlFor="reissue-email">
                          Owner Email Address
                        </Label>
                        <Input
                          id="reissue-email"
                          type="email"
                          value={reissueEmail}
                          onChange={(event) =>
                            setReissueEmail(event.target.value)
                          }
                          placeholder="owner@organization.com"
                        />
                      </div>

                      <Button
                        type="submit"
                        disabled={reissueMutation.isPending}
                      >
                        {reissueMutation.isPending
                          ? 'Reissuing…'
                          : 'Reissue onboarding invitation'}
                      </Button>
                    </form>
                  )}
                </CardContent>
              </Card>
            ) : null}

            {canRecover ? (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <KeyRound className="h-4 w-4 text-slate-700" />
                    Verified Owner Recovery
                  </CardTitle>
                  <CardDescription>
                    Issue an audited recovery invitation when an organization
                    requires emergency owner restoration. Preserves ownership
                    transfer safeguards and records audit evidence.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {tenant.status === 'pending' ||
                  tenant.status === 'archived' ? (
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3.5 text-xs text-[var(--ink-muted)]">
                      Owner recovery is available for active or suspended
                      tenants only.
                    </div>
                  ) : tenant.activeOwnerCount > 0 ? (
                    <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
                      <p className="font-semibold text-slate-900">
                        Ownership Safeguard Active ({tenant.activeOwnerCount}{' '}
                        active owner
                        {tenant.activeOwnerCount === 1 ? '' : 's'})
                      </p>
                      <p className="leading-relaxed">
                        Verified owner recovery is only permitted when an
                        organization has no active owner remaining. Active
                        owners should manage ownership transfers directly within
                        their organization portal.
                      </p>
                    </div>
                  ) : (
                    <form onSubmit={handleRecoverySubmit} className="space-y-4">
                      {recoveryError ? (
                        <ErrorAlert
                          title="Unable to issue recovery invitation"
                          message={recoveryError}
                        />
                      ) : null}
                      {recoverySuccess ? (
                        <div
                          role="status"
                          className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
                        >
                          {recoverySuccess}
                        </div>
                      ) : null}

                      <div className="space-y-1.5">
                        <Label htmlFor="recovery-email">
                          Verified Recipient Email
                        </Label>
                        <Input
                          id="recovery-email"
                          type="email"
                          value={recoveryEmail}
                          onChange={(event) =>
                            setRecoveryEmail(event.target.value)
                          }
                          placeholder="verified-owner@organization.com"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="recovery-note">
                          Verification Evidence Reference (Non-Personal)
                        </Label>
                        <Textarea
                          id="recovery-note"
                          rows={3}
                          value={recoveryNote}
                          onChange={(event) =>
                            setRecoveryNote(event.target.value)
                          }
                          placeholder="e.g. Support ticket SUP-4821 — corporate domain and billing signatory verified"
                        />
                        <p className="text-[11px] text-[var(--ink-muted)]">
                          Do not include personal ID numbers, phone numbers, or
                          passwords. Stored as redacted audit evidence.
                        </p>
                      </div>

                      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                        <input
                          type="checkbox"
                          checked={recoveryConfirmed}
                          onChange={(event) =>
                            setRecoveryConfirmed(event.target.checked)
                          }
                          className="mt-0.5 h-4 w-4 rounded border-amber-400"
                        />
                        <span>
                          I confirm that organization ownership verification is
                          complete and understand that this recovery invitation
                          is permanently recorded in both platform and tenant
                          audit logs.
                        </span>
                      </label>

                      <Button
                        type="submit"
                        disabled={recoveryMutation.isPending}
                      >
                        <KeyRound className="h-4 w-4" />
                        {recoveryMutation.isPending
                          ? 'Issuing recovery…'
                          : 'Issue verified owner recovery'}
                      </Button>
                    </form>
                  )}
                </CardContent>
              </Card>
            ) : null}
          </div>
        </div>
      ) : null}

      <Dialog
        open={Boolean(lifecycleModal)}
        onOpenChange={(open) => {
          if (!open) {
            setLifecycleModal(null);
            setLifecycleError(null);
          }
        }}
      >
        <DialogContent
          title={lifecycleModal?.title ?? 'Update tenant status'}
          description={lifecycleModal?.description}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setLifecycleError(null);
              if (
                tenant.status === 'archived' &&
                lifecycleModal?.targetStatus === 'active' &&
                !lifecycleReason.trim()
              ) {
                setLifecycleError(
                  'Provide an audit reason before reactivating an archived tenant.'
                );
                return;
              }
              lifecycleMutation.mutate();
            }}
            className="space-y-4"
          >
            {lifecycleError ? (
              <ErrorAlert
                title="Status change blocked"
                message={lifecycleError}
              />
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="lifecycle-reason">
                Operational Reason (Recorded in Audit Log)
              </Label>
              <Textarea
                id="lifecycle-reason"
                rows={3}
                value={lifecycleReason}
                onChange={(event) => setLifecycleReason(event.target.value)}
                placeholder="Summarize the operational reason (non-personal)"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setLifecycleModal(null)}
                disabled={lifecycleMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={
                  lifecycleModal?.targetStatus === 'archived'
                    ? 'danger'
                    : 'primary'
                }
                disabled={lifecycleMutation.isPending}
              >
                {lifecycleMutation.isPending
                  ? 'Updating…'
                  : 'Confirm status change'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function AdminTenantDetailPage() {
  return (
    <AdminShell requiredPermissions={['platform:tenants:read']}>
      <React.Suspense
        fallback={
          <div className="space-y-3">
            <Skeleton className="h-8 w-56" />
            <Skeleton className="h-64 w-full rounded-2xl" />
          </div>
        }
      >
        <TenantDetailContent />
      </React.Suspense>
    </AdminShell>
  );
}
