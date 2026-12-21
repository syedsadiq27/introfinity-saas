import {
  compareDateOnly,
  formatDateInTimeZone,
  todayInTimeZone,
} from '../branches/branch-policy';
import { isValidCalendarDateOnly } from '../customers/customer-policy';
import { roundHalfUpDiv, safeAddMinor, safeSubMinor } from './billing-policy';
import type {
  FinancialBranchComparison,
  FinancialCurrencySummary,
  FinancialPaymentMethodBreakdown,
  FinancialPeriodSnapshot,
  FinancialReportResponse,
  FinancialTrendPoint,
  ReportPeriod,
  ResolvedReportWindow,
} from './billing-reporting.types';
import type {
  InvoiceLineItemSnapshot,
  InvoiceSourceRef,
  PaymentMethod,
} from './billing.types';

export const MAX_REPORT_RANGE_DAYS = 366;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type ReportBranchMeta = {
  branchId: string;
  name: string;
  code: string | null;
  currency: string;
  timezone: string;
};

export type ReportInvoiceInput = {
  invoiceId: string;
  branchId: string;
  currency: string;
  effectiveDate: string;
  status: string;
  subtotalMinor: number;
  discountTotalMinor: number;
  taxableTotalMinor: number;
  taxTotalMinor: number;
  totalMinor: number;
  creditedNetMinor: number;
  sourceRef?: InvoiceSourceRef | null;
  lineItems: InvoiceLineItemSnapshot[];
};

export type ReportOpenInvoiceInput = {
  invoiceId: string;
  branchId: string;
  currency: string;
  status: string;
  balanceDueMinor: number;
  openInvoiceCount?: number;
};

export function computeInvoiceRecognitionEndDate(params: {
  effectiveDate: string;
  sourceRef?: InvoiceSourceRef | null;
  lineItems?: ReadonlyArray<{ sourceRef?: InvoiceSourceRef | null }>;
}): string {
  let maxDate = params.effectiveDate;
  const consider = (candidate: string | null | undefined) => {
    if (
      typeof candidate === 'string' &&
      isValidCalendarDateOnly(candidate) &&
      candidate > maxDate
    ) {
      maxDate = candidate;
    }
  };
  consider(params.sourceRef?.periodEnd);
  for (const line of params.lineItems ?? []) {
    consider(line.sourceRef?.periodEnd);
  }
  return maxDate;
}

export type ReportPaymentInput = {
  paymentId: string;
  branchId: string;
  currency: string;
  effectiveDate: string;
  method: PaymentMethod;
  amountMinor: number;
  status: string;
};

export type ReportRefundInput = {
  refundId: string;
  branchId: string;
  currency: string;
  effectiveDate: string;
  amountMinor: number;
};

export type ReportCreditNoteInput = {
  creditNoteId: string;
  originalInvoiceId: string;
  branchId: string;
  currency: string;
  effectiveDate: string;
  netMinor: number;
  totalMinor: number;
};

export type ReportHistoricalReceiptInput = {
  receiptId: string;
  branchId: string;
  currency: string;
  effectiveDate: string | null;
  method: PaymentMethod;
  amountPaidMinor: number;
};

export function addCalendarDays(dateOnly: string, deltaDays: number): string {
  if (!isValidCalendarDateOnly(dateOnly)) {
    throw new Error(`Invalid YYYY-MM-DD calendar date: ${dateOnly}`);
  }
  const [year = 0, month = 1, day = 1] = dateOnly.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatDateInTimeZone(utc, 'UTC');
}

export function inclusiveCalendarDays(from: string, to: string): number {
  const diffMs = compareDateOnly(to, from);
  return Math.floor(diffMs / MS_PER_DAY) + 1;
}

