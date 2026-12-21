'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, MapPin, Pencil, Plus, RotateCcw } from 'lucide-react';
import {
  ApiClientError,
  tenantQueryKeys,
  unwrapApiResponse,
} from '@saas/api-client';
import {
  Badge,
  Button,
  COUNTRY_CALLING_CODES,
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
} from '@saas/ui';
import { SettingsSectionNav } from '@/components/settings/SettingsSectionNav';
import { useIdempotencyKey } from '@/hooks/use-idempotency-key';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Riyadh',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
  'Australia/Sydney',
  'UTC',
];

const COMMON_CURRENCIES = [
  'INR',
  'USD',
  'AED',
  'GBP',
  'EUR',
  'SGD',
  'SAR',
  'AUD',
  'CAD',
];

type BranchFormState = {
  branchId: string | null;
  name: string;
  code: string;
  location: string;
  managerName: string;
  phone: string;
  timezone: string;
  currency: string;
  locale: string;
  defaultCountryCallingCode: string;
};

const EMPTY_BRANCH: BranchFormState = {
  branchId: null,
  name: '',
  code: '',
  location: '',
  managerName: '',
  phone: '',
  timezone: 'UTC',
  currency: 'USD',
  locale: 'en-US',
  defaultCountryCallingCode: '',
};

