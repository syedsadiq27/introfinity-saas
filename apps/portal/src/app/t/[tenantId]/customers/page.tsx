'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  Plus,
  RotateCcw,
  Search,
  Users,
  X,
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  ApiClientError,
  createIdempotencyKey,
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
  DialogTrigger,
  EmptyState,
  ErrorAlert,
  Input,
  Label,
  PhoneInput,
  Select,
  Skeleton,
  extractApiFieldErrors,
  formatCalendarDate,
  formatMinorCurrency,
  resolvePhoneToE164,
} from '@saas/ui';
import { CustomerAvatar } from '@/components/customer-avatar';
import { MembershipBillingDialog } from '@/components/membership-billing-dialog';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

const createCustomerFormSchema = z.object({
  branchId: z.string().min(1, 'Select a branch'),
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  email: z
    .string()
    .trim()
    .email('Enter a valid email')
    .optional()
    .or(z.literal('')),
});

type CreateCustomerFormValues = z.infer<typeof createCustomerFormSchema>;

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
    if (daysRemaining <= 7) {
      return `Expiring · ${daysRemaining}d`;
    }
    return `Active · ${daysRemaining}d`;
  }
  if (effectiveStatus === 'scheduled') {
    return 'Scheduled';
  }
  if (effectiveStatus === 'expired') {
    return 'Expired';
  }
  if (effectiveStatus === 'archived') {
    return 'Archived';
  }
  return 'Canceled';
}

