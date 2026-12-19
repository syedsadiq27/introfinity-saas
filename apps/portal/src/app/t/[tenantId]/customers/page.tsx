'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Link2,
  Plus,
  RotateCcw,
  Search,
  Users,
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

export default function CustomerDirectoryPage() {
  const { apiClient } = useAuth();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can } = useTenantPermissions();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const [statusFilter, setStatusFilter] = React.useState<'active' | 'archived'>(
    'active'
  );
  const [phoneInput, setPhoneInput] = React.useState('');
  const [appliedPhone, setAppliedPhone] = React.useState('');
  const [cursorStack, setCursorStack] = React.useState<string[]>([]);
  const [createOpen, setCreateOpen] = React.useState(
    searchParams.get('new') === '1'
  );
  const [idempotencyKey, setIdempotencyKey] = React.useState(() =>
    createIdempotencyKey()
  );

  const currentCursor =
    cursorStack.length > 0 ? cursorStack[cursorStack.length - 1] : undefined;

  React.useEffect(() => {
    setCursorStack([]);
  }, [selectedBranchId, statusFilter, appliedPhone]);

  const branchesQuery = useQuery({
    queryKey: keys.branches(),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/branches', {
          params: { path: { tenantId }, query: { status: 'active', limit: 50 } },
        })
      ),
  });

  const branches = branchesQuery.data?.data ?? [];
  const branchNameById = React.useMemo(
    () => new Map(branches.map((b) => [b.branchId, b.name])),
    [branches]
  );

  const customersQuery = useQuery({
    queryKey: keys.customers({
      branchId: selectedBranchId ?? undefined,
      status: statusFilter,
      phone: appliedPhone || undefined,
      cursor: currentCursor,
      limit: 15,
    }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/customers', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              status: statusFilter,
              phone: appliedPhone || undefined,
              cursor: currentCursor,
              limit: 15,
            },
          },
        })
      ),
  });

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

  const customers = customersQuery.data?.data ?? [];
  const nextCursor = customersQuery.data?.page.nextCursor ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Customer Directory
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            Branch-scoped member records with private authenticated profile
            photos and portal link status.
          </p>
        </div>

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
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5">
            {(['active', 'archived'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors cursor-pointer ${
                  statusFilter === tab
                    ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-2xs'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedPhone(phoneInput.trim());
            }}
            className="flex w-full items-center gap-2 sm:w-auto"
          >
            <div className="relative flex-1 sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--ink-muted)]" />
              <Input
                aria-label="Filter by phone number"
                placeholder="Filter by phone (e.g. +971…)"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                className="h-8 pl-8 text-xs"
              />
            </div>
            <Button type="submit" variant="secondary" size="sm">
              Filter
            </Button>
            {appliedPhone ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPhoneInput('');
                  setAppliedPhone('');
                }}
              >
                Clear
              </Button>
            ) : null}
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
                appliedPhone
                  ? `No customers matched phone "${appliedPhone}" in the current branch scope.`
                  : 'Create a customer record to start managing gym profiles, memberships, and invoices.'
              }
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Member</th>
                    <th className="px-4 py-3">Branch</th>
                    <th className="hidden px-4 py-3 md:table-cell">Contact</th>
                    <th className="hidden px-4 py-3 sm:table-cell">Portal</th>
                    <th className="hidden px-4 py-3 lg:table-cell">Created</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {customers.map((customer) => (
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
                            <p className="truncate text-xs text-[var(--ink-muted)] md:hidden">
                              {customer.phone ?? customer.email ?? '—'}
                            </p>
                          </div>
                        </Link>
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge tone="neutral">
                          {branchNameById.get(customer.branchId) ??
                            customer.branchId}
                        </Badge>
                      </td>
                      <td className="hidden px-4 py-3.5 text-xs text-[var(--ink-secondary)] md:table-cell">
                        <p className="font-mono text-[12px]">
                          {customer.phone ?? '—'}
                        </p>
                        {customer.email ? (
                          <p className="text-[var(--ink-muted)]">
                            {customer.email}
                          </p>
                        ) : null}
                      </td>
                      <td className="hidden px-4 py-3.5 sm:table-cell">
                        {customer.linkedUid ? (
                          <Badge tone="brand">
                            <Link2 className="h-3 w-3" />
                            Linked
                          </Badge>
                        ) : (
                          <Badge tone="neutral">Unlinked</Badge>
                        )}
                      </td>
                      <td className="hidden px-4 py-3.5 text-xs text-[var(--ink-muted)] lg:table-cell">
                        {formatCalendarDate(customer.createdAt)}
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
                          {can('tenant:customers:write') ? (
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
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-5 py-3 text-xs text-[var(--ink-muted)]">
              <span>
                Showing {customers.length}{' '}
                {customers.length === 1 ? 'customer' : 'customers'}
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
