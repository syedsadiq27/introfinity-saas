import { createHash, randomUUID } from 'node:crypto';
import { compareDateOnly, todayInTimeZone } from '../branches/branch-policy';
import { isValidCalendarDateOnly } from '../customers/customer-policy';
import type {
  InvoiceLineItemInput,
  InvoiceLineItemSnapshot,
  InvoiceSourceRef,
  LedgerEntryLine,
  LedgerEntryRecord,
  ReconstructedAccountBalance,
  TaxComponentInput,
  TaxComponentSnapshot,
  TaxMode,
} from './billing.types';

export const DEFAULT_BACKDATE_WINDOW_DAYS = 30;
export const DEFAULT_CLERICAL_REVERSAL_WINDOW_HOURS = 24;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_HOUR = 60 * 60 * 1000;

export function assertSafeNonNegativeMinor(
  value: number,
  fieldName = 'amountMinor'
): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(
      `${fieldName} must be a non-negative safe integer in minor units`
    );
  }
  return value;
}

export function safeAddMinor(a: number, b: number): number {
  assertSafeNonNegativeMinor(a, 'left operand');
  assertSafeNonNegativeMinor(b, 'right operand');
  const sum = BigInt(a) + BigInt(b);
  if (sum > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Minor-unit addition overflow');
  }
  return Number(sum);
}

export function safeSubMinor(a: number, b: number): number {
  assertSafeNonNegativeMinor(a, 'minuend');
  assertSafeNonNegativeMinor(b, 'subtrahend');
  if (b > a) {
    throw new Error('Minor-unit subtraction underflow');
  }
  return a - b;
}

export function safeMulMinor(a: number, b: number): number {
  assertSafeNonNegativeMinor(a, 'multiplicand');
  assertSafeNonNegativeMinor(b, 'multiplier');
  const product = BigInt(a) * BigInt(b);
  if (product > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Minor-unit multiplication overflow');
  }
  return Number(product);
}

export function roundHalfUpDiv(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) {
    throw new Error('Division denominator must be positive');
  }
  if (numerator < 0n) {
    throw new Error('Division numerator must be non-negative');
  }
  const quotient = (numerator + denominator / 2n) / denominator;
  if (quotient > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Minor-unit division overflow');
  }
  return Number(quotient);
}

