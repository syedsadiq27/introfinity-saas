import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  aggregateFinancialReport,
  computeInvoiceRecognitionEndDate,
  resolveReportDateRange,
} from '../src/business/billing/billing-reporting-policy';
import { aggregateGymMembershipAnalytics } from '../src/products/gym/gym-analytics-policy';

describe('Phase 6E reporting and analytics pure policies', () => {
  it('resolves daily, weekly, monthly, and custom windows with matching previous periods and rejects >366 days', () => {
    const now = new Date('2026-12-20T06:00:00.000Z');

    const daily = resolveReportDateRange({
      period: 'daily',
      timeZone: 'Asia/Kolkata',
      now,
    });
    assert.equal(daily.from, '2026-12-20');
    assert.equal(daily.to, '2026-12-20');
    assert.equal(daily.previousFrom, '2026-12-19');
    assert.equal(daily.previousTo, '2026-12-19');

    const nyDaily = resolveReportDateRange({
      period: 'daily',
      timeZone: 'America/New_York',
      now: new Date('2026-12-20T03:00:00.000Z'),
    });
    assert.equal(nyDaily.from, '2026-12-19');

    const weekly = resolveReportDateRange({
      period: 'weekly',
      timeZone: 'Asia/Kolkata',
      now,
    });
    assert.equal(weekly.from, '2026-12-14');
    assert.equal(weekly.to, '2026-12-20');
    assert.equal(weekly.previousFrom, '2026-12-07');
    assert.equal(weekly.previousTo, '2026-12-13');
    assert.equal(weekly.days, 7);

    const monthly = resolveReportDateRange({
      period: 'monthly',
      timeZone: 'Asia/Kolkata',
      now,
    });
    assert.equal(monthly.from, '2026-12-01');
    assert.equal(monthly.to, '2026-12-20');
    assert.equal(monthly.days, 20);
    assert.equal(monthly.previousFrom, '2026-11-11');
    assert.equal(monthly.previousTo, '2026-11-30');

    const custom = resolveReportDateRange({
      period: 'custom',
      from: '2026-08-01',
      to: '2026-12-31',
      timeZone: 'Asia/Kolkata',
      now,
    });
    assert.equal(custom.bucketGranularity, 'month');

    assert.throws(() =>
      resolveReportDateRange({
        period: 'custom',
        from: '2025-01-01',
        to: '2026-12-31',
        timeZone: 'Asia/Kolkata',
      })
    );
    assert.throws(() =>
      resolveReportDateRange({
        period: 'custom',
        from: '2026-12-25',
        to: '2026-12-01',
        timeZone: 'Asia/Kolkata',
      })
    );
  });

  it('never aggregates distinct currencies, separates cash collections from pro-rata earned revenue, and avoids double counting historical receipts', () => {
    const window = resolveReportDateRange({
      period: 'custom',
      from: '2026-12-01',
      to: '2026-12-31',
      timeZone: 'Asia/Kolkata',
    });

    const report = aggregateFinancialReport({
      window,
      branchId: null,
      includeHistorical: true,
      generatedAt: '2026-12-20T06:00:00.000Z',
      branches: [
        {
          branchId: 'br-inr',
          name: 'Chennai Branch',
          code: 'CHN',
          currency: 'INR',
          timezone: 'Asia/Kolkata',
        },
        {
          branchId: 'br-usd',
          name: 'Austin Branch',
          code: 'AUS',
          currency: 'USD',
          timezone: 'America/Chicago',
        },
      ],
      invoices: [
        {
          invoiceId: 'inv-1',
          branchId: 'br-inr',
          currency: 'INR',
          effectiveDate: '2026-12-01',
          status: 'partially_paid',
          subtotalMinor: 300000,
          discountTotalMinor: 20000,
          taxableTotalMinor: 280000,
          taxTotalMinor: 50400,
          totalMinor: 330400,
          creditedNetMinor: 0,
          lineItems: [
            {
              lineId: 'l1',
              description: '3-Month Strength Plan',
              quantity: 1,
              unitPriceMinor: 300000,
              grossMinor: 300000,
              discountMinor: 20000,
              discountReason: 'Promo',
              taxMode: 'exclusive',
              taxableMinor: 280000,
              taxMinor: 50400,
              totalMinor: 330400,
              taxComponents: [],
              sourceRef: {
                productKey: 'gym',
                resourceType: 'membership',
                resourceId: 'mem-1',
                periodStart: '2026-12-01',
                periodEnd: '2027-02-28',
              },
            },
          ],
        },
        {
          invoiceId: 'inv-void',
          branchId: 'br-inr',
          currency: 'INR',
          effectiveDate: '2026-12-05',
          status: 'void',
          subtotalMinor: 100000,
          discountTotalMinor: 0,
          taxableTotalMinor: 100000,
          taxTotalMinor: 0,
          totalMinor: 100000,
          creditedNetMinor: 0,
          lineItems: [],
        },
        {
          invoiceId: 'inv-usd',
          branchId: 'br-usd',
          currency: 'USD',
          effectiveDate: '2026-12-10',
          status: 'paid',
          subtotalMinor: 10000,
          discountTotalMinor: 0,
          taxableTotalMinor: 10000,
          taxTotalMinor: 800,
          totalMinor: 10800,
          creditedNetMinor: 0,
          lineItems: [
            {
              lineId: 'l2',
              description: 'Day Pass',
              quantity: 1,
              unitPriceMinor: 10000,
              grossMinor: 10000,
              discountMinor: 0,
              discountReason: null,
              taxMode: 'exclusive',
              taxableMinor: 10000,
              taxMinor: 800,
              totalMinor: 10800,
              taxComponents: [],
              sourceRef: null,
            },
          ],
        },
      ],
      openInvoices: [
        {
          invoiceId: 'inv-1',
          branchId: 'br-inr',
          currency: 'INR',
          status: 'partially_paid',
          balanceDueMinor: 130400,
        },
      ],
      payments: [
        {
          paymentId: 'pay-1',
          branchId: 'br-inr',
          currency: 'INR',
          effectiveDate: '2026-12-01',
          method: 'upi',
          amountMinor: 200000,
          status: 'posted',
        },
        {
          paymentId: 'pay-rev',
          branchId: 'br-inr',
          currency: 'INR',
          effectiveDate: '2026-12-02',
          method: 'cash',
          amountMinor: 50000,
          status: 'reversed',
        },
        {
          paymentId: 'pay-usd',
          branchId: 'br-usd',
          currency: 'USD',
          effectiveDate: '2026-12-10',
          method: 'card',
          amountMinor: 10800,
          status: 'posted',
        },
      ],
      refunds: [
        {
          refundId: 'ref-1',
          branchId: 'br-inr',
          currency: 'INR',
          effectiveDate: '2026-12-15',
          amountMinor: 25000,
        },
      ],
      creditNotes: [],
      historicalReceipts: [
        {
          receiptId: 'hist-1',
          branchId: 'br-inr',
          currency: 'INR',
          effectiveDate: '2026-12-03',
          method: 'cash',
          amountPaidMinor: 150000,
        },
        {
          receiptId: 'hist-prev',
          branchId: 'br-inr',
          currency: 'INR',
          effectiveDate: '2026-11-15',
          method: 'upi',
          amountPaidMinor: 100000,
        },
      ],
    });

    assert.deepEqual(report.currencies, ['INR', 'USD']);
    const inr = report.byCurrency.find((c) => c.currency === 'INR')!;
    const usd = report.byCurrency.find((c) => c.currency === 'USD')!;

    assert.equal(inr.current.invoicedMinor, 330400);
    assert.equal(inr.current.discountsMinor, 20000);
    assert.equal(inr.current.taxesMinor, 50400);
    assert.equal(inr.current.operationalCollectionsMinor, 200000);
    assert.equal(inr.current.historicalCollectionsMinor, 150000);
    assert.equal(inr.current.grossCollectionsMinor, 350000);
    assert.equal(inr.current.refundsMinor, 25000);
    assert.equal(inr.current.netCollectionsMinor, 325000);
    assert.equal(inr.outstandingDuesMinor, 130400);
    assert.equal(inr.previous.historicalCollectionsMinor, 100000);
    assert.equal(inr.previous.netCollectionsMinor, 100000);
    assert.equal(inr.deltas.netCollectionsDeltaPercent, 225);

    assert.equal(inr.current.recognizedEarnedRevenueMinor, 96444);
    assert.notEqual(
      inr.current.recognizedEarnedRevenueMinor,
      inr.current.netCollectionsMinor
    );

    assert.equal(usd.current.netCollectionsMinor, 10800);
    assert.equal(usd.current.recognizedEarnedRevenueMinor, 10000);
  });

  it('computes membership expiry buckets and refuses to fabricate enrollments from missing legacy start dates', () => {
    const now = new Date('2026-12-20T06:00:00.000Z');
    const window = resolveReportDateRange({
      period: 'monthly',
      timeZone: 'Asia/Kolkata',
      now,
    });

    const analytics = aggregateGymMembershipAnalytics({
      window,
      branchId: null,
      generatedAt: now.toISOString(),
      now,
      branches: [
        {
          branchId: 'br-1',
          name: 'Main Gym',
          code: 'MAIN',
          currency: 'INR',
          timezone: 'Asia/Kolkata',
        },
      ],
      memberships: [
        {
          membershipId: 'm-today',
          branchId: 'br-1',
          branchTimeZone: 'Asia/Kolkata',
          planId: 'plan-1m',
          planName: 'Monthly',
          planCurrency: 'INR',
          planDurationMonths: 1,
          status: 'active',
          customerArchived: false,
          startDate: '2026-11-20',
          startDateMissingInLegacy: false,
          endDate: '2026-12-20',
        },
        {
          membershipId: 'm-5d',
          branchId: 'br-1',
          branchTimeZone: 'Asia/Kolkata',
          planId: 'plan-1m',
          planName: 'Monthly',
          planCurrency: 'INR',
          planDurationMonths: 1,
          status: 'active',
          customerArchived: false,
          startDate: '2026-12-01',
          startDateMissingInLegacy: false,
          endDate: '2026-12-25',
        },
        {
          membershipId: 'm-legacy-missing',
          branchId: 'br-1',
          branchTimeZone: 'Asia/Kolkata',
          planId: 'plan-3m',
          planName: 'Quarterly',
          planCurrency: 'INR',
          planDurationMonths: 3,
          status: 'active',
          customerArchived: false,
          startDate: '',
          startDateMissingInLegacy: true,
          endDate: '2027-01-10',
        },
        {
          membershipId: 'm-expired',
          branchId: 'br-1',
          branchTimeZone: 'Asia/Kolkata',
          planId: 'plan-1m',
          planName: 'Monthly',
          planCurrency: 'INR',
          planDurationMonths: 1,
          status: 'active',
          customerArchived: false,
          startDate: '2026-10-01',
          startDateMissingInLegacy: false,
          endDate: '2026-11-01',
        },
      ],
      historyEvents: [
        {
          eventId: 'ev-1',
          membershipId: 'm-5d',
          branchId: 'br-1',
          planId: 'plan-1m',
          kind: 'enrolled',
          effectiveDate: '2026-12-01',
          missingDateInLegacy: false,
        },
        {
          eventId: 'ev-2',
          membershipId: 'm-today',
          branchId: 'br-1',
          planId: 'plan-1m',
          kind: 'renewed',
          effectiveDate: '2026-12-10',
          missingDateInLegacy: false,
        },
        {
          eventId: 'ev-missing',
          membershipId: 'm-legacy-missing',
          branchId: 'br-1',
          planId: 'plan-3m',
          kind: 'enrolled',
          effectiveDate: null,
          missingDateInLegacy: true,
        },
      ],
    });

    assert.equal(analytics.snapshot.activeCount, 3);
    assert.equal(analytics.snapshot.expiredCount, 1);
    assert.equal(analytics.snapshot.expiringTodayCount, 1);
    assert.equal(analytics.snapshot.expiringIn7DaysCount, 2);
    assert.equal(analytics.snapshot.expiringIn30DaysCount, 3);
    assert.equal(analytics.activity.newEnrollments, 1);
    assert.equal(analytics.activity.renewals, 1);
    assert.equal(analytics.dataQuality.excludedMissingStartDateCount, 1);
  });

  it('computes immutable recognitionEndDate and preserves exact parity for aggregated open receivables', () => {
    assert.equal(
      computeInvoiceRecognitionEndDate({
        effectiveDate: '2026-06-01',
        sourceRef: {
          productKey: 'gym',
          resourceType: 'membership_cycle',
          resourceId: 'mem-1',
          periodStart: '2026-06-01',
          periodEnd: '2027-05-31',
        },
        lineItems: [],
      }),
      '2027-05-31'
    );

    assert.equal(
      computeInvoiceRecognitionEndDate({
        effectiveDate: '2026-12-15',
        sourceRef: null,
        lineItems: [
          {
            sourceRef: {
              productKey: 'gym',
              resourceType: 'membership_cycle',
              resourceId: 'li-1',
              periodStart: '2026-12-01',
              periodEnd: '2026-12-10',
            },
          },
          {
            sourceRef: {
              productKey: 'gym',
              resourceType: 'membership_cycle',
              resourceId: 'li-2',
              periodStart: '2026-12-15',
              periodEnd: '2027-03-14',
            },
          },
        ],
      }),
      '2027-03-14'
    );

    const window = resolveReportDateRange({
      period: 'monthly',
      timeZone: 'Asia/Kolkata',
      now: new Date('2026-12-20T06:00:00.000Z'),
    });
    const baseInput = {
      window,
      branchId: null,
      includeHistorical: false,
      branches: [
        {
          branchId: 'br-1',
          name: 'Main',
          code: 'MAIN',
          currency: 'INR',
          timezone: 'Asia/Kolkata',
        },
      ],
      invoices: [],
      payments: [],
      refunds: [],
      creditNotes: [],
      historicalReceipts: [],
      generatedAt: '2026-12-20T06:00:00.000Z',
    };

    const individual = aggregateFinancialReport({
      ...baseInput,
      openInvoices: [
        {
          invoiceId: 'inv-1',
          branchId: 'br-1',
          currency: 'INR',
          status: 'issued',
          balanceDueMinor: 150000,
        },
        {
          invoiceId: 'inv-2',
          branchId: 'br-1',
          currency: 'INR',
          status: 'partially_paid',
          balanceDueMinor: 250000,
        },
      ],
    });
    const aggregated = aggregateFinancialReport({
      ...baseInput,
      openInvoices: [
        {
          invoiceId: 'agg:br-1:INR',
          branchId: 'br-1',
          currency: 'INR',
          status: 'issued',
          balanceDueMinor: 400000,
          openInvoiceCount: 2,
        },
      ],
    });

    assert.deepEqual(aggregated.byCurrency, individual.byCurrency);
    assert.deepEqual(aggregated.byBranch, individual.byBranch);
  });
});
