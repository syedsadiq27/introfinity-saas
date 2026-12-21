'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ApiClientError,
  tenantQueryKeys,
  unwrapApiResponse,
} from '@saas/api-client';
import {
  Button,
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
import { useIdempotencyKey } from '@/hooks/use-idempotency-key';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type PaymentMethod = 'cash' | 'upi' | 'card' | 'bank_transfer' | 'other';

export function CollectPaymentQuickDialog({
  open,
  onOpenChange,
  customerId,
  customerName,
  branchId,
  preselectedInvoiceId,
  initialAmountMinor,
  currency: currencyProp,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customerId: string;
  customerName: string;
  branchId?: string;
  preselectedInvoiceId?: string;
  initialAmountMinor?: number;
  currency?: string;
}) {
  const { apiClient } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const { authorizedBranches } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const payIdem = useIdempotencyKey();

  const [invoiceId, setInvoiceId] = React.useState(preselectedInvoiceId ?? '');
  const [amountMajor, setAmountMajor] = React.useState('');
  const [method, setMethod] = React.useState<PaymentMethod>('upi');
  const [externalRef, setExternalRef] = React.useState('');
  const [notes, setNotes] = React.useState('');

  const openInvoicesQuery = useQuery({
    queryKey: keys.invoices({
      customerId,
      status: 'open',
      limit: 25,
    }),
    enabled: open && Boolean(customerId),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/billing/invoices', {
          params: {
            path: { tenantId },
            query: {
              customerId,
              status: 'open',
              limit: 25,
            },
          },
        })
      ),
  });

  const openInvoices = React.useMemo(
    () =>
      (openInvoicesQuery.data?.data ?? []).filter(
        (inv) => inv.status !== 'void' && inv.balanceDueMinor > 0
      ),
    [openInvoicesQuery.data]
  );

  const selectedInvoice = openInvoices.find(
    (inv) => inv.invoiceId === invoiceId
  );

  const resolvedCurrency =
    selectedInvoice?.currency ??
    currencyProp ??
    authorizedBranches.find((b) => b.branchId === branchId)?.currency ??
    authorizedBranches[0]?.currency ??
    'INR';

  React.useEffect(() => {
    if (!open) {
      return;
    }
    setExternalRef('');
    setNotes('');
    setMethod('upi');
    if (preselectedInvoiceId) {
      setInvoiceId(preselectedInvoiceId);
    } else if (openInvoices.length > 0 && !invoiceId) {
      setInvoiceId(openInvoices[0]!.invoiceId);
    }
  }, [open, preselectedInvoiceId, openInvoices, invoiceId]);

  React.useEffect(() => {
    if (!open) {
      return;
    }
    if (selectedInvoice) {
      setAmountMajor(
        formatMinorToMajorInput(
          selectedInvoice.balanceDueMinor,
          selectedInvoice.currency
        )
      );
    } else if (initialAmountMinor && initialAmountMinor > 0) {
      setAmountMajor(
        formatMinorToMajorInput(initialAmountMinor, resolvedCurrency)
      );
    }
  }, [open, selectedInvoice, initialAmountMinor, resolvedCurrency]);

  const recordMutation = useMutation({
    mutationFn: async () => {
      const amountMinor = parseMajorToMinor(amountMajor, resolvedCurrency);
      if (amountMinor === null || amountMinor < 1) {
        throw new Error('Enter a payment amount greater than zero');
      }
      const targetInvoice = openInvoices.find(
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
      onOpenChange(false);
      await queryClient.invalidateQueries({ queryKey: keys.all });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={`Collect payment — ${customerName}`}
        description="Record a payment and apply it directly against an open invoice or member credit."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            recordMutation.mutate();
          }}
          className="space-y-4"
        >
          {recordMutation.isError ? (
            <ErrorAlert
              message={recordMutation.error.message}
              code={
                recordMutation.error instanceof ApiClientError
                  ? recordMutation.error.code
                  : undefined
              }
            />
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="quick-pay-invoice">Apply to open invoice</Label>
            {openInvoicesQuery.isLoading ? (
              <Skeleton className="h-9 w-full" />
            ) : (
              <Select
                id="quick-pay-invoice"
                value={invoiceId}
                onChange={(e) => setInvoiceId(e.target.value)}
              >
                <option value="">Unallocated account credit</option>
                {openInvoices.map((inv) => (
                  <option key={inv.invoiceId} value={inv.invoiceId}>
                    {inv.invoiceNumber} — Due{' '}
                    {formatMinorCurrency(inv.balanceDueMinor, inv.currency)}
                  </option>
                ))}
              </Select>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="quick-pay-amount">
                Amount ({resolvedCurrency})
              </Label>
              <Input
                id="quick-pay-amount"
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amountMajor}
                onChange={(e) => setAmountMajor(e.target.value)}
                placeholder="0.00"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="quick-pay-method">Method</Label>
              <Select
                id="quick-pay-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
              >
                <option value="upi">UPI</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="bank_transfer">Bank transfer</option>
                <option value="other">Other</option>
              </Select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="quick-pay-ref">Reference (optional)</Label>
              <Input
                id="quick-pay-ref"
                value={externalRef}
                onChange={(e) => setExternalRef(e.target.value)}
                placeholder="UTR / card ref"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="quick-pay-notes">Notes (optional)</Label>
              <Input
                id="quick-pay-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Front desk collection"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={recordMutation.isPending}>
              {recordMutation.isPending ? 'Recording…' : 'Record payment'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
