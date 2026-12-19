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
  Dumbbell,
  FileText,
  History,
  Link2,
  Plus,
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
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  EmptyState,
  ErrorAlert,
  Input,
  Label,
  Select,
  Skeleton,
  StatCard,
  Textarea,
  formatCalendarDate,
  formatDateTime,
  formatMinorCurrency,
} from '@saas/ui';
import { CustomerAvatar } from '@/components/customer-avatar';
import { MembershipBillingDialog } from '@/components/membership-billing-dialog';
import { useIdempotencyKey } from '@/hooks/use-idempotency-key';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { portalConfig } from '@/lib/config';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

export default function CustomerDetailPage() {
  const params = useParams<{ tenantId: string; customerId: string }>();
  const customerId = params.customerId;
  const { apiClient, getAccessToken } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const { can } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const linkIdem = useIdempotencyKey();

  const [photoRev, setPhotoRev] = React.useState(0);
  const [photoError, setPhotoError] = React.useState<string | null>(null);
  const [profileSaved, setProfileSaved] = React.useState(false);
  const [gymSaved, setGymSaved] = React.useState(false);
  const [linkDialogOpen, setLinkDialogOpen] = React.useState(false);
  const [linkEmail, setLinkEmail] = React.useState('');
  const [linkNotice, setLinkNotice] = React.useState<string | null>(null);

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
  const [historyTargetId, setHistoryTargetId] = React.useState<string | null>(
    null
  );

  const branchesQuery = useQuery({
    queryKey: keys.branches({ status: 'active' }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/branches', {
          params: { path: { tenantId }, query: { status: 'active', limit: 50 } },
        })
      ),
  });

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
  const branches = branchesQuery.data?.data ?? [];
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

  const [fullName, setFullName] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [branchId, setBranchId] = React.useState('');

  React.useEffect(() => {
    if (customer) {
      setFullName(customer.fullName);
      setPhone(customer.phone ?? '');
      setEmail(customer.email ?? '');
      setBranchId(customer.branchId);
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
          },
        })
      ),
    onSuccess: async () => {
      setProfileSaved(true);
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
      setGymSaved(true);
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
    onSuccess: async (res) => {
      linkIdem.resetKey();
      setLinkDialogOpen(false);
      setLinkNotice(
        `Portal link invitation issued for ${res.invitation.recipientEmail} (expires ${formatDateTime(res.invitation.expiresAt)}).`
      );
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
      await queryClient.invalidateQueries({
        queryKey: keys.customer(customerId),
      });
    },
  });

  const cancelMembershipMutation = useMutation({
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

  if (customerQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <div className="grid gap-4 md:grid-cols-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (customerQuery.isError || !customer) {
    const err = customerQuery.error;
    return (
      <div className="space-y-4">
        <Button asChild variant="ghost" size="sm">
          <Link href={`/t/${tenantId}/customers`}>
            <ArrowLeft className="h-4 w-4" />
            Back to customers
          </Link>
        </Button>
        <ErrorAlert
          title="Unable to load customer"
          message={err instanceof Error ? err.message : 'Customer not found'}
          code={err instanceof ApiClientError ? err.code : undefined}
          requestId={err instanceof ApiClientError ? err.requestId : null}
        />
      </div>
    );
  }

  const memberships = membershipsQuery.data?.data ?? [];
  const invoices = invoicesQuery.data?.data ?? [];
  const balance = balanceQuery.data?.balance ?? null;
  const currency = branch?.currency ?? balance?.currency ?? 'USD';
  const base = `/t/${tenantId}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="relative">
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
                title="Upload private profile photo"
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
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild variant="ghost" size="sm" className="-ml-2 h-7 px-2">
                <Link href={`${base}/customers`}>
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Directory
                </Link>
              </Button>
              <Badge
                tone={customer.status === 'active' ? 'success' : 'neutral'}
              >
                {customer.status}
              </Badge>
              {customer.linkedUid ? (
                <Badge tone="brand">
                  <Link2 className="h-3 w-3" />
                  Portal Linked
                </Badge>
              ) : (
                <Badge tone="neutral">Portal Unlinked</Badge>
              )}
            </div>
            <h1 className="mt-1 text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
              {customer.fullName}
            </h1>
            <p className="text-xs text-[var(--ink-muted)]">
              {branch?.name ?? customer.branchId} · Joined{' '}
              {formatCalendarDate(customer.dateJoined ?? customer.createdAt)} ·{' '}
              <span className="font-mono">{customer.customerId}</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {can('gym:memberships:write') && customer.status === 'active' ? (
            <Button size="sm" onClick={() => setEnrollOpen(true)}>
              <Plus className="h-4 w-4" />
              Enroll & Bill
            </Button>
          ) : null}
          {can('tenant:customers:write') && customer.status === 'active' ? (
            customer.linkedUid ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={unlinkMutation.isPending}
                onClick={() => unlinkMutation.mutate()}
              >
                <Unlink className="h-3.5 w-3.5" />
                Unlink portal
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  linkInviteMutation.reset();
                  setLinkDialogOpen(true);
                }}
              >
                <Link2 className="h-3.5 w-3.5" />
                Invite to portal
              </Button>
            )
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
                variant="secondary"
                size="sm"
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

      {photoError ? <ErrorAlert title="Photo upload failed" message={photoError} /> : null}
      {linkNotice ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {linkNotice}
        </div>
      ) : null}

      <section className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Receivable Due"
          value={
            balanceQuery.isLoading ? (
              <Skeleton className="h-7 w-24" />
            ) : balance ? (
              formatMinorCurrency(balance.receivableMinor, balance.currency)
            ) : (
              '—'
            )
          }
          hint="Unpaid invoice balance"
          tone={(balance?.receivableMinor ?? 0) > 0 ? 'warning' : 'default'}
        />
        <StatCard
          label="Available Credit"
          value={
            balanceQuery.isLoading ? (
              <Skeleton className="h-7 w-24" />
            ) : balance ? (
              formatMinorCurrency(balance.creditBalanceMinor, balance.currency)
            ) : (
              '—'
            )
          }
          hint="Unallocated payments & credit notes"
          tone={(balance?.creditBalanceMinor ?? 0) > 0 ? 'brand' : 'default'}
        />
        <StatCard
          label="Active Memberships"
          value={
            membershipsQuery.isLoading ? (
              <Skeleton className="h-7 w-12" />
            ) : (
              memberships.filter((m) => m.effectiveStatus === 'active').length
            )
          }
          hint={`${memberships.length} total membership records`}
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Customer Profile</CardTitle>
            <CardDescription>
              Core contact details and branch assignment
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setProfileSaved(false);
                updateCustomerMutation.mutate();
              }}
              className="space-y-3"
            >
              {updateCustomerMutation.isError ? (
                <ErrorAlert
                  message={updateCustomerMutation.error.message}
                  code={
                    updateCustomerMutation.error instanceof ApiClientError
                      ? updateCustomerMutation.error.code
                      : undefined
                  }
                />
              ) : null}
              {profileSaved ? (
                <p className="text-xs font-medium text-emerald-700">
                  Profile updated.
                </p>
              ) : null}
              <div className="space-y-1.5">
                <Label htmlFor="edit-full-name">Full Name</Label>
                <Input
                  id="edit-full-name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  disabled={
                    !can('tenant:customers:write') ||
                    customer.status !== 'active'
                  }
                  required
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-phone">Phone (E.164)</Label>
                  <Input
                    id="edit-phone"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    disabled={
                      !can('tenant:customers:write') ||
                      customer.status !== 'active'
                    }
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
                    disabled={
                      !can('tenant:customers:write') ||
                      customer.status !== 'active'
                    }
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-branch">Branch</Label>
                <Select
                  id="edit-branch"
                  value={branchId}
                  onChange={(e) => setBranchId(e.target.value)}
                  disabled={
                    !can('tenant:customers:write') ||
                    customer.status !== 'active'
                  }
                >
                  {branches.map((b) => (
                    <option key={b.branchId} value={b.branchId}>
                      {b.name} ({b.currency})
                    </option>
                  ))}
                </Select>
              </div>
              {can('tenant:customers:write') && customer.status === 'active' ? (
                <div className="pt-1">
                  <Button
                    type="submit"
                    size="sm"
                    disabled={updateCustomerMutation.isPending}
                  >
                    {updateCustomerMutation.isPending
                      ? 'Saving…'
                      : 'Save profile'}
                  </Button>
                </div>
              ) : null}
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Dumbbell className="h-4 w-4 text-[var(--brand-primary)]" />
              Gym Member Profile
            </CardTitle>
            <CardDescription>
              Emergency contact, member code, and fitness notes
            </CardDescription>
          </CardHeader>
          <CardContent>
            {gymProfileQuery.isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-20 w-full" />
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setGymSaved(false);
                  updateGymProfileMutation.mutate();
                }}
                className="space-y-3"
              >
                {updateGymProfileMutation.isError ? (
                  <ErrorAlert
                    message={updateGymProfileMutation.error.message}
                    code={
                      updateGymProfileMutation.error instanceof ApiClientError
                        ? updateGymProfileMutation.error.code
                        : undefined
                    }
                  />
                ) : null}
                {gymSaved ? (
                  <p className="text-xs font-medium text-emerald-700">
                    Gym profile saved.
                  </p>
                ) : null}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="gym-member-code">Member Code</Label>
                    <Input
                      id="gym-member-code"
                      value={memberCode}
                      onChange={(e) => setMemberCode(e.target.value)}
                      placeholder="GYM-001"
                      disabled={!can('gym:customers:write')}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="gym-goal">Fitness Goal</Label>
                    <Input
                      id="gym-goal"
                      value={fitnessGoal}
                      onChange={(e) => setFitnessGoal(e.target.value)}
                      placeholder="Strength & conditioning"
                      disabled={!can('gym:customers:write')}
                    />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="gym-ec-name">Emergency Contact Name</Label>
                    <Input
                      id="gym-ec-name"
                      value={emergencyContactName}
                      onChange={(e) => setEmergencyContactName(e.target.value)}
                      disabled={!can('gym:customers:write')}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="gym-ec-phone">
                      Emergency Contact Phone
                    </Label>
                    <Input
                      id="gym-ec-phone"
                      value={emergencyContactPhone}
                      onChange={(e) => setEmergencyContactPhone(e.target.value)}
                      placeholder="+971505550199"
                      disabled={!can('gym:customers:write')}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="gym-health-notes">Health Notes</Label>
                  <Textarea
                    id="gym-health-notes"
                    value={healthNotes}
                    onChange={(e) => setHealthNotes(e.target.value)}
                    placeholder="Optional injuries, allergies, or training notes"
                    disabled={!can('gym:customers:write')}
                  />
                </div>
                {can('gym:customers:write') ? (
                  <div className="pt-1">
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
                ) : null}
              </form>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>Memberships</CardTitle>
            <CardDescription>
              Active, scheduled, expired, and canceled gym memberships
            </CardDescription>
          </div>
          {can('gym:memberships:write') && customer.status === 'active' ? (
            <Button size="sm" onClick={() => setEnrollOpen(true)}>
              <Plus className="h-4 w-4" />
              Enroll & Bill
            </Button>
          ) : null}
        </CardHeader>
        <CardContent className="p-0">
          {membershipsQuery.isLoading ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : memberships.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Activity className="h-5 w-5" />}
                title="No memberships yet"
                description="Enroll this customer in a gym plan to start tracking cycles and billing."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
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
                          {m.planSnapshot.durationMonths} mo · Renewals:{' '}
                          {m.renewalCount}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[var(--ink-secondary)]">
                        {formatCalendarDate(m.startDate)} →{' '}
                        {formatCalendarDate(m.endDate)}
                      </td>
                      <td className="px-4 py-3.5 text-xs font-medium tabular-nums">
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
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setHistoryTargetId(m.membershipId)}
                          >
                            <History className="h-3.5 w-3.5" />
                            History
                          </Button>
                          {can('gym:memberships:write') &&
                          m.effectiveStatus !== 'canceled' ? (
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
                                  cancelMembershipMutation.reset();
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
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>Invoices</CardTitle>
            <CardDescription>
              Customer billing history and outstanding balances ({currency})
            </CardDescription>
          </div>
          <Button asChild variant="secondary" size="sm">
            <Link href={`${base}/billing/invoices?customerId=${customerId}`}>
              Open Billing
            </Link>
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          {invoicesQuery.isLoading ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-12 w-full" />
            </div>
          ) : invoices.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<FileText className="h-5 w-5" />}
                title="No invoices for this customer"
                description="Invoices generated from enrollment or manual billing will appear here."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Invoice #</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Total</th>
                    <th className="px-4 py-3">Balance Due</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {invoices.map((inv) => (
                    <tr key={inv.invoiceId}>
                      <td className="px-5 py-3.5 font-mono text-xs font-medium">
                        {inv.invoiceNumber}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[var(--ink-muted)]">
                        {formatCalendarDate(inv.effectiveDate)}
                      </td>
                      <td className="px-4 py-3.5 text-xs font-medium tabular-nums">
                        {formatMinorCurrency(inv.totalMinor, inv.currency)}
                      </td>
                      <td className="px-4 py-3.5 text-xs font-medium tabular-nums">
                        {formatMinorCurrency(inv.balanceDueMinor, inv.currency)}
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
                          <Link href={`${base}/billing/invoices/${inv.invoiceId}`}>
                            View / Pay
                          </Link>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <MembershipBillingDialog
        open={enrollOpen}
        onOpenChange={setEnrollOpen}
        mode="enroll"
        preselectedCustomerId={customerId}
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
          description="Marks this membership as canceled. Existing invoices remain immutable in the ledger."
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
              <Label htmlFor="cancel-reason">Cancellation Reason</Label>
              <Input
                id="cancel-reason"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Member relocated"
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
          description="Immutable timeline of enrollment, renewals, and status transitions."
          className="max-w-lg max-h-[85vh] overflow-y-auto"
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
              No history events recorded.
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

      <Dialog open={linkDialogOpen} onOpenChange={setLinkDialogOpen}>
        <DialogContent
          title="Invite Customer to Self-Service Portal"
          description="Sends a secure portal link invitation without exposing raw invitation tokens in the UI."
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
              <Label htmlFor="link-email">Recipient Email</Label>
              <Input
                id="link-email"
                type="email"
                value={linkEmail}
                onChange={(e) => setLinkEmail(e.target.value)}
                placeholder="member@example.com"
                required
              />
            </div>
            <div className="flex justify-end gap-2">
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
    </div>
  );
}