function normalizeTaxComponents(
  components: TaxComponentInput[] | undefined
): TaxComponentInput[] {
  if (!components || components.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  return components.map((component) => {
    const code = component.code.trim().toUpperCase();
    const name = component.name.trim();
    if (!code || !name) {
      throw new Error('Tax component code and name are required');
    }
    if (seen.has(code)) {
      throw new Error(`Duplicate tax component code on line item: ${code}`);
    }
    seen.add(code);
    if (
      !Number.isSafeInteger(component.rateBps) ||
      component.rateBps < 0 ||
      component.rateBps > 10000
    ) {
      throw new Error(`Invalid tax rateBps for ${code}: ${component.rateBps}`);
    }
    return { code, name, rateBps: component.rateBps };
  });
}

export function calculateLineItemFinancials(
  input: InvoiceLineItemInput,
  lineId: string = randomUUID()
): InvoiceLineItemSnapshot {
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1) {
    throw new Error('Line item quantity must be a positive integer');
  }
  const unitPriceMinor = assertSafeNonNegativeMinor(
    input.unitPriceMinor,
    'unitPriceMinor'
  );
  const grossMinor = safeMulMinor(unitPriceMinor, input.quantity);
  const discountMinor = assertSafeNonNegativeMinor(
    input.discountMinor ?? 0,
    'discountMinor'
  );
  if (discountMinor > grossMinor) {
    throw new Error('Line item discountMinor cannot exceed grossMinor');
  }

  const afterDiscountMinor = safeSubMinor(grossMinor, discountMinor);
  const taxMode: TaxMode = input.taxMode ?? 'exclusive';
  const components = normalizeTaxComponents(input.taxComponents);
  const totalRateBps = components.reduce((acc, c) => acc + c.rateBps, 0);

  let taxableMinor = afterDiscountMinor;
  let taxMinor = 0;
  let totalMinor = afterDiscountMinor;
  let taxComponents: TaxComponentSnapshot[] = [];

  if (components.length > 0 && totalRateBps > 0 && afterDiscountMinor > 0) {
    if (taxMode === 'exclusive') {
      taxableMinor = afterDiscountMinor;
      taxComponents = components.map((component) => {
        const componentTax = roundHalfUpDiv(
          BigInt(taxableMinor) * BigInt(component.rateBps),
          10000n
        );
        return {
          code: component.code,
          name: component.name,
          rateBps: component.rateBps,
          taxableMinor,
          taxMinor: componentTax,
        };
      });
      taxMinor = taxComponents.reduce(
        (acc, c) => safeAddMinor(acc, c.taxMinor),
        0
      );
      totalMinor = safeAddMinor(taxableMinor, taxMinor);
    } else {
      totalMinor = afterDiscountMinor;
      taxMinor = roundHalfUpDiv(
        BigInt(totalMinor) * BigInt(totalRateBps),
        10000n + BigInt(totalRateBps)
      );
      taxableMinor = safeSubMinor(totalMinor, taxMinor);

      let distributedTax = 0;
      taxComponents = components.map((component, index) => {
        const isLast = index === components.length - 1;
        const componentTax = isLast
          ? safeSubMinor(taxMinor, distributedTax)
          : Math.min(
              safeSubMinor(taxMinor, distributedTax),
              roundHalfUpDiv(
                BigInt(taxMinor) * BigInt(component.rateBps),
                BigInt(totalRateBps)
              )
            );
        distributedTax = safeAddMinor(distributedTax, componentTax);
        return {
          code: component.code,
          name: component.name,
          rateBps: component.rateBps,
          taxableMinor,
          taxMinor: componentTax,
        };
      });
    }
  } else if (components.length > 0) {
    taxComponents = components.map((component) => ({
      code: component.code,
      name: component.name,
      rateBps: component.rateBps,
      taxableMinor: afterDiscountMinor,
      taxMinor: 0,
    }));
  }

  return {
    lineId,
    description: input.description.trim(),
    quantity: input.quantity,
    unitPriceMinor,
    grossMinor,
    discountMinor,
    discountReason:
      typeof input.discountReason === 'string' && input.discountReason.trim()
        ? input.discountReason.trim()
        : null,
    taxMode,
    taxableMinor,
    taxMinor,
    totalMinor,
    taxComponents,
    sourceRef: input.sourceRef ?? null,
  };
}

export function calculateInvoiceTotals(items: InvoiceLineItemInput[]): {
  lineItems: InvoiceLineItemSnapshot[];
  subtotalMinor: number;
  discountTotalMinor: number;
  taxableTotalMinor: number;
  taxTotalMinor: number;
  taxSummary: TaxComponentSnapshot[];
  totalMinor: number;
} {
  if (items.length === 0) {
    throw new Error('Invoice must contain at least one line item');
  }

  const lineItems = items.map((item) => calculateLineItemFinancials(item));
  let subtotalMinor = 0;
  let discountTotalMinor = 0;
  let taxableTotalMinor = 0;
  let taxTotalMinor = 0;
  let totalMinor = 0;

  const summaryMap = new Map<string, TaxComponentSnapshot>();

  for (const line of lineItems) {
    subtotalMinor = safeAddMinor(subtotalMinor, line.grossMinor);
    discountTotalMinor = safeAddMinor(discountTotalMinor, line.discountMinor);
    taxableTotalMinor = safeAddMinor(taxableTotalMinor, line.taxableMinor);
    taxTotalMinor = safeAddMinor(taxTotalMinor, line.taxMinor);
    totalMinor = safeAddMinor(totalMinor, line.totalMinor);

    for (const component of line.taxComponents) {
      const existing = summaryMap.get(component.code);
      if (existing) {
        existing.taxableMinor = safeAddMinor(
          existing.taxableMinor,
          component.taxableMinor
        );
        existing.taxMinor = safeAddMinor(existing.taxMinor, component.taxMinor);
      } else {
        summaryMap.set(component.code, { ...component });
      }
    }
  }

  return {
    lineItems,
    subtotalMinor,
    discountTotalMinor,
    taxableTotalMinor,
    taxTotalMinor,
    taxSummary: Array.from(summaryMap.values()),
    totalMinor,
  };
}

