'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  BookOpen,
  CreditCard,
  MessageSquare,
  Plus,
  Receipt,
  RotateCcw,
  Undo2,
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
  parseMajorToMinor,
} from '@saas/ui';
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

export default function BillingPaymentsPage() {
  const { apiClient } = useAuth();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const payIdem = useIdempotencyKey();
  const revIdem = useIdempotencyKey();
  const refundIdem = useIdempotencyKey();

  const [tab, setTab] = React.useState<FinancialTab>('payments');
  const [resolutionFilter, setResolutionFilter] =
    React.useState<ResolutionFilter>('all');
  const [historicalMethodFilter, setHistoricalMethodFilter] = React.useState<
    'all' | PaymentMethod
  >('all');
  const [historicalCursorStack, setHistoricalCursorStack] = React.useState<
    string[]
  >([]);

  const historicalCursor =
    historicalCursorStack.length > 0
      ? historicalCursorStack[historicalCursorStack.length - 1]
      : undefined;

  React.useEffect(() => {
    setHistoricalCursorStack([]);
  }, [selectedBranchId, resolutionFilter, historicalMethodFilter]);

  const [recordOpen, setRecordOpen] = React.useState(false);
  const [customerId, setCustomerId] = React.useState('');
  const [invoiceId, setInvoiceId] = React.useState('');
  const [amountMajor, setAmountMajor] = React.useState('');
  const [method, setMethod] = React.useState<PaymentMethod>('cash');
  const [externalRef, setExternalRef] = React.useState('');
  const [notes, setNotes] = React.useState('');

  const [reverseTarget, setReverseTarget] = React.useState<{
    paymentId: string;
    amountMinor: number;
    currency: string;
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

  const customerOpenInvoicesQuery = useQuery({
    queryKey: keys.invoices({ customerId: customerId || 'none', limit: 25 }),
    enabled: recordOpen && Boolean(customerId),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/invoices', {
          params: { path: { tenantId }, query: { customerId, limit: 25 } },
        })
      ),
  });

  const paymentsQuery = useQuery({
    queryKey: keys.payments({
      branchId: selectedBranchId ?? undefined,
      limit: 50,
    }),
    enabled: tab === 'payments',
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/payments', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              limit: 50,
            },
          },
        })
      ),
  });

  const historicalReceiptsQuery = useQuery({
    queryKey: keys.historicalReceipts({
      branchId: selectedBranchId ?? undefined,
      method:
        historicalMethodFilter === 'all' ? undefined : historicalMethodFilter,
      resolutionStatus:
        resolutionFilter === 'all' ? undefined : resolutionFilter,
      cursor: historicalCursor,
      limit: 25,
    }),
    enabled: tab === 'historical_receipts' && can('tenant:payments:read'),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/billing/historical-receipts',
          {
            params: {
              path: { tenantId },
              query: {
                branchId: selectedBranchId ?? undefined,
                method:
                  historicalMethodFilter === 'all'
                    ? undefined
                    : historicalMethodFilter,
                resolutionStatus:
                  resolutionFilter === 'all' ? undefined : resolutionFilter,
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
      limit: 50,
    }),
    enabled: tab === 'credit_notes',
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/credit-notes', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              limit: 50,
            },
          },
        })
      ),
  });

  const refundsQuery = useQuery({
    queryKey: keys.refunds({
      branchId: selectedBranchId ?? undefined,
      limit: 50,
    }),
    enabled: tab === 'refunds',
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/refunds', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              limit: 50,
            },
          },
        })
      ),
  });

  const ledgerQuery = useQuery({
    queryKey: keys.ledger({
      branchId: selectedBranchId ?? undefined,
      limit: 50,
    }),
    enabled: tab === 'ledger',
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/ledger', {
          params: {
            path: { tenantId },
            query: {
              branchId: selectedBranchId ?? undefined,
              limit: 50,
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
  const selectedCurrency =
    (selectedCustomer
      ? branchMap.get(selectedCustomer.branchId)?.currency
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Payments, Corrections & Ledger
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            Collect payments, manage customer credit balances, process reversals
            and refunds, and inspect the immutable double-entry ledger.
          </p>
        </div>
        {can('tenant:payments:record') ? (
          <Button
            size="sm"
            onClick={() => {
              payIdem.resetKey();
              recordPaymentMutation.reset();
              setCustomerId(customers[0]?.customerId ?? '');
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
        ) : null}
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="inline-flex flex-wrap rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5">
            {(
              [
                ['payments', 'Payments'],
                ['historical_receipts', 'Historical Receipts'],
                ['credit_notes', 'Credit Notes'],
                ['refunds', 'Refunds'],
                ['ledger', 'Ledger'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`cursor-pointer rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  tab === key
                    ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-2xs'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {tab === 'historical_receipts' ? (
          <div className="space-y-4 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 px-4 py-3">
              <p className="text-xs text-[var(--ink-secondary)]">
                Read-only migrated pre-cutover receipts. Excluded from
                operational credits, receivables, refunds, and double-entry
                ledger.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  aria-label="Filter resolution status"
                  value={resolutionFilter}
                  onChange={(e) =>
                    setResolutionFilter(e.target.value as ResolutionFilter)
                  }
                  className="h-8 w-52 text-xs"
                >
                  <option value="all">All resolution statuses</option>
                  <option value="linked">Linked to member</option>
                  <option value="unresolved_orphan_customer">
                    Unresolved orphan customer
                  </option>
                  <option value="unresolved_quarantined_customer">
                    Unresolved quarantined customer
                  </option>
                </Select>
                <Select
                  aria-label="Filter payment method"
                  value={historicalMethodFilter}
                  onChange={(e) =>
                    setHistoricalMethodFilter(
                      e.target.value as 'all' | PaymentMethod
                    )
                  }
                  className="h-8 w-36 text-xs"
                >
                  <option value="all">All methods</option>
                  <option value="upi">UPI</option>
                  <option value="cash">Cash</option>
                </Select>
              </div>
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
                        <th className="px-4 py-3">Legacy Receipt</th>
                        <th className="px-4 py-3">Member / Resolution</th>
                        <th className="px-4 py-3">Method & Date</th>
                        <th className="px-4 py-3">Period</th>
                        <th className="px-4 py-3 text-right">Amount Paid</th>
                        <th className="px-4 py-3 text-right">Origin</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {(historicalReceiptsQuery.data?.data ?? []).map((r) => (
                        <tr key={r.receiptId}>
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
                            {r.customerId ? (
                              <Link
                                href={`${base}/customers/${r.customerId}`}
                                className="font-medium text-[var(--brand-primary)] hover:underline"
                              >
                                View member
                              </Link>
                            ) : (
                              <Badge tone="warning">
                                Unresolved (
                                {r.resolutionStatus
                                  .replace('unresolved_', '')
                                  .replace('_', ' ')}
                                )
                              </Badge>
                            )}
                            <p className="mt-0.5 font-mono text-[11px] text-[var(--ink-muted)]">
                              Legacy ID: {r.legacyCustomerId}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <span className="uppercase">
                              {r.method.replace('_', ' ')}
                            </span>
                            <p className="text-[var(--ink-muted)]">
                              {formatCalendarDate(r.effectiveDate)}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-xs text-[var(--ink-muted)]">
                            {formatCalendarDate(r.periodStart)} →{' '}
                            {formatCalendarDate(r.periodEnd)}
                          </td>
                          <td className="px-4 py-3 text-right text-xs font-semibold tabular-nums">
                            {formatMinorCurrency(r.amountPaidMinor, r.currency)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center justify-end gap-2">
                              <Badge tone="neutral">Legacy</Badge>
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
                                  WhatsApp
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
                      className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-mono text-xs font-semibold text-[var(--ink-primary)]">
                            {r.legacyTransactionId ?? r.legacyPaymentId}
                          </p>
                          <p className="text-xs text-[var(--ink-muted)]">
                            {formatCalendarDate(r.effectiveDate)} ·{' '}
                            <span className="uppercase">
                              {r.method.replace('_', ' ')}
                            </span>
                          </p>
                        </div>
                        <Badge tone="neutral">Legacy</Badge>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs">
                        {r.customerId ? (
                          <Link
                            href={`${base}/customers/${r.customerId}`}
                            className="font-medium text-[var(--brand-primary)] hover:underline"
                          >
                            View member
                          </Link>
                        ) : (
                          <Badge tone="warning">Unresolved customer</Badge>
                        )}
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

                <div className="flex items-center justify-between pt-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={historicalCursorStack.length === 0}
                    onClick={() =>
                      setHistoricalCursorStack((prev) => prev.slice(0, -1))
                    }
                  >
                    Previous
                  </Button>
                  <span className="text-xs text-[var(--ink-muted)]">
                    Page {historicalCursorStack.length + 1}
                  </span>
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
                  </Button>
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
                title="No payments recorded"
                description="Payments collected during enrollment, invoice settlement, or credit deposits will appear here."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Payment / Customer</th>
                    <th className="px-4 py-3">Method & Date</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="hidden px-4 py-3 text-right md:table-cell">
                      Unallocated / Refunded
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
                          <p className="font-mono text-xs font-medium text-[var(--ink-primary)]">
                            {p.paymentId}
                          </p>
                          <Link
                            href={`${base}/customers/${p.customerId}`}
                            className="font-mono text-[11px] text-[var(--brand-primary)] hover:underline"
                          >
                            {p.customerId}
                          </Link>
                        </td>
                        <td className="px-4 py-3.5 text-xs">
                          <span className="capitalize">
                            {p.method.replace('_', ' ')}
                          </span>
                          <p className="text-[var(--ink-muted)]">
                            {formatCalendarDate(p.effectiveDate)}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 text-right text-xs font-medium tabular-nums">
                          {formatMinorCurrency(p.amountMinor, p.currency)}
                        </td>
                        <td className="hidden px-4 py-3.5 text-right text-xs tabular-nums text-[var(--ink-muted)] md:table-cell">
                          Credit:{' '}
                          {formatMinorCurrency(
                            p.unallocatedCreditMinor,
                            p.currency
                          )}
                          <br />
                          Refunded:{' '}
                          {formatMinorCurrency(p.refundedMinor, p.currency)}
                        </td>
                        <td className="px-4 py-3.5">
                          <Badge
                            tone={p.status === 'posted' ? 'success' : 'neutral'}
                          >
                            {p.status}
                          </Badge>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1">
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
                                WhatsApp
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
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                      revIdem.resetKey();
                                      reverseMutation.reset();
                                      setReverseTarget({
                                        paymentId: p.paymentId,
                                        amountMinor: p.amountMinor,
                                        currency: p.currency,
                                      });
                                      setReverseReason('');
                                    }}
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                    Reverse
                                  </Button>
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
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Credit Note #</th>
                    <th className="px-4 py-3">Original Invoice</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-5 py-3 text-right">Credit Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {creditNotes.map((cn) => (
                    <tr key={cn.creditNoteId}>
                      <td className="px-5 py-3.5 font-mono text-xs font-medium">
                        {cn.creditNoteNumber}
                        <p className="font-sans text-[11px] text-[var(--ink-muted)]">
                          {formatCalendarDate(cn.effectiveDate)}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs">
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
                      <td className="px-4 py-3.5 text-right text-xs font-medium tabular-nums">
                        {formatMinorCurrency(cn.totalMinor, cn.currency)}
                      </td>
                      <td className="px-5 py-3.5 text-right text-xs font-medium tabular-nums">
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
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Refund ID</th>
                    <th className="px-4 py-3">Payment / Credit Note</th>
                    <th className="px-4 py-3">Method & Date</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-5 py-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {refunds.map((r) => (
                    <tr key={r.refundId}>
                      <td className="px-5 py-3.5 font-mono text-xs font-medium">
                        {r.refundId}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-[var(--ink-secondary)]">
                        {r.paymentId}
                        {r.creditNoteId ? (
                          <p className="text-[11px] text-[var(--ink-muted)]">
                            CN: {r.creditNoteId}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        <span className="capitalize">
                          {r.method.replace('_', ' ')}
                        </span>
                        <p className="text-[var(--ink-muted)]">
                          {formatCalendarDate(r.effectiveDate)}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[var(--ink-secondary)]">
                        {r.reason}
                      </td>
                      <td className="px-5 py-3.5 text-right text-xs font-medium tabular-nums">
                        {formatMinorCurrency(r.amountMinor, r.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Seq / Type</th>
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
                          #{entry.sequence} · {entry.sourceType}
                        </Badge>
                        <p className="mt-1 font-mono text-[11px] text-[var(--ink-muted)]">
                          {entry.sourceId}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 align-top text-xs text-[var(--ink-secondary)]">
                        {entry.description}
                      </td>
                      <td className="px-4 py-3.5 align-top text-xs text-[var(--ink-muted)]">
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
              <Label htmlFor="rec-customer">Customer</Label>
              <Select
                id="rec-customer"
                value={customerId}
                onChange={(e) => {
                  setCustomerId(e.target.value);
                  setInvoiceId('');
                }}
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
              ? `Clerical reversal for ${formatMinorCurrency(reverseTarget.amountMinor, reverseTarget.currency)} (within 24h window and only if unallocated credit has not been consumed).`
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
