import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertBalancedJournalLines,
  buildBillingSourceLockId,
  buildCustomerBillingAccountKey,
  buildExternalReferenceKey,
  buildInvoiceIssuedJournalLines,
  buildInvoiceVoidJournalLines,
  calculateInvoiceTotals,
  calculateLineItemFinancials,
  calculateProportionalCreditTaxReversal,
  evaluateClericalReversalWindow,
  evaluateEffectiveDatePolicy,
  formatSequentialInvoiceNumber,
  reconstructBalancesFromLedger,
  safeAddMinor,
  safeMulMinor,
  safeSubMinor,
} from '../src/business/billing/billing-policy';
import type { LedgerEntryRecord } from '../src/business/billing/billing.types';

test('overflow-safe integer minor-unit arithmetic prevents floats, negatives, and overflow', () => {
  assert.equal(safeAddMinor(100, 250), 350);
  assert.equal(safeSubMinor(250, 100), 150);
  assert.equal(safeMulMinor(1999, 3), 5997);
  assert.throws(() => safeAddMinor(Number.MAX_SAFE_INTEGER, 1));
  assert.throws(() => safeSubMinor(100, 101));
  assert.throws(() => safeMulMinor(Number.MAX_SAFE_INTEGER, 2));
  assert.throws(() => safeAddMinor(10.5, 1));
  assert.throws(() => safeAddMinor(-1, 5));
});

test('exclusive and inclusive multi-component taxes (CGST/SGST/IGST/VAT) compute deterministically without penny drift', () => {
  const exclusiveGst = calculateLineItemFinancials({
    description: 'Quarterly Membership',
    quantity: 1,
    unitPriceMinor: 100000,
    discountMinor: 10000,
    taxMode: 'exclusive',
    taxComponents: [
      { code: 'CGST', name: 'Central GST', rateBps: 900 },
      { code: 'SGST', name: 'State GST', rateBps: 900 },
    ],
  });
  assert.equal(exclusiveGst.grossMinor, 100000);
  assert.equal(exclusiveGst.discountMinor, 10000);
  assert.equal(exclusiveGst.taxableMinor, 90000);
  assert.equal(exclusiveGst.taxMinor, 16200);
  assert.equal(exclusiveGst.totalMinor, 106200);
  assert.deepEqual(
    exclusiveGst.taxComponents.map((c) => [c.code, c.taxMinor]),
    [
      ['CGST', 8100],
      ['SGST', 8100],
    ]
  );

  const inclusiveGst = calculateLineItemFinancials({
    description: 'Inclusive Plan',
    quantity: 1,
    unitPriceMinor: 10000,
    taxMode: 'inclusive',
    taxComponents: [
      { code: 'CGST', name: 'Central GST', rateBps: 900 },
      { code: 'SGST', name: 'State GST', rateBps: 900 },
    ],
  });
  assert.equal(inclusiveGst.totalMinor, 10000);
  assert.equal(inclusiveGst.taxableMinor + inclusiveGst.taxMinor, 10000);
  const compSum = inclusiveGst.taxComponents.reduce(
    (acc, c) => acc + c.taxMinor,
    0
  );
  assert.equal(compSum, inclusiveGst.taxMinor);
  assert.equal(inclusiveGst.taxMinor, 1525);
  assert.equal(inclusiveGst.taxableMinor, 8475);

  const igst = calculateInvoiceTotals([
    {
      description: 'Inter-state PT Pack',
      quantity: 2,
      unitPriceMinor: 50000,
      taxMode: 'exclusive',
      taxComponents: [{ code: 'IGST', name: 'Integrated GST', rateBps: 1800 }],
    },
  ]);
  assert.equal(igst.subtotalMinor, 100000);
  assert.equal(igst.taxTotalMinor, 18000);
  assert.equal(igst.totalMinor, 118000);
});

test('proportional multi-component tax reversal reconciles partial + final credit notes to exact 100% original tax', () => {
  const invoice = calculateInvoiceTotals([
    {
      description: 'Annual Plan',
      quantity: 1,
      unitPriceMinor: 10000,
      taxMode: 'inclusive',
      taxComponents: [
        { code: 'CGST', name: 'Central GST', rateBps: 900 },
        { code: 'SGST', name: 'State GST', rateBps: 900 },
      ],
    },
  ]);

  const partial = calculateProportionalCreditTaxReversal({
    invoiceTotalMinor: invoice.totalMinor,
    invoiceTaxableTotalMinor: invoice.taxableTotalMinor,
    invoiceTaxSummary: invoice.taxSummary,
    priorCreditedTotalMinor: 0,
    priorCreditedTaxableMinor: 0,
    priorCreditedTaxByCode: {},
    creditTotalMinor: 3333,
  });
  assert.equal(partial.netMinor + partial.taxMinor, 3333);

  const priorByCode: Record<string, number> = {};
  for (const c of partial.taxComponents) {
    priorByCode[c.code] = c.taxMinor;
  }

  const remaining = calculateProportionalCreditTaxReversal({
    invoiceTotalMinor: invoice.totalMinor,
    invoiceTaxableTotalMinor: invoice.taxableTotalMinor,
    invoiceTaxSummary: invoice.taxSummary,
    priorCreditedTotalMinor: 3333,
    priorCreditedTaxableMinor: partial.netMinor,
    priorCreditedTaxByCode: priorByCode,
    creditTotalMinor: 6667,
  });

  assert.equal(
    partial.netMinor + remaining.netMinor,
    invoice.taxableTotalMinor
  );
  assert.equal(partial.taxMinor + remaining.taxMinor, invoice.taxTotalMinor);
  for (const orig of invoice.taxSummary) {
    const rev1 =
      partial.taxComponents.find((c) => c.code === orig.code)?.taxMinor ?? 0;
    const rev2 =
      remaining.taxComponents.find((c) => c.code === orig.code)?.taxMinor ?? 0;
    assert.equal(rev1 + rev2, orig.taxMinor);
  }
});