export function calculateProportionalCreditTaxReversal(params: {
  invoiceTotalMinor: number;
  invoiceTaxableTotalMinor: number;
  invoiceTaxSummary: ReadonlyArray<TaxComponentSnapshot>;
  priorCreditedTotalMinor: number;
  priorCreditedTaxableMinor: number;
  priorCreditedTaxByCode: Readonly<Record<string, number>>;
  creditTotalMinor: number;
}): {
  netMinor: number;
  taxMinor: number;
  taxComponents: TaxComponentSnapshot[];
} {
  const remainingTotal = safeSubMinor(
    params.invoiceTotalMinor,
    params.priorCreditedTotalMinor
  );
  assertSafeNonNegativeMinor(params.creditTotalMinor, 'creditTotalMinor');
  if (
    params.creditTotalMinor === 0 ||
    params.creditTotalMinor > remainingTotal
  ) {
    throw new Error(
      'Credit note amount must be positive and cannot exceed remaining creditable invoice total'
    );
  }

  const remainingTaxable = safeSubMinor(
    params.invoiceTaxableTotalMinor,
    params.priorCreditedTaxableMinor
  );

  if (params.creditTotalMinor === remainingTotal) {
    const taxComponents = params.invoiceTaxSummary.map((component) => {
      const alreadyReversed =
        params.priorCreditedTaxByCode[component.code] ?? 0;
      return {
        code: component.code,
        name: component.name,
        rateBps: component.rateBps,
        taxableMinor: remainingTaxable,
        taxMinor: safeSubMinor(component.taxMinor, alreadyReversed),
      };
    });
    const taxMinor = taxComponents.reduce(
      (acc, c) => safeAddMinor(acc, c.taxMinor),
      0
    );
    const netMinor = safeSubMinor(params.creditTotalMinor, taxMinor);
    return { netMinor, taxMinor, taxComponents };
  }

  const totalInvoiceTax = params.invoiceTaxSummary.reduce(
    (acc, c) => safeAddMinor(acc, c.taxMinor),
    0
  );
  const priorTotalTax = Object.values(params.priorCreditedTaxByCode).reduce(
    (acc, v) => safeAddMinor(acc, v),
    0
  );
  const remainingTax = safeSubMinor(totalInvoiceTax, priorTotalTax);

  const proportionalTax =
    remainingTax > 0
      ? Math.min(
          remainingTax,
          roundHalfUpDiv(
            BigInt(params.creditTotalMinor) * BigInt(remainingTax),
            BigInt(remainingTotal)
          )
        )
      : 0;
  const netMinor = safeSubMinor(params.creditTotalMinor, proportionalTax);

  let allocatedTax = 0;
  const activeComponents = params.invoiceTaxSummary.filter((component) => {
    const alreadyReversed = params.priorCreditedTaxByCode[component.code] ?? 0;
    return component.taxMinor > alreadyReversed;
  });

  const taxComponents = params.invoiceTaxSummary.map((component) => {
    const alreadyReversed = params.priorCreditedTaxByCode[component.code] ?? 0;
    const componentRemaining = safeSubMinor(
      component.taxMinor,
      alreadyReversed
    );
    if (componentRemaining === 0 || proportionalTax === 0) {
      return {
        code: component.code,
        name: component.name,
        rateBps: component.rateBps,
        taxableMinor: netMinor,
        taxMinor: 0,
      };
    }
    const isLastActive =
      activeComponents[activeComponents.length - 1]?.code === component.code;
    const componentTax = isLastActive
      ? Math.min(
          componentRemaining,
          safeSubMinor(proportionalTax, allocatedTax)
        )
      : Math.min(
          componentRemaining,
          safeSubMinor(proportionalTax, allocatedTax),
          roundHalfUpDiv(
            BigInt(proportionalTax) * BigInt(componentRemaining),
            BigInt(remainingTax)
          )
        );
    allocatedTax = safeAddMinor(allocatedTax, componentTax);
    return {
      code: component.code,
      name: component.name,
      rateBps: component.rateBps,
      taxableMinor: netMinor,
      taxMinor: componentTax,
    };
  });

  const actualTaxMinor = taxComponents.reduce(
    (acc, c) => safeAddMinor(acc, c.taxMinor),
    0
  );
  return {
    netMinor: safeSubMinor(params.creditTotalMinor, actualTaxMinor),
    taxMinor: actualTaxMinor,
    taxComponents,
  };
}

