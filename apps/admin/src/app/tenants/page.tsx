'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Database,
  Plus,
  RotateCcw,
  Search,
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
  Dialog,
  DialogContent,
  EmptyState,
  ErrorAlert,
  formatDateTime,
  Input,
  Label,
  Select,
  Skeleton,
} from '@saas/ui';
import { AdminShell } from '@/components/admin-shell';
import {
  slugifyName,
  subscriptionStatusLabel,
  subscriptionStatusTone,
  tenantStatusLabel,
  tenantStatusTone,
} from '@/lib/formatters';
import { useAdminAuth } from '@/providers/admin-auth-provider';

type ListTenantsResponse = components['schemas']['ListTenantsResponse'];
type TenantStatus = 'pending' | 'active' | 'suspended' | 'archived';
type SubStatus = 'trial' | 'active' | 'past_due' | 'suspended' | 'canceled';

const PAGE_LIMIT = 20;

const TIMEZONE_PRESETS = [
  'UTC',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Europe/London',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Asia/Singapore',
];

const CURRENCY_PRESETS = ['USD', 'AED', 'INR', 'GBP', 'EUR', 'SGD'];
const LOCALE_PRESETS = ['en-US', 'en-AE', 'en-IN', 'en-GB', 'en-SG'];

function TenantsDirectoryContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { apiClient, platformMe, hasPermission, handleSensitiveError } =
    useAdminAuth();

  const canCreate = hasPermission('platform:tenants:create');
  const canReadData =
    hasPermission('platform:data:import') ||
    hasPermission('platform:data:export');
  const registeredProducts = platformMe?.registeredProducts ?? [];

  const initialStatus = searchParams.get('status');
  const validStatuses: TenantStatus[] = [
    'pending',
    'active',
    'suspended',
    'archived',
  ];
  const initialSubStatus = searchParams.get('subscriptionStatus');
  const validSubStatuses: SubStatus[] = [
    'trial',
    'active',
    'past_due',
    'suspended',
    'canceled',
  ];

  const [statusFilter, setStatusFilter] = React.useState<TenantStatus | 'all'>(
    initialStatus && validStatuses.includes(initialStatus as TenantStatus)
      ? (initialStatus as TenantStatus)
      : 'all'
  );
  const [subscriptionStatusFilter, setSubscriptionStatusFilter] =
    React.useState<SubStatus | 'all'>(
      initialSubStatus &&
        validSubStatuses.includes(initialSubStatus as SubStatus)
        ? (initialSubStatus as SubStatus)
        : 'all'
    );
  const [searchInput, setSearchInput] = React.useState(
    searchParams.get('search') ?? ''
  );
  const [debouncedSearch, setDebouncedSearch] = React.useState(
    (searchParams.get('search') ?? '').trim()
  );
  const [cursorStack, setCursorStack] = React.useState<
    Array<string | undefined>
  >([undefined]);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [name, setName] = React.useState('');
  const [slug, setSlug] = React.useState('');
  const [slugTouched, setSlugTouched] = React.useState(false);
  const [ownerEmail, setOwnerEmail] = React.useState('');
  const [timezone, setTimezone] = React.useState('Asia/Dubai');
  const [currency, setCurrency] = React.useState('AED');
  const [locale, setLocale] = React.useState('en-AE');
  const [planCode, setPlanCode] = React.useState('starter');
  const [subscriptionStatus, setSubscriptionStatus] = React.useState<
    'trial' | 'active'
  >('trial');
  const [enabledProducts, setEnabledProducts] = React.useState<string[]>([]);
  const [idempotencyKey, setIdempotencyKey] = React.useState(() =>
    createIdempotencyKey()
  );
  const [formError, setFormError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (searchParams.get('new') === '1' && canCreate) {
      setCreateOpen(true);
    }
  }, [searchParams, canCreate]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setCursorStack([undefined]);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  React.useEffect(() => {
    const params = new URLSearchParams();
    if (statusFilter !== 'all') {
      params.set('status', statusFilter);
    }
    if (subscriptionStatusFilter !== 'all') {
      params.set('subscriptionStatus', subscriptionStatusFilter);
    }
    if (debouncedSearch) {
      params.set('search', debouncedSearch);
    }
    const qs = params.toString();
    router.replace(qs ? `/tenants?${qs}` : '/tenants', { scroll: false });
  }, [statusFilter, subscriptionStatusFilter, debouncedSearch, router]);

  const currentCursor = cursorStack[cursorStack.length - 1];

  const tenantsQuery = useQuery<ListTenantsResponse, ApiClientError>({
    queryKey: platformQueryKeys.tenants({
      status: statusFilter,
      subscriptionStatus: subscriptionStatusFilter,
      search: debouncedSearch,
      cursor: currentCursor ?? null,
    }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/platform/tenants', {
          params: {
            query: {
              limit: PAGE_LIMIT,
              ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
              ...(subscriptionStatusFilter !== 'all'
                ? { subscriptionStatus: subscriptionStatusFilter }
                : {}),
              ...(debouncedSearch ? { search: debouncedSearch } : {}),
              ...(currentCursor ? { cursor: currentCursor } : {}),
            },
          },
        })
      ),
  });

  const resetCreateForm = () => {
    setName('');
    setSlug('');
    setSlugTouched(false);
    setOwnerEmail('');
    setTimezone('Asia/Dubai');
    setCurrency('AED');
    setLocale('en-AE');
    setPlanCode('starter');
    setSubscriptionStatus('trial');
    setEnabledProducts([]);
    setIdempotencyKey(createIdempotencyKey());
    setFormError(null);
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const normalizedSlug = slug.trim().toLowerCase();
      return unwrapApiResponse(
        await apiClient.POST('/v1/platform/tenants', {
          params: {
            header: { 'Idempotency-Key': idempotencyKey },
          },
          body: {
            name: name.trim(),
            slug: normalizedSlug,
            ownerEmail: ownerEmail.trim().toLowerCase(),
            timezone: timezone.trim(),
            currency: currency.trim().toUpperCase(),
            locale: locale.trim(),
            planCode: planCode.trim(),
            subscriptionStatus,
            enabledProducts,
          },
        })
      );
    },
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['platform', 'tenants'] }),
        queryClient.invalidateQueries({
          queryKey: platformQueryKeys.overview(),
        }),
        queryClient.invalidateQueries({ queryKey: ['platform', 'audit'] }),
      ]);
      setCreateOpen(false);
      resetCreateForm();
      router.push(`/tenants/${result.tenant.tenantId}`);
    },
    onError: (err) => {
      if (handleSensitiveError(err, () => createMutation.mutate())) {
        return;
      }
      setFormError(
        err instanceof Error ? err.message : 'Unable to create tenant.'
      );
    },
  });

  const handleCreateSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (name.trim().length < 2) {
      setFormError('Organization name must be at least 2 characters.');
      return;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim().toLowerCase())) {
      setFormError(
        'Web identifier must use lowercase letters, numbers, and hyphens only.'
      );
      return;
    }
    if (!ownerEmail.trim()) {
      setFormError('Enter the initial owner email address.');
      return;
    }
    createMutation.mutate();
  };

  const toggleProduct = (key: string) => {
    setEnabledProducts((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const tenants = tenantsQuery.data?.data ?? [];
  const nextCursor = tenantsQuery.data?.page.nextCursor ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Tenant Directory
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Search organizations, onboard new tenants, and manage lifecycle,
            subscriptions, and owner access.
          </p>
        </div>

        {canCreate ? (
          <Button
            onClick={() => {
              resetCreateForm();
              setCreateOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Onboard tenant
          </Button>
        ) : null}
      </div>

      <Card>
        <CardContent className="space-y-4 pt-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <div className="relative w-full sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
                <Input
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Search by name, web address, or ID…"
                  className="pl-9"
                  aria-label="Search tenants"
                />
              </div>

              <Select
                aria-label="Filter by subscription status"
                value={subscriptionStatusFilter}
                onChange={(event) => {
                  setSubscriptionStatusFilter(
                    event.target.value as SubStatus | 'all'
                  );
                  setCursorStack([undefined]);
                }}
                className="w-44"
              >
                <option value="all">All subscriptions</option>
                <option value="active">Subscription: Active</option>
                <option value="trial">Subscription: Trial</option>
                <option value="past_due">Subscription: Past Due</option>
                <option value="suspended">Subscription: Suspended</option>
                <option value="canceled">Subscription: Canceled</option>
              </Select>

              {statusFilter !== 'all' ||
              subscriptionStatusFilter !== 'all' ||
              debouncedSearch ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setStatusFilter('all');
                    setSubscriptionStatusFilter('all');
                    setSearchInput('');
                    setDebouncedSearch('');
                    setCursorStack([undefined]);
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Clear filters
                </Button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', 'All'],
                  ['active', 'Active'],
                  ['pending', 'Pending'],
                  ['suspended', 'Suspended'],
                  ['archived', 'Archived'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setStatusFilter(value);
                    setCursorStack([undefined]);
                  }}
                  className={
                    statusFilter === value
                      ? 'rounded-full bg-slate-900 px-3 py-1 text-xs font-medium text-white transition-colors'
                      : 'rounded-full border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-1 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-subtle)]'
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {tenantsQuery.error ? (
            <ErrorAlert
              title="Unable to load tenants"
              message={tenantsQuery.error.message}
              code={tenantsQuery.error.code}
              requestId={tenantsQuery.error.requestId}
            />
          ) : tenantsQuery.isLoading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-12 w-full rounded-xl" />
              <Skeleton className="h-12 w-full rounded-xl" />
              <Skeleton className="h-12 w-full rounded-xl" />
            </div>
          ) : tenants.length === 0 ? (
            <EmptyState
              icon={<Building2 className="h-5 w-5" />}
              title="No matching tenants"
              description={
                debouncedSearch || statusFilter !== 'all'
                  ? 'Try broadening your search text or clearing the status filter.'
                  : 'Onboard your first organization to issue an owner setup invitation.'
              }
              action={
                canCreate ? (
                  <Button
                    size="sm"
                    onClick={() => {
                      resetCreateForm();
                      setCreateOpen(true);
                    }}
                  >
                    <Plus className="h-4 w-4" />
                    Onboard tenant
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      <th className="pb-2.5 pr-4">Organization</th>
                      <th className="pb-2.5 pr-4">Status</th>
                      <th className="pb-2.5 pr-4">Plan</th>
                      <th className="pb-2.5 pr-4">Subscription</th>
                      <th className="pb-2.5 pr-4">Valid Until</th>
                      <th className="pb-2.5 pr-4">Products</th>
                      <th className="pb-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {tenants.map((tenant) => (
                      <tr
                        key={tenant.tenantId}
                        className="transition-colors hover:bg-[var(--surface-canvas)]"
                      >
                        <td className="py-3.5 pr-4">
                          <Link
                            href={`/tenants/${tenant.tenantId}`}
                            className="font-medium text-[var(--ink-primary)] hover:underline"
                          >
                            {tenant.name}
                          </Link>
                          <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                            {tenant.slug} · {tenant.activeOwnerCount} owner
                            {tenant.activeOwnerCount === 1 ? '' : 's'}
                          </p>
                        </td>
                        <td className="whitespace-nowrap py-3.5 pr-4">
                          <Badge tone={tenantStatusTone(tenant.status)}>
                            {tenantStatusLabel(tenant.status)}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap py-3.5 pr-4 text-xs font-medium uppercase text-[var(--ink-secondary)]">
                          {tenant.subscription?.planCode ?? '—'}
                        </td>
                        <td className="whitespace-nowrap py-3.5 pr-4">
                          {tenant.subscription ? (
                            <Badge
                              tone={subscriptionStatusTone(
                                tenant.subscription.status
                              )}
                            >
                              {subscriptionStatusLabel(
                                tenant.subscription.status
                              )}
                            </Badge>
                          ) : (
                            <span className="text-xs text-[var(--ink-muted)]">
                              Unconfigured
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap py-3.5 pr-4 text-xs text-[var(--ink-muted)]">
                          {tenant.subscription?.effectiveUntil
                            ? formatDateTime(tenant.subscription.effectiveUntil)
                            : 'Open-ended'}
                        </td>
                        <td className="py-3.5 pr-4">
                          <div className="flex flex-wrap gap-1">
                            {(tenant.subscription?.enabledProducts ?? [])
                              .length > 0 ? (
                              tenant.subscription!.enabledProducts.map(
                                (prod) => (
                                  <Badge key={prod} tone="brand">
                                    {prod}
                                  </Badge>
                                )
                              )
                            ) : (
                              <span className="text-xs text-[var(--ink-muted)]">
                                Core only
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap py-3.5 text-right">
                          <div className="inline-flex items-center gap-3">
                            {canReadData ? (
                              <Link
                                href={`/tenants/${tenant.tenantId}/data`}
                                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:underline"
                              >
                                <Database className="h-3.5 w-3.5" />
                                Data
                              </Link>
                            ) : null}
                            <Link
                              href={`/tenants/${tenant.tenantId}`}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-800 hover:underline"
                            >
                              Manage
                              <ArrowRight className="h-3.5 w-3.5" />
                            </Link>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between border-t border-[var(--border-hairline)] pt-4">
                <p className="text-xs text-[var(--ink-muted)]">
                  Page {cursorStack.length} · Showing {tenants.length} tenant(s)
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={cursorStack.length <= 1}
                    onClick={() =>
                      setCursorStack((prev) =>
                        prev.length > 1 ? prev.slice(0, -1) : prev
                      )
                    }
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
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
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) {
            setFormError(null);
          }
        }}
      >
        <DialogContent
          title="Onboard New Tenant"
          description="Creates a pending organization, configures initial subscription and product modules, and sends an owner setup invitation."
          className="max-h-[90vh] max-w-xl overflow-y-auto"
        >
          <form onSubmit={handleCreateSubmit} className="space-y-4">
            {formError ? (
              <ErrorAlert
                title="Unable to onboard tenant"
                message={formError}
              />
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="tenant-name">Organization Name</Label>
                <Input
                  id="tenant-name"
                  value={name}
                  onChange={(event) => {
                    const nextName = event.target.value;
                    setName(nextName);
                    if (!slugTouched) {
                      setSlug(slugifyName(nextName));
                    }
                  }}
                  placeholder="Acme Fitness Group"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="tenant-slug">Web Identifier</Label>
                <Input
                  id="tenant-slug"
                  value={slug}
                  onChange={(event) => {
                    setSlugTouched(true);
                    setSlug(event.target.value.toLowerCase());
                  }}
                  placeholder="acme-fitness-group"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="tenant-owner-email">Initial Owner Email</Label>
              <Input
                id="tenant-owner-email"
                type="email"
                value={ownerEmail}
                onChange={(event) => setOwnerEmail(event.target.value)}
                placeholder="owner@organization.com"
              />
              <p className="text-[11px] text-[var(--ink-muted)]">
                The tenant remains in Pending Onboarding status until the
                invited owner accepts setup.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="tenant-timezone">Default Timezone</Label>
                <Select
                  id="tenant-timezone"
                  value={timezone}
                  onChange={(event) => setTimezone(event.target.value)}
                >
                  {TIMEZONE_PRESETS.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="tenant-currency">Currency</Label>
                <Select
                  id="tenant-currency"
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value)}
                >
                  {CURRENCY_PRESETS.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="tenant-locale">Locale</Label>
                <Select
                  id="tenant-locale"
                  value={locale}
                  onChange={(event) => setLocale(event.target.value)}
                >
                  {LOCALE_PRESETS.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="tenant-plan">Initial Plan</Label>
                <Input
                  id="tenant-plan"
                  value={planCode}
                  onChange={(event) => setPlanCode(event.target.value)}
                  placeholder="starter"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="tenant-sub-status">
                  Initial Subscription Status
                </Label>
                <Select
                  id="tenant-sub-status"
                  value={subscriptionStatus}
                  onChange={(event) =>
                    setSubscriptionStatus(
                      event.target.value as 'trial' | 'active'
                    )
                  }
                >
                  <option value="trial">Trial</option>
                  <option value="active">Active</option>
                </Select>
              </div>
            </div>

            {registeredProducts.length > 0 ? (
              <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3.5">
                <p className="text-xs font-semibold text-[var(--ink-primary)]">
                  Enabled Product Modules
                </p>
                <p className="text-[11px] text-[var(--ink-muted)]">
                  Explicitly select which registered platform product modules
                  this organization should have enabled upon onboarding.
                </p>
                {enabledProducts.length === 0 ? (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
                    No product modules selected yet. Leave unchecked for core
                    platform features only, or select one or more modules below.
                  </p>
                ) : null}
                <div className="grid gap-2 pt-1 sm:grid-cols-2">
                  {registeredProducts.map((product) => {
                    const checked = enabledProducts.includes(product.key);
                    return (
                      <label
                        key={product.key}
                        className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-xs font-medium text-[var(--ink-primary)]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleProduct(product.key)}
                          className="h-4 w-4 rounded border-slate-300 text-slate-900"
                        />
                        <span>{product.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCreateOpen(false)}
                disabled={createMutation.isPending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending
                  ? 'Onboarding…'
                  : 'Create tenant & send invite'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function AdminTenantsPage() {
  return (
    <AdminShell requiredPermissions={['platform:tenants:read']}>
      <React.Suspense
        fallback={
          <div className="space-y-3">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-64 w-full rounded-2xl" />
          </div>
        }
      >
        <TenantsDirectoryContent />
      </React.Suspense>
    </AdminShell>
  );
}
