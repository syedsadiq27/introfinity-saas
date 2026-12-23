'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  MessageSquare,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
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
  formatMinorToMajorInput,
  formatStatusLabel,
  parseMajorToMinor,
} from '@saas/ui';
import { BillingWorkspaceHeader } from '@/components/billing/BillingWorkspaceHeader';
import {
  CustomerCombobox,
  type CustomerComboboxOption,
} from '@/components/customer-combobox';
import { PdfDownloadButton } from '@/components/pdf-download-button';
import { WhatsAppShareDialog } from '@/components/whatsapp-share-dialog';
import { useIdempotencyKey } from '@/hooks/use-idempotency-key';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type InvoiceStatusFilter =
  'all' | 'open' | 'issued' | 'partially_paid' | 'paid' | 'void';

type DraftLineItem = {
  id: string;
  description: string;
  quantity: string;
  unitPriceMajor: string;
  taxRatePercent: string;
};

function parseInvoiceStatus(raw: string | null): InvoiceStatusFilter {
  if (
    raw === 'open' ||
    raw === 'issued' ||
    raw === 'partially_paid' ||
    raw === 'paid' ||
    raw === 'void'
  ) {
    return raw;
  }
  return 'all';
}

export default function BillingInvoicesPage() {
  const { apiClient } = useAuth();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can, authorizedBranches } = useTenantPermissions();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const idem = useIdempotencyKey();

  const [statusFilter, setStatusFilter] = React.useState<InvoiceStatusFilter>(
    () => parseInvoiceStatus(searchParams.get('status'))
  );
  const [customerFilter, setCustomerFilter] = React.useState(
    () => searchParams.get('customerId') ?? ''
  );
  const [searchInput, setSearchInput] = React.useState(
    () => searchParams.get('q') ?? ''
  );
  const [appliedSearch, setAppliedSearch] = React.useState(() =>
    (searchParams.get('q') ?? '').trim()
  );
  const [fromDate, setFromDate] = React.useState(
    () => searchParams.get('from') ?? ''
  );
  const [toDate, setToDate] = React.useState(
    () => searchParams.get('to') ?? ''
  );
  const [cursorStack, setCursorStack] = React.useState<string[]>([]);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [waInvoiceTarget, setWaInvoiceTarget] = React.useState<{
    customerId: string;
    invoiceId: string;
  } | null>(null);

  const [customerId, setCustomerId] = React.useState('');
  const [selectedCustomerOpt, setSelectedCustomerOpt] =
    React.useState<CustomerComboboxOption | null>(null);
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

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedSearch(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const urlStatusParam = searchParams.get('status');
  const prevUrlStatusRef = React.useRef(urlStatusParam);
  React.useEffect(() => {
    if (prevUrlStatusRef.current !== urlStatusParam) {
      prevUrlStatusRef.current = urlStatusParam;
      setStatusFilter(parseInvoiceStatus(urlStatusParam));
    }
  }, [urlStatusParam]);

  React.useEffect(() => {
    const params = new URLSearchParams();
    if (statusFilter !== 'all') {
      params.set('status', statusFilter);
    }
    if (customerFilter) {
      params.set('customerId', customerFilter);
    }
    if (appliedSearch) {
      params.set('q', appliedSearch);
    }
    if (fromDate) {
      params.set('from', fromDate);
    }
    if (toDate) {
      params.set('to', toDate);
    }
    const qs = params.toString();
    const currentQs =
      typeof window !== 'undefined'
        ? window.location.search.replace(/^\?/, '')
        : '';
    if (qs !== currentQs) {
      router.replace(
        qs
          ? `/t/${tenantId}/billing/invoices?${qs}`
          : `/t/${tenantId}/billing/invoices`,
        { scroll: false }
      );
    }
  }, [
    statusFilter,
    customerFilter,
    appliedSearch,
    fromDate,
    toDate,
    router,
    tenantId,
  ]);

  const currentCursor =
    cursorStack.length > 0 ? cursorStack[cursorStack.length - 1] : undefined;

  React.useEffect(() => {
    setCursorStack([]);
  }, [
    selectedBranchId,
    statusFilter,
    customerFilter,
    appliedSearch,
    fromDate,
    toDate,
  ]);

  const [catalogSearch, setCatalogSearch] = React.useState('');

  const invoiceBranchId =
    selectedCustomerOpt?.branchId ??
    selectedBranchId ??
    authorizedBranches[0]?.branchId ??
    undefined;

  const catalogItemsQuery = useQuery({
    queryKey: keys.catalogItems({
      branchId: invoiceBranchId,
      status: 'active',
      limit: 100,
    }),
    enabled:
      createOpen && Boolean(invoiceBranchId) && can('tenant:catalog:read'),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/catalog/items', {
          params: {
            path: { tenantId },
            query: {
              branchId: invoiceBranchId,
              status: 'active',
              limit: 100,
            },
          },
        })
      ),
  });

  const filteredCatalogItems = React.useMemo(() => {
    const all = catalogItemsQuery.data?.data ?? [];
    const term = catalogSearch.trim().toLowerCase();
    if (!term) {
      return all.slice(0, 8);
    }
    return all
      .filter((item) =>
        `${item.name} ${item.description ?? ''} ${item.itemType}`
          .toLowerCase()
          .includes(term)
      )
      .slice(0, 8);
  }, [catalogItemsQuery.data?.data, catalogSearch]);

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
      q: appliedSearch || undefined,
      from: fromDate || undefined,
      to: toDate || undefined,
      cursor: currentCursor,
      limit: 20,
    }),
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/invoices', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              status: statusFilter === 'all' ? undefined : statusFilter,
              customerId: customerFilter || undefined,
              q: appliedSearch || undefined,
              from: fromDate || undefined,
              to: toDate || undefined,
              cursor: currentCursor,
              limit: 20,
            },
          },
        })
      ),
  });

  const branchMap = React.useMemo(
    () => new Map(authorizedBranches.map((b) => [b.branchId, b])),
    [authorizedBranches]
  );
  const selectedBranch = selectedCustomerOpt
    ? branchMap.get(selectedCustomerOpt.branchId)
    : selectedBranchId
      ? branchMap.get(selectedBranchId)
      : undefined;
  const selectedCurrency = selectedBranch?.currency ?? 'USD';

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
  const summary = invoicesSummaryQuery.data?.summary;

  const hasFilters =
    statusFilter !== 'all' ||
    Boolean(customerFilter) ||
    Boolean(appliedSearch) ||
    Boolean(fromDate) ||
    Boolean(toDate);

  const statusTabs: Array<{
    id: InvoiceStatusFilter;
    label: string;
    count?: number;
  }> = [
    { id: 'all', label: 'All', count: summary?.totalInvoiceCount },
    { id: 'open', label: 'Open Dues', count: summary?.openInvoiceCount },
    { id: 'issued', label: 'Issued' },
    { id: 'partially_paid', label: 'Partially Paid' },
    { id: 'paid', label: 'Paid', count: summary?.paidInvoiceCount },
    { id: 'void', label: 'Void' },
  ];

  return (
    <div className="min-w-0 space-y-6">
      <BillingWorkspaceHeader
        activeSection={statusFilter === 'open' ? 'dues' : 'invoices'}
        title={statusFilter === 'open' ? 'Outstanding Dues' : 'Invoices'}
        description={
          statusFilter === 'open'
            ? 'Unpaid and partially paid invoices awaiting collection.'
            : 'Track open receivables, issue manual invoices, collect payments, and share PDF invoices.'
        }
        openDuesCount={summary?.openInvoiceCount}
        actions={
          can('tenant:invoices:write') ? (
            <Button
              size="sm"
              onClick={() => {
                idem.resetKey();
                createMutation.reset();
                setCustomerId(customerFilter || '');
                setSelectedCustomerOpt(null);
                setDueDate('');
                setNotes('');
                setCatalogSearch('');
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
          ) : null
        }
      />

      <Card className="min-w-0 overflow-hidden">
        <div className="space-y-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5">
              {statusTabs.map((tab) => (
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
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-12">
            <div className="relative lg:col-span-3">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--ink-muted)]" />
              <Input
                aria-label="Search invoices by number or member"
                placeholder="Invoice # or member name…"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="h-9 pl-8 pr-7 text-xs"
              />
              {searchInput ? (
                <button
                  type="button"
                  aria-label="Clear invoice search"
                  onClick={() => {
                    setSearchInput('');
                    setAppliedSearch('');
                  }}
                  className="absolute right-2 top-2.5 cursor-pointer text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>

            <div className="lg:col-span-4">
              <CustomerCombobox
                ariaLabel="Filter invoices by member"
                tenantId={tenantId}
                branchId={selectedBranchId}
                value={customerFilter}
                onChange={(nextId) => setCustomerFilter(nextId)}
                placeholder="Filter by member…"
                allowClear
              />
            </div>

            <div className="flex items-center gap-2 lg:col-span-4">
              <Input
                aria-label="From date"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="h-9 text-xs"
              />
              <span className="text-xs text-[var(--ink-muted)]">to</span>
              <Input
                aria-label="To date"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="h-9 text-xs"
              />
            </div>

            <div className="flex items-center justify-end lg:col-span-1">
              {hasFilters ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setStatusFilter('all');
                    setCustomerFilter('');
                    setSearchInput('');
                    setAppliedSearch('');
                    setFromDate('');
                    setToDate('');
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Clear
                </Button>
              ) : null}
            </div>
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
              description={
                hasFilters
                  ? 'No invoices match your active filters.'
                  : 'Invoices created via membership enrollment or manual billing will appear here.'
              }
            />
          </div>
        ) : (
          <>
            {summary && summary.totalInvoiceCount > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/50 px-4 py-2.5 text-xs text-[var(--ink-muted)]">
                <div className="flex flex-wrap items-center gap-3 tabular-nums">
                  <span>
                    <strong className="text-[var(--ink-primary)]">
                      {summary.openInvoiceCount}
                    </strong>{' '}
                    open
                  </span>
                  <span>
                    <strong className="text-[var(--ink-primary)]">
                      {summary.paidInvoiceCount}
                    </strong>{' '}
                    paid
                  </span>
                  <span>
                    <strong className="text-[var(--ink-primary)]">
                      {summary.totalInvoiceCount}
                    </strong>{' '}
                    total
                  </span>
                </div>
                {summary.openReceivablesByCurrency.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 font-medium tabular-nums text-amber-800">
                    <span>Open receivables:</span>
                    {summary.openReceivablesByCurrency.map((entry) => (
                      <span key={entry.currency}>
                        {formatMinorCurrency(entry.amountMinor, entry.currency)}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Invoice #</th>
                    <th className="px-4 py-3">Member</th>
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
                      <td className="whitespace-nowrap px-5 py-3.5 font-mono text-xs font-medium">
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
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs text-[var(--ink-muted)]">
                        {formatCalendarDate(inv.effectiveDate)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right text-xs font-medium tabular-nums">
                        {formatMinorCurrency(inv.totalMinor, inv.currency)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right text-xs font-medium tabular-nums">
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
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <Badge
                          className="whitespace-nowrap"
                          tone={
                            inv.status === 'paid'
                              ? 'success'
                              : inv.status === 'void'
                                ? 'neutral'
                                : 'warning'
                          }
                        >
                          {formatStatusLabel(inv.status)}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <PdfDownloadButton
                            tenantId={tenantId}
                            target={{
                              kind: 'invoice',
                              invoiceId: inv.invoiceId,
                            }}
                            label="PDF"
                            mode="download"
                            variant="ghost"
                            size="sm"
                          />
                          {can('tenant:notifications:send') ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setWaInvoiceTarget({
                                  customerId: inv.customerId,
                                  invoiceId: inv.invoiceId,
                                })
                              }
                            >
                              <MessageSquare className="h-3.5 w-3.5" />
                            </Button>
                          ) : null}
                          <Button asChild variant="secondary" size="sm">
                            <Link
                              href={`${base}/billing/invoices/${inv.invoiceId}`}
                            >
                              {inv.balanceDueMinor > 0 && inv.status !== 'void'
                                ? 'Collect'
                                : 'View'}
                            </Link>
                          </Button>
                        </div>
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
                      className="shrink-0 whitespace-nowrap"
                    >
                      {formatStatusLabel(inv.status)}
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

                  <div className="flex items-center justify-end gap-1.5">
                    <PdfDownloadButton
                      tenantId={tenantId}
                      target={{ kind: 'invoice', invoiceId: inv.invoiceId }}
                      label="PDF"
                      mode="download"
                      variant="ghost"
                      size="sm"
                    />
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
              <span>
                Page {cursorStack.length + 1} · Showing {invoices.length}{' '}
                invoices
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

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent
          title="Issue Manual Invoice"
          description="Totals and taxes are calculated automatically on the server."
          className="max-h-[90vh] max-w-xl overflow-y-auto"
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
                <Label htmlFor="inv-customer">Member</Label>
                <CustomerCombobox
                  id="inv-customer"
                  ariaLabel="Select member for invoice"
                  tenantId={tenantId}
                  branchId={selectedBranchId}
                  status="active"
                  value={customerId}
                  onChange={(nextId, opt) => {
                    setCustomerId(nextId);
                    setSelectedCustomerOpt(opt ?? null);
                  }}
                />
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

            {can('tenant:catalog:read') &&
            (catalogItemsQuery.data?.data.length ?? 0) > 0 ? (
              <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor="inv-catalog-search">
                    Add from Product &amp; Service Catalog
                  </Label>
                  <div className="relative w-full sm:w-56">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--ink-muted)]" />
                    <Input
                      id="inv-catalog-search"
                      placeholder="Search catalog…"
                      value={catalogSearch}
                      onChange={(e) => setCatalogSearch(e.target.value)}
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {filteredCatalogItems.map((catItem) => (
                    <button
                      key={catItem.itemId}
                      type="button"
                      onClick={() => {
                        const major = formatMinorToMajorInput(
                          catItem.priceMinor,
                          catItem.currency
                        );
                        const taxPct = catItem.taxRateBps
                          ? String(catItem.taxRateBps / 100)
                          : '';
                        setLineItems((prev) => {
                          const isOnlyBlank =
                            prev.length === 1 &&
                            !prev[0]!.description.trim() &&
                            !prev[0]!.unitPriceMajor.trim();
                          if (isOnlyBlank) {
                            return [
                              {
                                id: prev[0]!.id,
                                description: catItem.name,
                                quantity: '1',
                                unitPriceMajor: major,
                                taxRatePercent: taxPct,
                              },
                            ];
                          }
                          const existingIdx = prev.findIndex(
                            (l) =>
                              l.description.trim().toLowerCase() ===
                                catItem.name.trim().toLowerCase() &&
                              l.unitPriceMajor === major
                          );
                          if (existingIdx >= 0) {
                            return prev.map((l, i) =>
                              i === existingIdx
                                ? {
                                    ...l,
                                    quantity: String(
                                      (Number.parseInt(l.quantity, 10) || 1) + 1
                                    ),
                                  }
                                : l
                            );
                          }
                          return [
                            ...prev,
                            {
                              id: `line-${Date.now()}-${prev.length}`,
                              description: catItem.name,
                              quantity: '1',
                              unitPriceMajor: major,
                              taxRatePercent: taxPct,
                            },
                          ];
                        });
                      }}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2.5 py-1 text-xs font-medium text-[var(--ink-primary)] transition hover:border-[var(--brand-primary)] hover:bg-[var(--brand-subtle)]/40"
                    >
                      <Plus className="h-3 w-3 text-[var(--brand-primary)]" />
                      <span>{catItem.name}</span>
                      <span className="tabular-nums text-[var(--ink-muted)]">
                        {formatMinorCurrency(
                          catItem.priceMinor,
                          catItem.currency
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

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

      <WhatsAppShareDialog
        open={Boolean(waInvoiceTarget)}
        onOpenChange={(next) => {
          if (!next) {
            setWaInvoiceTarget(null);
          }
        }}
        tenantId={tenantId}
        customerId={waInvoiceTarget?.customerId ?? ''}
        templateKey="invoice_summary"
        contextKind="invoice"
        contextId={waInvoiceTarget?.invoiceId}
        includeDocumentShare
        documentKind="invoice"
        documentId={waInvoiceTarget?.invoiceId}
        title="Share Invoice via WhatsApp"
      />
    </div>
  );
}