test('backdate window (30 days) and clerical reversal window (24 hours) enforce boundaries', () => {
  const now = new Date('2026-06-15T12:00:00.000Z');
  assert.equal(
    evaluateEffectiveDatePolicy({
      effectiveDate: '2026-06-16',
      branchTimeZone: 'UTC',
      now,
    }).allowed,
    false
  );
  const exactly30 = evaluateEffectiveDatePolicy({
    effectiveDate: '2026-05-16',
    branchTimeZone: 'UTC',
    now,
  });
  assert.equal(exactly30.allowed, true);
  assert.equal(exactly30.backdated, true);
  assert.equal(exactly30.backdateDays, 30);

  const day31 = evaluateEffectiveDatePolicy({
    effectiveDate: '2026-05-15',
    branchTimeZone: 'UTC',
    now,
  });
  assert.equal(day31.allowed, false);

  const postedAtMs = now.getTime() - 24 * 60 * 60 * 1000;
  assert.equal(
    evaluateClericalReversalWindow({ postedAtMs, nowMs: now.getTime() })
      .allowed,
    true
  );
  assert.equal(
    evaluateClericalReversalWindow({
      postedAtMs: postedAtMs - 1000,
      nowMs: now.getTime(),
    }).allowed,
    false
  );
});

test('balanced journal entries distinguish deferred revenue from earned revenue and reconstruct historical asOf balances', () => {
  const invoice = calculateInvoiceTotals([
    {
      description: 'Monthly Plan',
      quantity: 1,
      unitPriceMinor: 50000,
      taxMode: 'exclusive',
      taxComponents: [{ code: 'VAT', name: 'VAT', rateBps: 500 }],
    },
  ]);

  const issuedLines = buildInvoiceIssuedJournalLines({
    invoiceId: 'inv-1',
    taxableTotalMinor: invoice.taxableTotalMinor,
    taxSummary: invoice.taxSummary,
    totalMinor: invoice.totalMinor,
  });
  assert.equal(
    issuedLines.some((l) => l.account === 'EARNED_REVENUE'),
    false
  );
  assert.equal(
    issuedLines.some((l) => l.account === 'DEFERRED_REVENUE'),
    true
  );
  assertBalancedJournalLines(issuedLines);

  const voidLines = buildInvoiceVoidJournalLines({
    invoiceId: 'inv-1',
    taxableTotalMinor: invoice.taxableTotalMinor,
    taxSummary: invoice.taxSummary,
    totalMinor: invoice.totalMinor,
  });
  assertBalancedJournalLines(voidLines);

  const entries: LedgerEntryRecord[] = [
    {
      entryId: 'e1',
      tenantId: 't1',
      branchId: 'b1',
      customerId: 'c1',
      accountKey: buildCustomerBillingAccountKey('c1', 'b1', 'AED'),
      currency: 'AED',
      sequence: 1,
      sourceType: 'invoice_issued',
      sourceId: 'inv-1',
      effectiveDate: '2026-06-01',
      postedAt: '2026-06-01T10:00:00.000Z',
      actorUid: 'u1',
      requestId: 'r1',
      description: 'Issued',
      lines: issuedLines,
    },
    {
      entryId: 'e2',
      tenantId: 't1',
      branchId: 'b1',
      customerId: 'c1',
      accountKey: buildCustomerBillingAccountKey('c1', 'b1', 'AED'),
      currency: 'AED',
      sequence: 2,
      sourceType: 'invoice_voided',
      sourceId: 'inv-1',
      effectiveDate: '2026-06-05',
      postedAt: '2026-06-05T10:00:00.000Z',
      actorUid: 'u1',
      requestId: 'r2',
      description: 'Voided',
      lines: voidLines,
    },
  ];

  const asOfJune2 = reconstructBalancesFromLedger({
    accountKey: entries[0]!.accountKey,
    customerId: 'c1',
    branchId: 'b1',
    currency: 'AED',
    entries,
    asOfDate: '2026-06-02',
  });
  assert.equal(asOfJune2.receivableMinor, 52500);
  assert.equal(asOfJune2.deferredRevenueMinor, 50000);
  assert.equal(asOfJune2.earnedRevenueMinor, 0);
  assert.equal(asOfJune2.taxLiabilityMinor, 2500);
  assert.equal(asOfJune2.balanced, true);

  const asOfJune6 = reconstructBalancesFromLedger({
    accountKey: entries[0]!.accountKey,
    customerId: 'c1',
    branchId: 'b1',
    currency: 'AED',
    entries,
    asOfDate: '2026-06-06',
  });
  assert.equal(asOfJune6.receivableMinor, 0);
  assert.equal(asOfJune6.deferredRevenueMinor, 0);
  assert.equal(asOfJune6.taxLiabilityMinor, 0);
  assert.equal(asOfJune6.balanced, true);

  assert.equal(
    formatSequentialInvoiceNumber({
      prefix: 'FNF',
      branchCode: 'dxb',
      effectiveDate: '2026-06-15',
      sequence: 42,
    }),
    'FNF-DXB-202606-000042'
  );
  assert.notEqual(
    buildBillingSourceLockId({
      productKey: 'gym',
      resourceType: 'membership_event',
      resourceId: 'ev-1',
    }),
    buildBillingSourceLockId({
      productKey: 'gym',
      resourceType: 'membership_event',
      resourceId: 'ev-2',
    })
  );
  assert.equal(
    buildExternalReferenceKey('UPI', 'TXN-123'),
    buildExternalReferenceKey('upi', 'TXN-123')
  );
});