export function evaluateEffectiveDatePolicy(params: {
  effectiveDate?: string;
  branchTimeZone: string;
  now?: Date;
  maxBackdateDays?: number;
}): {
  effectiveDate: string;
  branchToday: string;
  backdated: boolean;
  backdateDays: number;
  allowed: boolean;
  errorMessage?: string;
} {
  const branchToday = todayInTimeZone(params.branchTimeZone, params.now);
  const effectiveDate = params.effectiveDate ?? branchToday;
  const maxDays = params.maxBackdateDays ?? DEFAULT_BACKDATE_WINDOW_DAYS;

  if (!isValidCalendarDateOnly(effectiveDate)) {
    return {
      effectiveDate,
      branchToday,
      backdated: false,
      backdateDays: 0,
      allowed: false,
      errorMessage: 'effectiveDate must be a valid YYYY-MM-DD calendar date',
    };
  }

  const diffMs = compareDateOnly(effectiveDate, branchToday);
  if (diffMs > 0) {
    return {
      effectiveDate,
      branchToday,
      backdated: false,
      backdateDays: 0,
      allowed: false,
      errorMessage:
        'effectiveDate cannot be in the future for the branch timezone',
    };
  }

  const backdateDays = Math.round(Math.abs(diffMs) / MS_PER_DAY);
  if (backdateDays > maxDays) {
    return {
      effectiveDate,
      branchToday,
      backdated: true,
      backdateDays,
      allowed: false,
      errorMessage: `effectiveDate cannot be backdated more than ${maxDays} days`,
    };
  }

  return {
    effectiveDate,
    branchToday,
    backdated: backdateDays > 0,
    backdateDays,
    allowed: true,
  };
}

export function evaluateClericalReversalWindow(params: {
  postedAtMs: number;
  nowMs: number;
  maxWindowHours?: number;
}): { allowed: boolean; ageHours: number; maxWindowHours: number } {
  const maxWindowHours =
    params.maxWindowHours ?? DEFAULT_CLERICAL_REVERSAL_WINDOW_HOURS;
  const ageMs = Math.max(0, params.nowMs - params.postedAtMs);
  const ageHours = ageMs / MS_PER_HOUR;
  return {
    allowed: ageMs <= maxWindowHours * MS_PER_HOUR,
    ageHours,
    maxWindowHours,
  };
}

export function assertBalancedJournalLines(
  lines: ReadonlyArray<LedgerEntryLine>
): { totalDebitMinor: number; totalCreditMinor: number } {
  if (lines.length < 2) {
    throw new Error('Double-entry journal entry must contain at least 2 lines');
  }
  let totalDebitMinor = 0;
  let totalCreditMinor = 0;
  for (const line of lines) {
    if (!Number.isSafeInteger(line.amountMinor) || line.amountMinor <= 0) {
      throw new Error(
        `Journal line amountMinor must be a positive safe integer (account ${line.account})`
      );
    }
    if (line.direction === 'debit') {
      totalDebitMinor = safeAddMinor(totalDebitMinor, line.amountMinor);
    } else {
      totalCreditMinor = safeAddMinor(totalCreditMinor, line.amountMinor);
    }
  }
  if (totalDebitMinor !== totalCreditMinor) {
    throw new Error(
      `Unbalanced journal entry: debits (${totalDebitMinor}) !== credits (${totalCreditMinor})`
    );
  }
  return { totalDebitMinor, totalCreditMinor };
}