export default function CustomerDirectoryPage() {
  const { apiClient } = useAuth();
  const router = useRouter();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can, authorizedBranches, enabledProducts, getDefaultCallingCode } =
    useTenantPermissions();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const canWriteCustomers = can('tenant:customers:write');
  const canReadInvoices = can('tenant:invoices:read');
  const hasGymProduct = enabledProducts.includes('gym');
  const canReadMemberships = hasGymProduct && can('gym:memberships:read');
  const canEnrollMemberships = hasGymProduct && can('gym:memberships:write');

  const initialStatus =
    searchParams.get('status') === 'archived' ? 'archived' : 'active';
  const initialQuery = searchParams.get('q') ?? '';

  const [statusFilter, setStatusFilter] = React.useState<'active' | 'archived'>(
    initialStatus
  );
  const [searchInput, setSearchInput] = React.useState(initialQuery);
  const [appliedSearch, setAppliedSearch] = React.useState(initialQuery.trim());
  const [cursorStack, setCursorStack] = React.useState<string[]>([]);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [phoneInput, setPhoneInput] = React.useState('');
  const [phoneCallingCode, setPhoneCallingCode] = React.useState('');
  const [phoneError, setPhoneError] = React.useState<string | null>(null);
  const [submitMode, setSubmitMode] = React.useState<
    'create' | 'create_enroll'
  >('create');
  const [enrollTarget, setEnrollTarget] = React.useState<{
    customerId: string;
    fullName: string;
  } | null>(null);
  const [archiveTarget, setArchiveTarget] = React.useState<{
    customerId: string;
    fullName: string;
  } | null>(null);

  React.useEffect(() => {
    if (searchParams.get('new') === '1' && canWriteCustomers) {
      setCreateOpen(true);
    }
  }, [searchParams, canWriteCustomers]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedSearch(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  React.useEffect(() => {
    const params = new URLSearchParams();
    if (statusFilter !== 'active') {
      params.set('status', statusFilter);
    }
    if (appliedSearch) {
      params.set('q', appliedSearch);
    }
    const qs = params.toString();
    router.replace(
      qs ? `/t/${tenantId}/customers?${qs}` : `/t/${tenantId}/customers`,
      { scroll: false }
    );
  }, [statusFilter, appliedSearch, router, tenantId]);

  const [idempotencyKey, setIdempotencyKey] = React.useState(() =>
    createIdempotencyKey()
  );

  const currentCursor =
    cursorStack.length > 0 ? cursorStack[cursorStack.length - 1] : undefined;

  React.useEffect(() => {
    setCursorStack([]);
  }, [selectedBranchId, statusFilter, appliedSearch]);

  const branches = authorizedBranches;
  const branchNameById = React.useMemo(
    () => new Map(branches.map((b) => [b.branchId, b.name])),
    [branches]
  );

  const summaryQuery = useQuery({
    queryKey: keys.customersSummary({
      branchId: selectedBranchId ?? undefined,
    }),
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

  const customersQuery = useQuery({
    queryKey: keys.customers({
      branchId: selectedBranchId ?? undefined,
      status: statusFilter,
      q: appliedSearch || undefined,
      includeBalances: canReadInvoices,
      cursor: currentCursor,
      limit: 15,
    }),
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/customers', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              status: statusFilter,
              q: appliedSearch || undefined,
              ...(canReadInvoices ? { includeBalances: 'true' as const } : {}),
              cursor: currentCursor,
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
    enabled: canReadMemberships && customers.length > 0,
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

  const form = useForm<CreateCustomerFormValues>({
    resolver: zodResolver(createCustomerFormSchema),
    defaultValues: {
      branchId: selectedBranchId ?? branches[0]?.branchId ?? '',
      fullName: '',
      email: '',
    },
  });

  const watchedBranchId = form.watch('branchId');

  React.useEffect(() => {
    const defaultBranch = selectedBranchId ?? branches[0]?.branchId ?? '';
    if (defaultBranch && !form.getValues('branchId')) {
      form.setValue('branchId', defaultBranch);
    }
  }, [selectedBranchId, branches, form]);

  React.useEffect(() => {
    if (!createOpen) return;
    const defaultCode = getDefaultCallingCode(
      watchedBranchId || selectedBranchId || branches[0]?.branchId
    );
    setPhoneCallingCode(defaultCode);
  }, [
    createOpen,
    watchedBranchId,
    selectedBranchId,
    branches,
    getDefaultCallingCode,
  ]);

  const createMutation = useMutation({
    mutationFn: async (input: {
      values: CreateCustomerFormValues;
      e164Phone: string;
      openEnrollAfter: boolean;
    }) => {
      const res = unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/customers', {
          params: {
            path: { tenantId },
            header: { 'Idempotency-Key': idempotencyKey },
          },
          body: {
            branchId: input.values.branchId,
            fullName: input.values.fullName,
            phone: input.e164Phone,
            email: input.values.email?.trim()
              ? input.values.email.trim()
              : null,
          },
        })
      );
      return { res, openEnrollAfter: input.openEnrollAfter };
    },
    onSuccess: async ({ res, openEnrollAfter }) => {
      await queryClient.invalidateQueries({ queryKey: keys.all });
      form.reset({
        branchId: selectedBranchId ?? branches[0]?.branchId ?? '',
        fullName: '',
        email: '',
      });
      setPhoneInput('');
      setPhoneError(null);
      setIdempotencyKey(createIdempotencyKey());
      setCreateOpen(false);
      if (openEnrollAfter && canEnrollMemberships && res.customer) {
        setEnrollTarget({
          customerId: res.customer.customerId,
          fullName: res.customer.fullName,
        });
      }
    },
    onError: (err) => {
      const parsed = extractApiFieldErrors(err);
      if (parsed.fieldErrors.phone) {
        setPhoneError(parsed.fieldErrors.phone);
      }
      if (parsed.fieldErrors.fullName) {
        form.setError('fullName', { message: parsed.fieldErrors.fullName });
      }
      if (parsed.fieldErrors.email) {
        form.setError('email', { message: parsed.fieldErrors.email });
      }
      if (parsed.fieldErrors.branchId) {
        form.setError('branchId', { message: parsed.fieldErrors.branchId });
      }
    },
  });

  const handleCreateSubmit = form.handleSubmit((values) => {
    const resolved = resolvePhoneToE164(phoneInput, phoneCallingCode);
    if (!resolved.ok) {
      setPhoneError(resolved.error);
      return;
    }
    setPhoneError(null);
    createMutation.mutate({
      values,
      e164Phone: resolved.e164,
      openEnrollAfter: submitMode === 'create_enroll',
    });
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

  const nextCursor = customersQuery.data?.page.nextCursor ?? null;
  const summary = summaryQuery.data?.summary;
  const hasFilters = statusFilter !== 'active' || Boolean(appliedSearch);

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Customer Directory
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            Search members by name, phone, or email with live membership status
            and receivable balances.
          </p>
        </div>

        {canWriteCustomers ? (
          <Dialog
            open={createOpen}
            onOpenChange={(next) => {
              setCreateOpen(next);
              if (next) {
                createMutation.reset();
                setPhoneError(null);
                setIdempotencyKey(createIdempotencyKey());
                const defaultBranch =
                  selectedBranchId ?? branches[0]?.branchId ?? '';
                if (defaultBranch) {
                  form.setValue('branchId', defaultBranch);
                }
                const defaultCode = getDefaultCallingCode(defaultBranch);
                setPhoneCallingCode(defaultCode);
              }
            }}
          >
            <DialogTrigger asChild>
              <Button size="sm" disabled={branches.length === 0}>
                <Plus className="h-4 w-4" />
                Add customer
              </Button>
            </DialogTrigger>
            <DialogContent
              title="Add new customer"
              description="Register a member profile in your selected branch."
            >
              <form onSubmit={handleCreateSubmit} className="space-y-4">
                {createMutation.isError ? (
                  <ErrorAlert
                    message={createMutation.error.message}
                    code={
                      createMutation.error instanceof ApiClientError
                        ? createMutation.error.code
                        : undefined
                    }
                    requestId={
                      createMutation.error instanceof ApiClientError
                        ? createMutation.error.requestId
                        : null
                    }
                  />
                ) : null}

                <div className="space-y-1.5">
                  <Label htmlFor="create-branch">Branch</Label>
                  <Select
                    id="create-branch"
                    {...form.register('branchId')}
                    onChange={(e) => {
                      form.setValue('branchId', e.target.value);
                      const nextCode = getDefaultCallingCode(e.target.value);
                      if (nextCode) {
                        setPhoneCallingCode(nextCode);
                      }
                    }}
                  >
                    <option value="">Select branch…</option>
                    {branches.map((branch) => (
                      <option key={branch.branchId} value={branch.branchId}>
                        {branch.name} ({branch.currency})
                      </option>
                    ))}
                  </Select>
                  {form.formState.errors.branchId ? (
                    <p className="text-xs text-rose-600">
                      {form.formState.errors.branchId.message}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="create-full-name">Full name</Label>
                  <Input
                    id="create-full-name"
                    placeholder="e.g. Rohan Mehta"
                    {...form.register('fullName')}
                  />
                  {form.formState.errors.fullName ? (
                    <p className="text-xs text-rose-600">
                      {form.formState.errors.fullName.message}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="create-phone">Phone number</Label>
                  <PhoneInput
                    id="create-phone"
                    value={phoneInput}
                    callingCode={phoneCallingCode}
                    onValueChange={(val) => {
                      setPhoneInput(val);
                      if (phoneError) {
                        setPhoneError(null);
                      }
                    }}
                    onCallingCodeChange={(code) => {
                      setPhoneCallingCode(code);
                      if (phoneError) {
                        setPhoneError(null);
                      }
                    }}
                    error={phoneError}
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="create-email">Email (optional)</Label>
                  <Input
                    id="create-email"
                    type="email"
                    placeholder="member@example.com"
                    {...form.register('email')}
                  />
                  {form.formState.errors.email ? (
                    <p className="text-xs text-rose-600">
                      {form.formState.errors.email.message}
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border-hairline)] pt-3">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setCreateOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant={canEnrollMemberships ? 'secondary' : 'primary'}
                    size="sm"
                    disabled={createMutation.isPending}
                    onClick={() => setSubmitMode('create')}
                  >
                    {createMutation.isPending && submitMode === 'create'
                      ? 'Saving…'
                      : 'Create customer'}
                  </Button>
                  {canEnrollMemberships ? (
                    <Button
                      type="submit"
                      size="sm"
                      disabled={createMutation.isPending}
                      onClick={() => setSubmitMode('create_enroll')}
                    >
                      <Dumbbell className="h-3.5 w-3.5" />
                      {createMutation.isPending &&
                      submitMode === 'create_enroll'
                        ? 'Saving…'
                        : 'Save & Enroll'}
                    </Button>
                  ) : null}
                </div>
              </form>
            </DialogContent>
          </Dialog>
        ) : null}
      </div>

      <Card className="min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5">
              {(
                [
                  {
                    id: 'active',
                    label: 'Active',
                    count: summary?.activeCount,
                  },
                  {
                    id: 'archived',
                    label: 'Archived',
                    count: summary?.archivedCount,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`cursor-pointer rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    statusFilter === tab.id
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

            {hasFilters ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setStatusFilter('active');
                  setSearchInput('');
                  setAppliedSearch('');
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Clear filters
              </Button>
            ) : null}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedSearch(searchInput.trim());
            }}
            className="flex w-full items-center gap-2 sm:w-auto"
          >
            <div className="relative flex-1 sm:w-72">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--ink-muted)]" />
              <Input
                aria-label="Search customers"
                placeholder="Search name, phone, or email…"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="h-8 pl-8 pr-7 text-xs"
              />
              {searchInput ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearchInput('');
                    setAppliedSearch('');
                  }}
                  className="absolute right-2 top-2 cursor-pointer text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
            <Button type="submit" variant="secondary" size="sm">
              Search
            </Button>
          </form>
        </div>

        {customersQuery.isError ? (
          <div className="p-5">
            <ErrorAlert
              title="Failed to load customers"
              message={customersQuery.error.message}
              code={
                customersQuery.error instanceof ApiClientError
                  ? customersQuery.error.code
                  : undefined
              }
              requestId={
                customersQuery.error instanceof ApiClientError
                  ? customersQuery.error.requestId
                  : null
              }
            />
          </div>
        ) : customersQuery.isLoading ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : customers.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title={`No ${statusFilter} customers found`}
              description={
                appliedSearch
                  ? `No ${statusFilter} customers matched "${appliedSearch}" in the current branch scope.`
                  : 'Create a customer record to start managing gym profiles, memberships, and invoices.'
              }
            />
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full table-fixed border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="w-[26%] px-4 py-3">Member</th>
                    <th className="w-[20%] px-3 py-3">Contact</th>
                    {canReadMemberships ? (
                      <th className="w-[20%] px-3 py-3">Membership</th>
                    ) : null}
                    {canReadInvoices ? (
                      <th className="w-[12%] px-3 py-3 text-right">Due</th>
                    ) : null}
                    <th className="w-[12%] px-3 py-3">Branch</th>
                    <th className="w-[16%] px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {customers.map((customer) => {
                    const membership = membershipByCustomerId.get(
                      customer.customerId
                    );
                    const dueMinor = customer.openReceivableMinor ?? 0;
                    const dueCurrency =
                      customer.openReceivableCurrency ?? 'USD';
                    return (
                      <tr
                        key={customer.customerId}
                        className="transition-colors hover:bg-[var(--surface-canvas)]/60"
                      >
                        <td className="px-4 py-3.5">
                          <Link
                            href={`/t/${tenantId}/customers/${customer.customerId}`}
                            className="group flex min-w-0 items-center gap-2.5 focus-visible:outline-none"
                          >
                            <CustomerAvatar
                              tenantId={tenantId}
                              customerId={customer.customerId}
                              fullName={customer.fullName}
                              hasPhoto={Boolean(customer.photoAssetPath)}
                              size="sm"
                            />
                            <div className="min-w-0 flex-1">
                              <p
                                className="truncate font-medium text-[var(--ink-primary)] group-hover:text-[var(--brand-primary)] group-hover:underline"
                                title={customer.fullName}
                              >
                                {customer.fullName}
                              </p>
                              <p className="truncate text-xs text-[var(--ink-muted)]">
                                Joined{' '}
                                {formatCalendarDate(
                                  customer.dateJoined || customer.createdAt
                                )}
                              </p>
                            </div>
                          </Link>
                        </td>
                        <td className="px-3 py-3.5 text-xs text-[var(--ink-secondary)]">
                          <p className="truncate font-mono text-[12px]">
                            {customer.phone || '—'}
                          </p>
                          {customer.email ? (
                            <p
                              className="truncate text-[var(--ink-muted)]"
                              title={customer.email}
                            >
                              {customer.email}
                            </p>
                          ) : null}
                        </td>
                        {canReadMemberships ? (
                          <td className="px-3 py-3.5">
                            {membershipsBatchQuery.isLoading ? (
                              <Skeleton className="h-5 w-24" />
                            ) : membership ? (
                              <div className="min-w-0 space-y-1">
                                <Badge
                                  className="whitespace-nowrap"
                                  tone={membershipTone(
                                    membership.effectiveStatus,
                                    membership.daysRemaining
                                  )}
                                >
                                  {membershipLabel(
                                    membership.effectiveStatus,
                                    membership.daysRemaining
                                  )}
                                </Badge>
                                <p className="truncate text-xs text-[var(--ink-muted)]">
                                  <span className="font-medium text-[var(--ink-secondary)]">
                                    {membership.planSnapshot.name}
                                  </span>{' '}
                                  · {formatCalendarDate(membership.endDate)}
                                </p>
                              </div>
                            ) : (
                              <Badge
                                tone="neutral"
                                className="whitespace-nowrap"
                              >
                                No plan
                              </Badge>
                            )}
                          </td>
                        ) : null}
                        {canReadInvoices ? (
                          <td className="whitespace-nowrap px-3 py-3.5 text-right text-xs tabular-nums">
                            {dueMinor > 0 ? (
                              <span className="font-semibold text-amber-700">
                                {formatMinorCurrency(dueMinor, dueCurrency)}
                              </span>
                            ) : (
                              <span className="text-[var(--ink-muted)]">—</span>
                            )}
                          </td>
                        ) : null}
                        <td className="px-3 py-3.5">
                          <Badge
                            tone="neutral"
                            className="max-w-full truncate whitespace-nowrap"
                            title={
                              branchNameById.get(customer.branchId) ??
                              customer.branchId
                            }
                          >
                            {branchNameById.get(customer.branchId) ??
                              customer.branchId}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            {canEnrollMemberships &&
                            customer.status === 'active' ? (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                  setEnrollTarget({
                                    customerId: customer.customerId,
                                    fullName: customer.fullName,
                                  })
                                }
                              >
                                Enroll
                              </Button>
                            ) : null}
                            <Button asChild variant="ghost" size="sm">
                              <Link
                                href={`/t/${tenantId}/customers/${customer.customerId}`}
                              >
                                Open
                              </Link>
                            </Button>
                            {canWriteCustomers ? (
                              customer.status === 'active' ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                                  title="Archive customer"
                                  aria-label={`Archive ${customer.fullName}`}
                                  disabled={transitionMutation.isPending}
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
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  disabled={transitionMutation.isPending}
                                  onClick={() =>
                                    transitionMutation.mutate({
                                      customerId: customer.customerId,
                                      action: 'restore',
                                    })
                                  }
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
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

            <div className="divide-y divide-[var(--border-hairline)] md:hidden">
              {customers.map((customer) => {
                const membership = membershipByCustomerId.get(
                  customer.customerId
                );
                const dueMinor = customer.openReceivableMinor ?? 0;
                const dueCurrency = customer.openReceivableCurrency ?? 'USD';
                return (
                  <div key={customer.customerId} className="space-y-3 p-4">
                    <div className="flex min-w-0 items-center justify-between gap-3">
                      <Link
                        href={`/t/${tenantId}/customers/${customer.customerId}`}
                        className="flex min-w-0 flex-1 items-center gap-3"
                      >
                        <CustomerAvatar
                          tenantId={tenantId}
                          customerId={customer.customerId}
                          fullName={customer.fullName}
                          hasPhoto={Boolean(customer.photoAssetPath)}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-[var(--ink-primary)]">
                            {customer.fullName}
                          </p>
                          <p className="truncate font-mono text-xs text-[var(--ink-muted)]">
                            {customer.phone || '—'}
                          </p>
                        </div>
                      </Link>
                      <Badge
                        tone="neutral"
                        className="max-w-[110px] shrink-0 truncate whitespace-nowrap"
                      >
                        {branchNameById.get(customer.branchId) ??
                          customer.branchId}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        {canReadMemberships && membership ? (
                          <Badge
                            tone={membershipTone(
                              membership.effectiveStatus,
                              membership.daysRemaining
                            )}
                          >
                            {membershipLabel(
                              membership.effectiveStatus,
                              membership.daysRemaining
                            )}
                          </Badge>
                        ) : null}
                        {canReadInvoices && dueMinor > 0 ? (
                          <Badge tone="warning">
                            Due {formatMinorCurrency(dueMinor, dueCurrency)}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {canEnrollMemberships &&
                        customer.status === 'active' ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              setEnrollTarget({
                                customerId: customer.customerId,
                                fullName: customer.fullName,
                              })
                            }
                          >
                            Enroll
                          </Button>
                        ) : null}
                        <Button asChild variant="ghost" size="sm">
                          <Link
                            href={`/t/${tenantId}/customers/${customer.customerId}`}
                          >
                            Open
                          </Link>
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-4 py-3 text-xs text-[var(--ink-muted)]">
              <span>
                Page {cursorStack.length + 1} · Showing {customers.length}{' '}
                member{customers.length === 1 ? '' : 's'}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={cursorStack.length === 0}
                  onClick={() =>
                    setCursorStack((prev) => prev.slice(0, prev.length - 1))
                  }
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Previous
                </Button>
                <Button
                  type="button"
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

      {enrollTarget ? (
        <MembershipBillingDialog
          open={Boolean(enrollTarget)}
          onOpenChange={(open) => {
            if (!open) {
              setEnrollTarget(null);
            }
          }}
          mode="enroll"
          preselectedCustomerId={enrollTarget.customerId}
          preselectedCustomerName={enrollTarget.fullName}
          onCompleted={() => {
            setEnrollTarget(null);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setArchiveTarget(null);
          }
        }}
        title={`Archive ${archiveTarget?.fullName ?? 'customer'}?`}
        description="Archiving hides this member from active lists and suppresses automated reminders. Billing history is preserved and you can restore the profile later."
        confirmLabel="Archive customer"
        loading={transitionMutation.isPending}
        error={
          transitionMutation.isError ? transitionMutation.error.message : null
        }
        onConfirm={() => {
          if (archiveTarget) {
            transitionMutation.mutate({
              customerId: archiveTarget.customerId,
              action: 'archive',
            });
          }
        }}
      />
    </div>
  );
}