export default function BranchesPage() {
  const { apiClient } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const { can } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const idem = useIdempotencyKey();

  const [statusFilter, setStatusFilter] = React.useState<'active' | 'archived'>(
    'active'
  );
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [form, setForm] = React.useState<BranchFormState>(EMPTY_BRANCH);
  const [archiveTarget, setArchiveTarget] = React.useState<{
    branchId: string;
    name: string;
  } | null>(null);

  const overviewQuery = useQuery({
    queryKey: keys.overview(),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}', {
          params: { path: { tenantId } },
        })
      ),
  });

  const branchesQuery = useQuery({
    queryKey: keys.branches({ status: statusFilter }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/branches', {
          params: {
            path: { tenantId },
            query: { status: statusFilter, limit: 50 },
          },
        })
      ),
  });

  const defaults = overviewQuery.data?.settings;

  const openCreate = () => {
    idem.resetKey();
    saveMutation.reset();
    setForm({
      ...EMPTY_BRANCH,
      timezone: defaults?.timezone ?? 'UTC',
      currency: defaults?.currency ?? 'USD',
      locale: defaults?.locale ?? 'en-US',
      defaultCountryCallingCode: defaults?.defaultCountryCallingCode ?? '',
    });
    setDialogOpen(true);
  };

  const openEdit = (
    b: NonNullable<typeof branchesQuery.data>['data'][number]
  ) => {
    saveMutation.reset();
    setForm({
      branchId: b.branchId,
      name: b.name,
      code: b.code ?? '',
      location: b.location,
      managerName: b.managerName ?? '',
      phone: b.phone ?? '',
      timezone: b.timezone,
      currency: b.currency,
      locale: b.locale,
      defaultCountryCallingCode: b.defaultCountryCallingCode ?? '',
    });
    setDialogOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: form.name.trim(),
        code: form.code.trim() ? form.code.trim().toLowerCase() : null,
        location: form.location.trim(),
        managerName: form.managerName.trim() || null,
        phone: form.phone.trim() || null,
        timezone: form.timezone.trim(),
        currency: form.currency.trim().toUpperCase(),
        locale: form.locale.trim(),
        defaultCountryCallingCode:
          form.defaultCountryCallingCode.trim() || null,
      };
      if (form.branchId) {
        return unwrapApiResponse(
          await apiClient.PATCH('/v1/tenants/{tenantId}/branches/{branchId}', {
            params: { path: { tenantId, branchId: form.branchId } },
            body: payload,
          })
        );
      }
      const idempotencyKey = idem.resolveKey(payload);
      return unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/branches', {
          params: {
            path: { tenantId },
            header: { 'Idempotency-Key': idempotencyKey },
          },
          body: payload,
        })
      );
    },
    onSuccess: async () => {
      idem.resetKey();
      setDialogOpen(false);
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  const transitionMutation = useMutation({
    mutationFn: async (params: {
      branchId: string;
      action: 'archive' | 'reactivate';
    }) => {
      if (params.action === 'archive') {
        return unwrapApiResponse(
          await apiClient.POST(
            '/v1/tenants/{tenantId}/branches/{branchId}/archive',
            { params: { path: { tenantId, branchId: params.branchId } } }
          )
        );
      }
      return unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/branches/{branchId}/reactivate',
          { params: { path: { tenantId, branchId: params.branchId } } }
        )
      );
    },
    onSuccess: async () => {
      setArchiveTarget(null);
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  const branches = branchesQuery.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Branches
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            Manage physical locations, local timezones, currencies, and phone
            country defaults.
          </p>
        </div>
        {can('tenant:branches:write') ? (
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add branch
          </Button>
        ) : null}
      </div>

      <SettingsSectionNav activeSection="branches" />

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5">
            {(['active', 'archived'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`cursor-pointer rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors ${
                  statusFilter === tab
                    ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-2xs'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
          <span className="text-xs text-[var(--ink-muted)]">
            {branches.length} {branches.length === 1 ? 'branch' : 'branches'}
          </span>
        </div>

        {branchesQuery.isError ? (
          <div className="p-5">
            <ErrorAlert
              title="Unable to load branches"
              message={branchesQuery.error.message}
              code={
                branchesQuery.error instanceof ApiClientError
                  ? branchesQuery.error.code
                  : undefined
              }
            />
          </div>
        ) : branchesQuery.isLoading ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : branches.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<MapPin className="h-5 w-5" />}
              title={`No ${statusFilter} branches`}
              description="Add a branch location to configure members, plans, and billing."
              action={
                can('tenant:branches:write') && statusFilter === 'active' ? (
                  <Button size="sm" onClick={openCreate}>
                    <Plus className="h-4 w-4" />
                    Add branch
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  <th className="px-5 py-3">Branch</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="hidden px-4 py-3 md:table-cell">
                    Timezone &amp; Defaults
                  </th>
                  <th className="px-4 py-3">Currency</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {branches.map((branch) => (
                  <tr key={branch.branchId}>
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-[var(--ink-primary)]">
                        {branch.name}
                      </p>
                      <p className="font-mono text-[11px] text-[var(--ink-muted)]">
                        {branch.code ?? branch.branchId}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-[var(--ink-secondary)]">
                      {branch.location}
                      {branch.managerName ? (
                        <p className="text-[var(--ink-muted)]">
                          Manager: {branch.managerName}
                        </p>
                      ) : null}
                    </td>
                    <td className="hidden px-4 py-3.5 text-xs text-[var(--ink-muted)] md:table-cell">
                      <p>{branch.timezone}</p>
                      <p>
                        {branch.locale}
                        {branch.defaultCountryCallingCode
                          ? ` · Phone ${branch.defaultCountryCallingCode}`
                          : ''}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge tone="neutral">{branch.currency}</Badge>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      {can('tenant:branches:write') ? (
                        <div className="inline-flex items-center gap-1">
                          {branch.status === 'active' ? (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => openEdit(branch)}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                Edit
                              </Button>
                              <span
                                aria-hidden="true"
                                className="mx-1 h-4 w-px bg-[var(--border-hairline)]"
                              />
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                                disabled={transitionMutation.isPending}
                                onClick={() =>
                                  setArchiveTarget({
                                    branchId: branch.branchId,
                                    name: branch.name,
                                  })
                                }
                              >
                                <Archive className="h-3.5 w-3.5" />
                                Archive
                              </Button>
                            </>
                          ) : (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={transitionMutation.isPending}
                              onClick={() =>
                                transitionMutation.mutate({
                                  branchId: branch.branchId,
                                  action: 'reactivate',
                                })
                              }
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Reactivate
                            </Button>
                          )}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent
          title={form.branchId ? 'Edit Branch' : 'Add Branch'}
          description="Branch timezone determines daily membership boundaries and branch currency governs local billing."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveMutation.mutate();
            }}
            className="space-y-4"
          >
            {saveMutation.isError ? (
              <ErrorAlert
                message={saveMutation.error.message}
                code={
                  saveMutation.error instanceof ApiClientError
                    ? saveMutation.error.code
                    : undefined
                }
              />
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="br-name">Branch Name</Label>
                <Input
                  id="br-name"
                  value={form.name}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, name: e.target.value }))
                  }
                  placeholder="Downtown Flagship"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="br-code">Branch Code (optional)</Label>
                <Input
                  id="br-code"
                  value={form.code}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, code: e.target.value }))
                  }
                  placeholder="downtown-01"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="br-location">Location / Address</Label>
              <Input
                id="br-location"
                value={form.location}
                onChange={(e) =>
                  setForm((f) => ({ ...f, location: e.target.value }))
                }
                placeholder="123 Main Street, City"
                required
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="br-manager">Manager Name (optional)</Label>
                <Input
                  id="br-manager"
                  value={form.managerName}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, managerName: e.target.value }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="br-phone">Branch Phone (optional)</Label>
                <Input
                  id="br-phone"
                  value={form.phone}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, phone: e.target.value }))
                  }
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="br-tz">Timezone</Label>
                <Input
                  id="br-tz"
                  list="branch-tz-list"
                  value={form.timezone}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, timezone: e.target.value }))
                  }
                  placeholder="Asia/Kolkata"
                  required
                />
                <datalist id="branch-tz-list">
                  {COMMON_TIMEZONES.map((tz) => (
                    <option key={tz} value={tz} />
                  ))}
                </datalist>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="br-currency">Billing Currency</Label>
                <Input
                  id="br-currency"
                  list="branch-currency-list"
                  value={form.currency}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      currency: e.target.value.toUpperCase(),
                    }))
                  }
                  maxLength={3}
                  placeholder="INR"
                  required
                />
                <datalist id="branch-currency-list">
                  {COMMON_CURRENCIES.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="br-locale">Locale</Label>
                <Input
                  id="br-locale"
                  value={form.locale}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, locale: e.target.value }))
                  }
                  placeholder="en-IN"
                  required
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="br-calling-code">
                Default Phone Country Code (optional override)
              </Label>
              <Select
                id="br-calling-code"
                value={form.defaultCountryCallingCode}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    defaultCountryCallingCode: e.target.value,
                  }))
                }
              >
                <option value="">
                  Use business default
                  {defaults?.defaultCountryCallingCode
                    ? ` (${defaults.defaultCountryCallingCode})`
                    : ''}
                </option>
                {COUNTRY_CALLING_CODES.map((c) => (
                  <option key={`${c.country}-${c.code}`} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saveMutation.isPending}>
                {saveMutation.isPending
                  ? 'Saving…'
                  : form.branchId
                    ? 'Save changes'
                    : 'Create branch'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setArchiveTarget(null);
          }
        }}
        title={`Archive branch "${archiveTarget?.name ?? ''}"?`}
        description="Archived branches cannot accept new member enrollments. Historical records remain intact and you can reactivate the branch later."
        confirmLabel="Archive branch"
        loading={transitionMutation.isPending}
        error={
          transitionMutation.isError ? transitionMutation.error.message : null
        }
        onConfirm={() => {
          if (archiveTarget) {
            transitionMutation.mutate({
              branchId: archiveTarget.branchId,
              action: 'archive',
            });
          }
        }}
      />
    </div>
  );
}