export function resolveReportDateRange(params: {
  period: ReportPeriod;
  from?: string;
  to?: string;
  timeZone: string;
  now?: Date;
}): ResolvedReportWindow {
  const today = todayInTimeZone(params.timeZone, params.now);
  let from: string;
  let to: string;

  if (params.period === 'custom') {
    if (!params.from || !params.to) {
      throw new Error('Custom period requires both from and to dates');
    }
    if (
      !isValidCalendarDateOnly(params.from) ||
      !isValidCalendarDateOnly(params.to)
    ) {
      throw new Error('from and to must be valid YYYY-MM-DD calendar dates');
    }
    from = params.from;
    to = params.to;
  } else if (params.period === 'daily') {
    const anchor = params.to ?? params.from ?? today;
    if (!isValidCalendarDateOnly(anchor)) {
      throw new Error('Invalid daily report date');
    }
    from = anchor;
    to = anchor;
  } else if (params.period === 'weekly') {
    const anchor = params.to ?? today;
    if (!isValidCalendarDateOnly(anchor)) {
      throw new Error('Invalid weekly report end date');
    }
    to = anchor;
    from = addCalendarDays(anchor, -6);
  } else {
    const anchor = params.to ?? today;
    if (!isValidCalendarDateOnly(anchor)) {
      throw new Error('Invalid monthly report end date');
    }
    to = anchor;
    from = `${anchor.slice(0, 7)}-01`;
  }

  if (compareDateOnly(from, to) > 0) {
    throw new Error('Report from date must be on or before to date');
  }

  const days = inclusiveCalendarDays(from, to);
  if (days > MAX_REPORT_RANGE_DAYS) {
    throw new Error(
      `Report date range cannot exceed ${MAX_REPORT_RANGE_DAYS} days`
    );
  }

  const previousTo = addCalendarDays(from, -1);
  const previousFrom = addCalendarDays(from, -days);
  const bucketGranularity: 'day' | 'month' = days <= 35 ? 'day' : 'month';

  return {
    period: params.period,
    timeZone: params.timeZone,
    from,
    to,
    days,
    previousFrom,
    previousTo,
    bucketGranularity,
  };
}

