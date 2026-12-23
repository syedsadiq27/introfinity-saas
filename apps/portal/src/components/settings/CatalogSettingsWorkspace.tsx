'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit3, Package, Plus, Power, Search } from 'lucide-react';
import {
  ApiClientError,
  tenantQueryKeys,
  unwrapApiResponse,
  type components,
} from '@saas/api-client';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Dialog,
  DialogContent,
  ErrorAlert,
  Input,
  Label,
  Select,
  Skeleton,
  formatMinorCurrency,
  formatMinorToMajorInput,
  parseMajorToMinor,
} from '@saas/ui';
import { SettingsSectionNav } from '@/components/settings/SettingsSectionNav';
import { useIdempotencyKey } from '@/hooks/use-idempotency-key';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type CatalogItem = components['schemas']['CatalogItemRecord'];
type ItemType = CatalogItem['itemType'];
type ItemApplication = CatalogItem['application'];
type ItemStatus = CatalogItem['status'];

const ITEM_TYPE_LABELS: Record<ItemType, string> = {
  fee: 'Fee',
  product: 'Product',
  service: 'Service',
};

const APPLICATION_LABELS: Record<ItemApplication, string> = {
  manual: 'Manual',
  first_enrollment: 'First enrollment',
  every_enrollment: 'Every enrollment',
  renewal: 'Renewal',
};

const TYPE_BADGE_TONE: Record<ItemType, 'warning' | 'info' | 'neutral'> = {
  fee: 'warning',
  product: 'info',
  service: 'neutral',
};

