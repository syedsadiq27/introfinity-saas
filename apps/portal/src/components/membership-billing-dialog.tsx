'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ApiClientError,
  tenantQueryKeys,
  unwrapApiResponse,
} from '@saas/api-client';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  ErrorAlert,
  Input,
  Label,
  Select,
  formatMinorCurrency,
  formatMinorToMajorInput,
  parseMajorToMinor,
} from '@saas/ui';
import { useIdempotencyKey } from '@/hooks/use-idempotency-key';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type PaymentMethod = 'cash' | 'upi' | 'card' | 'bank_transfer' | 'other';
type BillingMode = 'collect_payment' | 'unpaid_receivable' | 'complimentary';

export type MembershipBillingDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'enroll' | 'renew';
  preselectedCustomerId?: string;
  membership?: {
    membershipId: string;
    customerId: string;
    branchId: string;
    planId: string;
    renewalCount: number;
    effectiveStatus: string;
  };
  onCompleted?: (result: {
    membershipId: string;
    invoiceId: string | null;
  }) => void;
};

export function MembershipBillingDialog({
  open,
  onOpenChange,
  mode,
  preselectedCustomerId,
  membership,
  onCompleted,
}: MembershipBillingDialogProps) {
  const { apiClient } = useAuth();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const { resolveKey, resetKey } = useIdempotencyKey();

  const [customerId, setCustomerId] = React.useState(
    preselectedCustomerId ?? membership?.customerId ?? ''
  );
  const [planId, setPlanId] = React.useState(membership?.planId ?? '');
  const [startDate, setStartDate] = React.useState('');
  const [renewalMode, setRenewalMode] = React.useState<
    'extend' | 'restart_from_today'
  >('extend');
  const [billingMode, setBillingMode] =
    React.useState<BillingMode>('collect_payment');
  const [paymentAmount, setPaymentAmount] = React.useState('');
  const [paymentMethod, setPaymentMethod] =
    React.useState<PaymentMethod>('cash');
  const [externalRef, setExternalRef] = React.useState('');
  const [discountAmount, setDiscountAmount] = React.useState('');
  const [discountReason, setDiscountReason] = React.useState('');
  const [reason, setReason] = React.useState('');
  const [taxRatePercent, setTaxRatePercent] = React.useState('');
  const [taxName, setTaxName] = React.useState('VAT');
  const [taxMode, setTaxMode] = React.useState<'exclusive' | 'inclusive'>(
    'exclusive'
  );
  const [validationError, setValidationError] = React.useState<string | null>(
    null
  );

  const customersQuery = useQuery({
    queryKey: keys.customers({
      branchId: selectedBranchId ?? undefined,
      status: 'active',
      limit: 100,
    }),
    enabled: open && mode === 'enroll' && !preselectedCustomerId,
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

  const plansQuery = useQuery({
    queryKey: keys.gymPlans({ status: 'active', limit: 100 }),
    enabled: open,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/gym/plans', {
          params: { path: { tenantId }, query: { status: 'active', limit: 100 } },
        })
      ),
  });

  const customers = customersQuery.data?.data ?? [];
  const plans = plansQuery.data?.data ?? [];
  const selectedPlan = React.useMemo(
    () => plans.find((p) => p.planId === planId) ?? null,
    [plans, planId]
  );

  React.useEffect(() => {
    if (!open) {
      return;
    }
    resetKey();
    setValidationError(null);
    setCustomerId(preselectedCustomerId ?? membership?.customerId ?? '');
    setPlanId(membership?.planId ?? '');
    setStartDate('');
    setRenewalMode('extend');
    setBillingMode('collect_payment');
    setPaymentMethod('cash');
    setExternalRef('');
    setDiscountAmount('');
    setDiscountReason('');
    setReason('');
    setTaxRatePercent('');
  }, [open, preselectedCustomerId, membership, resetKey]);

  React.useEffect(() => {
    if (!selectedPlan) {
      return;
    }
    if (selectedPlan.priceMinor === 0) {
      setBillingMode('complimentary');
      setPaymentAmount('0');
    } else if (billingMode === 'collect_payment') {
      setPaymentAmount(
        formatMinorToMajorInput(selectedPlan.priceMinor, selectedPlan.currency)
      );
    }
  }, [selectedPlan, billingMode]);

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (!selectedPlan) {
        throw new Error('Select a membership plan');
      }
      const currency = selectedPlan.currency;
      const discountMinor = discountAmount.trim()
        ? parseMajorToMinor(discountAmount, currency)
        : 0;
      if (discountMinor === null) {
        throw new Error('Enter a valid discount amount');
      }
      if (discountMinor > 0 && discountReason.trim().length < 3) {
        throw new Error('Provide a discount reason (at least 3 characters)');
      }

      const taxRate = taxRatePercent.trim() ? Number(taxRatePercent.trim()) : 0;
      if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
        throw new Error('Enter a valid tax percentage between 0 and 100');
      }
      const taxComponents =
        taxRate > 0
          ? [
              {
                code: taxName.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'TAX',
                name: taxName.trim() || 'Tax',
                rateBps: Math.round(taxRate * 100),
              },
            ]
          : undefined;

      let initialPayment:
        | {
            amountMinor: number;
            method: PaymentMethod;
            externalTransactionId?: string;
          }
        | undefined;

      if (billingMode === 'collect_payment') {
        const amountMinor = parseMajorToMinor(paymentAmount, currency);
        if (amountMinor === null || amountMinor < 1) {
          throw new Error('Enter a payment amount greater than zero');
        }
        initialPayment = {
          amountMinor,
          method: paymentMethod,
          ...(externalRef.trim()
            ? { externalTransactionId: externalRef.trim() }
            : {}),
        };
      }

      if (billingMode === 'unpaid_receivable' && reason.trim().length < 3) {
        throw new Error(
          'Provide an unpaid activation reason (at least 3 characters)'
        );
      }
      if (
        billingMode === 'complimentary' &&
        selectedPlan.priceMinor > 0 &&
        reason.trim().length < 3
      ) {
        throw new Error(
          'Provide a complimentary grant reason (at least 3 characters)'
        );
      }

      const sharedBilling = {
        ...(taxComponents ? { taxMode, taxComponents } : {}),
        ...(discountMinor > 0
          ? { discountMinor, discountReason: discountReason.trim() }
          : {}),
        ...(billingMode === 'complimentary'
          ? {
              complimentary: true,
              ...(reason.trim() ? { complimentaryReason: reason.trim() } : {}),
            }
          : {}),
        ...(billingMode === 'unpaid_receivable'
          ? { unpaidActivationReason: reason.trim() }
          : {}),
        ...(initialPayment ? { initialPayment } : {}),
      };

      if (mode === 'enroll') {
        if (!customerId) {
          throw new Error('Select a customer');
        }
        const body = {
          customerId,
          planId: selectedPlan.planId,
          ...(startDate ? { startDate } : {}),
          ...sharedBilling,
        };
        const idempotencyKey = resolveKey({ mode, body });
        return unwrapApiResponse(
          await apiClient.POST(
            '/v1/tenants/{tenantId}/gym/memberships/enroll-and-bill',
            {
              params: {
                path: { tenantId },
                header: { 'Idempotency-Key': idempotencyKey },
              },
              body,
            }
          )
        );
      }

      if (!membership) {
        throw new Error('Missing membership reference');
      }
      const body = {
        planId: selectedPlan.planId,
        mode: renewalMode,
        expectedRenewalCount: membership.renewalCount,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...sharedBilling,
      };
      const idempotencyKey = resolveKey({
        mode,
        membershipId: membership.membershipId,
        body,
      });
      return unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/gym/memberships/{membershipId}/renew-and-bill',
          {
            params: {
              path: { tenantId, membershipId: membership.membershipId },
              header: { 'Idempotency-Key': idempotencyKey },
            },
            body,
          }
        )
      );
    },
    onSuccess: async (data) => {
      resetKey();
      await queryClient.invalidateQueries({ queryKey: keys.all });
      onCompleted?.({
        membershipId: data.membership.membershipId,
        invoiceId: data.invoice?.invoiceId ?? null,
      });
      onOpenChange(false);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    submitMutation.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={
          mode === 'enroll'
            ? 'Enroll & Bill Membership'
            : 'Renew & Bill Membership'
        }
        description="Creates the membership cycle, immutable invoice, and optional payment atomically with idempotency protection."
        className="max-w-xl max-h-[90vh] overflow-y-auto"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {validationError ? <ErrorAlert message={validationError} /> : null}
          {submitMutation.isError ? (
            <ErrorAlert
              message={submitMutation.error.message}
              code={
                submitMutation.error instanceof ApiClientError
                  ? submitMutation.error.code
                  : undefined
              }
              requestId={
                submitMutation.error instanceof ApiClientError
                  ? submitMutation.error.requestId
                  : null
              }
            />
          ) : null}

          {mode === 'enroll' && !preselectedCustomerId ? (
            <div className="space-y-1.5">
              <Label htmlFor="enroll-customer">Customer</Label>
              <Select
                id="enroll-customer"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                required
              >
                <option value="">Select customer…</option>
                {customers.map((c) => (
                  <option key={c.customerId} value={c.customerId}>
                    {c.fullName} {c.phone ? `(${c.phone})` : ''}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="enroll-plan">Membership Plan</Label>
            <Select
              id="enroll-plan"
              value={planId}
              onChange={(e) => setPlanId(e.target.value)}
              required
            >
              <option value="">Select active plan…</option>
              {plans.map((p) => (
                <option key={p.planId} value={p.planId}>
                  {p.name} — {formatMinorCurrency(p.priceMinor, p.currency)} /{' '}
                  {p.durationMonths} mo
                </option>
              ))}
            </Select>
            {selectedPlan ? (
              <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-[var(--ink-muted)]">
                <Badge tone="neutral">
                  {formatMinorCurrency(
                    selectedPlan.priceMinor,
                    selectedPlan.currency
                  )}
                </Badge>
                <span>{selectedPlan.durationMonths} month(s)</span>
                <span>Currency: {selectedPlan.currency}</span>
              </div>
            ) : null}
          </div>

          {mode === 'enroll' ? (
            <div className="space-y-1.5">
              <Label htmlFor="enroll-start-date">
                Start Date (optional — defaults to branch today)
              </Label>
              <Input
                id="enroll-start-date"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="renew-mode">Renewal Mode</Label>
              <Select
                id="renew-mode"
                value={renewalMode}
                onChange={(e) =>
                  setRenewalMode(
                    e.target.value as 'extend' | 'restart_from_today'
                  )
                }
              >
                <option value="extend">
                  Extend from current expiry (preserves remaining days)
                </option>
                <option value="restart_from_today">
                  Restart from branch today
                </option>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="billing-mode">Billing & Payment Mode</Label>
            <Select
              id="billing-mode"
              value={billingMode}
              onChange={(e) => setBillingMode(e.target.value as BillingMode)}
            >
              <option value="collect_payment">
                Issue invoice & collect payment (full or partial)
              </option>
              <option value="unpaid_receivable">
                Issue invoice & activate unpaid (creates receivable)
              </option>
              <option value="complimentary">
                Complimentary grant (zero-charge)
              </option>
            </Select>
          </div>

          {billingMode === 'collect_payment' ? (
            <div className="grid gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-canvas)]/60 p-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pay-amount">
                  Payment Amount ({selectedPlan?.currency ?? 'Currency'})
                </Label>
                <Input
                  id="pay-amount"
                  type="number"
                  step="any"
                  min="0.01"
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(e.target.value)}
                  placeholder="0.00"
                  required
                />
                <p className="text-[11px] text-[var(--ink-muted)]">
                  Enter less than invoice total for partial payment, or more to
                  credit the customer account.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pay-method">Payment Method</Label>
                <Select
                  id="pay-method"
                  value={paymentMethod}
                  onChange={(e) =>
                    setPaymentMethod(e.target.value as PaymentMethod)
                  }
                >
                  <option value="cash">Cash</option>
                  <option value="card">Card</option>
                  <option value="upi">UPI</option>
                  <option value="bank_transfer">Bank transfer</option>
                  <option value="other">Other</option>
                </Select>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="pay-ext-ref">
                  External Reference / Receipt # (optional)
                </Label>
                <Input
                  id="pay-ext-ref"
                  value={externalRef}
                  onChange={(e) => setExternalRef(e.target.value)}
                  placeholder="e.g. POS-2026-0041"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="activation-reason">
                {billingMode === 'complimentary'
                  ? 'Complimentary Reason'
                  : 'Unpaid Activation Reason'}
              </Label>
              <Input
                id="activation-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  billingMode === 'complimentary'
                    ? 'e.g. Staff benefit or VIP promo'
                    : 'e.g. Approved 7-day invoice terms'
                }
                required={
                  billingMode === 'unpaid_receivable' ||
                  (selectedPlan?.priceMinor ?? 0) > 0
                }
              />
            </div>
          )}

          {billingMode !== 'complimentary' ? (
            <details className="rounded-lg border border-[var(--border-hairline)] px-3 py-2">
              <summary className="cursor-pointer text-xs font-medium text-[var(--ink-secondary)]">
                Optional tax & discount
              </summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="enroll-tax-name">Tax Label</Label>
                  <Input
                    id="enroll-tax-name"
                    value={taxName}
                    onChange={(e) => setTaxName(e.target.value)}
                    placeholder="VAT"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="enroll-tax-rate">Tax Rate (%)</Label>
                  <Input
                    id="enroll-tax-rate"
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={taxRatePercent}
                    onChange={(e) => setTaxRatePercent(e.target.value)}
                    placeholder="0"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="enroll-tax-mode">Tax Mode</Label>
                  <Select
                    id="enroll-tax-mode"
                    value={taxMode}
                    onChange={(e) =>
                      setTaxMode(e.target.value as 'exclusive' | 'inclusive')
                    }
                  >
                    <option value="exclusive">Exclusive (added on top)</option>
                    <option value="inclusive">Inclusive (within price)</option>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="enroll-discount">
                    Discount ({selectedPlan?.currency ?? 'Amount'})
                  </Label>
                  <Input
                    id="enroll-discount"
                    type="number"
                    step="any"
                    min="0"
                    value={discountAmount}
                    onChange={(e) => setDiscountAmount(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
                {discountAmount.trim() && Number(discountAmount) > 0 ? (
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="enroll-discount-reason">
                      Discount Reason
                    </Label>
                    <Input
                      id="enroll-discount-reason"
                      value={discountReason}
                      onChange={(e) => setDiscountReason(e.target.value)}
                      placeholder="e.g. Opening week discount"
                      required
                    />
                  </div>
                ) : null}
              </div>
            </details>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={submitMutation.isPending}>
              {submitMutation.isPending
                ? 'Processing…'
                : mode === 'enroll'
                  ? 'Confirm Enrollment'
                  : 'Confirm Renewal'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
