'use client';

import * as React from 'react';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  AlertTriangle,
  Calendar,
  Check,
  CreditCard,
  Dumbbell,
  Loader2,
  Lock,
  Plus,
  ShoppingBag,
  Sparkles,
  Trash2,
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
  Dialog,
  DialogContent,
  ErrorAlert,
  Input,
  Label,
  Select,
  formatCalendarDate,
  formatMinorCurrency,
  formatMinorToMajorInput,
  parseMajorToMinor,
} from '@saas/ui';
import {
  CustomerCombobox,
  type CustomerComboboxOption,
} from '@/components/customer-combobox';
import { useIdempotencyKey } from '@/hooks/use-idempotency-key';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type PaymentMethod = 'cash' | 'upi' | 'card' | 'bank_transfer' | 'other';
type BillingMode = 'collect_payment' | 'unpaid_receivable' | 'complimentary';

const PAYMENT_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'cash', label: 'Cash' },
  { value: 'card', label: 'Card' },
  { value: 'upi', label: 'UPI' },
  { value: 'bank_transfer', label: 'Bank' },
  { value: 'other', label: 'Other' },
];

export type MembershipBillingDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'enroll' | 'renew';
  preselectedCustomerId?: string;
  preselectedCustomerName?: string;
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
  preselectedCustomerName,
  membership,
  onCompleted,
}: MembershipBillingDialogProps) {
  const { apiClient } = useAuth();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can, authorizedBranches } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const { resolveKey, resetKey } = useIdempotencyKey();

  const branchNameById = React.useMemo(
    () => new Map(authorizedBranches.map((b) => [b.branchId, b.name])),
    [authorizedBranches]
  );

  const [customerId, setCustomerId] = React.useState(
    preselectedCustomerId ?? membership?.customerId ?? ''
  );
  const [selectedCustomer, setSelectedCustomer] =
    React.useState<CustomerComboboxOption | null>(null);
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
  const [selectedCatalogItems, setSelectedCatalogItems] = React.useState<
    Array<{ itemId: string; quantity: number }>
  >([]);
  const [waivedCatalogItemIds, setWaivedCatalogItemIds] = React.useState<
    string[]
  >([]);
  const [catalogPickerId, setCatalogPickerId] = React.useState('');
  const [validationError, setValidationError] = React.useState<string | null>(
    null
  );

  const plansQuery = useQuery({
    queryKey: keys.gymPlans({ status: 'active', limit: 100 }),
    enabled: open,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/gym/plans', {
          params: {
            path: { tenantId },
            query: { status: 'active', limit: 100 },
          },
        })
      ),
  });

  const activeCustomerBranchId =
    selectedCustomer?.branchId ?? membership?.branchId ?? selectedBranchId;

  const catalogQuery = useQuery({
    queryKey: keys.catalogItems({
      branchId: activeCustomerBranchId || undefined,
      status: 'active',
      limit: 100,
    }),
    enabled:
      open && Boolean(activeCustomerBranchId) && can('tenant:catalog:read'),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/catalog/items', {
          params: {
            path: { tenantId },
            query: {
              branchId: activeCustomerBranchId!,
              status: 'active',
              limit: 100,
            },
          },
        })
      ),
  });

  const branchCatalogItems = catalogQuery.data?.data ?? [];
  const catalogById = React.useMemo(
    () => new Map(branchCatalogItems.map((item) => [item.itemId, item])),
    [branchCatalogItems]
  );

  React.useEffect(() => {
    setSelectedCatalogItems([]);
    setWaivedCatalogItemIds([]);
    setCatalogPickerId('');
  }, [activeCustomerBranchId, open]);
  const allPlans = plansQuery.data?.data ?? [];
  const plans = React.useMemo(() => {
    if (!activeCustomerBranchId) {
      return allPlans;
    }
    const matching = allPlans.filter(
      (p) => !p.branchId || p.branchId === activeCustomerBranchId
    );
    return matching.length > 0 ? matching : allPlans;
  }, [allPlans, activeCustomerBranchId]);
  const selectedPlan = React.useMemo(
    () => plans.find((p) => p.planId === planId) ?? null,
    [plans, planId]
  );
  const selectedCustomerName =
    preselectedCustomerName ?? selectedCustomer?.fullName ?? null;

  React.useEffect(() => {
    if (!open) {
      return;
    }
    resetKey();
    setValidationError(null);
    setCustomerId(preselectedCustomerId ?? membership?.customerId ?? '');
    setSelectedCustomer(null);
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

  const previewBody = React.useMemo(() => {
    if (!open || !selectedPlan) {
      return null;
    }
    if (mode === 'enroll' && !customerId) {
      return null;
    }
    if (mode === 'renew' && !membership?.membershipId) {
      return null;
    }

    const currency = selectedPlan.currency;
    const parsedDiscount = discountAmount.trim()
      ? parseMajorToMinor(discountAmount, currency)
      : 0;
    const discountMinor =
      parsedDiscount !== null && parsedDiscount >= 0 ? parsedDiscount : 0;

    const parsedTaxRate = taxRatePercent.trim()
      ? Number(taxRatePercent.trim())
      : 0;
    const validTaxRate =
      Number.isFinite(parsedTaxRate) &&
      parsedTaxRate > 0 &&
      parsedTaxRate <= 100
        ? parsedTaxRate
        : 0;
    const taxComponents =
      validTaxRate > 0
        ? [
            {
              code:
                taxName
                  .trim()
                  .toUpperCase()
                  .replace(/[^A-Z0-9_-]/g, '') || 'TAX',
              name: taxName.trim() || 'Tax',
              rateBps: Math.round(validTaxRate * 100),
            },
          ]
        : undefined;

    const parsedPayment =
      billingMode === 'collect_payment' && paymentAmount.trim()
        ? parseMajorToMinor(paymentAmount, currency)
        : 0;
    const initialPaymentAmountMinor =
      billingMode === 'collect_payment' &&
      parsedPayment !== null &&
      parsedPayment >= 0
        ? parsedPayment
        : 0;

    return {
      mode,
      ...(mode === 'enroll'
        ? { customerId, ...(startDate ? { startDate } : {}) }
        : {
            membershipId: membership!.membershipId,
            renewalMode,
          }),
      planId: selectedPlan.planId,
      ...(billingMode !== 'complimentary' && taxComponents
        ? { taxMode, taxComponents }
        : {}),
      ...(billingMode !== 'complimentary' && discountMinor > 0
        ? { discountMinor }
        : {}),
      ...(billingMode === 'complimentary' ? { complimentary: true } : {}),
      ...(billingMode !== 'complimentary' && selectedCatalogItems.length > 0
        ? { additionalCatalogItems: selectedCatalogItems }
        : {}),
      ...(billingMode !== 'complimentary' && waivedCatalogItemIds.length > 0
        ? { waivedCatalogItemIds }
        : {}),
      initialPaymentAmountMinor,
    };
  }, [
    open,
    selectedPlan,
    mode,
    customerId,
    membership,
    startDate,
    renewalMode,
    discountAmount,
    taxRatePercent,
    taxName,
    taxMode,
    billingMode,
    paymentAmount,
    selectedCatalogItems,
    waivedCatalogItemIds,
  ]);

  const [debouncedPreviewBody, setDebouncedPreviewBody] =
    React.useState(previewBody);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedPreviewBody(previewBody);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [previewBody]);

  const previewQuery = useQuery({
    queryKey: keys.gymCheckoutPreview(
      (debouncedPreviewBody ?? {}) as Record<string, unknown>
    ),
    enabled: Boolean(debouncedPreviewBody),
    placeholderData: keepPreviousData,
    retry: false,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/gym/memberships/checkout-preview',
          {
            params: { path: { tenantId } },
            body: debouncedPreviewBody!,
          }
        )
      ),
  });

  const preview = previewQuery.data?.preview ?? null;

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
                code:
                  taxName
                    .trim()
                    .toUpperCase()
                    .replace(/[^A-Z0-9_-]/g, '') || 'TAX',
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
        throw new Error('Provide a reason for pay-later activation');
      }
      if (
        billingMode === 'complimentary' &&
        selectedPlan.priceMinor > 0 &&
        reason.trim().length < 3
      ) {
        throw new Error('Provide a reason for complimentary membership');
      }

      const sharedBilling = {
        ...(taxComponents ? { taxMode, taxComponents } : {}),
        ...(discountMinor > 0
          ? { discountMinor, discountReason: discountReason.trim() }
          : {}),
        ...(billingMode !== 'complimentary' && selectedCatalogItems.length > 0
          ? { additionalCatalogItems: selectedCatalogItems }
          : {}),
        ...(billingMode !== 'complimentary' && waivedCatalogItemIds.length > 0
          ? { waivedCatalogItemIds }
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
          throw new Error('Select a member');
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

  const fullPayableMinor =
    preview?.pricing.payableMinor ?? selectedPlan?.priceMinor ?? 0;
  const fullPayableCurrency =
    preview?.currency ?? selectedPlan?.currency ?? 'INR';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={mode === 'enroll' ? 'Membership Checkout' : 'Renew Membership'}
        description={
          selectedCustomerName ? `For ${selectedCustomerName}` : undefined
        }
        className="max-h-[90vh] max-w-3xl overflow-y-auto p-5 sm:p-6"
      >
        <form onSubmit={handleSubmit} className="space-y-5">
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

          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-5 lg:col-span-7">
              {mode === 'enroll' && !preselectedCustomerId ? (
                <div className="space-y-1.5">
                  <Label htmlFor="enroll-customer">Member</Label>
                  <CustomerCombobox
                    id="enroll-customer"
                    ariaLabel="Select member to enroll"
                    tenantId={tenantId}
                    value={customerId}
                    branchId={selectedBranchId}
                    status="active"
                    onChange={(nextId, option) => {
                      setCustomerId(nextId);
                      setSelectedCustomer(option ?? null);
                    }}
                  />
                </div>
              ) : null}

              <div className="space-y-2.5">
                <Label htmlFor="enroll-plan">Membership Plan</Label>
                <Select
                  id="enroll-plan"
                  value={planId}
                  onChange={(e) => setPlanId(e.target.value)}
                  required
                >
                  <option value="">Choose a plan…</option>
                  {plans.map((p) => (
                    <option key={p.planId} value={p.planId}>
                      {p.name}
                      {p.branchId && branchNameById.get(p.branchId)
                        ? ` (${branchNameById.get(p.branchId)})`
                        : ''}{' '}
                      — {formatMinorCurrency(p.priceMinor, p.currency)} /{' '}
                      {p.durationMonths}{' '}
                      {p.durationMonths === 1 ? 'month' : 'months'}
                    </option>
                  ))}
                </Select>

                {selectedPlan ? (
                  <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 p-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[var(--ink-primary)]">
                            {selectedPlan.name}
                          </span>
                          {selectedPlan.category ? (
                            <Badge tone="neutral">
                              {selectedPlan.category}
                            </Badge>
                          ) : null}
                        </div>
                        {selectedPlan.description ? (
                          <p className="mt-1 text-xs text-[var(--ink-muted)]">
                            {selectedPlan.description}
                          </p>
                        ) : null}
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <p className="text-sm font-semibold text-[var(--ink-primary)]">
                          {formatMinorCurrency(
                            selectedPlan.priceMinor,
                            selectedPlan.currency
                          )}
                        </p>
                        <p className="text-[11px] text-[var(--ink-muted)]">
                          {selectedPlan.durationMonths}{' '}
                          {selectedPlan.durationMonths === 1
                            ? 'month'
                            : 'months'}
                        </p>
                      </div>
                    </div>
                    {selectedPlan.features &&
                    selectedPlan.features.length > 0 ? (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {selectedPlan.features.map((feat) => (
                          <span
                            key={feat}
                            className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-card)] px-2 py-0.5 text-[11px] text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--border-hairline)]"
                          >
                            <Check className="h-3 w-3 text-[var(--brand-primary)]" />
                            {feat}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {mode === 'enroll' ? (
                <div className="space-y-1.5">
                  <Label htmlFor="enroll-start-date">Start Date</Label>
                  <Input
                    id="enroll-start-date"
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                  <p className="text-xs text-[var(--ink-muted)]">
                    Leave blank to start today in branch timezone.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label>Renewal Timing</Label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setRenewalMode('extend')}
                      className={`cursor-pointer rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        renewalMode === 'extend'
                          ? 'border-[var(--brand-primary)] bg-[var(--brand-subtle)]/60'
                          : 'border-[var(--border-hairline)] bg-[var(--surface-card)] hover:bg-[var(--surface-subtle)]'
                      }`}
                    >
                      <p className="text-xs font-semibold text-[var(--ink-primary)]">
                        Extend current cycle
                      </p>
                      <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                        Keeps remaining days
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenewalMode('restart_from_today')}
                      className={`cursor-pointer rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        renewalMode === 'restart_from_today'
                          ? 'border-[var(--brand-primary)] bg-[var(--brand-subtle)]/60'
                          : 'border-[var(--border-hairline)] bg-[var(--surface-card)] hover:bg-[var(--surface-subtle)]'
                      }`}
                    >
                      <p className="text-xs font-semibold text-[var(--ink-primary)]">
                        Start from today
                      </p>
                      <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                        Begins a fresh period
                      </p>
                    </button>
                  </div>
                </div>
              )}

              {billingMode !== 'complimentary' &&
              (branchCatalogItems.length > 0 ||
                (preview?.automaticCatalogItems.length ?? 0) > 0) ? (
                <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)]/40 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="inline-flex items-center gap-1.5">
                      <ShoppingBag className="h-3.5 w-3.5 text-[var(--brand-primary)]" />
                      Fees, Products &amp; Services
                    </Label>
                    {preview?.isFirstEnrollment ? (
                      <Badge tone="info">First enrollment</Badge>
                    ) : null}
                  </div>

                  {preview && preview.automaticCatalogItems.length > 0 ? (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-muted)]">
                        Automatic fees
                      </p>
                      {preview.automaticCatalogItems.map((autoItem) => {
                        const isWaived = waivedCatalogItemIds.includes(
                          autoItem.itemId
                        );
                        return (
                          <div
                            key={autoItem.itemId}
                            className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-xs"
                          >
                            <label className="flex min-w-0 cursor-pointer items-center gap-2">
                              {autoItem.mandatory ? (
                                <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
                              ) : (
                                <input
                                  type="checkbox"
                                  checked={!isWaived}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setWaivedCatalogItemIds((prev) =>
                                        prev.filter(
                                          (id) => id !== autoItem.itemId
                                        )
                                      );
                                    } else {
                                      setWaivedCatalogItemIds((prev) => [
                                        ...prev,
                                        autoItem.itemId,
                                      ]);
                                    }
                                  }}
                                  className="h-3.5 w-3.5 rounded border-slate-300"
                                />
                              )}
                              <span className="truncate font-medium text-[var(--ink-primary)]">
                                {autoItem.name}
                              </span>
                              {autoItem.mandatory ? (
                                <Badge tone="warning">Mandatory</Badge>
                              ) : (
                                <Badge tone="neutral">Optional</Badge>
                              )}
                            </label>
                            <span className="shrink-0 font-semibold tabular-nums text-[var(--ink-primary)]">
                              {formatMinorCurrency(
                                autoItem.priceMinor,
                                preview.currency
                              )}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}

                  {branchCatalogItems.length > 0 ? (
                    <div className="space-y-2">
                      <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-muted)]">
                        Add optional products or services
                      </p>
                      <div className="flex items-center gap-2">
                        <Select
                          aria-label="Select catalog item to add"
                          value={catalogPickerId}
                          onChange={(e) => setCatalogPickerId(e.target.value)}
                          className="h-9 text-xs"
                        >
                          <option value="">Choose item…</option>
                          {branchCatalogItems
                            .filter(
                              (item) =>
                                !preview?.automaticCatalogItems.some(
                                  (a) => a.itemId === item.itemId && a.included
                                )
                            )
                            .map((item) => (
                              <option key={item.itemId} value={item.itemId}>
                                {item.name} —{' '}
                                {formatMinorCurrency(
                                  item.priceMinor,
                                  item.currency
                                )}
                              </option>
                            ))}
                        </Select>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={!catalogPickerId}
                          onClick={() => {
                            if (!catalogPickerId) {
                              return;
                            }
                            setSelectedCatalogItems((prev) => {
                              const existing = prev.find(
                                (p) => p.itemId === catalogPickerId
                              );
                              if (existing) {
                                return prev.map((p) =>
                                  p.itemId === catalogPickerId
                                    ? { ...p, quantity: p.quantity + 1 }
                                    : p
                                );
                              }
                              return [
                                ...prev,
                                { itemId: catalogPickerId, quantity: 1 },
                              ];
                            });
                            setCatalogPickerId('');
                          }}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add
                        </Button>
                      </div>

                      {selectedCatalogItems.length > 0 ? (
                        <div className="space-y-1.5">
                          {selectedCatalogItems.map((sel) => {
                            const item = catalogById.get(sel.itemId);
                            if (!item) {
                              return null;
                            }
                            return (
                              <div
                                key={sel.itemId}
                                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-1.5 text-xs"
                              >
                                <span className="truncate font-medium text-[var(--ink-primary)]">
                                  {item.name}
                                </span>
                                <div className="flex shrink-0 items-center gap-2">
                                  <Input
                                    aria-label={`Quantity for ${item.name}`}
                                    type="number"
                                    min="1"
                                    max="99"
                                    value={sel.quantity}
                                    onChange={(e) => {
                                      const qty = Math.max(
                                        1,
                                        Math.min(
                                          99,
                                          Number.parseInt(e.target.value, 10) ||
                                            1
                                        )
                                      );
                                      setSelectedCatalogItems((prev) =>
                                        prev.map((p) =>
                                          p.itemId === sel.itemId
                                            ? { ...p, quantity: qty }
                                            : p
                                        )
                                      );
                                    }}
                                    className="h-7 w-14 text-center text-xs"
                                  />
                                  <span className="w-16 text-right font-semibold tabular-nums text-[var(--ink-primary)]">
                                    {formatMinorCurrency(
                                      item.priceMinor * sel.quantity,
                                      item.currency
                                    )}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Remove ${item.name}`}
                                    onClick={() =>
                                      setSelectedCatalogItems((prev) =>
                                        prev.filter(
                                          (p) => p.itemId !== sel.itemId
                                        )
                                      )
                                    }
                                    className="cursor-pointer rounded p-1 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-rose-600"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="space-y-3">
                <Label>Payment</Label>
                <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-1">
                  {(
                    [
                      { id: 'collect_payment', label: 'Pay now' },
                      { id: 'unpaid_receivable', label: 'Pay later' },
                      { id: 'complimentary', label: 'Complimentary' },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => setBillingMode(option.id)}
                      className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        billingMode === option.id
                          ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-2xs'
                          : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>

                {billingMode === 'collect_payment' ? (
                  <div className="space-y-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)]/50 p-3.5">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <Label htmlFor="pay-amount">
                          Payment Amount ({selectedPlan?.currency ?? 'Currency'}
                          )
                        </Label>
                        {selectedPlan && fullPayableMinor > 0 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPaymentAmount(
                                formatMinorToMajorInput(
                                  fullPayableMinor,
                                  fullPayableCurrency
                                )
                              )
                            }
                            className="cursor-pointer text-[11px] font-medium text-[var(--brand-primary)] hover:underline"
                          >
                            Fill payable (
                            {formatMinorCurrency(
                              fullPayableMinor,
                              fullPayableCurrency
                            )}
                            )
                          </button>
                        ) : null}
                      </div>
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
                    </div>

                    <div className="space-y-1.5">
                      <Label>Payment Method</Label>
                      <div className="flex flex-wrap gap-1.5">
                        {PAYMENT_METHODS.map((m) => (
                          <button
                            key={m.value}
                            type="button"
                            onClick={() => setPaymentMethod(m.value)}
                            className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                              paymentMethod === m.value
                                ? 'border-[var(--brand-primary)] bg-[var(--brand-subtle)] text-[var(--brand-primary)]'
                                : 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)]'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="pay-ext-ref">
                        Receipt or Reference # (optional)
                      </Label>
                      <Input
                        id="pay-ext-ref"
                        value={externalRef}
                        onChange={(e) => setExternalRef(e.target.value)}
                        placeholder="e.g. POS-0041"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="activation-reason">
                      {billingMode === 'complimentary'
                        ? 'Complimentary Reason'
                        : 'Reason for Deferred Payment'}
                    </Label>
                    <Input
                      id="activation-reason"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder={
                        billingMode === 'complimentary'
                          ? 'e.g. Staff benefit or VIP pass'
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
                  <details className="rounded-xl border border-[var(--border-hairline)] px-3.5 py-2.5">
                    <summary className="cursor-pointer text-xs font-medium text-[var(--ink-secondary)]">
                      Add tax or discount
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
                            setTaxMode(
                              e.target.value as 'exclusive' | 'inclusive'
                            )
                          }
                        >
                          <option value="exclusive">Exclusive (added)</option>
                          <option value="inclusive">Inclusive</option>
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
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor="enroll-discount-reason">
                          Discount Reason
                        </Label>
                        <Input
                          id="enroll-discount-reason"
                          value={discountReason}
                          onChange={(e) => setDiscountReason(e.target.value)}
                          placeholder="e.g. Corporate rate or seasonal offer"
                        />
                      </div>
                    </div>
                  </details>
                ) : null}
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="sticky top-0 flex flex-col justify-between rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-5">
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      Checkout Summary
                    </h3>
                    <div className="flex items-center gap-1.5">
                      {previewQuery.isFetching ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--ink-muted)]" />
                      ) : null}
                      <Badge tone="neutral">
                        {mode === 'enroll' ? 'New' : 'Renewal'}
                      </Badge>
                    </div>
                  </div>

                  {preview ? (
                    <div className="space-y-3 border-t border-[var(--border-hairline)] pt-3.5 text-sm">
                      <div className="space-y-2">
                        {preview.lineItems.map((line, index) => (
                          <div
                            key={`${line.catalogItemId ?? 'plan'}-${index}`}
                            className="flex items-start justify-between gap-2"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              {line.source === 'membership_plan' ? (
                                <Dumbbell className="h-4 w-4 shrink-0 text-[var(--brand-primary)]" />
                              ) : (
                                <ShoppingBag className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
                              )}
                              <span className="truncate text-xs font-medium text-[var(--ink-primary)]">
                                {line.description}
                                {line.quantity > 1 ? ` × ${line.quantity}` : ''}
                              </span>
                            </div>
                            <span className="shrink-0 text-xs font-semibold tabular-nums text-[var(--ink-primary)]">
                              {formatMinorCurrency(
                                line.unitPriceMinor * line.quantity,
                                preview.currency
                              )}
                            </span>
                          </div>
                        ))}
                      </div>

                      <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
                        <span className="inline-flex items-center gap-1.5">
                          <Calendar className="h-3.5 w-3.5" />
                          Period
                        </span>
                        <span className="font-medium tabular-nums text-[var(--ink-secondary)]">
                          {formatCalendarDate(preview.period.startDate)} →{' '}
                          {formatCalendarDate(preview.period.endDate)}
                        </span>
                      </div>

                      <div className="space-y-1.5 border-t border-[var(--border-hairline)] pt-3 text-xs">
                        <div className="flex items-center justify-between text-[var(--ink-muted)]">
                          <span>Subtotal</span>
                          <span className="tabular-nums text-[var(--ink-secondary)]">
                            {formatMinorCurrency(
                              preview.pricing.subtotalMinor,
                              preview.currency
                            )}
                          </span>
                        </div>

                        {preview.pricing.discountMinor > 0 ? (
                          <div className="flex items-center justify-between text-emerald-700">
                            <span>
                              {billingMode === 'complimentary'
                                ? 'Complimentary waiver'
                                : 'Discount'}
                            </span>
                            <span className="tabular-nums">
                              −
                              {formatMinorCurrency(
                                preview.pricing.discountMinor,
                                preview.currency
                              )}
                            </span>
                          </div>
                        ) : null}

                        {preview.pricing.taxSummary.map((tax) => (
                          <div
                            key={tax.code}
                            className="flex items-center justify-between text-[var(--ink-muted)]"
                          >
                            <span>
                              {tax.name} ({(tax.rateBps / 100).toFixed(2)}%{' '}
                              {preview.pricing.taxMode})
                            </span>
                            <span className="tabular-nums text-[var(--ink-secondary)]">
                              {formatMinorCurrency(
                                tax.taxMinor,
                                preview.currency
                              )}
                            </span>
                          </div>
                        ))}

                        <div className="flex items-center justify-between border-t border-[var(--border-hairline)] pt-2 text-sm font-semibold text-[var(--ink-primary)]">
                          <span>Total Payable</span>
                          <span className="tabular-nums">
                            {formatMinorCurrency(
                              preview.pricing.payableMinor,
                              preview.currency
                            )}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1.5 rounded-xl bg-[var(--surface-card)] p-3 text-xs ring-1 ring-inset ring-[var(--border-hairline)]">
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 text-[var(--ink-muted)]">
                            {billingMode === 'complimentary' ? (
                              <Sparkles className="h-3.5 w-3.5" />
                            ) : (
                              <CreditCard className="h-3.5 w-3.5" />
                            )}
                            Paying Now
                          </span>
                          <span className="font-semibold tabular-nums text-[var(--ink-primary)]">
                            {formatMinorCurrency(
                              preview.pricing.initialPaymentMinor,
                              preview.currency
                            )}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-[var(--ink-muted)]">
                            Remaining Balance
                          </span>
                          <span
                            className={`font-semibold tabular-nums ${
                              preview.pricing.remainingBalanceMinor > 0
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                            }`}
                          >
                            {formatMinorCurrency(
                              preview.pricing.remainingBalanceMinor,
                              preview.currency
                            )}
                          </span>
                        </div>
                        {preview.pricing.overpaymentCreditMinor > 0 ? (
                          <div className="flex items-center justify-between text-emerald-700">
                            <span>Excess → Account Credit</span>
                            <span className="font-semibold tabular-nums">
                              +
                              {formatMinorCurrency(
                                preview.pricing.overpaymentCreditMinor,
                                preview.currency
                              )}
                            </span>
                          </div>
                        ) : null}
                      </div>

                      {preview.customerCreditBalanceMinor > 0 ? (
                        <div className="flex items-center justify-between rounded-lg bg-emerald-50 px-3 py-2 text-[11px] text-emerald-900">
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            <Wallet className="h-3.5 w-3.5" />
                            Existing credit on account
                          </span>
                          <span className="font-semibold tabular-nums">
                            {formatMinorCurrency(
                              preview.customerCreditBalanceMinor,
                              preview.currency
                            )}
                          </span>
                        </div>
                      ) : null}

                      {preview.eligibility.warnings.length > 0 ? (
                        <div
                          className={`space-y-1 rounded-xl border p-3 text-xs ${
                            preview.eligibility.allowed
                              ? 'border-amber-200 bg-amber-50 text-amber-900'
                              : 'border-rose-200 bg-rose-50 text-rose-900'
                          }`}
                        >
                          {preview.eligibility.warnings.map((warning) => (
                            <p
                              key={warning}
                              className="flex items-start gap-1.5"
                            >
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>{warning}</span>
                            </p>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : previewQuery.isError ? (
                    <div className="border-t border-[var(--border-hairline)] pt-3">
                      <ErrorAlert message={previewQuery.error.message} />
                    </div>
                  ) : (
                    <div className="border-t border-[var(--border-hairline)] pt-4 text-xs text-[var(--ink-muted)]">
                      {mode === 'enroll' && !customerId
                        ? 'Select a member and plan to calculate authoritative totals and validity.'
                        : 'Select a membership plan to calculate authoritative totals and validity.'}
                    </div>
                  )}
                </div>

                <div className="mt-6 space-y-2 border-t border-[var(--border-hairline)] pt-4">
                  <Button
                    type="submit"
                    className="w-full"
                    disabled={
                      submitMutation.isPending ||
                      !selectedPlan ||
                      (preview !== null && !preview.eligibility.allowed)
                    }
                  >
                    {submitMutation.isPending
                      ? 'Processing…'
                      : mode === 'enroll'
                        ? 'Confirm Enrollment'
                        : 'Confirm Renewal'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="w-full"
                    onClick={() => onOpenChange(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