export function buildInvoiceIssuedJournalLines(params: {
  invoiceId: string;
  taxableTotalMinor: number;
  taxSummary: ReadonlyArray<TaxComponentSnapshot>;
  totalMinor: number;
}): LedgerEntryLine[] {
  if (params.totalMinor === 0) {
    return [];
  }
  const lines: LedgerEntryLine[] = [
    {
      account: 'RECEIVABLE',
      direction: 'debit',
      amountMinor: params.totalMinor,
      invoiceId: params.invoiceId,
    },
  ];
  if (params.taxableTotalMinor > 0) {
    lines.push({
      account: 'DEFERRED_REVENUE',
      direction: 'credit',
      amountMinor: params.taxableTotalMinor,
      invoiceId: params.invoiceId,
    });
  }
  for (const component of params.taxSummary) {
    if (component.taxMinor > 0) {
      lines.push({
        account: 'TAX_LIABILITY',
        direction: 'credit',
        amountMinor: component.taxMinor,
        taxComponentCode: component.code,
        invoiceId: params.invoiceId,
      });
    }
  }
  assertBalancedJournalLines(lines);
  return lines;
}

export function buildInvoiceVoidJournalLines(params: {
  invoiceId: string;
  taxableTotalMinor: number;
  taxSummary: ReadonlyArray<TaxComponentSnapshot>;
  totalMinor: number;
}): LedgerEntryLine[] {
  if (params.totalMinor === 0) {
    return [];
  }
  const lines: LedgerEntryLine[] = [];
  if (params.taxableTotalMinor > 0) {
    lines.push({
      account: 'DEFERRED_REVENUE',
      direction: 'debit',
      amountMinor: params.taxableTotalMinor,
      invoiceId: params.invoiceId,
    });
  }
  for (const component of params.taxSummary) {
    if (component.taxMinor > 0) {
      lines.push({
        account: 'TAX_LIABILITY',
        direction: 'debit',
        amountMinor: component.taxMinor,
        taxComponentCode: component.code,
        invoiceId: params.invoiceId,
      });
    }
  }
  lines.push({
    account: 'RECEIVABLE',
    direction: 'credit',
    amountMinor: params.totalMinor,
    invoiceId: params.invoiceId,
  });
  assertBalancedJournalLines(lines);
  return lines;
}

export function buildPaymentPostedJournalLines(params: {
  paymentId: string;
  amountMinor: number;
  allocations: ReadonlyArray<{ invoiceId: string; amountMinor: number }>;
  unallocatedCreditMinor: number;
}): LedgerEntryLine[] {
  const lines: LedgerEntryLine[] = [
    {
      account: 'CASH_CLEARING',
      direction: 'debit',
      amountMinor: params.amountMinor,
      paymentId: params.paymentId,
    },
  ];
  for (const allocation of params.allocations) {
    if (allocation.amountMinor > 0) {
      lines.push({
        account: 'RECEIVABLE',
        direction: 'credit',
        amountMinor: allocation.amountMinor,
        invoiceId: allocation.invoiceId,
        paymentId: params.paymentId,
      });
    }
  }
  if (params.unallocatedCreditMinor > 0) {
    lines.push({
      account: 'CUSTOMER_CREDIT',
      direction: 'credit',
      amountMinor: params.unallocatedCreditMinor,
      paymentId: params.paymentId,
    });
  }
  assertBalancedJournalLines(lines);
  return lines;
}

export function buildCreditAppliedJournalLines(params: {
  invoiceId: string;
  amountMinor: number;
}): LedgerEntryLine[] {
  const lines: LedgerEntryLine[] = [
    {
      account: 'CUSTOMER_CREDIT',
      direction: 'debit',
      amountMinor: params.amountMinor,
      invoiceId: params.invoiceId,
    },
    {
      account: 'RECEIVABLE',
      direction: 'credit',
      amountMinor: params.amountMinor,
      invoiceId: params.invoiceId,
    },
  ];
  assertBalancedJournalLines(lines);
  return lines;
}