export function listTrendBuckets(
  from: string,
  to: string,
  granularity: 'day' | 'month'
): Array<{ bucket: string; label: string }> {
  const result: Array<{ bucket: string; label: string }> = [];
  if (granularity === 'day') {
    let cursor = from;
    while (compareDateOnly(cursor, to) <= 0) {
      result.push({ bucket: cursor, label: cursor.slice(5) });
      cursor = addCalendarDays(cursor, 1);
    }
    return result;
  }

  let year = Number(from.slice(0, 4));
  let month = Number(from.slice(5, 7));
  const endYm = to.slice(0, 7);
  while (true) {
    const ym = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    if (ym > endYm) {
      break;
    }
    result.push({ bucket: ym, label: ym });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return result;
}

export function computeDeltaPercent(
  current: number,
  previous: number
): number | null {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  return Math.round(pct * 10) / 10;
}

function isInDateWindow(dateOnly: string, from: string, to: string): boolean {
  return dateOnly >= from && dateOnly <= to;
}

function computeOverlapDays(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): number {
  const start = aStart > bStart ? aStart : bStart;
  const end = aEnd < bEnd ? aEnd : bEnd;
  if (compareDateOnly(start, end) > 0) {
    return 0;
  }
  return inclusiveCalendarDays(start, end);
}

function computeInvoiceEarnedRevenueInWindow(
  invoice: ReportInvoiceInput,
  from: string,
  to: string
): number {
  if (invoice.status === 'void' || invoice.taxableTotalMinor <= 0) {
    return 0;
  }
  const netTaxableInvoice = safeSubMinor(
    invoice.taxableTotalMinor,
    Math.min(invoice.creditedNetMinor, invoice.taxableTotalMinor)
  );
  if (netTaxableInvoice <= 0) {
    return 0;
  }

  let earnedMinor = 0;
  for (const line of invoice.lineItems) {
    if (line.taxableMinor <= 0) {
      continue;
    }
    const scaledLineTaxable =
      netTaxableInvoice === invoice.taxableTotalMinor
        ? line.taxableMinor
        : roundHalfUpDiv(
            BigInt(line.taxableMinor) * BigInt(netTaxableInvoice),
            BigInt(invoice.taxableTotalMinor)
          );

    const pStart =
      line.sourceRef?.periodStart ?? invoice.sourceRef?.periodStart ?? null;
    const pEnd =
      line.sourceRef?.periodEnd ?? invoice.sourceRef?.periodEnd ?? null;
    if (
      pStart &&
      pEnd &&
      isValidCalendarDateOnly(pStart) &&
      isValidCalendarDateOnly(pEnd) &&
      compareDateOnly(pStart, pEnd) <= 0
    ) {
      const totalDays = inclusiveCalendarDays(pStart, pEnd);
      const overlap = computeOverlapDays(pStart, pEnd, from, to);
      if (overlap > 0) {
        earnedMinor = safeAddMinor(
          earnedMinor,
          roundHalfUpDiv(
            BigInt(scaledLineTaxable) * BigInt(overlap),
            BigInt(totalDays)
          )
        );
      }
    } else if (isInDateWindow(invoice.effectiveDate, from, to)) {
      earnedMinor = safeAddMinor(earnedMinor, scaledLineTaxable);
    }
  }

  return earnedMinor;
}

function emptyPeriodSnapshot(): FinancialPeriodSnapshot {
  return {
    invoicedMinor: 0,
    taxableInvoicedMinor: 0,
    discountsMinor: 0,
    taxesMinor: 0,
    creditNotesMinor: 0,
    creditNotesNetMinor: 0,
    netBilledRevenueMinor: 0,
    recognizedEarnedRevenueMinor: 0,
    operationalCollectionsMinor: 0,
    historicalCollectionsMinor: 0,
    grossCollectionsMinor: 0,
    refundsMinor: 0,
    netCollectionsMinor: 0,
    invoiceCount: 0,
    operationalPaymentCount: 0,
    historicalReceiptCount: 0,
    refundCount: 0,
  };
}

function finalizeSnapshot(snap: FinancialPeriodSnapshot): void {
  snap.grossCollectionsMinor = safeAddMinor(
    snap.operationalCollectionsMinor,
    snap.historicalCollectionsMinor
  );
  snap.netCollectionsMinor = snap.grossCollectionsMinor - snap.refundsMinor;
  snap.netBilledRevenueMinor =
    snap.taxableInvoicedMinor - snap.creditNotesNetMinor;
}

export function aggregateFinancialReport(params: {
  window: ResolvedReportWindow;
  branchId: string | null;
  includeHistorical: boolean;
  branches: ReportBranchMeta[];
  invoices: ReportInvoiceInput[];
  openInvoices: ReportOpenInvoiceInput[];
  payments: ReportPaymentInput[];
  refunds: ReportRefundInput[];
  creditNotes: ReportCreditNoteInput[];
  historicalReceipts: ReportHistoricalReceiptInput[];
  generatedAt: string;
}): FinancialReportResponse {
  const { window } = params;
  const currencySet = new Set<string>();
  const currentByCurrency = new Map<string, FinancialPeriodSnapshot>();
  const previousByCurrency = new Map<string, FinancialPeriodSnapshot>();
  const duesByCurrency = new Map<
    string,
    { amountMinor: number; openInvoiceCount: number }
  >();
  const methodMap = new Map<string, FinancialPaymentMethodBreakdown>();
  const branchAccMap = new Map<
    string,
    {
      meta: ReportBranchMeta;
      invoicedMinor: number;
      discountsMinor: number;
      taxesMinor: number;
      recognizedEarnedRevenueMinor: number;
      operationalCollectionsMinor: number;
      historicalCollectionsMinor: number;
      refundsMinor: number;
      previousOperationalCollectionsMinor: number;
      previousHistoricalCollectionsMinor: number;
      previousRefundsMinor: number;
      outstandingDuesMinor: number;
      openInvoiceCount: number;
    }
  >();

  const ensureCurrency = (currency: string) => {
    currencySet.add(currency);
    if (!currentByCurrency.has(currency)) {
      currentByCurrency.set(currency, emptyPeriodSnapshot());
      previousByCurrency.set(currency, emptyPeriodSnapshot());
      duesByCurrency.set(currency, { amountMinor: 0, openInvoiceCount: 0 });
    }
  };

  for (const branch of params.branches) {
    ensureCurrency(branch.currency);
    branchAccMap.set(branch.branchId, {
      meta: branch,
      invoicedMinor: 0,
      discountsMinor: 0,
      taxesMinor: 0,
      recognizedEarnedRevenueMinor: 0,
      operationalCollectionsMinor: 0,
      historicalCollectionsMinor: 0,
      refundsMinor: 0,
      previousOperationalCollectionsMinor: 0,
      previousHistoricalCollectionsMinor: 0,
      previousRefundsMinor: 0,
      outstandingDuesMinor: 0,
      openInvoiceCount: 0,
    });
  }

  const getBranchAcc = (branchId: string, currency: string) => {
    let acc = branchAccMap.get(branchId);
    if (!acc) {
      acc = {
        meta: {
          branchId,
          name: branchId,
          code: null,
          currency,
          timezone: window.timeZone,
        },
        invoicedMinor: 0,
        discountsMinor: 0,
        taxesMinor: 0,
        recognizedEarnedRevenueMinor: 0,
        operationalCollectionsMinor: 0,
        historicalCollectionsMinor: 0,
        refundsMinor: 0,
        previousOperationalCollectionsMinor: 0,
        previousHistoricalCollectionsMinor: 0,
        previousRefundsMinor: 0,
        outstandingDuesMinor: 0,
        openInvoiceCount: 0,
      };
      branchAccMap.set(branchId, acc);
    }
    return acc;
  };

  const getMethodRow = (currency: string, method: PaymentMethod) => {
    const key = `${currency}:${method}`;
    let row = methodMap.get(key);
    if (!row) {
      row = {
        currency,
        method,
        operationalMinor: 0,
        operationalCount: 0,
        historicalMinor: 0,
        historicalCount: 0,
        totalMinor: 0,
        totalCount: 0,
      };
      methodMap.set(key, row);
    }
    return row;
  };

  const buckets = listTrendBuckets(
    window.from,
    window.to,
    window.bucketGranularity
  );
  const trendMap = new Map<string, FinancialTrendPoint>();
  const getTrendPoint = (currency: string, dateOnly: string) => {
    const bucket =
      window.bucketGranularity === 'day' ? dateOnly : dateOnly.slice(0, 7);
    const key = `${currency}:${bucket}`;
    return trendMap.get(key) ?? null;
  };

  const ensureTrendForCurrency = (currency: string) => {
    for (const item of buckets) {
      const key = `${currency}:${item.bucket}`;
      if (!trendMap.has(key)) {
        trendMap.set(key, {
          bucket: item.bucket,
          label: item.label,
          currency,
          operationalCollectionsMinor: 0,
          historicalCollectionsMinor: 0,
          grossCollectionsMinor: 0,
          refundsMinor: 0,
          netCollectionsMinor: 0,
          invoicedMinor: 0,
        });
      }
    }
  };

  for (const currency of currencySet) {
    ensureTrendForCurrency(currency);
  }

  for (const invoice of params.invoices) {
    if (invoice.status === 'void') {
      continue;
    }
    ensureCurrency(invoice.currency);
    ensureTrendForCurrency(invoice.currency);
    const cur = currentByCurrency.get(invoice.currency)!;
    const prev = previousByCurrency.get(invoice.currency)!;
    const branchAcc = getBranchAcc(invoice.branchId, invoice.currency);

    const earnedCurrent = computeInvoiceEarnedRevenueInWindow(
      invoice,
      window.from,
      window.to
    );
    if (earnedCurrent > 0) {
      cur.recognizedEarnedRevenueMinor = safeAddMinor(
        cur.recognizedEarnedRevenueMinor,
        earnedCurrent
      );
      branchAcc.recognizedEarnedRevenueMinor = safeAddMinor(
        branchAcc.recognizedEarnedRevenueMinor,
        earnedCurrent
      );
    }
    const earnedPrevious = computeInvoiceEarnedRevenueInWindow(
      invoice,
      window.previousFrom,
      window.previousTo
    );
    if (earnedPrevious > 0) {
      prev.recognizedEarnedRevenueMinor = safeAddMinor(
        prev.recognizedEarnedRevenueMinor,
        earnedPrevious
      );
    }

    if (isInDateWindow(invoice.effectiveDate, window.from, window.to)) {
      cur.invoicedMinor = safeAddMinor(cur.invoicedMinor, invoice.totalMinor);
      cur.taxableInvoicedMinor = safeAddMinor(
        cur.taxableInvoicedMinor,
        invoice.taxableTotalMinor
      );
      cur.discountsMinor = safeAddMinor(
        cur.discountsMinor,
        invoice.discountTotalMinor
      );
      cur.taxesMinor = safeAddMinor(cur.taxesMinor, invoice.taxTotalMinor);
      cur.invoiceCount += 1;

      branchAcc.invoicedMinor = safeAddMinor(
        branchAcc.invoicedMinor,
        invoice.totalMinor
      );
      branchAcc.discountsMinor = safeAddMinor(
        branchAcc.discountsMinor,
        invoice.discountTotalMinor
      );
      branchAcc.taxesMinor = safeAddMinor(
        branchAcc.taxesMinor,
        invoice.taxTotalMinor
      );

      const point = getTrendPoint(invoice.currency, invoice.effectiveDate);
      if (point) {
        point.invoicedMinor = safeAddMinor(
          point.invoicedMinor,
          invoice.totalMinor
        );
      }
    } else if (
      isInDateWindow(
        invoice.effectiveDate,
        window.previousFrom,
        window.previousTo
      )
    ) {
      prev.invoicedMinor = safeAddMinor(prev.invoicedMinor, invoice.totalMinor);
      prev.taxableInvoicedMinor = safeAddMinor(
        prev.taxableInvoicedMinor,
        invoice.taxableTotalMinor
      );
      prev.discountsMinor = safeAddMinor(
        prev.discountsMinor,
        invoice.discountTotalMinor
      );
      prev.taxesMinor = safeAddMinor(prev.taxesMinor, invoice.taxTotalMinor);
      prev.invoiceCount += 1;
    }
  }

  for (const note of params.creditNotes) {
    ensureCurrency(note.currency);
    ensureTrendForCurrency(note.currency);
    if (isInDateWindow(note.effectiveDate, window.from, window.to)) {
      const cur = currentByCurrency.get(note.currency)!;
      cur.creditNotesMinor = safeAddMinor(
        cur.creditNotesMinor,
        note.totalMinor
      );
      cur.creditNotesNetMinor = safeAddMinor(
        cur.creditNotesNetMinor,
        note.netMinor
      );
    } else if (
      isInDateWindow(note.effectiveDate, window.previousFrom, window.previousTo)
    ) {
      const prev = previousByCurrency.get(note.currency)!;
      prev.creditNotesMinor = safeAddMinor(
        prev.creditNotesMinor,
        note.totalMinor
      );
      prev.creditNotesNetMinor = safeAddMinor(
        prev.creditNotesNetMinor,
        note.netMinor
      );
    }
  }

  for (const payment of params.payments) {
    if (payment.status !== 'posted') {
      continue;
    }
    ensureCurrency(payment.currency);
    ensureTrendForCurrency(payment.currency);
    const branchAcc = getBranchAcc(payment.branchId, payment.currency);

    if (isInDateWindow(payment.effectiveDate, window.from, window.to)) {
      const cur = currentByCurrency.get(payment.currency)!;
      cur.operationalCollectionsMinor = safeAddMinor(
        cur.operationalCollectionsMinor,
        payment.amountMinor
      );
      cur.operationalPaymentCount += 1;
      branchAcc.operationalCollectionsMinor = safeAddMinor(
        branchAcc.operationalCollectionsMinor,
        payment.amountMinor
      );

      const methodRow = getMethodRow(payment.currency, payment.method);
      methodRow.operationalMinor = safeAddMinor(
        methodRow.operationalMinor,
        payment.amountMinor
      );
      methodRow.operationalCount += 1;
      methodRow.totalMinor = safeAddMinor(
        methodRow.totalMinor,
        payment.amountMinor
      );
      methodRow.totalCount += 1;

      const point = getTrendPoint(payment.currency, payment.effectiveDate);
      if (point) {
        point.operationalCollectionsMinor = safeAddMinor(
          point.operationalCollectionsMinor,
          payment.amountMinor
        );
      }
    } else if (
      isInDateWindow(
        payment.effectiveDate,
        window.previousFrom,
        window.previousTo
      )
    ) {
      const prev = previousByCurrency.get(payment.currency)!;
      prev.operationalCollectionsMinor = safeAddMinor(
        prev.operationalCollectionsMinor,
        payment.amountMinor
      );
      prev.operationalPaymentCount += 1;
      branchAcc.previousOperationalCollectionsMinor = safeAddMinor(
        branchAcc.previousOperationalCollectionsMinor,
        payment.amountMinor
      );
    }
  }

  if (params.includeHistorical) {
    for (const receipt of params.historicalReceipts) {
      if (!receipt.effectiveDate) {
        continue;
      }
      ensureCurrency(receipt.currency);
      ensureTrendForCurrency(receipt.currency);
      const branchAcc = getBranchAcc(receipt.branchId, receipt.currency);

      if (isInDateWindow(receipt.effectiveDate, window.from, window.to)) {
        const cur = currentByCurrency.get(receipt.currency)!;
        cur.historicalCollectionsMinor = safeAddMinor(
          cur.historicalCollectionsMinor,
          receipt.amountPaidMinor
        );
        cur.historicalReceiptCount += 1;
        branchAcc.historicalCollectionsMinor = safeAddMinor(
          branchAcc.historicalCollectionsMinor,
          receipt.amountPaidMinor
        );

        const methodRow = getMethodRow(receipt.currency, receipt.method);
        methodRow.historicalMinor = safeAddMinor(
          methodRow.historicalMinor,
          receipt.amountPaidMinor
        );
        methodRow.historicalCount += 1;
        methodRow.totalMinor = safeAddMinor(
          methodRow.totalMinor,
          receipt.amountPaidMinor
        );
        methodRow.totalCount += 1;

        const point = getTrendPoint(receipt.currency, receipt.effectiveDate);
        if (point) {
          point.historicalCollectionsMinor = safeAddMinor(
            point.historicalCollectionsMinor,
            receipt.amountPaidMinor
          );
        }
      } else if (
        isInDateWindow(
          receipt.effectiveDate,
          window.previousFrom,
          window.previousTo
        )
      ) {
        const prev = previousByCurrency.get(receipt.currency)!;
        prev.historicalCollectionsMinor = safeAddMinor(
          prev.historicalCollectionsMinor,
          receipt.amountPaidMinor
        );
        prev.historicalReceiptCount += 1;
        branchAcc.previousHistoricalCollectionsMinor = safeAddMinor(
          branchAcc.previousHistoricalCollectionsMinor,
          receipt.amountPaidMinor
        );
      }
    }
  }

  for (const refund of params.refunds) {
    ensureCurrency(refund.currency);
    ensureTrendForCurrency(refund.currency);
    const branchAcc = getBranchAcc(refund.branchId, refund.currency);

    if (isInDateWindow(refund.effectiveDate, window.from, window.to)) {
      const cur = currentByCurrency.get(refund.currency)!;
      cur.refundsMinor = safeAddMinor(cur.refundsMinor, refund.amountMinor);
      cur.refundCount += 1;
      branchAcc.refundsMinor = safeAddMinor(
        branchAcc.refundsMinor,
        refund.amountMinor
      );

      const point = getTrendPoint(refund.currency, refund.effectiveDate);
      if (point) {
        point.refundsMinor = safeAddMinor(
          point.refundsMinor,
          refund.amountMinor
        );
      }
    } else if (
      isInDateWindow(
        refund.effectiveDate,
        window.previousFrom,
        window.previousTo
      )
    ) {
      const prev = previousByCurrency.get(refund.currency)!;
      prev.refundsMinor = safeAddMinor(prev.refundsMinor, refund.amountMinor);
      prev.refundCount += 1;
      branchAcc.previousRefundsMinor = safeAddMinor(
        branchAcc.previousRefundsMinor,
        refund.amountMinor
      );
    }
  }

  for (const openInv of params.openInvoices) {
    if (openInv.status === 'void' || openInv.balanceDueMinor <= 0) {
      continue;
    }
    const countDelta = openInv.openInvoiceCount ?? 1;
    if (countDelta <= 0) {
      continue;
    }
    ensureCurrency(openInv.currency);
    ensureTrendForCurrency(openInv.currency);
    const due = duesByCurrency.get(openInv.currency)!;
    due.amountMinor = safeAddMinor(due.amountMinor, openInv.balanceDueMinor);
    due.openInvoiceCount += countDelta;

    const branchAcc = getBranchAcc(openInv.branchId, openInv.currency);
    branchAcc.outstandingDuesMinor = safeAddMinor(
      branchAcc.outstandingDuesMinor,
      openInv.balanceDueMinor
    );
    branchAcc.openInvoiceCount += countDelta;
  }

  const currencies = Array.from(currencySet).sort((a, b) => a.localeCompare(b));

  const byCurrency: FinancialCurrencySummary[] = currencies.map((currency) => {
    const current = currentByCurrency.get(currency)!;
    const previous = previousByCurrency.get(currency)!;
    finalizeSnapshot(current);
    finalizeSnapshot(previous);
    const due = duesByCurrency.get(currency) ?? {
      amountMinor: 0,
      openInvoiceCount: 0,
    };

    return {
      currency,
      current,
      previous,
      deltas: {
        netCollectionsDeltaMinor:
          current.netCollectionsMinor - previous.netCollectionsMinor,
        netCollectionsDeltaPercent: computeDeltaPercent(
          current.netCollectionsMinor,
          previous.netCollectionsMinor
        ),
        grossCollectionsDeltaMinor:
          current.grossCollectionsMinor - previous.grossCollectionsMinor,
        grossCollectionsDeltaPercent: computeDeltaPercent(
          current.grossCollectionsMinor,
          previous.grossCollectionsMinor
        ),
        invoicedDeltaMinor: current.invoicedMinor - previous.invoicedMinor,
        invoicedDeltaPercent: computeDeltaPercent(
          current.invoicedMinor,
          previous.invoicedMinor
        ),
        recognizedEarnedRevenueDeltaMinor:
          current.recognizedEarnedRevenueMinor -
          previous.recognizedEarnedRevenueMinor,
        recognizedEarnedRevenueDeltaPercent: computeDeltaPercent(
          current.recognizedEarnedRevenueMinor,
          previous.recognizedEarnedRevenueMinor
        ),
      },
      outstandingDuesMinor: due.amountMinor,
      openInvoiceCount: due.openInvoiceCount,
      collectionSources: [
        {
          source: 'operational',
          amountMinor: current.operationalCollectionsMinor,
          count: current.operationalPaymentCount,
        },
        {
          source: 'historical_legacy',
          amountMinor: current.historicalCollectionsMinor,
          count: current.historicalReceiptCount,
        },
      ],
    };
  });

  const paymentMethods = Array.from(methodMap.values()).sort((a, b) => {
    if (a.currency !== b.currency) {
      return a.currency.localeCompare(b.currency);
    }
    return b.totalMinor - a.totalMinor;
  });

  const byBranch: FinancialBranchComparison[] = Array.from(
    branchAccMap.values()
  )
    .map((acc) => {
      const grossCollectionsMinor = safeAddMinor(
        acc.operationalCollectionsMinor,
        acc.historicalCollectionsMinor
      );
      const netCollectionsMinor = grossCollectionsMinor - acc.refundsMinor;
      const previousGross = safeAddMinor(
        acc.previousOperationalCollectionsMinor,
        acc.previousHistoricalCollectionsMinor
      );
      const previousNetCollectionsMinor =
        previousGross - acc.previousRefundsMinor;

      return {
        branchId: acc.meta.branchId,
        branchName: acc.meta.name,
        branchCode: acc.meta.code,
        currency: acc.meta.currency,
        timezone: acc.meta.timezone,
        invoicedMinor: acc.invoicedMinor,
        discountsMinor: acc.discountsMinor,
        taxesMinor: acc.taxesMinor,
        recognizedEarnedRevenueMinor: acc.recognizedEarnedRevenueMinor,
        operationalCollectionsMinor: acc.operationalCollectionsMinor,
        historicalCollectionsMinor: acc.historicalCollectionsMinor,
        grossCollectionsMinor,
        refundsMinor: acc.refundsMinor,
        netCollectionsMinor,
        previousNetCollectionsMinor,
        netCollectionsDeltaPercent: computeDeltaPercent(
          netCollectionsMinor,
          previousNetCollectionsMinor
        ),
        outstandingDuesMinor: acc.outstandingDuesMinor,
        openInvoiceCount: acc.openInvoiceCount,
      };
    })
    .sort((a, b) => a.branchName.localeCompare(b.branchName));

  const trend: FinancialTrendPoint[] = [];
  for (const currency of currencies) {
    for (const item of buckets) {
      const point = trendMap.get(`${currency}:${item.bucket}`);
      if (!point) {
        continue;
      }
      point.grossCollectionsMinor = safeAddMinor(
        point.operationalCollectionsMinor,
        point.historicalCollectionsMinor
      );
      point.netCollectionsMinor =
        point.grossCollectionsMinor - point.refundsMinor;
      trend.push(point);
    }
  }

  return {
    generatedAt: params.generatedAt,
    period: window.period,
    timeZone: window.timeZone,
    from: window.from,
    to: window.to,
    previousFrom: window.previousFrom,
    previousTo: window.previousTo,
    branchId: params.branchId,
    includeHistorical: params.includeHistorical,
    bucketGranularity: window.bucketGranularity,
    currencies,
    byCurrency,
    paymentMethods,
    byBranch,
    trend,
    notes: {
      collectionsVsEarnedRevenue:
        'Collections reflect cash received (operational payments + optional legacy historical receipts) minus refunds. Earned revenue reflects pre-tax operational invoice amounts recognized pro-rata across service validity periods, net of credit notes.',
      historicalReceiptsSource:
        'Read-only migrated historicalReceipts are reported separately from operational payments with zero double counting and are never mixed into operational invoiced or earned revenue figures.',
    },
  };
}
