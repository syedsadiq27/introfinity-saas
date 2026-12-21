'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Dumbbell, Pencil, Plus, RotateCcw } from 'lucide-react';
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
  Textarea,
  formatMinorCurrency,
  formatMinorToMajorInput,
  parseMajorToMinor,
} from '@saas/ui';
import { SettingsSectionNav } from '@/components/settings/SettingsSectionNav';
import { useIdempotencyKey } from '@/hooks/use-idempotency-key';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type PlanFormState = {
  planId: string | null;
  branchId: string;
  name: string;
  category: string;
  description: string;
  durationMonths: string;
  priceMajor: string;
  featuresText: string;
  currency: string;
};

const EMPTY_FORM: PlanFormState = {
  planId: null,
  branchId: '',
  name: '',
  category: '',
  description: '',
  durationMonths: '1',
  priceMajor: '',
  featuresText: '',
  currency: 'USD',
};

export default function GymPlansPage() {
  const { apiClient } = useAuth();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can, authorizedBranches } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const idem = useIdempotencyKey();

  const [statusFilter, setStatusFilter] = React.useState<'active' | 'archived'>(
    'active'
  );
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [form, setForm] = React.useState<PlanFormState>(EMPTY_FORM);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = React.useState<{
    planId: string;
    name: string;
  } | null>(null);

  const overviewQuery = useQuery({
    queryKey: keys.overview(),
    enabled: can('tenant:settings:read'),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}', {
          params: { path: { tenantId } },
        })
      ),
  });

  const plansQuery = useQuery({
    queryKey: keys.gymPlans({
      branchId: selectedBranchId ?? undefined,
      status: statusFilter,
      limit: 50,
    }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/gym/plans', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              status: statusFilter,
              limit: 50,
            },
          },
        })
      ),
  });

  const branches = authorizedBranches;
  const branchMap = React.useMemo(
    () => new Map(branches.map((b) => [b.branchId, b])),
    [branches]
  );
  const tenantCurrency = overviewQuery.data?.settings?.currency ?? 'USD';

  const resolvedFormCurrency = form.planId
    ? form.currency
    : form.branchId
      ? (branchMap.get(form.branchId)?.currency ?? tenantCurrency)
      : tenantCurrency;

  const openCreate = () => {
    idem.resetKey();
    setFormError(null);
    setForm({
      ...EMPTY_FORM,
      branchId: selectedBranchId ?? '',
      currency: selectedBranchId
        ? (branchMap.get(selectedBranchId)?.currency ?? tenantCurrency)
        : tenantCurrency,
    });
    setDialogOpen(true);
  };

  const openEdit = (
    plan: NonNullable<typeof plansQuery.data>['data'][number]
  ) => {
    setFormError(null);
    setForm({
      planId: plan.planId,
      branchId: plan.branchId ?? '',
      name: plan.name,
      category: plan.category ?? '',
      description: plan.description ?? '',
      durationMonths: String(plan.durationMonths),
      priceMajor: formatMinorToMajorInput(plan.priceMinor, plan.currency),
      featuresText: (plan.features ?? []).join('\n'),
      currency: plan.currency,
    });
    setDialogOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const durationMonths = Number(form.durationMonths);
      if (
        !Number.isInteger(durationMonths) ||
        durationMonths < 1 ||
        durationMonths > 120
      ) {
        throw new Error('Duration must be an integer between 1 and 120 months');
      }
      const priceMinor = parseMajorToMinor(
        form.priceMajor,
        resolvedFormCurrency
      );
      if (priceMinor === null || priceMinor < 0) {
        throw new Error('Enter a valid non-negative price');
      }
      const features = form.featuresText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);

      if (form.planId) {
        return unwrapApiResponse(
          await apiClient.PATCH('/v1/tenants/{tenantId}/gym/plans/{planId}', {
            params: { path: { tenantId, planId: form.planId } },
            body: {
              name: form.name.trim(),
              category: form.category.trim() || null,
              description: form.description.trim() || null,
              durationMonths,
              priceMinor,
              features,
            },
          })
        );
      }

      const body = {
        branchId: form.branchId || null,
        name: form.name.trim(),
        category: form.category.trim() || null,
        description: form.description.trim() || null,
        durationMonths,
        priceMinor,
        features,
      };
      const idempotencyKey = idem.resolveKey(body);
      return unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/gym/plans', {
          params: {
            path: { tenantId },
            header: { 'Idempotency-Key': idempotencyKey },
          },
          body,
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
      planId: string;
      action: 'archive' | 'reactivate';
    }) => {
      if (params.action === 'archive') {
        return unwrapApiResponse(
          await apiClient.POST(
            '/v1/tenants/{tenantId}/gym/plans/{planId}/archive',
            { params: { path: { tenantId, planId: params.planId } } }
          )
        );
      }
      return unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/gym/plans/{planId}/reactivate',
          { params: { path: { tenantId, planId: params.planId } } }
        )
      );
    },
    onSuccess: async () => {
      setArchiveTarget(null);
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  const plans = plansQuery.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Membership Plans
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            Configure branch-specific or all-branch membership plans, durations,
            and pricing.
          </p>
        </div>
        {can('gym:plans:write') ? (
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            New plan
          </Button>
        ) : null}
      </div>

      <SettingsSectionNav activeSection="plans" />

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
            {plans.length} {plans.length === 1 ? 'plan' : 'plans'}
          </span>
        </div>

        {plansQuery.isError ? (
          <div className="p-5">
            <ErrorAlert
              title="Unable to load plans"
              message={plansQuery.error.message}
              code={
                plansQuery.error instanceof ApiClientError
                  ? plansQuery.error.code
                  : undefined
              }
            />
          </div>
        ) : plansQuery.isLoading ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : plans.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Dumbbell className="h-5 w-5" />}
              title={`No ${statusFilter} plans`}
              description="Create a membership plan to start enrolling customers."
              action={
                can('gym:plans:write') && statusFilter === 'active' ? (
                  <Button size="sm" onClick={openCreate}>
                    <Plus className="h-4 w-4" />
                    Create plan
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
                  <th className="px-5 py-3">Plan</th>
                  <th className="px-4 py-3">Branch Scope</th>
                  <th className="px-4 py-3">Duration</th>
                  <th className="px-4 py-3">Price</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {plans.map((plan) => (
                  <tr key={plan.planId}>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <p className="font-medium text-[var(--ink-primary)]">
                          {plan.name}
                        </p>
                        {plan.category ? (
                          <Badge tone="neutral">{plan.category}</Badge>
                        ) : null}
                      </div>
                      {plan.description ? (
                        <p className="mt-0.5 line-clamp-1 text-xs text-[var(--ink-muted)]">
                          {plan.description}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge tone={plan.branchId ? 'neutral' : 'brand'}>
                        {plan.branchId
                          ? (branchMap.get(plan.branchId)?.name ??
                            plan.branchId)
                          : 'All branches'}
                      </Badge>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-[var(--ink-secondary)]">
                      {plan.durationMonths}{' '}
                      {plan.durationMonths === 1 ? 'month' : 'months'}
                    </td>
                    <td className="px-4 py-3.5 font-medium tabular-nums">
                      {formatMinorCurrency(plan.priceMinor, plan.currency)}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      {can('gym:plans:write') ? (
                        <div className="inline-flex items-center gap-1">
                          {plan.status === 'active' ? (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => openEdit(plan)}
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
                                    planId: plan.planId,
                                    name: plan.name,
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
                                  planId: plan.planId,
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
          title={
            form.planId ? 'Edit Membership Plan' : 'Create Membership Plan'
          }
          description="Changes apply only to new enrollments and renewals—existing member cycles keep their original pricing."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setFormError(null);
              saveMutation.mutate();
            }}
            className="space-y-4"
          >
            {formError ? <ErrorAlert message={formError} /> : null}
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

            {!form.planId ? (
              <div className="space-y-1.5">
                <Label htmlFor="plan-branch">Branch Scope</Label>
                <Select
                  id="plan-branch"
                  value={form.branchId}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, branchId: e.target.value }))
                  }
                >
                  <option value="">All branches ({tenantCurrency})</option>
                  {branches.map((b) => (
                    <option key={b.branchId} value={b.branchId}>
                      {b.name} ({b.currency})
                    </option>
                  ))}
                </Select>
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="plan-name">Plan Name</Label>
                <Input
                  id="plan-name"
                  value={form.name}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, name: e.target.value }))
                  }
                  placeholder="Quarterly Gold"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="plan-category">Category (optional)</Label>
                <Input
                  id="plan-category"
                  value={form.category}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, category: e.target.value }))
                  }
                  placeholder="Standard, Personal Training…"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="plan-duration">Duration (months)</Label>
                <Input
                  id="plan-duration"
                  type="number"
                  min="1"
                  max="120"
                  value={form.durationMonths}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, durationMonths: e.target.value }))
                  }
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="plan-price">
                  Price ({resolvedFormCurrency})
                </Label>
                <Input
                  id="plan-price"
                  type="number"
                  step="any"
                  min="0"
                  value={form.priceMajor}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, priceMajor: e.target.value }))
                  }
                  placeholder="250.00"
                  required
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="plan-desc">Description (optional)</Label>
              <Input
                id="plan-desc"
                value={form.description}
                onChange={(e) =>
                  setForm((f) => ({ ...f, description: e.target.value }))
                }
                placeholder="Full floor access + group classes"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="plan-features">
                Included Features (one per line, optional)
              </Label>
              <Textarea
                id="plan-features"
                value={form.featuresText}
                onChange={(e) =>
                  setForm((f) => ({ ...f, featuresText: e.target.value }))
                }
                placeholder={'24/7 gym access\nLocker included'}
              />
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
                  : form.planId
                    ? 'Save changes'
                    : 'Create plan'}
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
        title={`Archive "${archiveTarget?.name ?? 'plan'}"?`}
        description="Archived plans cannot be selected for new enrollments. Existing active memberships on this plan continue unaffected."
        confirmLabel="Archive plan"
        loading={transitionMutation.isPending}
        error={
          transitionMutation.isError ? transitionMutation.error.message : null
        }
        onConfirm={() => {
          if (archiveTarget) {
            transitionMutation.mutate({
              planId: archiveTarget.planId,
              action: 'archive',
            });
          }
        }}
      />
    </div>
  );
}