export function buildPaymentReversedJournalLines(params: {
  paymentId: string;
  amountMinor: number;
  allocations: ReadonlyArray<{ invoiceId: string; amountMinor: number }>;
  unallocatedCreditMinor: number;
}): LedgerEntryLine[] {
  const lines: LedgerEntryLine[] = [];
  for (const allocation of params.allocations) {
    if (allocation.amountMinor > 0) {
      lines.push({
        account: 'RECEIVABLE',
        direction: 'debit',
        amountMinor: allocation.amountMinor,
        invoiceId: allocation.invoiceId,
        paymentId: params.paymentId,
      });
    }
  }
  if (params.unallocatedCreditMinor > 0) {
    lines.push({
      account: 'CUSTOMER_CREDIT',
      direction: 'debit',
      amountMinor: params.unallocatedCreditMinor,
      paymentId: params.paymentId,
    });
  }
  lines.push({
    account: 'CASH_CLEARING',
    direction: 'credit',
    amountMinor: params.amountMinor,
    paymentId: params.paymentId,
  });
  assertBalancedJournalLines(lines);
  return lines;
}

export function buildCreditNoteJournalLines(params: {
  creditNoteId: string;
  invoiceId: string;
  netMinor: number;
  taxComponents: ReadonlyArray<TaxComponentSnapshot>;
  unpaidReductionMinor: number;
  creditCreatedMinor: number;
}): LedgerEntryLine[] {
  const lines: LedgerEntryLine[] = [];
  if (params.netMinor > 0) {
    lines.push({
      account: 'DEFERRED_REVENUE',
      direction: 'debit',
      amountMinor: params.netMinor,
      invoiceId: params.invoiceId,
      creditNoteId: params.creditNoteId,
    });
  }
  for (const component of params.taxComponents) {
    if (component.taxMinor > 0) {
      lines.push({
        account: 'TAX_LIABILITY',
        direction: 'debit',
        amountMinor: component.taxMinor,
        taxComponentCode: component.code,
        invoiceId: params.invoiceId,
        creditNoteId: params.creditNoteId,
      });
    }
  }
  if (params.unpaidReductionMinor > 0) {
    lines.push({
      account: 'RECEIVABLE',
      direction: 'credit',
      amountMinor: params.unpaidReductionMinor,
      invoiceId: params.invoiceId,
      creditNoteId: params.creditNoteId,
    });
  }
  if (params.creditCreatedMinor > 0) {
    lines.push({
      account: 'CUSTOMER_CREDIT',
      direction: 'credit',
      amountMinor: params.creditCreatedMinor,
      invoiceId: params.invoiceId,
      creditNoteId: params.creditNoteId,
    });
  }
  assertBalancedJournalLines(lines);
  return lines;
}

export function buildRefundJournalLines(params: {
  refundId: string;
  paymentId: string;
  creditNoteId?: string | null;
  amountMinor: number;
}): LedgerEntryLine[] {
  const lines: LedgerEntryLine[] = [
    {
      account: 'CUSTOMER_CREDIT',
      direction: 'debit',
      amountMinor: params.amountMinor,
      paymentId: params.paymentId,
      creditNoteId: params.creditNoteId ?? null,
      refundId: params.refundId,
    },
    {
      account: 'CASH_CLEARING',
      direction: 'credit',
      amountMinor: params.amountMinor,
      paymentId: params.paymentId,
      creditNoteId: params.creditNoteId ?? null,
      refundId: params.refundId,
    },
  ];
  assertBalancedJournalLines(lines);
  return lines;
}

export function buildOpeningBalanceLedgerLines(params: {
  balanceType: 'receivable' | 'customer_credit';
  amountMinor: number;
}): LedgerEntryLine[] {
  const amountMinor = assertSafeNonNegativeMinor(
    params.amountMinor,
    'amountMinor'
  );
  if (amountMinor <= 0) {
    throw new Error('Opening balance amount must be greater than zero');
  }
  const lines: LedgerEntryLine[] =
    params.balanceType === 'receivable'
      ? [
          {
            account: 'RECEIVABLE',
            direction: 'debit',
            amountMinor,
          },
          {
            account: 'OPENING_BALANCE_EQUITY',
            direction: 'credit',
            amountMinor,
          },
        ]
      : [
          {
            account: 'OPENING_BALANCE_EQUITY',
            direction: 'debit',
            amountMinor,
          },
          {
            account: 'CUSTOMER_CREDIT',
            direction: 'credit',
            amountMinor,
          },
        ];
  assertBalancedJournalLines(lines);
  return lines;
}

