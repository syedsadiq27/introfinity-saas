'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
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
  Link2,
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
  Dialog,
  DialogContent,
  DialogTrigger,
  EmptyState,
  ErrorAlert,
  Input,
  Label,
  Select,
  Skeleton,
  formatCalendarDate,
} from '@saas/ui';
import { CustomerAvatar } from '@/components/customer-avatar';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

const createCustomerFormSchema = z.object({
  branchId: z.string().min(1, 'Select a branch'),
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  phone: z.string().trim().min(7, 'Phone number (E.164) is required'),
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
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can, authorizedBranches, enabledProducts } = useTenantPermissions();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const canWriteCustomers = can('tenant:customers:write');
  const canReadMemberships =
    enabledProducts.includes('gym') && can('gym:memberships:read');

  const [statusFilter, setStatusFilter] = React.useState<'active' | 'archived'>(
    'active'
  );
  const [searchInput, setSearchInput] = React.useState('');
  const [appliedSearch, setAppliedSearch] = React.useState('');
  const [cursorStack, setCursorStack] = React.useState<string[]>([]);
  const [createOpen, setCreateOpen] = React.useState(false);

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
      phone: '',
      email: '',
    },
  });

  React.useEffect(() => {
    const defaultBranch = selectedBranchId ?? branches[0]?.branchId ?? '';
    if (defaultBranch && !form.getValues('branchId')) {
      form.setValue('branchId', defaultBranch);
    }
  }, [selectedBranchId, branches, form]);

  const createMutation = useMutation({
    mutationFn: async (values: CreateCustomerFormValues) =>
      unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/customers', {
          params: {
            path: { tenantId },
            header: { 'Idempotency-Key': idempotencyKey },
          },
          body: {
            branchId: values.branchId,
            fullName: values.fullName,
            phone: values.phone.trim(),
            email: values.email?.trim() ? values.email.trim() : null,
          },
        })
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.all });
      form.reset({
        branchId: selectedBranchId ?? branches[0]?.branchId ?? '',
        fullName: '',
        phone: '',
        email: '',
      });
      setIdempotencyKey(createIdempotencyKey());
      setCreateOpen(false);
    },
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
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  const nextCursor = customersQuery.data?.page.nextCursor ?? null;
  const summary = summaryQuery.data?.summary;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Customer Directory
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            Search members by name, phone, or email with live membership status
            and expiry dates.
          </p>
        </div>

        {canWriteCustomers ? (
          <Dialog
            open={createOpen}
            onOpenChange={(next) => {
              setCreateOpen(next);
              if (next) {
                createMutation.reset();
                setIdempotencyKey(createIdempotencyKey());
              }
            }}
          >
            <DialogTrigger asChild>
              <Button size="sm">
                <Plus className="h-4 w-4" />
                Add customer
              </Button>
            </DialogTrigger>
            <DialogContent
              title="Add new customer"
              description="Creates a branch-scoped customer record using an idempotent request."
            >
              <form
                onSubmit={form.handleSubmit((values) =>
                  createMutation.mutate(values)
                )}
                className="space-y-4"
              >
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
                  <Select id="create-branch" {...form.register('branchId')}>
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
                    placeholder="Amina Al-Farsi"
                    {...form.register('fullName')}
                  />
                  {form.formState.errors.fullName ? (
                    <p className="text-xs text-rose-600">
                      {form.formState.errors.fullName.message}
                    </p>
                  ) : null}
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="create-phone">Phone (E.164)</Label>
                    <Input
                      id="create-phone"
                      placeholder="+971 50 555 0101"
                      {...form.register('phone')}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="create-email">Email</Label>
                    <Input
                      id="create-email"
                      type="email"
                      placeholder="amina@example.com"
                      {...form.register('email')}
                    />
                    {form.formState.errors.email ? (
                      <p className="text-xs text-rose-600">
                        {form.formState.errors.email.message}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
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
                    size="sm"
                    disabled={createMutation.isPending}
                  >
                    {createMutation.isPending ? 'Creating…' : 'Create customer'}
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
        ) : null}
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5">
            {(
              [
                { id: 'active', label: 'Active', count: summary?.activeCount },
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
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Member</th>
                    <th className="px-4 py-3">Contact</th>
                    {canReadMemberships ? (
                      <th className="px-4 py-3">Membership</th>
                    ) : null}
                    <th className="px-4 py-3">Branch</th>
                    <th className="hidden px-4 py-3 xl:table-cell">Portal</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {customers.map((customer) => {
                    const membership = membershipByCustomerId.get(
                      customer.customerId
                    );
                    return (
                      <tr
                        key={customer.customerId}
                        className="transition-colors hover:bg-[var(--surface-canvas)]/60"
                      >
                        <td className="px-5 py-3.5">
                          <Link
                            href={`/t/${tenantId}/customers/${customer.customerId}`}
                            className="group flex items-center gap-3 focus-visible:outline-none"
                          >
                            <CustomerAvatar
                              tenantId={tenantId}
                              customerId={customer.customerId}
                              fullName={customer.fullName}
                              hasPhoto={Boolean(customer.photoAssetPath)}
                            />
                            <div className="min-w-0">
                              <p className="truncate font-medium text-[var(--ink-primary)] group-hover:text-[var(--brand-primary)] group-hover:underline">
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
                        <td className="px-4 py-3.5 text-xs text-[var(--ink-secondary)]">
                          <p className="font-mono text-[12px]">
                            {customer.phone || '—'}
                          </p>
                          {customer.email ? (
                            <p className="truncate text-[var(--ink-muted)]">
                              {customer.email}
                            </p>
                          ) : null}
                        </td>
                        {canReadMemberships ? (
                          <td className="px-4 py-3.5">
                            {membershipsBatchQuery.isLoading ? (
                              <Skeleton className="h-5 w-28" />
                            ) : membership ? (
                              <div className="space-y-1">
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
                                <p className="text-xs text-[var(--ink-muted)]">
                                  <span className="font-medium text-[var(--ink-secondary)]">
                                    {membership.planSnapshot.name}
                                  </span>{' '}
                                  · {formatCalendarDate(membership.endDate)}
                                </p>
                              </div>
                            ) : (
                              <Badge tone="neutral">No plan</Badge>
                            )}
                          </td>
                        ) : null}
                        <td className="px-4 py-3.5">
                          <Badge tone="neutral">
                            {branchNameById.get(customer.branchId) ??
                              customer.branchId}
                          </Badge>
                        </td>
                        <td className="hidden px-4 py-3.5 xl:table-cell">
                          {customer.linkedUid ? (
                            <Badge tone="brand">
                              <Link2 className="h-3 w-3" />
                              Linked
                            </Badge>
                          ) : (
                            <Badge tone="neutral">Unlinked</Badge>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1">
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
                                  variant="ghost"
                                  size="sm"
                                  disabled={transitionMutation.isPending}
                                  onClick={() =>
                                    transitionMutation.mutate({
                                      customerId: customer.customerId,
                                      action: 'archive',
                                    })
                                  }
                                >
                                  <Archive className="h-3.5 w-3.5" />
                                  Archive
                                </Button>
                              ) : (
                                <Button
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
                return (
                  <div key={customer.customerId} className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <Link
                        href={`/t/${tenantId}/customers/${customer.customerId}`}
                        className="flex min-w-0 items-center gap-3"
                      >
                        <CustomerAvatar
                          tenantId={tenantId}
                          customerId={customer.customerId}
                          fullName={customer.fullName}
                          hasPhoto={Boolean(customer.photoAssetPath)}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[var(--ink-primary)]">
                            {customer.fullName}
                          </p>
                          <p className="truncate font-mono text-xs text-[var(--ink-muted)]">
                            {customer.phone || customer.email || '—'}
                          </p>
                        </div>
                      </Link>
                      <Badge tone="neutral" className="shrink-0">
                        {branchNameById.get(customer.branchId) ??
                          customer.branchId}
                      </Badge>
                    </div>

                    {canReadMemberships ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-canvas)] px-3 py-2 text-xs">
                        {membership ? (
                          <>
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
                            <span className="truncate text-[var(--ink-muted)]">
                              {membership.planSnapshot.name} ·{' '}
                              {formatCalendarDate(membership.endDate)}
                            </span>
                          </>
                        ) : (
                          <span className="text-[var(--ink-muted)]">
                            No membership plan
                          </span>
                        )}
                      </div>
                    ) : null}

                    <div className="flex items-center justify-end gap-2">
                      <Button asChild variant="secondary" size="sm">
                        <Link
                          href={`/t/${tenantId}/customers/${customer.customerId}`}
                        >
                          Open
                        </Link>
                      </Button>
                      {canWriteCustomers ? (
                        customer.status === 'active' ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={transitionMutation.isPending}
                            onClick={() =>
                              transitionMutation.mutate({
                                customerId: customer.customerId,
                                action: 'archive',
                              })
                            }
                          >
                            <Archive className="h-3.5 w-3.5" />
                            Archive
                          </Button>
                        ) : (
                          <Button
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
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] px-4 py-3 text-xs text-[var(--ink-muted)] sm:px-5">
              <span>
                Page {cursorStack.length + 1} · Showing {customers.length}{' '}
                {customers.length === 1 ? 'customer' : 'customers'}
                {appliedSearch ? ` matching "${appliedSearch}"` : ''}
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
    </div>
  );
}
