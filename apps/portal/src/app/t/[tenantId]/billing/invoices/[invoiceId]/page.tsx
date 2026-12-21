'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Ban,
  CreditCard,
  MessageSquare,
  Receipt,
  Wallet,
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
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  ErrorAlert,
  Input,
  Label,
  Select,
  Skeleton,
  StatCard,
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

type PaymentMethod = 'cash' | 'upi' | 'card' | 'bank_transfer' | 'other';

export default function InvoiceDetailPage() {
  const params = useParams<{ tenantId: string; invoiceId: string }>();
  const invoiceId = params.invoiceId;
  const { apiClient } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const { can } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const payIdem = useIdempotencyKey();
  const creditIdem = useIdempotencyKey();
  const cnIdem = useIdempotencyKey();
  const voidIdem = useIdempotencyKey();

  const [payOpen, setPayOpen] = React.useState(false);
  const [payAmount, setPayAmount] = React.useState('');
  const [payMethod, setPayMethod] = React.useState<PaymentMethod>('cash');
  const [payExtRef, setPayExtRef] = React.useState('');
  const [payNotes, setPayNotes] = React.useState('');

  const [creditOpen, setCreditOpen] = React.useState(false);
  const [creditAmount, setCreditAmount] = React.useState('');
  const [creditNotes, setCreditNotes] = React.useState('');

  const [cnOpen, setCnOpen] = React.useState(false);
  const [cnAmount, setCnAmount] = React.useState('');
  const [cnReason, setCnReason] = React.useState('');

  const [voidOpen, setVoidOpen] = React.useState(false);
  const [voidReason, setVoidReason] = React.useState('');
  const [waShareOpen, setWaShareOpen] = React.useState(false);

  const invoiceQuery = useQuery({
    queryKey: keys.invoice(invoiceId),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/billing/invoices/{invoiceId}',
          { params: { path: { tenantId, invoiceId } } }
        )
      ),
  });

  const allocationsQuery = useQuery({
    queryKey: keys.invoiceAllocations(invoiceId),
    enabled: Boolean(invoiceQuery.data),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/billing/invoices/{invoiceId}/allocations',
          { params: { path: { tenantId, invoiceId } } }
        )
      ),
  });

  const invoice = invoiceQuery.data?.invoice ?? null;

  const balanceQuery = useQuery({
    queryKey: keys.customerBalance(invoice?.customerId ?? 'none', {
      branchId: invoice?.branchId,
      currency: invoice?.currency,
    }),
    enabled: Boolean(invoice) && can('tenant:ledger:read'),
    retry: false,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/billing/accounts/{customerId}/balance',
          {
            params: {
              path: { tenantId, customerId: invoice!.customerId },
              query: {
                branchId: invoice!.branchId,
                currency: invoice!.currency,
              },
            },
          }
        )
      ),
  });

  const collectPaymentMutation = useMutation({
    mutationFn: async () => {
      if (!invoice) {
        throw new Error('Invoice not loaded');
      }
      const amountMinor = parseMajorToMinor(payAmount, invoice.currency);
      if (amountMinor === null || amountMinor < 1) {
        throw new Error('Enter a valid payment amount greater than zero');
      }
      const allocMinor = Math.min(amountMinor, invoice.balanceDueMinor);
      const body = {
        customerId: invoice.customerId,
        amountMinor,
        method: payMethod,
        ...(payExtRef.trim()
          ? { externalTransactionId: payExtRef.trim() }
          : {}),
        ...(payNotes.trim() ? { notes: payNotes.trim() } : {}),
        ...(allocMinor > 0
          ? {
              allocations: [
                { invoiceId: invoice.invoiceId, amountMinor: allocMinor },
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
      setPayOpen(false);
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  const applyCreditMutation = useMutation({
    mutationFn: async () => {
      if (!invoice) {
        throw new Error('Invoice not loaded');
      }
      const amountMinor = parseMajorToMinor(creditAmount, invoice.currency);
      if (amountMinor === null || amountMinor < 1) {
        throw new Error('Enter a valid credit amount');
      }
      const body = {
        customerId: invoice.customerId,
        invoiceId: invoice.invoiceId,
        amountMinor,
        ...(creditNotes.trim() ? { notes: creditNotes.trim() } : {}),
      };
      const idempotencyKey = creditIdem.resolveKey(body);
      return unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/billing/credits/apply', {
          params: {
            path: { tenantId },
            header: { 'Idempotency-Key': idempotencyKey },
          },
          body,
        })
      );
    },
    onSuccess: async () => {
      creditIdem.resetKey();
      setCreditOpen(false);
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  const issueCreditNoteMutation = useMutation({
    mutationFn: async () => {
      if (!invoice) {
        throw new Error('Invoice not loaded');
      }
      const amountMinor = parseMajorToMinor(cnAmount, invoice.currency);
      if (amountMinor === null || amountMinor < 1) {
        throw new Error('Enter a valid credit note amount');
      }
      const body = {
        invoiceId: invoice.invoiceId,
        amountMinor,
        reason: cnReason.trim(),
      };
      const idempotencyKey = cnIdem.resolveKey(body);
      return unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/billing/credit-notes', {
          params: {
            path: { tenantId },
            header: { 'Idempotency-Key': idempotencyKey },
          },
          body,
        })
      );
    },
    onSuccess: async () => {
      cnIdem.resetKey();
      setCnOpen(false);
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  const voidMutation = useMutation({
    mutationFn: async () => {
      if (!invoice) {
        throw new Error('Invoice not loaded');
      }
      const body = { reason: voidReason.trim() };
      const idempotencyKey = voidIdem.resolveKey({
        invoiceId: invoice.invoiceId,
        body,
      });
      return unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/billing/invoices/{invoiceId}/void',
          {
            params: {
              path: { tenantId, invoiceId: invoice.invoiceId },
              header: { 'Idempotency-Key': idempotencyKey },
            },
            body,
          }
        )
      );
    },
    onSuccess: async () => {
      voidIdem.resetKey();
      setVoidOpen(false);
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  if (invoiceQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <div className="grid gap-4 sm:grid-cols-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (invoiceQuery.isError || !invoice) {
    const err = invoiceQuery.error;
    return (
      <div className="space-y-4">
        <Button asChild variant="ghost" size="sm">
          <Link href={`/t/${tenantId}/billing/invoices`}>
            <ArrowLeft className="h-4 w-4" />
            Back to invoices
          </Link>
        </Button>
        <ErrorAlert
          title="Unable to load invoice"
          message={err instanceof Error ? err.message : 'Invoice not found'}
          code={err instanceof ApiClientError ? err.code : undefined}
        />
      </div>
    );
  }

  const allocations = allocationsQuery.data?.data ?? [];
  const availableCreditMinor =
    balanceQuery.data?.balance.creditBalanceMinor ?? 0;
  const isOpen = invoice.status !== 'void' && invoice.balanceDueMinor > 0;
  const base = `/t/${tenantId}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="-ml-2 h-7 px-2"
            >
              <Link href={`${base}/billing/invoices`}>
                <ArrowLeft className="h-3.5 w-3.5" />
                Invoices
              </Link>
            </Button>
            <Badge
              tone={
                invoice.status === 'paid'
                  ? 'success'
                  : invoice.status === 'void'
                    ? 'neutral'
                    : 'warning'
              }
            >
              {invoice.status.replace('_', ' ')}
            </Badge>
          </div>
          <h1 className="mt-1 font-mono text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            {invoice.invoiceNumber}
          </h1>
          <p className="text-xs text-[var(--ink-muted)]">
            Customer:{' '}
            <Link
              href={`${base}/customers/${invoice.customerId}`}
              className="font-medium text-[var(--brand-primary)] hover:underline"
            >
              {invoice.customerSnapshot.fullName}
            </Link>{' '}
            · Issued {formatCalendarDate(invoice.effectiveDate)}
            {invoice.dueDate
              ? ` · Due ${formatCalendarDate(invoice.dueDate)}`
              : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <PdfDownloadButton
            tenantId={tenantId}
            target={{ kind: 'invoice', invoiceId: invoice.invoiceId }}
            label="Download PDF"
            mode="download"
            variant="secondary"
            size="sm"
          />
          <PdfDownloadButton
            tenantId={tenantId}
            target={{ kind: 'invoice', invoiceId: invoice.invoiceId }}
            label="Print / View"
            mode="preview"
            variant="ghost"
            size="sm"
          />
          {can('tenant:notifications:send') ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setWaShareOpen(true)}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Share via WhatsApp
            </Button>
          ) : null}
          {isOpen && can('tenant:payments:record') ? (
            <Button
              size="sm"
              onClick={() => {
                payIdem.resetKey();
                collectPaymentMutation.reset();
                setPayAmount(
                  formatMinorToMajorInput(
                    invoice.balanceDueMinor,
                    invoice.currency
                  )
                );
                setPayMethod('cash');
                setPayExtRef('');
                setPayNotes('');
                setPayOpen(true);
              }}
            >
              <CreditCard className="h-4 w-4" />
              Collect payment
            </Button>
          ) : null}

          {isOpen &&
          availableCreditMinor > 0 &&
          can('tenant:payments:record') ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                creditIdem.resetKey();
                applyCreditMutation.reset();
                const maxApply = Math.min(
                  availableCreditMinor,
                  invoice.balanceDueMinor
                );
                setCreditAmount(
                  formatMinorToMajorInput(maxApply, invoice.currency)
                );
                setCreditNotes('');
                setCreditOpen(true);
              }}
            >
              <Wallet className="h-4 w-4" />
              Apply credit (
              {formatMinorCurrency(availableCreditMinor, invoice.currency)})
            </Button>
          ) : null}

          {invoice.status !== 'void' && can('tenant:credit_notes:issue') ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                cnIdem.resetKey();
                issueCreditNoteMutation.reset();
                setCnAmount(
                  formatMinorToMajorInput(invoice.totalMinor, invoice.currency)
                );
                setCnReason('');
                setCnOpen(true);
              }}
            >
              <Receipt className="h-4 w-4" />
              Credit note
            </Button>
          ) : null}

          {invoice.status === 'issued' &&
          invoice.allocatedMinor === 0 &&
          can('tenant:invoices:void') ? (
            <>
              <span
                aria-hidden="true"
                className="mx-1 hidden h-5 w-px bg-[var(--border-hairline)] sm:inline-block"
              />
              <Button
                variant="ghost"
                size="sm"
                className="text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                onClick={() => {
                  voidIdem.resetKey();
                  voidMutation.reset();
                  setVoidReason('');
                  setVoidOpen(true);
                }}
              >
                <Ban className="h-4 w-4" />
                Void
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Invoice Total"
          value={formatMinorCurrency(invoice.totalMinor, invoice.currency)}
          hint={`Subtotal ${formatMinorCurrency(invoice.subtotalMinor, invoice.currency)} · Tax ${formatMinorCurrency(invoice.taxTotalMinor, invoice.currency)}`}
        />
        <StatCard
          label="Paid"
          value={formatMinorCurrency(invoice.allocatedMinor, invoice.currency)}
          hint="Payments & credits allocated"
        />
        <StatCard
          label="Credited"
          value={formatMinorCurrency(invoice.creditedMinor, invoice.currency)}
          hint="Credit notes applied"
        />
        <StatCard
          label="Balance Due"
          value={formatMinorCurrency(invoice.balanceDueMinor, invoice.currency)}
          tone={invoice.balanceDueMinor > 0 ? 'warning' : 'default'}
          hint={
            availableCreditMinor > 0
              ? `Customer credit available: ${formatMinorCurrency(availableCreditMinor, invoice.currency)}`
              : 'Current receivable'
          }
        />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Line Items</CardTitle>
          <CardDescription>
            Immutable invoice lines captured at issuance
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  <th className="px-5 py-3">Description</th>
                  <th className="px-4 py-3 text-right">Qty</th>
                  <th className="px-4 py-3 text-right">Unit Price</th>
                  <th className="px-4 py-3 text-right">Discount</th>
                  <th className="px-4 py-3 text-right">Tax</th>
                  <th className="px-5 py-3 text-right">Line Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {invoice.lineItems.map((line) => (
                  <tr key={line.lineId}>
                    <td className="px-5 py-3 font-medium text-[var(--ink-primary)]">
                      {line.description}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {line.quantity}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatMinorCurrency(
                        line.unitPriceMinor,
                        invoice.currency
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[var(--ink-muted)]">
                      {formatMinorCurrency(
                        line.discountMinor,
                        invoice.currency
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[var(--ink-muted)]">
                      {formatMinorCurrency(line.taxMinor, invoice.currency)}
                    </td>
                    <td className="px-5 py-3 text-right font-medium tabular-nums">
                      {formatMinorCurrency(line.totalMinor, invoice.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {invoice.notes ? (
            <div className="border-t border-[var(--border-hairline)] px-5 py-3 text-xs text-[var(--ink-secondary)]">
              <span className="font-medium">Notes:</span> {invoice.notes}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Payment & Credit Allocations</CardTitle>
          <CardDescription>
            Traceable settlement entries applied to this invoice
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {allocationsQuery.isLoading ? (
            <div className="p-5">
              <Skeleton className="h-10 w-full" />
            </div>
          ) : allocations.length === 0 ? (
            <p className="px-5 py-6 text-sm text-[var(--ink-muted)]">
              No payments or credits allocated to this invoice yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Allocation ID</th>
                    <th className="px-4 py-3">Kind</th>
                    <th className="px-4 py-3">Posted At</th>
                    <th className="px-4 py-3">Effective Date</th>
                    <th className="px-5 py-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {allocations.map((alloc) => (
                    <tr key={alloc.allocationId}>
                      <td className="px-5 py-3 font-mono text-xs">
                        {alloc.allocationId}
                      </td>
                      <td className="px-4 py-3 text-xs capitalize">
                        <Badge
                          tone={
                            alloc.kind === 'reversal' ? 'neutral' : 'success'
                          }
                        >
                          {alloc.kind.replace('_', ' ')}
                        </Badge>
                        {alloc.paymentId ? (
                          <span className="ml-1.5 font-mono text-[var(--ink-muted)]">
                            ({alloc.paymentId})
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--ink-muted)]">
                        {formatDateTime(alloc.postedAt)}
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--ink-muted)]">
                        {formatCalendarDate(alloc.effectiveDate)}
                      </td>
                      <td className="px-5 py-3 text-right font-medium tabular-nums">
                        {formatMinorCurrency(
                          alloc.amountMinor,
                          invoice.currency
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        <DialogContent
          title="Collect Payment"
          description={`Applies payment toward ${invoice.invoiceNumber}. Any overpayment automatically posts to customer credit.`}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              collectPaymentMutation.mutate();
            }}
            className="space-y-4"
          >
            {collectPaymentMutation.isError ? (
              <ErrorAlert
                message={collectPaymentMutation.error.message}
                code={
                  collectPaymentMutation.error instanceof ApiClientError
                    ? collectPaymentMutation.error.code
                    : undefined
                }
              />
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="inv-pay-amount">
                  Amount ({invoice.currency})
                </Label>
                <Input
                  id="inv-pay-amount"
                  type="number"
                  step="any"
                  min="0.01"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-pay-method">Method</Label>
                <Select
                  id="inv-pay-method"
                  value={payMethod}
                  onChange={(e) =>
                    setPayMethod(e.target.value as PaymentMethod)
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
              <Label htmlFor="inv-pay-ref">
                External Transaction Ref (optional)
              </Label>
              <Input
                id="inv-pay-ref"
                value={payExtRef}
                onChange={(e) => setPayExtRef(e.target.value)}
                placeholder="e.g. TXN-98412"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-pay-notes">Notes (optional)</Label>
              <Input
                id="inv-pay-notes"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setPayOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={collectPaymentMutation.isPending}
              >
                {collectPaymentMutation.isPending
                  ? 'Recording…'
                  : 'Record payment'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={creditOpen} onOpenChange={setCreditOpen}>
        <DialogContent
          title="Apply Customer Credit"
          description={`Available credit: ${formatMinorCurrency(availableCreditMinor, invoice.currency)}. Consumes open credit sources FIFO.`}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              applyCreditMutation.mutate();
            }}
            className="space-y-4"
          >
            {applyCreditMutation.isError ? (
              <ErrorAlert
                message={applyCreditMutation.error.message}
                code={
                  applyCreditMutation.error instanceof ApiClientError
                    ? applyCreditMutation.error.code
                    : undefined
                }
              />
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="apply-credit-amount">
                Amount to Apply ({invoice.currency})
              </Label>
              <Input
                id="apply-credit-amount"
                type="number"
                step="any"
                min="0.01"
                value={creditAmount}
                onChange={(e) => setCreditAmount(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="apply-credit-notes">Notes (optional)</Label>
              <Input
                id="apply-credit-notes"
                value={creditNotes}
                onChange={(e) => setCreditNotes(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setCreditOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={applyCreditMutation.isPending}
              >
                {applyCreditMutation.isPending ? 'Applying…' : 'Apply credit'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={cnOpen} onOpenChange={setCnOpen}>
        <DialogContent
          title="Issue Credit Note"
          description="Reverses invoice charges proportionally (including taxes) and creates refundable customer credit if already paid."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              issueCreditNoteMutation.mutate();
            }}
            className="space-y-4"
          >
            {issueCreditNoteMutation.isError ? (
              <ErrorAlert
                message={issueCreditNoteMutation.error.message}
                code={
                  issueCreditNoteMutation.error instanceof ApiClientError
                    ? issueCreditNoteMutation.error.code
                    : undefined
                }
              />
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="cn-amount">
                Credit Amount ({invoice.currency})
              </Label>
              <Input
                id="cn-amount"
                type="number"
                step="any"
                min="0.01"
                value={cnAmount}
                onChange={(e) => setCnAmount(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cn-reason">Reason</Label>
              <Input
                id="cn-reason"
                value={cnReason}
                onChange={(e) => setCnReason(e.target.value)}
                placeholder="e.g. Service adjustment or membership cancellation"
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setCnOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={issueCreditNoteMutation.isPending}
              >
                {issueCreditNoteMutation.isPending
                  ? 'Issuing…'
                  : 'Issue credit note'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={voidOpen} onOpenChange={setVoidOpen}>
        <DialogContent
          title="Void Invoice"
          description="Voids an unpaid invoice with an immutable reversal entry in the ledger. This action cannot be undone."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              voidMutation.mutate();
            }}
            className="space-y-4"
          >
            {voidMutation.isError ? (
              <ErrorAlert
                message={voidMutation.error.message}
                code={
                  voidMutation.error instanceof ApiClientError
                    ? voidMutation.error.code
                    : undefined
                }
              />
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="void-reason">Void Reason</Label>
              <Input
                id="void-reason"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="e.g. Duplicate manual invoice"
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setVoidOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="danger"
                size="sm"
                disabled={voidMutation.isPending}
              >
                {voidMutation.isPending ? 'Voiding…' : 'Confirm void'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <WhatsAppShareDialog
        open={waShareOpen}
        onOpenChange={setWaShareOpen}
        tenantId={tenantId}
        customerId={invoice.customerId}
        templateKey="invoice_summary"
        contextKind="invoice"
        contextId={invoice.invoiceId}
        includeDocumentShare
        documentKind="invoice"
        documentId={invoice.invoiceId}
        title={`Share ${invoice.invoiceNumber} via WhatsApp`}
      />
    </div>
  );
}
