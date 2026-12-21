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
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  MessageSquare,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  Undo2,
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
  formatCalendarDate,
  formatDateTime,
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

type FinancialTab =
  'payments' | 'historical_receipts' | 'credit_notes' | 'refunds' | 'ledger';
type PaymentMethod = 'cash' | 'upi' | 'card' | 'bank_transfer' | 'other';
type ResolutionFilter =
  | 'all'
  | 'linked'
  | 'unresolved_orphan_customer'
  | 'unresolved_quarantined_customer';

function parseTab(raw: string | null): FinancialTab {
  if (
    raw === 'historical_receipts' ||
    raw === 'credit_notes' ||
    raw === 'refunds' ||
    raw === 'ledger'
  ) {
    return raw;
  }
  return 'payments';
}

function parseMethod(raw: string | null): 'all' | PaymentMethod {
  if (
    raw === 'cash' ||
    raw === 'upi' ||
    raw === 'card' ||
    raw === 'bank_transfer' ||
    raw === 'other'
  ) {
    return raw;
  }
  return 'all';
}

export default function BillingPaymentsPage() {
  const { apiClient } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can, authorizedBranches } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const payIdem = useIdempotencyKey();
  const revIdem = useIdempotencyKey();
  const refundIdem = useIdempotencyKey();

  const [tab, setTab] = React.useState<FinancialTab>(() =>
    parseTab(searchParams.get('tab'))
  );
  const [customerFilter, setCustomerFilter] = React.useState(
    () => searchParams.get('customerId') ?? ''
  );
  const [methodFilter, setMethodFilter] = React.useState<'all' | PaymentMethod>(
    () => parseMethod(searchParams.get('method'))
  );
  const [statusFilter, setStatusFilter] = React.useState<
    'all' | 'posted' | 'reversed'
  >(() =>
    searchParams.get('status') === 'posted' ||
    searchParams.get('status') === 'reversed'
      ? (searchParams.get('status') as 'posted' | 'reversed')
      : 'all'
  );
  const [fromDate, setFromDate] = React.useState(
    () => searchParams.get('from') ?? ''
  );
  const [toDate, setToDate] = React.useState(
    () => searchParams.get('to') ?? ''
  );
  const [searchInput, setSearchInput] = React.useState(
    () => searchParams.get('q') ?? ''
  );
  const [appliedSearch, setAppliedSearch] = React.useState(() =>
    (searchParams.get('q') ?? '').trim()
  );
  const [resolutionFilter, setResolutionFilter] =
    React.useState<ResolutionFilter>('all');

  const [paymentsCursorStack, setPaymentsCursorStack] = React.useState<
    string[]
  >([]);
  const [historicalCursorStack, setHistoricalCursorStack] = React.useState<
    string[]
  >([]);
  const [creditNotesCursorStack, setCreditNotesCursorStack] = React.useState<
    string[]
  >([]);
  const [refundsCursorStack, setRefundsCursorStack] = React.useState<string[]>(
    []
  );
  const [ledgerCursorStack, setLedgerCursorStack] = React.useState<string[]>(
    []
  );

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedSearch(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const urlTabParam = searchParams.get('tab');
  const prevUrlTabRef = React.useRef(urlTabParam);
  React.useEffect(() => {
    if (prevUrlTabRef.current !== urlTabParam) {
      prevUrlTabRef.current = urlTabParam;
      setTab(parseTab(urlTabParam));
    }
  }, [urlTabParam]);

  React.useEffect(() => {
    const params = new URLSearchParams();
    if (tab !== 'payments') {
      params.set('tab', tab);
    }
    if (customerFilter) {
      params.set('customerId', customerFilter);
    }
    if (methodFilter !== 'all') {
      params.set('method', methodFilter);
    }
    if (statusFilter !== 'all') {
      params.set('status', statusFilter);
    }
    if (fromDate) {
      params.set('from', fromDate);
    }
    if (toDate) {
      params.set('to', toDate);
    }
    if (appliedSearch) {
      params.set('q', appliedSearch);
    }
    const qs = params.toString();
    const currentQs =
      typeof window !== 'undefined'
        ? window.location.search.replace(/^\?/, '')
        : '';
    if (qs !== currentQs) {
      router.replace(
        qs
          ? `/t/${tenantId}/billing/payments?${qs}`
          : `/t/${tenantId}/billing/payments`,
        { scroll: false }
      );
    }
  }, [
    tab,
    customerFilter,
    methodFilter,
    statusFilter,
    fromDate,
    toDate,
    appliedSearch,
    router,
    tenantId,
  ]);

  React.useEffect(() => {
    setPaymentsCursorStack([]);
    setHistoricalCursorStack([]);
    setCreditNotesCursorStack([]);
    setRefundsCursorStack([]);
    setLedgerCursorStack([]);
  }, [
    selectedBranchId,
    customerFilter,
    methodFilter,
    statusFilter,
    fromDate,
    toDate,
    appliedSearch,
    resolutionFilter,
  ]);

  const paymentsCursor =
    paymentsCursorStack.length > 0
      ? paymentsCursorStack[paymentsCursorStack.length - 1]
      : undefined;
  const historicalCursor =
    historicalCursorStack.length > 0
      ? historicalCursorStack[historicalCursorStack.length - 1]
      : undefined;
  const creditNotesCursor =
    creditNotesCursorStack.length > 0
      ? creditNotesCursorStack[creditNotesCursorStack.length - 1]
      : undefined;
  const refundsCursor =
    refundsCursorStack.length > 0
      ? refundsCursorStack[refundsCursorStack.length - 1]
      : undefined;
  const ledgerCursor =
    ledgerCursorStack.length > 0
      ? ledgerCursorStack[ledgerCursorStack.length - 1]
      : undefined;

  const [recordOpen, setRecordOpen] = React.useState(false);
  const [customerId, setCustomerId] = React.useState('');
  const [selectedCustomerOpt, setSelectedCustomerOpt] =
    React.useState<CustomerComboboxOption | null>(null);
  const [invoiceId, setInvoiceId] = React.useState('');
  const [amountMajor, setAmountMajor] = React.useState('');
  const [method, setMethod] = React.useState<PaymentMethod>('cash');
  const [externalRef, setExternalRef] = React.useState('');
  const [notes, setNotes] = React.useState('');

  const [reverseTarget, setReverseTarget] = React.useState<{
    paymentId: string;
    amountMinor: number;
    currency: string;
    customerName?: string | null;
  } | null>(null);
  const [reverseReason, setReverseReason] = React.useState('');

  const [refundTarget, setRefundTarget] = React.useState<{
    paymentId: string;
    currency: string;
    maxMinor: number;
    creditNoteId?: string;
  } | null>(null);
  const [refundAmount, setRefundAmount] = React.useState('');
  const [refundMethod, setRefundMethod] = React.useState<PaymentMethod>('cash');
  const [refundReason, setRefundReason] = React.useState('');
  const [refundExtRef, setRefundExtRef] = React.useState('');
  const [waReceiptTarget, setWaReceiptTarget] = React.useState<{
    customerId: string;
    documentKind: 'payment' | 'historical_receipt';
    documentId: string;
  } | null>(null);

  const customerOpenInvoicesQuery = useQuery({
    queryKey: keys.invoices({
      customerId: customerId || 'none',
      status: 'open',
      limit: 25,
    }),
    enabled: recordOpen && Boolean(customerId),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/invoices', {
          params: {
            path: { tenantId },
            query: { customerId, status: 'open', limit: 25 },
          },
        })
      ),
  });

  const paymentsQuery = useQuery({
    queryKey: keys.payments({
      branchId: selectedBranchId ?? undefined,
      customerId: customerFilter || undefined,
      status: statusFilter === 'all' ? undefined : statusFilter,
      method: methodFilter === 'all' ? undefined : methodFilter,
      from: fromDate || undefined,
      to: toDate || undefined,
      q: appliedSearch || undefined,
      cursor: paymentsCursor,
      limit: 25,
    }),
    enabled: tab === 'payments',
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/payments', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              customerId: customerFilter || undefined,
              status: statusFilter === 'all' ? undefined : statusFilter,
              method: methodFilter === 'all' ? undefined : methodFilter,
              from: fromDate || undefined,
              to: toDate || undefined,
              q: appliedSearch || undefined,
              cursor: paymentsCursor,
              limit: 25,
            },
          },
        })
      ),
  });

  const historicalReceiptsQuery = useQuery({
    queryKey: keys.historicalReceipts({
      branchId: selectedBranchId ?? undefined,
      customerId: customerFilter || undefined,
      method: methodFilter === 'all' ? undefined : methodFilter,
      resolutionStatus:
        resolutionFilter === 'all' ? undefined : resolutionFilter,
      from: fromDate || undefined,
      to: toDate || undefined,
      q: appliedSearch || undefined,
      cursor: historicalCursor,
      limit: 25,
    }),
    enabled: tab === 'historical_receipts' && can('tenant:payments:read'),
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/billing/historical-receipts',
          {
            params: {
              path: { tenantId },
              query: {
                branchId: selectedBranchId ?? undefined,
                customerId: customerFilter || undefined,
                method: methodFilter === 'all' ? undefined : methodFilter,
                resolutionStatus:
                  resolutionFilter === 'all' ? undefined : resolutionFilter,
                from: fromDate || undefined,
                to: toDate || undefined,
                q: appliedSearch || undefined,
                cursor: historicalCursor,
                limit: 25,
              },
            },
          }
        )
      ),
  });

  const creditNotesQuery = useQuery({
    queryKey: keys.creditNotes({
      branchId: selectedBranchId ?? undefined,
      customerId: customerFilter || undefined,
      cursor: creditNotesCursor,
      limit: 25,
    }),
    enabled: tab === 'credit_notes',
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/credit-notes', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              customerId: customerFilter || undefined,
              cursor: creditNotesCursor,
              limit: 25,
            },
          },
        })
      ),
  });

  const refundsQuery = useQuery({
    queryKey: keys.refunds({
      branchId: selectedBranchId ?? undefined,
      customerId: customerFilter || undefined,
      cursor: refundsCursor,
      limit: 25,
    }),
    enabled: tab === 'refunds',
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/refunds', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              customerId: customerFilter || undefined,
              cursor: refundsCursor,
              limit: 25,
            },
          },
        })
      ),
  });

  const ledgerQuery = useQuery({
    queryKey: keys.ledger({
      branchId: selectedBranchId ?? undefined,
      customerId: customerFilter || undefined,
      cursor: ledgerCursor,
      limit: 25,
    }),
    enabled: tab === 'ledger',
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/ledger', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              customerId: customerFilter || undefined,
              cursor: ledgerCursor,
              limit: 25,
            },
          },
        })
      ),
  });

  const branchMap = React.useMemo(
    () => new Map(authorizedBranches.map((b) => [b.branchId, b])),
    [authorizedBranches]
  );
  const selectedCurrency =
    (selectedCustomerOpt
      ? branchMap.get(selectedCustomerOpt.branchId)?.currency
      : selectedBranchId
        ? branchMap.get(selectedBranchId)?.currency
        : undefined) ?? 'USD';

  const openCustomerInvoices = (
    customerOpenInvoicesQuery.data?.data ?? []
  ).filter((inv) => inv.status !== 'void' && inv.balanceDueMinor > 0);

  const recordPaymentMutation = useMutation({
    mutationFn: async () => {
      if (!customerId) {
        throw new Error('Select a customer');
      }
      const amountMinor = parseMajorToMinor(amountMajor, selectedCurrency);
      if (amountMinor === null || amountMinor < 1) {
        throw new Error('Enter a payment amount greater than zero');
      }
      const targetInvoice = openCustomerInvoices.find(
        (inv) => inv.invoiceId === invoiceId
      );
      const allocMinor = targetInvoice
        ? Math.min(amountMinor, targetInvoice.balanceDueMinor)
        : 0;
      const body = {
        customerId,
        amountMinor,
        method,
        ...(externalRef.trim()
          ? { externalTransactionId: externalRef.trim() }
          : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        ...(targetInvoice && allocMinor > 0
          ? {
              allocations: [
                { invoiceId: targetInvoice.invoiceId, amountMinor: allocMinor },
              ],
            }
          : {}),
      };
      const idempotencyKey = payIdem.resolveKey(body);
      return unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/billing/payments', {
          params: {
            path: { tenantId },
            header: { 'Idempotency-Key': idempotencyKey },
          },
          body,
        })
      );
    },
    onSuccess: async () => {
      payIdem.resetKey();
      setRecordOpen(false);
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  const reverseMutation = useMutation({
    mutationFn: async () => {
      if (!reverseTarget) {
        throw new Error('No payment selected');
      }
      const body = { reason: reverseReason.trim() };
      const idempotencyKey = revIdem.resolveKey({
        paymentId: reverseTarget.paymentId,
        body,
      });
      return unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/billing/payments/{paymentId}/reverse',
          {
            params: {
              path: { tenantId, paymentId: reverseTarget.paymentId },
              header: { 'Idempotency-Key': idempotencyKey },
            },
            body,
          }
        )
      );
    },
    onSuccess: async () => {
      revIdem.resetKey();
      setReverseTarget(null);
      setReverseReason('');
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  const refundMutation = useMutation({
    mutationFn: async () => {
      if (!refundTarget) {
        throw new Error('No payment selected');
      }
      const amountMinor = parseMajorToMinor(
        refundAmount,
        refundTarget.currency
      );
      if (amountMinor === null || amountMinor < 1) {
        throw new Error('Enter a valid refund amount');
      }
      const body = {
        paymentId: refundTarget.paymentId,
        ...(refundTarget.creditNoteId
          ? { creditNoteId: refundTarget.creditNoteId }
          : {}),
        amountMinor,
        method: refundMethod,
        ...(refundExtRef.trim()
          ? { externalRefundRef: refundExtRef.trim() }
          : {}),
        reason: refundReason.trim(),
      };
      const idempotencyKey = refundIdem.resolveKey(body);
      return unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/billing/refunds', {
          params: {
            path: { tenantId },
            header: { 'Idempotency-Key': idempotencyKey },
          },
          body,
        })
      );
    },
    onSuccess: async () => {
      refundIdem.resetKey();
      setRefundTarget(null);
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  const payments = paymentsQuery.data?.data ?? [];
  const creditNotes = creditNotesQuery.data?.data ?? [];
  const refunds = refundsQuery.data?.data ?? [];
  const ledgerEntries = ledgerQuery.data?.data ?? [];
  const base = `/t/${tenantId}`;

  const hasFilters =
    Boolean(customerFilter) ||
    methodFilter !== 'all' ||
    statusFilter !== 'all' ||
    Boolean(fromDate) ||
    Boolean(toDate) ||
    Boolean(appliedSearch) ||
    resolutionFilter !== 'all';

  const tabHeading: Record<
    FinancialTab,
    { title: string; description: string }
  > = {
    payments: {
      title: 'Payments',
      description:
        'Record member collections, share PDF receipts, and issue refunds or reversals with full audit safeguards.',
    },
    credit_notes: {
      title: 'Credit Notes',
      description:
        'Review invoice adjustments and member credit allocations issued across authorized branches.',
    },
    refunds: {
      title: 'Refunds',
      description:
        'Track completed refunds against posted payments and member credit balances.',
    },
    historical_receipts: {
      title: 'Historical Receipts',
      description:
        'Read-only legacy payment receipts preserved from prior system records.',
    },
    ledger: {
      title: 'Double-Entry Ledger',
      description:
        'Immutable accounting journal entries backing invoices, collections, credits, and refunds.',
    },
  };

  return (
    <div className="min-w-0 space-y-6">
      <BillingWorkspaceHeader
        activeSection={tab}
        title={tabHeading[tab].title}
        description={tabHeading[tab].description}
        actions={
          can('tenant:payments:record') ? (
            <Button
              size="sm"
              onClick={() => {
                payIdem.resetKey();
                recordPaymentMutation.reset();
                setCustomerId(customerFilter || '');
                setSelectedCustomerOpt(null);
                setInvoiceId('');
                setAmountMajor('');
                setMethod('cash');
                setExternalRef('');
                setNotes('');
                setRecordOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              Record payment
            </Button>
          ) : null
        }
      />

      <Card className="min-w-0 overflow-hidden">
        <div className="space-y-3 border-b border-[var(--border-hairline)] px-4 py-3">
          {hasFilters ? (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCustomerFilter('');
                  setMethodFilter('all');
                  setStatusFilter('all');
                  setFromDate('');
                  setToDate('');
                  setSearchInput('');
                  setAppliedSearch('');
                  setResolutionFilter('all');
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Clear filters
              </Button>
            </div>
          ) : null}

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-12">
            <div className="lg:col-span-3">
              <CustomerCombobox
                ariaLabel="Filter by member"
                tenantId={tenantId}
                branchId={selectedBranchId}
                value={customerFilter}
                onChange={(nextId) => setCustomerFilter(nextId)}
                placeholder="Filter by member…"
                allowClear
              />
            </div>

            {tab === 'payments' || tab === 'historical_receipts' ? (
              <>
                <div className="relative lg:col-span-3">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--ink-muted)]" />
                  <Input
                    aria-label="Search payment reference or member"
                    placeholder="Search reference or member…"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    className="h-9 pl-8 pr-7 text-xs"
                  />
                  {searchInput ? (
                    <button
                      type="button"
                      aria-label="Clear search"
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

                <div className="lg:col-span-2">
                  <Select
                    aria-label="Filter payment method"
                    value={methodFilter}
                    onChange={(e) =>
                      setMethodFilter(e.target.value as 'all' | PaymentMethod)
                    }
                    className="h-9 text-xs"
                  >
                    <option value="all">All methods</option>
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="card">Card</option>
                    <option value="bank_transfer">Bank transfer</option>
                    <option value="other">Other</option>
                  </Select>
                </div>

                {tab === 'payments' ? (
                  <div className="lg:col-span-2">
                    <Select
                      aria-label="Filter payment status"
                      value={statusFilter}
                      onChange={(e) =>
                        setStatusFilter(
                          e.target.value as 'all' | 'posted' | 'reversed'
                        )
                      }
                      className="h-9 text-xs"
                    >
                      <option value="all">All statuses</option>
                      <option value="posted">Posted</option>
                      <option value="reversed">Reversed</option>
                    </Select>
                  </div>
                ) : (
                  <div className="lg:col-span-2">
                    <Select
                      aria-label="Filter resolution status"
                      value={resolutionFilter}
                      onChange={(e) =>
                        setResolutionFilter(e.target.value as ResolutionFilter)
                      }
                      className="h-9 text-xs"
                    >
                      <option value="all">All links</option>
                      <option value="linked">Linked</option>
                      <option value="unresolved_orphan_customer">
                        Orphan customer
                      </option>
                      <option value="unresolved_quarantined_customer">
                        Quarantined
                      </option>
                    </Select>
                  </div>
                )}

                <div className="grid min-w-0 grid-cols-2 gap-2 sm:col-span-2 lg:col-span-4">
                  <Input
                    aria-label="From date"
                    type="date"
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="h-9 min-w-0 px-2 text-xs"
                  />
                  <Input
                    aria-label="To date"
                    type="date"
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    className="h-9 min-w-0 px-2 text-xs"
                  />
                </div>
              </>
            ) : null}
          </div>
        </div>

        {tab === 'historical_receipts' ? (
          <div className="space-y-4 p-4">
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 px-4 py-2.5 text-xs text-[var(--ink-secondary)]">
              Read-only migrated pre-cutover receipts. Excluded from operational
              credits, receivables, refunds, and double-entry ledger.
            </div>

            {historicalReceiptsQuery.isError ? (
              <ErrorAlert message={historicalReceiptsQuery.error.message} />
            ) : historicalReceiptsQuery.isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : (historicalReceiptsQuery.data?.data ?? []).length === 0 ? (
              <EmptyState
                icon={<Receipt className="h-5 w-5" />}
                title="No historical receipts"
                description="No migrated pre-cutover receipts match the selected branch and filters."
              />
            ) : (
              <>
                <div className="hidden overflow-x-auto rounded-xl border border-[var(--border-hairline)] md:block">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                        <th className="px-4 py-3">Member & Branch</th>
                        <th className="px-4 py-3">Legacy Receipt</th>
                        <th className="px-4 py-3">Method & Date</th>
                        <th className="px-4 py-3">Period</th>
                        <th className="px-4 py-3 text-right">Amount Paid</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {(historicalReceiptsQuery.data?.data ?? []).map((r) => (
                        <tr key={r.receiptId}>
                          <td className="px-4 py-3 text-xs">
                            {r.customerId ? (
                              <Link
                                href={`${base}/customers/${r.customerId}`}
                                className="font-medium text-[var(--ink-primary)] hover:text-[var(--brand-primary)] hover:underline"
                              >
                                {r.customerName || 'View member'}
                              </Link>
                            ) : (
                              <Badge tone="warning">
                                Unresolved (
                                {formatStatusLabel(
                                  r.resolutionStatus.replace('unresolved_', '')
                                )}
                                )
                              </Badge>
                            )}
                            <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                              {r.customerPhone ? `${r.customerPhone} · ` : ''}
                              {r.branchName ||
                                branchMap.get(r.branchId)?.name ||
                                r.branchId}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-mono text-xs font-medium text-[var(--ink-primary)]">
                              {r.legacyTransactionId ?? r.legacyPaymentId}
                            </p>
                            {r.legacyMembershipSnapshot?.planName ? (
                              <p className="text-xs text-[var(--ink-muted)]">
                                {r.legacyMembershipSnapshot.planName}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <span className="uppercase">
                              {r.method.replace('_', ' ')}
                            </span>
                            <p className="text-[var(--ink-muted)]">
                              {formatCalendarDate(r.effectiveDate)}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-xs text-[var(--ink-muted)]">
                            {formatCalendarDate(r.periodStart)} →{' '}
                            {formatCalendarDate(r.periodEnd)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right text-xs font-semibold tabular-nums">
                            {formatMinorCurrency(r.amountPaidMinor, r.currency)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <PdfDownloadButton
                                tenantId={tenantId}
                                target={{
                                  kind: 'historical_receipt',
                                  receiptId: r.receiptId,
                                }}
                                label="PDF"
                                mode="download"
                                variant="secondary"
                                size="sm"
                              />
                              {r.customerId &&
                              can('tenant:notifications:send') ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    setWaReceiptTarget({
                                      customerId: r.customerId!,
                                      documentKind: 'historical_receipt',
                                      documentId: r.receiptId,
                                    })
                                  }
                                >
                                  <MessageSquare className="h-3.5 w-3.5" />
                                </Button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="space-y-3 md:hidden">
                  {(historicalReceiptsQuery.data?.data ?? []).map((r) => (
                    <div
                      key={r.receiptId}
                      className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          {r.customerId ? (
                            <Link
                              href={`${base}/customers/${r.customerId}`}
                              className="text-sm font-medium text-[var(--ink-primary)] hover:text-[var(--brand-primary)]"
                            >
                              {r.customerName || 'View member'}
                            </Link>
                          ) : (
                            <Badge tone="warning">Unresolved customer</Badge>
                          )}
                          <p className="font-mono text-xs text-[var(--ink-muted)]">
                            {r.legacyTransactionId ?? r.legacyPaymentId} ·{' '}
                            {formatCalendarDate(r.effectiveDate)}
                          </p>
                        </div>
                        <span className="text-sm font-semibold tabular-nums text-[var(--ink-primary)]">
                          {formatMinorCurrency(r.amountPaidMinor, r.currency)}
                        </span>
                      </div>
                      <div className="flex justify-end pt-1">
                        <PdfDownloadButton
                          tenantId={tenantId}
                          target={{
                            kind: 'historical_receipt',
                            receiptId: r.receiptId,
                          }}
                          label="Receipt PDF"
                          mode="download"
                          variant="secondary"
                          size="sm"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between pt-2 text-xs text-[var(--ink-muted)]">
                  <span>Page {historicalCursorStack.length + 1}</span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={historicalCursorStack.length === 0}
                      onClick={() =>
                        setHistoricalCursorStack((prev) => prev.slice(0, -1))
                      }
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Previous
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!historicalReceiptsQuery.data?.page.nextCursor}
                      onClick={() => {
                        const next =
                          historicalReceiptsQuery.data?.page.nextCursor;
                        if (next) {
                          setHistoricalCursorStack((prev) => [...prev, next]);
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
          </div>
        ) : null}

        {tab === 'payments' ? (
          paymentsQuery.isError ? (
            <div className="p-5">
              <ErrorAlert message={paymentsQuery.error.message} />
            </div>
          ) : paymentsQuery.isLoading ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : payments.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<CreditCard className="h-5 w-5" />}
                title="No payments found"
                description={
                  hasFilters
                    ? 'No payments match your active filters.'
                    : 'Payments collected during enrollment, invoice settlement, or credit deposits will appear here.'
                }
              />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      <th className="px-5 py-3">Member & Reference</th>
                      <th className="px-4 py-3">Method & Date</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="hidden px-4 py-3 text-right md:table-cell">
                        Credit / Refunded
                      </th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {payments.map((p) => {
                      const refundableMinor = Math.max(
                        0,
                        p.unallocatedCreditMinor - p.refundedMinor
                      );
                      return (
                        <tr key={p.paymentId}>
                          <td className="px-5 py-3.5">
                            <Link
                              href={`${base}/customers/${p.customerId}`}
                              className="text-sm font-medium text-[var(--ink-primary)] hover:text-[var(--brand-primary)] hover:underline"
                            >
                              {p.customerName || p.customerId}
                            </Link>
                            <p className="text-xs text-[var(--ink-muted)]">
                              {p.customerPhone ? `${p.customerPhone} · ` : ''}
                              {p.branchName ||
                                branchMap.get(p.branchId)?.name ||
                                p.branchId}
                            </p>
                            <p className="font-mono text-[11px] text-[var(--ink-muted)]">
                              {p.externalTransactionId || p.paymentId}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 text-xs">
                            <span className="font-medium text-[var(--ink-primary)]">
                              {formatStatusLabel(p.method)}
                            </span>
                            <p className="text-[var(--ink-muted)]">
                              {formatCalendarDate(p.effectiveDate)}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 text-right text-xs font-semibold tabular-nums">
                            {formatMinorCurrency(p.amountMinor, p.currency)}
                          </td>
                          <td className="hidden whitespace-nowrap px-4 py-3.5 text-right text-xs tabular-nums text-[var(--ink-muted)] md:table-cell">
                            Credit:{' '}
                            {formatMinorCurrency(
                              p.unallocatedCreditMinor,
                              p.currency
                            )}
                            <br />
                            Refunded:{' '}
                            {formatMinorCurrency(p.refundedMinor, p.currency)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5">
                            <Badge
                              tone={
                                p.status === 'posted' ? 'success' : 'neutral'
                              }
                            >
                              {formatStatusLabel(p.status)}
                            </Badge>
                          </td>
                          <td className="whitespace-nowrap px-5 py-3.5 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1">
                              <PdfDownloadButton
                                tenantId={tenantId}
                                target={{
                                  kind: 'payment',
                                  paymentId: p.paymentId,
                                }}
                                label="Receipt PDF"
                                mode="download"
                                variant="secondary"
                                size="sm"
                              />
                              {can('tenant:notifications:send') ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    setWaReceiptTarget({
                                      customerId: p.customerId,
                                      documentKind: 'payment',
                                      documentId: p.paymentId,
                                    })
                                  }
                                >
                                  <MessageSquare className="h-3.5 w-3.5" />
                                </Button>
                              ) : null}
                              {p.status === 'posted' ? (
                                <>
                                  {can('tenant:refunds:issue') ? (
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      onClick={() => {
                                        refundIdem.resetKey();
                                        refundMutation.reset();
                                        setRefundTarget({
                                          paymentId: p.paymentId,
                                          currency: p.currency,
                                          maxMinor:
                                            refundableMinor > 0
                                              ? refundableMinor
                                              : p.amountMinor - p.refundedMinor,
                                        });
                                        setRefundAmount(
                                          formatMinorToMajorInput(
                                            refundableMinor > 0
                                              ? refundableMinor
                                              : p.amountMinor - p.refundedMinor,
                                            p.currency
                                          )
                                        );
                                        setRefundMethod(
                                          p.method as PaymentMethod
                                        );
                                        setRefundReason('');
                                        setRefundExtRef('');
                                      }}
                                    >
                                      <Undo2 className="h-3.5 w-3.5" />
                                      Refund
                                    </Button>
                                  ) : null}
                                  {can('tenant:payments:reverse') ? (
                                    <>
                                      <span
                                        aria-hidden="true"
                                        className="mx-1 h-4 w-px bg-[var(--border-hairline)]"
                                      />
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        className="text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                                        onClick={() => {
                                          revIdem.resetKey();
                                          reverseMutation.reset();
                                          setReverseTarget({
                                            paymentId: p.paymentId,
                                            amountMinor: p.amountMinor,
                                            currency: p.currency,
                                            customerName: p.customerName,
                                          });
                                          setReverseReason('');
                                        }}
                                      >
                                        <RotateCcw className="h-3.5 w-3.5" />
                                        Reverse
                                      </Button>
                                    </>
                                  ) : null}
                                </>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-5 py-3 text-xs text-[var(--ink-muted)]">
                <span>
                  Page {paymentsCursorStack.length + 1} · Showing{' '}
                  {payments.length} payment{payments.length === 1 ? '' : 's'}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={paymentsCursorStack.length === 0}
                    onClick={() =>
                      setPaymentsCursorStack((prev) => prev.slice(0, -1))
                    }
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!paymentsQuery.data?.page.nextCursor}
                    onClick={() => {
                      const next = paymentsQuery.data?.page.nextCursor;
                      if (next) {
                        setPaymentsCursorStack((prev) => [...prev, next]);
                      }
                    }}
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </>
          )
        ) : null}

        {tab === 'credit_notes' ? (
          creditNotesQuery.isError ? (
            <div className="p-5">
              <ErrorAlert message={creditNotesQuery.error.message} />
            </div>
          ) : creditNotesQuery.isLoading ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-12 w-full" />
            </div>
          ) : creditNotes.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Receipt className="h-5 w-5" />}
                title="No credit notes issued"
                description="Credit notes can be issued from any non-void invoice detail screen."
              />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      <th className="px-5 py-3">Credit Note #</th>
                      <th className="px-4 py-3">Member</th>
                      <th className="px-4 py-3">Original Invoice</th>
                      <th className="px-4 py-3">Reason</th>
                      <th className="px-4 py-3 text-right">Total</th>
                      <th className="px-5 py-3 text-right">Credit Created</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {creditNotes.map((cn) => (
                      <tr key={cn.creditNoteId}>
                        <td className="whitespace-nowrap px-5 py-3.5 font-mono text-xs font-medium">
                          {cn.creditNoteNumber}
                          <p className="font-sans text-[11px] text-[var(--ink-muted)]">
                            {formatCalendarDate(cn.effectiveDate)}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 text-xs">
                          <Link
                            href={`${base}/customers/${cn.customerId}`}
                            className="font-medium text-[var(--ink-primary)] hover:text-[var(--brand-primary)] hover:underline"
                          >
                            {cn.customerName || cn.customerId}
                          </Link>
                          <p className="text-[11px] text-[var(--ink-muted)]">
                            {cn.branchName ||
                              branchMap.get(cn.branchId)?.name ||
                              cn.branchId}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 font-mono text-xs">
                          <Link
                            href={`${base}/billing/invoices/${cn.originalInvoiceId}`}
                            className="inline-flex items-center gap-1 text-[var(--brand-primary)] hover:underline"
                          >
                            {cn.originalInvoiceNumber}
                            <ArrowUpRight className="h-3 w-3" />
                          </Link>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-[var(--ink-secondary)]">
                          {cn.reason}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-right text-xs font-medium tabular-nums">
                          {formatMinorCurrency(cn.totalMinor, cn.currency)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3.5 text-right text-xs font-medium tabular-nums">
                          {formatMinorCurrency(
                            cn.creditCreatedMinor,
                            cn.currency
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-5 py-3 text-xs text-[var(--ink-muted)]">
                <span>Page {creditNotesCursorStack.length + 1}</span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={creditNotesCursorStack.length === 0}
                    onClick={() =>
                      setCreditNotesCursorStack((prev) => prev.slice(0, -1))
                    }
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!creditNotesQuery.data?.page.nextCursor}
                    onClick={() => {
                      const next = creditNotesQuery.data?.page.nextCursor;
                      if (next) {
                        setCreditNotesCursorStack((prev) => [...prev, next]);
                      }
                    }}
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </>
          )
        ) : null}

        {tab === 'refunds' ? (
          refundsQuery.isError ? (
            <div className="p-5">
              <ErrorAlert message={refundsQuery.error.message} />
            </div>
          ) : refundsQuery.isLoading ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-12 w-full" />
            </div>
          ) : refunds.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Undo2 className="h-5 w-5" />}
                title="No refunds issued"
                description="Refunds issued against eligible payment or credit note balances will appear here."
              />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      <th className="px-5 py-3">Member & Branch</th>
                      <th className="px-4 py-3">Reference</th>
                      <th className="px-4 py-3">Method & Date</th>
                      <th className="px-4 py-3">Reason</th>
                      <th className="px-5 py-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {refunds.map((r) => (
                      <tr key={r.refundId}>
                        <td className="px-5 py-3.5 text-xs">
                          <Link
                            href={`${base}/customers/${r.customerId}`}
                            className="font-medium text-[var(--ink-primary)] hover:text-[var(--brand-primary)] hover:underline"
                          >
                            {r.customerName || r.customerId}
                          </Link>
                          <p className="text-[11px] text-[var(--ink-muted)]">
                            {r.branchName ||
                              branchMap.get(r.branchId)?.name ||
                              r.branchId}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs text-[var(--ink-secondary)]">
                          {r.externalRefundRef || r.refundId}
                          <p className="text-[11px] text-[var(--ink-muted)]">
                            Payment: {r.paymentId}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-xs">
                          <span>{formatStatusLabel(r.method)}</span>
                          <p className="text-[var(--ink-muted)]">
                            {formatCalendarDate(r.effectiveDate)}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-[var(--ink-secondary)]">
                          {r.reason}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3.5 text-right text-xs font-semibold tabular-nums">
                          {formatMinorCurrency(r.amountMinor, r.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-5 py-3 text-xs text-[var(--ink-muted)]">
                <span>Page {refundsCursorStack.length + 1}</span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={refundsCursorStack.length === 0}
                    onClick={() =>
                      setRefundsCursorStack((prev) => prev.slice(0, -1))
                    }
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!refundsQuery.data?.page.nextCursor}
                    onClick={() => {
                      const next = refundsQuery.data?.page.nextCursor;
                      if (next) {
                        setRefundsCursorStack((prev) => [...prev, next]);
                      }
                    }}
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </>
          )
        ) : null}

        {tab === 'ledger' ? (
          ledgerQuery.isError ? (
            <div className="p-5">
              <ErrorAlert message={ledgerQuery.error.message} />
            </div>
          ) : ledgerQuery.isLoading ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : ledgerEntries.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<BookOpen className="h-5 w-5" />}
                title="No ledger entries yet"
                description="Balanced double-entry journal records appear here automatically as billing actions occur."
              />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      <th className="px-5 py-3">Entry & Member</th>
                      <th className="px-4 py-3">Description</th>
                      <th className="px-4 py-3">Posted</th>
                      <th className="px-5 py-3">Journal Lines</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {ledgerEntries.map((entry) => (
                      <tr key={entry.entryId}>
                        <td className="px-5 py-3.5 align-top">
                          <Badge tone="neutral">
                            #{entry.sequence} ·{' '}
                            {formatStatusLabel(entry.sourceType)}
                          </Badge>
                          {entry.customerId ? (
                            <p className="mt-1 text-xs">
                              <Link
                                href={`${base}/customers/${entry.customerId}`}
                                className="font-medium text-[var(--brand-primary)] hover:underline"
                              >
                                {entry.customerName || entry.customerId}
                              </Link>
                            </p>
                          ) : null}
                          <p className="mt-0.5 font-mono text-[11px] text-[var(--ink-muted)]">
                            {entry.sourceId}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 align-top text-xs text-[var(--ink-secondary)]">
                          {entry.description}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 align-top text-xs text-[var(--ink-muted)]">
                          {formatDateTime(entry.postedAt)}
                        </td>
                        <td className="px-5 py-3.5 align-top font-mono text-[11px]">
                          {entry.lines.map((l, idx) => (
                            <div
                              key={`${entry.entryId}-${idx}`}
                              className="flex justify-between gap-4"
                            >
                              <span>
                                {l.direction === 'debit' ? 'DR' : 'CR'}{' '}
                                {l.account}
                              </span>
                              <span className="tabular-nums">
                                {formatMinorCurrency(
                                  l.amountMinor,
                                  entry.currency
                                )}
                              </span>
                            </div>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-5 py-3 text-xs text-[var(--ink-muted)]">
                <span>
                  Page {ledgerCursorStack.length + 1} · Showing{' '}
                  {ledgerEntries.length} entries
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={ledgerCursorStack.length === 0}
                    onClick={() =>
                      setLedgerCursorStack((prev) => prev.slice(0, -1))
                    }
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!ledgerQuery.data?.page.nextCursor}
                    onClick={() => {
                      const next = ledgerQuery.data?.page.nextCursor;
                      if (next) {
                        setLedgerCursorStack((prev) => [...prev, next]);
                      }
                    }}
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </>
          )
        ) : null}
      </Card>

      <Dialog open={recordOpen} onOpenChange={setRecordOpen}>
        <DialogContent
          title="Record Payment"
          description="Allocate directly to an open invoice or leave unallocated to deposit customer credit."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              recordPaymentMutation.mutate();
            }}
            className="space-y-4"
          >
            {recordPaymentMutation.isError ? (
              <ErrorAlert
                message={recordPaymentMutation.error.message}
                code={
                  recordPaymentMutation.error instanceof ApiClientError
                    ? recordPaymentMutation.error.code
                    : undefined
                }
              />
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="rec-customer">Member</Label>
              <CustomerCombobox
                id="rec-customer"
                ariaLabel="Select member for payment"
                tenantId={tenantId}
                branchId={selectedBranchId}
                status="active"
                value={customerId}
                onChange={(nextId, opt) => {
                  setCustomerId(nextId);
                  setSelectedCustomerOpt(opt ?? null);
                  setInvoiceId('');
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rec-invoice">
                Allocate to Open Invoice (optional — blank deposits credit)
              </Label>
              <Select
                id="rec-invoice"
                value={invoiceId}
                onChange={(e) => {
                  const id = e.target.value;
                  setInvoiceId(id);
                  const found = openCustomerInvoices.find(
                    (inv) => inv.invoiceId === id
                  );
                  if (found) {
                    setAmountMajor(
                      formatMinorToMajorInput(
                        found.balanceDueMinor,
                        found.currency
                      )
                    );
                  }
                }}
              >
                <option value="">Unallocated (Customer Credit)</option>
                {openCustomerInvoices.map((inv) => (
                  <option key={inv.invoiceId} value={inv.invoiceId}>
                    {inv.invoiceNumber} — Due{' '}
                    {formatMinorCurrency(inv.balanceDueMinor, inv.currency)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rec-amount">Amount ({selectedCurrency})</Label>
                <Input
                  id="rec-amount"
                  type="number"
                  step="any"
                  min="0.01"
                  value={amountMajor}
                  onChange={(e) => setAmountMajor(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rec-method">Method</Label>
                <Select
                  id="rec-method"
                  value={method}
                  onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                >
                  <option value="cash">Cash</option>
                  <option value="card">Card</option>
                  <option value="upi">UPI</option>
                  <option value="bank_transfer">Bank transfer</option>
                  <option value="other">Other</option>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rec-ref">External Ref (optional)</Label>
              <Input
                id="rec-ref"
                value={externalRef}
                onChange={(e) => setExternalRef(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rec-notes">Notes (optional)</Label>
              <Input
                id="rec-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setRecordOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={recordPaymentMutation.isPending}
              >
                {recordPaymentMutation.isPending
                  ? 'Recording…'
                  : 'Record payment'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(reverseTarget)}
        onOpenChange={(next) => {
          if (!next) {
            setReverseTarget(null);
          }
        }}
      >
        <DialogContent
          title="Reverse Payment"
          description={
            reverseTarget
              ? `Reverse ${formatMinorCurrency(reverseTarget.amountMinor, reverseTarget.currency)}${reverseTarget.customerName ? ` for ${reverseTarget.customerName}` : ''} (allowed within 24h when credit is unused).`
              : undefined
          }
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              reverseMutation.mutate();
            }}
            className="space-y-4"
          >
            {reverseMutation.isError ? (
              <ErrorAlert
                message={reverseMutation.error.message}
                code={
                  reverseMutation.error instanceof ApiClientError
                    ? reverseMutation.error.code
                    : undefined
                }
              />
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="rev-reason">Reversal Reason</Label>
              <Input
                id="rev-reason"
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="e.g. Entered wrong payment method"
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setReverseTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="danger"
                size="sm"
                disabled={reverseMutation.isPending}
              >
                {reverseMutation.isPending ? 'Reversing…' : 'Confirm reversal'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(refundTarget)}
        onOpenChange={(next) => {
          if (!next) {
            setRefundTarget(null);
          }
        }}
      >
        <DialogContent
          title="Issue Refund"
          description="Refunds available refundable credit backed by the payment or credit note source."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              refundMutation.mutate();
            }}
            className="space-y-4"
          >
            {refundMutation.isError ? (
              <ErrorAlert
                message={refundMutation.error.message}
                code={
                  refundMutation.error instanceof ApiClientError
                    ? refundMutation.error.code
                    : undefined
                }
              />
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ref-amount">
                  Amount ({refundTarget?.currency})
                </Label>
                <Input
                  id="ref-amount"
                  type="number"
                  step="any"
                  min="0.01"
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ref-method">Method</Label>
                <Select
                  id="ref-method"
                  value={refundMethod}
                  onChange={(e) =>
                    setRefundMethod(e.target.value as PaymentMethod)
                  }
                >
                  <option value="cash">Cash</option>
                  <option value="card">Card</option>
                  <option value="upi">UPI</option>
                  <option value="bank_transfer">Bank transfer</option>
                  <option value="other">Other</option>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ref-ext">External Refund Ref (optional)</Label>
              <Input
                id="ref-ext"
                value={refundExtRef}
                onChange={(e) => setRefundExtRef(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ref-reason">Refund Reason</Label>
              <Input
                id="ref-reason"
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="e.g. Overpayment returned to member"
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setRefundTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={refundMutation.isPending}
              >
                {refundMutation.isPending ? 'Issuing…' : 'Issue refund'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <WhatsAppShareDialog
        open={Boolean(waReceiptTarget)}
        onOpenChange={(next) => {
          if (!next) {
            setWaReceiptTarget(null);
          }
        }}
        tenantId={tenantId}
        customerId={waReceiptTarget?.customerId ?? ''}
        templateKey="payment_receipt"
        contextKind={waReceiptTarget?.documentKind ?? 'payment'}
        contextId={waReceiptTarget?.documentId}
        includeDocumentShare
        documentKind={waReceiptTarget?.documentKind}
        documentId={waReceiptTarget?.documentId}
        title="Share Payment Receipt via WhatsApp"
      />
    </div>
  );
}