export function CatalogSettingsWorkspace() {
  const { apiClient } = useAuth();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can, authorizedBranches } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const idem = useIdempotencyKey();

  const canWrite = can('tenant:catalog:write');

  const [branchFilter, setBranchFilter] = React.useState<string>(
    selectedBranchId || authorizedBranches[0]?.branchId || ''
  );
  const [typeFilter, setTypeFilter] = React.useState<'all' | ItemType>('all');
  const [statusFilter, setStatusFilter] = React.useState<'all' | ItemStatus>(
    'active'
  );
  const [searchQuery, setSearchQuery] = React.useState('');

  React.useEffect(() => {
    if (!branchFilter && authorizedBranches.length > 0) {
      setBranchFilter(selectedBranchId || authorizedBranches[0]!.branchId);
    }
  }, [authorizedBranches, branchFilter, selectedBranchId]);

  const branchById = React.useMemo(
    () => new Map(authorizedBranches.map((b) => [b.branchId, b])),
    [authorizedBranches]
  );

  const activeBranch = branchById.get(branchFilter) ?? authorizedBranches[0];

  const itemsQuery = useQuery({
    queryKey: keys.catalogItems({
      branchId: branchFilter || undefined,
      itemType: typeFilter === 'all' ? undefined : typeFilter,
      status: statusFilter === 'all' ? undefined : statusFilter,
      q: searchQuery.trim() || undefined,
    }),
    enabled: Boolean(tenantId),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/catalog/items', {
          params: {
            path: { tenantId },
            query: {
              ...(branchFilter ? { branchId: branchFilter } : {}),
              ...(typeFilter !== 'all' ? { itemType: typeFilter } : {}),
              ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
              ...(searchQuery.trim() ? { q: searchQuery.trim() } : {}),
              limit: 100,
            },
          },
        })
      ),
  });

  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editingItem, setEditingItem] = React.useState<CatalogItem | null>(
    null
  );
  const [formBranchId, setFormBranchId] = React.useState('');
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [itemType, setItemType] = React.useState<ItemType>('fee');
  const [priceMajor, setPriceMajor] = React.useState('');
  const [taxRatePercent, setTaxRatePercent] = React.useState('');
  const [taxName, setTaxName] = React.useState('GST');
  const [application, setApplication] =
    React.useState<ItemApplication>('manual');
  const [mandatory, setMandatory] = React.useState(false);
  const [status, setStatus] = React.useState<ItemStatus>('active');
  const [formError, setFormError] = React.useState<string | null>(null);

  const openCreateDialog = () => {
    idem.resetKey();
    setEditingItem(null);
    setFormBranchId(branchFilter || authorizedBranches[0]?.branchId || '');
    setName('');
    setDescription('');
    setItemType('fee');
    setPriceMajor('');
    setTaxRatePercent('');
    setTaxName('GST');
    setApplication('manual');
    setMandatory(false);
    setStatus('active');
    setFormError(null);
    setDialogOpen(true);
  };

  const openEditDialog = (item: CatalogItem) => {
    setEditingItem(item);
    setFormBranchId(item.branchId);
    setName(item.name);
    setDescription(item.description ?? '');
    setItemType(item.itemType);
    setPriceMajor(formatMinorToMajorInput(item.priceMinor, item.currency));
    setTaxRatePercent(
      item.taxRateBps !== null ? String(item.taxRateBps / 100) : ''
    );
    setTaxName(item.taxName ?? 'GST');
    setApplication(item.application);
    setMandatory(item.mandatory);
    setStatus(item.status);
    setFormError(null);
    setDialogOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const targetBranch =
        branchById.get(formBranchId) ?? activeBranch ?? authorizedBranches[0];
      if (!targetBranch) {
        throw new Error('Select a branch for this catalog item');
      }
      if (!name.trim()) {
        throw new Error('Enter an item name');
      }
      const parsedPrice = parseMajorToMinor(priceMajor, targetBranch.currency);
      if (parsedPrice === null || parsedPrice < 0) {
        throw new Error('Enter a valid non-negative price');
      }
      let taxRateBps: number | null = null;
      if (taxRatePercent.trim()) {
        const num = Number(taxRatePercent.trim());
        if (!Number.isFinite(num) || num < 0 || num > 100) {
          throw new Error('Enter a valid tax percentage between 0 and 100');
        }
        taxRateBps = num > 0 ? Math.round(num * 100) : null;
      }

      if (editingItem) {
        return unwrapApiResponse(
          await apiClient.PATCH(
            '/v1/tenants/{tenantId}/catalog/items/{itemId}',
            {
              params: { path: { tenantId, itemId: editingItem.itemId } },
              body: {
                name: name.trim(),
                description: description.trim() ? description.trim() : null,
                itemType,
                priceMinor: parsedPrice,
                taxRateBps,
                taxName: taxRateBps !== null ? taxName.trim() || 'Tax' : null,
                application,
                mandatory: application === 'manual' ? false : mandatory,
                status,
              },
            }
          )
        );
      }

      const body = {
        branchId: targetBranch.branchId,
        name: name.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        itemType,
        priceMinor: parsedPrice,
        ...(taxRateBps !== null
          ? { taxRateBps, taxName: taxName.trim() || 'Tax' }
          : {}),
        application,
        mandatory: application === 'manual' ? false : mandatory,
        status,
      };
      const idempotencyKey = idem.resolveKey(body);
      return unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/catalog/items', {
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
      await queryClient.invalidateQueries({
        queryKey: ['tenant', tenantId, 'catalog'],
      });
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : 'Unable to save catalog item'
      );
    },
  });

  const toggleStatusMutation = useMutation({
    mutationFn: async (item: CatalogItem) => {
      const nextStatus: ItemStatus =
        item.status === 'active' ? 'inactive' : 'active';
      return unwrapApiResponse(
        await apiClient.PATCH('/v1/tenants/{tenantId}/catalog/items/{itemId}', {
          params: { path: { tenantId, itemId: item.itemId } },
          body: { status: nextStatus },
        })
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['tenant', tenantId, 'catalog'],
      });
    },
  });

  const items = itemsQuery.data?.data ?? [];

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)] sm:text-2xl">
            Products &amp; Services
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Configure branch-level registration fees, merchandise, supplements,
            and one-time services.
          </p>
        </div>
        {canWrite ? (
          <Button size="sm" onClick={openCreateDialog}>
            <Plus className="h-4 w-4" />
            Add item
          </Button>
        ) : null}
      </div>

      <SettingsSectionNav activeSection="catalog" />

      <Card className="min-w-0 overflow-hidden rounded-2xl shadow-md">
        <CardHeader className="border-b border-[var(--border-hairline)] pb-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-12">
            <div className="lg:col-span-3">
              <Label htmlFor="catalog-branch-filter" className="sr-only">
                Branch
              </Label>
              <Select
                id="catalog-branch-filter"
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
              >
                <option value="">All authorized branches</option>
                {authorizedBranches.map((branch) => (
                  <option key={branch.branchId} value={branch.branchId}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            </div>

            <div className="lg:col-span-2">
              <Label htmlFor="catalog-type-filter" className="sr-only">
                Category
              </Label>
              <Select
                id="catalog-type-filter"
                value={typeFilter}
                onChange={(e) =>
                  setTypeFilter(e.target.value as 'all' | ItemType)
                }
              >
                <option value="all">All categories</option>
                <option value="fee">Fee</option>
                <option value="product">Product</option>
                <option value="service">Service</option>
              </Select>
            </div>

            <div className="lg:col-span-2">
              <Label htmlFor="catalog-status-filter" className="sr-only">
                Status
              </Label>
              <Select
                id="catalog-status-filter"
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'all' | ItemStatus)
                }
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="all">All statuses</option>
              </Select>
            </div>

            <div className="relative lg:col-span-5">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--ink-muted)]" />
              <Input
                aria-label="Search catalog items"
                placeholder="Search items by name or description…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {itemsQuery.isLoading ? (
            <div className="space-y-3 p-6">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : itemsQuery.isError ? (
            <div className="p-6">
              <ErrorAlert
                title="Unable to load catalog"
                message={
                  itemsQuery.error instanceof Error
                    ? itemsQuery.error.message
                    : 'Please try again.'
                }
              />
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--surface-subtle)] text-[var(--ink-muted)]">
                <Package className="h-6 w-6" />
              </div>
              <div>
                <p className="text-sm font-medium text-[var(--ink-primary)]">
                  No catalog items found
                </p>
                <p className="mt-1 text-xs text-[var(--ink-muted)]">
                  Add registration fees, supplements, merchandise, or services
                  for this branch.
                </p>
              </div>
              {canWrite ? (
                <Button size="sm" onClick={openCreateDialog}>
                  <Plus className="h-4 w-4" />
                  Add first item
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)] text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Item</th>
                    <th className="px-4 py-3 font-medium">Branch</th>
                    <th className="px-4 py-3 font-medium">Category</th>
                    <th className="px-4 py-3 text-right font-medium">Price</th>
                    <th className="px-4 py-3 font-medium">Application</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    {canWrite ? (
                      <th className="px-4 py-3 text-right font-medium">
                        Actions
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {items.map((item) => {
                    const branchName =
                      branchById.get(item.branchId)?.name ?? item.branchId;
                    return (
                      <tr
                        key={item.itemId}
                        className="hover:bg-[var(--surface-subtle)]/50"
                      >
                        <td className="px-4 py-3">
                          <div className="font-medium text-[var(--ink-primary)]">
                            {item.name}
                          </div>
                          {item.description ? (
                            <div className="mt-0.5 text-xs text-[var(--ink-muted)]">
                              {item.description}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-xs text-[var(--ink-secondary)]">
                          {branchName}
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={TYPE_BADGE_TONE[item.itemType]}>
                            {ITEM_TYPE_LABELS[item.itemType]}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          <div className="font-medium text-[var(--ink-primary)]">
                            {formatMinorCurrency(
                              item.priceMinor,
                              item.currency
                            )}
                          </div>
                          {item.taxRateBps ? (
                            <div className="text-xs text-[var(--ink-muted)]">
                              +
                              {(item.taxRateBps / 100)
                                .toFixed(2)
                                .replace(/\.00$/, '')}
                              % {item.taxName || 'Tax'}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-medium text-[var(--ink-primary)]">
                              {APPLICATION_LABELS[item.application]}
                            </span>
                            {item.application !== 'manual' && item.mandatory ? (
                              <Badge tone="danger">Mandatory</Badge>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            tone={
                              item.status === 'active' ? 'success' : 'neutral'
                            }
                          >
                            {item.status === 'active' ? 'Active' : 'Inactive'}
                          </Badge>
                        </td>
                        {canWrite ? (
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => openEditDialog(item)}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                Edit
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={toggleStatusMutation.isPending}
                                onClick={() =>
                                  toggleStatusMutation.mutate(item)
                                }
                              >
                                <Power className="h-3.5 w-3.5" />
                                {item.status === 'active'
                                  ? 'Deactivate'
                                  : 'Activate'}
                              </Button>
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent
          title={editingItem ? 'Edit catalog item' : 'Add catalog item'}
          description="Branch-specific pricing and automatic fee rules for enrollments and standalone invoices."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setFormError(null);
              saveMutation.mutate();
            }}
            className="space-y-4"
          >
            {formError ? (
              <ErrorAlert title="Could not save item" message={formError} />
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="catalog-item-name">Name</Label>
                <Input
                  id="catalog-item-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Registration Fee, Protein Powder, Locker Fee"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="catalog-item-branch">Branch</Label>
                <Select
                  id="catalog-item-branch"
                  value={formBranchId}
                  disabled={Boolean(editingItem)}
                  onChange={(e) => setFormBranchId(e.target.value)}
                >
                  {authorizedBranches.map((branch) => (
                    <option key={branch.branchId} value={branch.branchId}>
                      {branch.name} ({branch.currency})
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="catalog-item-type">Type</Label>
                <Select
                  id="catalog-item-type"
                  value={itemType}
                  onChange={(e) => setItemType(e.target.value as ItemType)}
                >
                  <option value="fee">Fee</option>
                  <option value="product">Product</option>
                  <option value="service">Service</option>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="catalog-item-price">
                  Price (
                  {branchById.get(formBranchId)?.currency ??
                    activeBranch?.currency ??
                    'INR'}
                  )
                </Label>
                <Input
                  id="catalog-item-price"
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={priceMajor}
                  onChange={(e) => setPriceMajor(e.target.value)}
                  placeholder="200"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="catalog-item-status">Status</Label>
                <Select
                  id="catalog-item-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as ItemStatus)}
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="catalog-item-tax-rate">Tax % (optional)</Label>
                <Input
                  id="catalog-item-tax-rate"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={taxRatePercent}
                  onChange={(e) => setTaxRatePercent(e.target.value)}
                  placeholder="e.g. 18"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="catalog-item-tax-name">Tax label</Label>
                <Input
                  id="catalog-item-tax-name"
                  value={taxName}
                  onChange={(e) => setTaxName(e.target.value)}
                  placeholder="GST / VAT"
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="catalog-item-application">Application</Label>
                <Select
                  id="catalog-item-application"
                  value={application}
                  onChange={(e) => {
                    const next = e.target.value as ItemApplication;
                    setApplication(next);
                    if (next === 'manual') {
                      setMandatory(false);
                    }
                  }}
                >
                  <option value="manual">
                    Manual (added optionally on enrollment or invoice)
                  </option>
                  <option value="first_enrollment">
                    First enrollment (auto-added once per member across tenant)
                  </option>
                  <option value="every_enrollment">
                    Every enrollment (auto-added on every new enrollment)
                  </option>
                  <option value="renewal">
                    Renewal (auto-added on membership renewal)
                  </option>
                </Select>
              </div>

              {application !== 'manual' ? (
                <div className="sm:col-span-2">
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-sm">
                    <input
                      type="checkbox"
                      checked={mandatory}
                      onChange={(e) => setMandatory(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    <span className="text-[var(--ink-primary)]">
                      Mandatory — staff cannot remove this fee during checkout
                    </span>
                  </label>
                </div>
              ) : null}

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="catalog-item-description">
                  Description (optional)
                </Label>
                <Input
                  id="catalog-item-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Short description shown to staff"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDialogOpen(false)}
                disabled={saveMutation.isPending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending
                  ? 'Saving…'
                  : editingItem
                    ? 'Save changes'
                    : 'Create item'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
