'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  ApiClientError,
  tenantQueryKeys,
  unwrapApiResponse,
} from '@saas/api-client';
import {
  Badge,
  Button,
  Card,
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
  formatMinorCurrency,
  parseMajorToMinor,
} from '@saas/ui';
import { useIdempotencyKey } from '@/hooks/use-idempotency-key';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type InvoiceStatusFilter =
  'all' | 'issued' | 'partially_paid' | 'paid' | 'void';

type DraftLineItem = {
  id: string;
  description: string;
  quantity: string;
  unitPriceMajor: string;
  taxRatePercent: string;
};

export default function BillingInvoicesPage() {
  const { apiClient } = useAuth();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can } = useTenantPermissions();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const idem = useIdempotencyKey();

  const initialCustomerId = searchParams.get('customerId') ?? '';
  const [statusFilter, setStatusFilter] =
    React.useState<InvoiceStatusFilter>('all');
  const [customerFilter, setCustomerFilter] = React.useState(initialCustomerId);
  const [cursorStack, setCursorStack] = React.useState<string[]>([]);
  const [createOpen, setCreateOpen] = React.useState(false);

  const [customerId, setCustomerId] = React.useState(initialCustomerId);
  const [invoicePrefix, setInvoicePrefix] = React.useState('');
  const [dueDate, setDueDate] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [taxMode, setTaxMode] = React.useState<'exclusive' | 'inclusive'>(
    'exclusive'
  );
  const [lineItems, setLineItems] = React.useState<DraftLineItem[]>([
    {
      id: 'line-1',
      description: '',
      quantity: '1',
      unitPriceMajor: '',
      taxRatePercent: '',
    },
  ]);

  const currentCursor =
    cursorStack.length > 0 ? cursorStack[cursorStack.length - 1] : undefined;

  React.useEffect(() => {
    setCursorStack([]);
  }, [selectedBranchId, statusFilter, customerFilter]);

  const branchesQuery = useQuery({
    queryKey: keys.branches({ status: 'active' }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/branches', {
          params: {
            path: { tenantId },
            query: { status: 'active', limit: 50 },
          },
        })
      ),
  });

  const customersQuery = useQuery({
    queryKey: keys.customers({
      branchId: selectedBranchId ?? undefined,
      status: 'active',
      limit: 100,
    }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/customers', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              status: 'active',
              limit: 100,
            },
          },
        })
      ),
  });

  const invoicesSummaryQuery = useQuery({
    queryKey: keys.invoicesSummary({
      branchId: selectedBranchId ?? undefined,
    }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/invoices/summary', {
          params: {
            path: { tenantId },
            query: { branchId: selectedBranchId ?? undefined },
          },
        })
      ),
  });

  const invoicesQuery = useQuery({
    queryKey: keys.invoices({
      branchId: selectedBranchId ?? undefined,
      status: statusFilter === 'all' ? undefined : statusFilter,
      customerId: customerFilter || undefined,
      cursor: currentCursor,
      limit: 20,
    }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/invoices', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              status: statusFilter === 'all' ? undefined : statusFilter,
              customerId: customerFilter || undefined,
              cursor: currentCursor,
              limit: 20,
            },
          },
        })
      ),
  });

  const branches = branchesQuery.data?.data ?? [];
  const branchMap = React.useMemo(
    () => new Map(branches.map((b) => [b.branchId, b])),
    [branches]
  );
  const customers = customersQuery.data?.data ?? [];
  const selectedCustomer = customers.find((c) => c.customerId === customerId);
  const selectedBranch = selectedCustomer
    ? branchMap.get(selectedCustomer.branchId)
    : undefined;
  const selectedCurrency = selectedBranch?.currency ?? 'USD';

  React.useEffect(() => {
    if (selectedBranch?.code) {
      setInvoicePrefix(selectedBranch.code.toUpperCase().slice(0, 12));
    }
  }, [selectedBranch?.code]);

  const createMutation = useMutation({
    mutationFn: async () => {
      if (!customerId) {
        throw new Error('Select a customer');
      }
      const parsedItems = lineItems.map((item) => {
        const desc = item.description.trim();
        if (!desc) {
          throw new Error('Every line item requires a description');
        }
        const qty = Number(item.quantity);
        if (!Number.isInteger(qty) || qty < 1) {
          throw new Error('Quantity must be a positive integer');
        }
        const unitPriceMinor = parseMajorToMinor(
          item.unitPriceMajor,
          selectedCurrency
        );
        if (unitPriceMinor === null || unitPriceMinor < 0) {
          throw new Error('Enter a valid unit price');
        }
        const taxRate = item.taxRatePercent.trim()
          ? Number(item.taxRatePercent.trim())
          : 0;
        if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
          throw new Error('Tax rate must be between 0 and 100%');
        }
        return {
          description: desc,
          quantity: qty,
          unitPriceMinor,
          ...(taxRate > 0
            ? {
                taxMode,
                taxComponents: [
                  {
                    code: 'TAX',
                    name: 'Tax',
                    rateBps: Math.round(taxRate * 100),
                  },
                ],
              }
            : {}),
        };
      });

      const body = {
        customerId,
        ...(invoicePrefix.trim()
          ? { invoicePrefix: invoicePrefix.trim().toUpperCase().slice(0, 12) }
          : {}),
        ...(dueDate ? { dueDate } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        lineItems: parsedItems,
      };
      const idempotencyKey = idem.resolveKey(body);
      return unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/billing/invoices', {
          params: {
            path: { tenantId },
            header: { 'Idempotency-Key': idempotencyKey },
          },
          body,
        })
      );
    },
    onSuccess: async (res) => {
      idem.resetKey();
      setCreateOpen(false);
      await queryClient.invalidateQueries({ queryKey: keys.all });
      router.push(`/t/${tenantId}/billing/invoices/${res.invoice.invoiceId}`);
    },
  });

  const invoices = invoicesQuery.data?.data ?? [];
  const nextCursor = invoicesQuery.data?.page.nextCursor ?? null;
  const base = `/t/${tenantId}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Invoices
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            Immutable invoices, receivables, and direct access to payment
            collection and credit adjustments.
          </p>
        </div>
        {can('tenant:invoices:write') ? (
          <Button
            size="sm"
            onClick={() => {
              idem.resetKey();
              createMutation.reset();
              setCustomerId(customerFilter || customers[0]?.customerId || '');
              setDueDate('');
              setNotes('');
              setLineItems([
                {
                  id: `line-${Date.now()}`,
                  description: '',
                  quantity: '1',
                  unitPriceMajor: '',
                  taxRatePercent: '',
                },
              ]);
              setCreateOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Issue invoice
          </Button>
        ) : null}
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="inline-flex flex-wrap rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5">
            {(['all', 'issued', 'partially_paid', 'paid', 'void'] as const).map(
              (tab) => (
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
                  {tab.replace('_', ' ')}
                </button>
              )
            )}
          </div>

          <div className="flex items-center gap-2">
            <Select
              aria-label="Filter by customer"
              value={customerFilter}
              onChange={(e) => setCustomerFilter(e.target.value)}
              className="h-8 w-52 text-xs"
            >
              <option value="">All customers</option>
              {customers.map((c) => (
                <option key={c.customerId} value={c.customerId}>
                  {c.fullName}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {invoicesQuery.isError ? (
          <div className="p-5">
            <ErrorAlert
              title="Unable to load invoices"
              message={invoicesQuery.error.message}
              code={
                invoicesQuery.error instanceof ApiClientError
                  ? invoicesQuery.error.code
                  : undefined
              }
            />
          </div>
        ) : invoicesQuery.isLoading ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : invoices.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<FileText className="h-5 w-5" />}
              title="No invoices found"
              description="Invoices created via membership enrollment or manual billing will appear here."
            />
          </div>
        ) : (
          <>
            {invoicesSummaryQuery.data?.summary &&
            invoicesSummaryQuery.data.summary.totalInvoiceCount > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/50 px-4 py-2.5 text-xs text-[var(--ink-muted)]">
                <div className="flex flex-wrap items-center gap-3 tabular-nums">
                  <span>
                    <strong className="text-[var(--ink-primary)]">
                      {invoicesSummaryQuery.data.summary.openInvoiceCount}
                    </strong>{' '}
                    open
                  </span>
                  <span>
                    <strong className="text-[var(--ink-primary)]">
                      {invoicesSummaryQuery.data.summary.paidInvoiceCount}
                    </strong>{' '}
                    paid
                  </span>
                  <span>
                    <strong className="text-[var(--ink-primary)]">
                      {invoicesSummaryQuery.data.summary.totalInvoiceCount}
                    </strong>{' '}
                    total
                  </span>
                </div>
                {invoicesSummaryQuery.data.summary.openReceivablesByCurrency
                  .length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 font-medium tabular-nums text-amber-800">
                    <span>Open receivables:</span>
                    {invoicesSummaryQuery.data.summary.openReceivablesByCurrency.map(
                      (entry) => (
                        <span key={entry.currency}>
                          {formatMinorCurrency(
                            entry.amountMinor,
                            entry.currency
                          )}
                        </span>
                      )
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Invoice #</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Balance Due</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {invoices.map((inv) => (
                    <tr
                      key={inv.invoiceId}
                      className="transition-colors hover:bg-[var(--surface-canvas)]/60"
                    >
                      <td className="px-5 py-3.5 font-mono text-xs font-medium">
                        <Link
                          href={`${base}/billing/invoices/${inv.invoiceId}`}
                          className="text-[var(--ink-primary)] hover:text-[var(--brand-primary)] hover:underline"
                        >
                          {inv.invoiceNumber}
                        </Link>
                      </td>
                      <td className="px-4 py-3.5">
                        <Link
                          href={`${base}/customers/${inv.customerId}`}
                          className="text-sm font-medium text-[var(--ink-primary)] hover:underline"
                        >
                          {inv.customerSnapshot.fullName}
                        </Link>
                        <p className="text-xs text-[var(--ink-muted)]">
                          {branchMap.get(inv.branchId)?.name ?? inv.branchId}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[var(--ink-muted)]">
                        {formatCalendarDate(inv.effectiveDate)}
                      </td>
                      <td className="px-4 py-3.5 text-right text-xs font-medium tabular-nums">
                        {formatMinorCurrency(inv.totalMinor, inv.currency)}
                      </td>
                      <td className="px-4 py-3.5 text-right text-xs font-medium tabular-nums">
                        <span
                          className={
                            inv.balanceDueMinor > 0
                              ? 'text-amber-700'
                              : 'text-[var(--ink-muted)]'
                          }
                        >
                          {formatMinorCurrency(
                            inv.balanceDueMinor,
                            inv.currency
                          )}
                        </span>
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
                        <Button asChild variant="secondary" size="sm">
                          <Link
                            href={`${base}/billing/invoices/${inv.invoiceId}`}
                          >
                            {inv.balanceDueMinor > 0 && inv.status !== 'void'
                              ? 'Collect'
                              : 'View'}
                          </Link>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="divide-y divide-[var(--border-hairline)] md:hidden">
              {invoices.map((inv) => (
                <div key={inv.invoiceId} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link
                        href={`${base}/billing/invoices/${inv.invoiceId}`}
                        className="block truncate font-mono text-xs font-semibold text-[var(--ink-primary)] hover:text-[var(--brand-primary)]"
                      >
                        {inv.invoiceNumber}
                      </Link>
                      <Link
                        href={`${base}/customers/${inv.customerId}`}
                        className="block truncate text-sm font-medium text-[var(--ink-secondary)]"
                      >
                        {inv.customerSnapshot.fullName}
                      </Link>
                    </div>
                    <Badge
                      tone={
                        inv.status === 'paid'
                          ? 'success'
                          : inv.status === 'void'
                            ? 'neutral'
                            : 'warning'
                      }
                      className="shrink-0"
                    >
                      {inv.status.replace('_', ' ')}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-canvas)] px-3 py-2 text-xs">
                    <span className="text-[var(--ink-muted)]">
                      {formatCalendarDate(inv.effectiveDate)} ·{' '}
                      {branchMap.get(inv.branchId)?.name ?? inv.branchId}
                    </span>
                    <div className="text-right tabular-nums">
                      <span className="font-semibold text-[var(--ink-primary)]">
                        {formatMinorCurrency(inv.totalMinor, inv.currency)}
                      </span>
                      {inv.balanceDueMinor > 0 ? (
                        <span className="ml-2 text-amber-700">
                          Due{' '}
                          {formatMinorCurrency(
                            inv.balanceDueMinor,
                            inv.currency
                          )}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <Button asChild variant="secondary" size="sm">
                      <Link href={`${base}/billing/invoices/${inv.invoiceId}`}>
                        {inv.balanceDueMinor > 0 && inv.status !== 'void'
                          ? 'Collect'
                          : 'View'}
                      </Link>
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-5 py-3 text-xs text-[var(--ink-muted)]">
              <span>Showing {invoices.length} invoices</span>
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

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent
          title="Issue Manual Invoice"
          description="All tax, subtotal, and total calculations are computed authoritatively by the billing ledger backend."
          className="max-w-xl max-h-[90vh] overflow-y-auto"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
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
              />
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="inv-customer">Customer</Label>
                <Select
                  id="inv-customer"
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  required
                >
                  <option value="">Select customer…</option>
                  {customers.map((c) => (
                    <option key={c.customerId} value={c.customerId}>
                      {c.fullName}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-due-date">Due Date (optional)</Label>
                <Input
                  id="inv-due-date"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="inv-tax-mode">Tax Mode</Label>
                <Select
                  id="inv-tax-mode"
                  value={taxMode}
                  onChange={(e) =>
                    setTaxMode(e.target.value as 'exclusive' | 'inclusive')
                  }
                >
                  <option value="exclusive">Exclusive</option>
                  <option value="inclusive">Inclusive</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-prefix">Invoice Prefix (optional)</Label>
                <Input
                  id="inv-prefix"
                  value={invoicePrefix}
                  maxLength={12}
                  onChange={(e) =>
                    setInvoicePrefix(e.target.value.toUpperCase())
                  }
                  placeholder="INV"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Line Items ({selectedCurrency})</Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setLineItems((prev) => [
                      ...prev,
                      {
                        id: `line-${Date.now()}-${prev.length}`,
                        description: '',
                        quantity: '1',
                        unitPriceMajor: '',
                        taxRatePercent: '',
                      },
                    ])
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add line
                </Button>
              </div>
              {lineItems.map((item, idx) => (
                <div
                  key={item.id}
                  className="grid gap-2 rounded-lg border border-[var(--border-hairline)] p-3 sm:grid-cols-12"
                >
                  <div className="sm:col-span-5">
                    <Input
                      aria-label={`Line ${idx + 1} description`}
                      placeholder="Description (e.g. Personal Training)"
                      value={item.description}
                      onChange={(e) =>
                        setLineItems((prev) =>
                          prev.map((l) =>
                            l.id === item.id
                              ? { ...l, description: e.target.value }
                              : l
                          )
                        )
                      }
                      required
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Input
                      aria-label={`Line ${idx + 1} quantity`}
                      type="number"
                      min="1"
                      placeholder="Qty"
                      value={item.quantity}
                      onChange={(e) =>
                        setLineItems((prev) =>
                          prev.map((l) =>
                            l.id === item.id
                              ? { ...l, quantity: e.target.value }
                              : l
                          )
                        )
                      }
                      required
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Input
                      aria-label={`Line ${idx + 1} unit price`}
                      type="number"
                      step="any"
                      min="0"
                      placeholder="Price"
                      value={item.unitPriceMajor}
                      onChange={(e) =>
                        setLineItems((prev) =>
                          prev.map((l) =>
                            l.id === item.id
                              ? { ...l, unitPriceMajor: e.target.value }
                              : l
                          )
                        )
                      }
                      required
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Input
                      aria-label={`Line ${idx + 1} tax percent`}
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      placeholder="Tax %"
                      value={item.taxRatePercent}
                      onChange={(e) =>
                        setLineItems((prev) =>
                          prev.map((l) =>
                            l.id === item.id
                              ? { ...l, taxRatePercent: e.target.value }
                              : l
                          )
                        )
                      }
                    />
                  </div>
                  <div className="flex items-center justify-end sm:col-span-1">
                    {lineItems.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label="Remove line"
                        onClick={() =>
                          setLineItems((prev) =>
                            prev.filter((l) => l.id !== item.id)
                          )
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="inv-notes">Notes (optional)</Label>
              <Textarea
                id="inv-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional invoice notes"
              />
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
                {createMutation.isPending ? 'Issuing…' : 'Issue invoice'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