export function reconstructBalancesFromLedger(params: {
  accountKey: string;
  customerId: string;
  branchId: string;
  currency: string;
  entries: ReadonlyArray<LedgerEntryRecord>;
  asOfDate?: string | null;
}): ReconstructedAccountBalance {
  const asOf = params.asOfDate ?? null;
  let entryCount = 0;
  let receivableMinor = 0;
  let creditBalanceMinor = 0;
  let deferredRevenueMinor = 0;
  let earnedRevenueMinor = 0;
  let taxLiabilityMinor = 0;
  let netCashMinor = 0;
  let contraRevenueMinor = 0;
  let balanced = true;

  for (const entry of params.entries) {
    if (asOf && compareDateOnly(entry.effectiveDate, asOf) > 0) {
      continue;
    }
    entryCount += 1;
    let entryDebit = 0;
    let entryCredit = 0;
    for (const line of entry.lines) {
      const signedDebit =
        line.direction === 'debit' ? line.amountMinor : -line.amountMinor;
      const signedCredit = -signedDebit;
      if (line.direction === 'debit') {
        entryDebit += line.amountMinor;
      } else {
        entryCredit += line.amountMinor;
      }

      switch (line.account) {
        case 'RECEIVABLE':
          receivableMinor += signedDebit;
          break;
        case 'CASH_CLEARING':
          netCashMinor += signedDebit;
          break;
        case 'CONTRA_REVENUE':
          contraRevenueMinor += signedDebit;
          break;
        case 'CUSTOMER_CREDIT':
          creditBalanceMinor += signedCredit;
          break;
        case 'DEFERRED_REVENUE':
          deferredRevenueMinor += signedCredit;
          break;
        case 'EARNED_REVENUE':
          earnedRevenueMinor += signedCredit;
          break;
        case 'TAX_LIABILITY':
          taxLiabilityMinor += signedCredit;
          break;
        case 'OPENING_BALANCE_EQUITY':
          break;
      }
    }
    if (entryDebit !== entryCredit) {
      balanced = false;
    }
  }

  return {
    accountKey: params.accountKey,
    customerId: params.customerId,
    branchId: params.branchId,
    currency: params.currency,
    asOfDate: asOf,
    entryCount,
    receivableMinor,
    creditBalanceMinor,
    deferredRevenueMinor,
    earnedRevenueMinor,
    taxLiabilityMinor,
    netCashMinor,
    contraRevenueMinor,
    balanced,
  };
}

export function buildCustomerBillingAccountKey(
  customerId: string,
  branchId: string,
  currency: string
): string {
  return `${customerId}__${branchId}__${currency.trim().toUpperCase()}`;
}

export function formatSequentialInvoiceNumber(params: {
  prefix: string;
  branchCode: string;
  effectiveDate: string;
  sequence: number;
}): string {
  const safePrefix =
    params.prefix
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '') || 'INV';
  const safeBranch =
    params.branchCode
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '') || 'BR';
  const yearMonth = params.effectiveDate.slice(0, 7).replace('-', '');
  return `${safePrefix}-${safeBranch}-${yearMonth}-${String(params.sequence).padStart(6, '0')}`;
}

export function buildBillingSourceLockId(sourceRef: InvoiceSourceRef): string {
  const raw = `${sourceRef.productKey.trim().toLowerCase()}:${sourceRef.resourceType.trim().toLowerCase()}:${sourceRef.resourceId.trim()}`;
  return createHash('sha256').update(raw).digest('hex');
}

export function buildExternalReferenceKey(
  providerScope: string,
  externalRef: string
): string {
  const raw = `${providerScope.trim().toLowerCase()}:${externalRef.trim()}`;
  return createHash('sha256').update(raw).digest('hex');
}
