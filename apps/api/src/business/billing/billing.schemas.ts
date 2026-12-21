import { z } from 'zod';
import {
  cursorPaginationQueryShape,
  pageMetadataSchema,
  resourceIdSchema,
} from '../../common/api-schemas';
import { isValidCalendarDateOnly } from '../customers/customer-policy';
import {
  ALLOCATION_KINDS,
  HISTORICAL_RECEIPT_RESOLUTION_STATUSES,
  INVOICE_STATUSES,
  LEDGER_ACCOUNTS,
  LEDGER_DIRECTIONS,
  LEDGER_SOURCE_TYPES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  RECONCILIATION_ISSUE_CATEGORIES,
  TAX_MODES,
} from './billing.types';

const calendarDateSchema = z
  .string()
  .trim()
  .refine((val) => isValidCalendarDateOnly(val), {
    message: 'Must be a valid YYYY-MM-DD calendar date',
  });

export const taxComponentInputSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(1)
      .max(24)
      .regex(/^[A-Za-z0-9_-]+$/),
    name: z.string().trim().min(1).max(80),
    rateBps: z.number().int().min(0).max(10000),
  })
  .strict();

export const taxComponentSnapshotSchema = z.object({
  code: z.string(),
  name: z.string(),
  rateBps: z.number().int().min(0).max(10000),
  taxableMinor: z.number().int().min(0),
  taxMinor: z.number().int().min(0),
});

export const invoiceSourceRefSchema = z
  .object({
    productKey: z.string().trim().min(1).max(32),
    resourceType: z.string().trim().min(1).max(64),
    resourceId: resourceIdSchema,
    membershipId: resourceIdSchema.nullable().optional(),
    eventId: resourceIdSchema.nullable().optional(),
    planId: resourceIdSchema.nullable().optional(),
    periodStart: calendarDateSchema.nullable().optional(),
    periodEnd: calendarDateSchema.nullable().optional(),
  })
  .strict();

export const invoiceLineItemInputSchema = z
  .object({
    description: z.string().trim().min(1).max(200),
    quantity: z.number().int().min(1).max(10000).default(1),
    unitPriceMinor: z.number().int().min(0),
    discountMinor: z.number().int().min(0).optional(),
    discountReason: z.string().trim().min(1).max(200).nullable().optional(),
    taxMode: z.enum(TAX_MODES).optional(),
    taxComponents: z.array(taxComponentInputSchema).max(6).optional(),
    sourceRef: invoiceSourceRefSchema.nullable().optional(),
  })
  .strict();

export const invoiceLineItemSnapshotSchema = z.object({
  lineId: z.string(),
  description: z.string(),
  quantity: z.number().int().min(1),
  unitPriceMinor: z.number().int().min(0),
  grossMinor: z.number().int().min(0),
  discountMinor: z.number().int().min(0),
  discountReason: z.string().nullable(),
  taxMode: z.enum(TAX_MODES),
  taxableMinor: z.number().int().min(0),
  taxMinor: z.number().int().min(0),
  totalMinor: z.number().int().min(0),
  taxComponents: z.array(taxComponentSnapshotSchema),
  sourceRef: invoiceSourceRefSchema.nullable(),
});

export const invoiceRecordSchema = z.object({
  invoiceId: z.string(),
  invoiceNumber: z.string(),
  tenantId: z.string(),
  branchId: z.string(),
  branchTimeZone: z.string(),
  customerId: z.string(),
  accountKey: z.string(),
  currency: z.string(),
  effectiveDate: z.string(),
  dueDate: z.string(),
  issuerSnapshot: z.object({
    tenantName: z.string(),
    branchName: z.string(),
    branchCode: z.string(),
    branchLocation: z.string().nullable(),
  }),
  customerSnapshot: z.object({
    customerId: z.string(),
    fullName: z.string(),
  }),
  lineItems: z.array(invoiceLineItemSnapshotSchema),
  subtotalMinor: z.number().int().min(0),
  discountTotalMinor: z.number().int().min(0),
  taxableTotalMinor: z.number().int().min(0),
  taxTotalMinor: z.number().int().min(0),
  taxSummary: z.array(taxComponentSnapshotSchema),
  totalMinor: z.number().int().min(0),
  sourceRef: invoiceSourceRefSchema.nullable(),
  notes: z.string().nullable(),
  backdated: z.boolean(),
  backdateReason: z.string().nullable(),
  issuedByUid: z.string(),
  issuedAt: z.string(),
  status: z.enum(INVOICE_STATUSES),
  allocatedMinor: z.number().int().min(0),
  creditedMinor: z.number().int().min(0),
  balanceDueMinor: z.number().int().min(0),
  version: z.number().int().min(1),
  voidedAt: z.string().nullable(),
  voidedByUid: z.string().nullable(),
  voidReason: z.string().nullable(),
});

export const createInvoiceBodySchema = z
  .object({
    customerId: resourceIdSchema,
    effectiveDate: calendarDateSchema.optional(),
    dueDate: calendarDateSchema.optional(),
    backdateReason: z.string().trim().min(1).max(300).optional(),
    invoicePrefix: z
      .string()
      .trim()
      .min(1)
      .max(12)
      .regex(/^[A-Za-z0-9-]+$/)
      .optional(),
    lineItems: z.array(invoiceLineItemInputSchema).min(1).max(50),
    sourceRef: invoiceSourceRefSchema.nullable().optional(),
    notes: z.string().trim().min(1).max(500).nullable().optional(),
  })
  .strict();

export const invoiceResponseSchema = z.object({
  invoice: invoiceRecordSchema,
  subscriptionWarning: z.boolean(),
});

export const listInvoicesQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  customerId: resourceIdSchema.optional(),
  status: z.enum([...INVOICE_STATUSES, 'open']).optional(),
  q: z.string().trim().min(1).max(120).optional(),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
  ...cursorPaginationQueryShape,
});

export const listInvoicesResponseSchema = z.object({
  data: z.array(invoiceRecordSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});

export const ledgerEntryLineSchema = z.object({
  account: z.enum(LEDGER_ACCOUNTS),
  direction: z.enum(LEDGER_DIRECTIONS),
  amountMinor: z.number().int().min(1),
  taxComponentCode: z.string().nullable().optional(),
  invoiceId: z.string().nullable().optional(),
  paymentId: z.string().nullable().optional(),
  creditNoteId: z.string().nullable().optional(),
  refundId: z.string().nullable().optional(),
});

export const ledgerEntryRecordSchema = z.object({
  entryId: z.string(),
  tenantId: z.string(),
  branchId: z.string(),
  customerId: z.string(),
  customerName: z.string().nullable().optional(),
  accountKey: z.string(),
  currency: z.string(),
  sequence: z.number().int().min(1),
  sourceType: z.enum(LEDGER_SOURCE_TYPES),
  sourceId: z.string(),
  effectiveDate: z.string(),
  postedAt: z.string(),
  actorUid: z.string(),
  requestId: z.string(),
  description: z.string(),
  lines: z.array(ledgerEntryLineSchema),
});

export const listLedgerQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  customerId: resourceIdSchema.optional(),
  ...cursorPaginationQueryShape,
});

export const listLedgerResponseSchema = z.object({
  data: z.array(ledgerEntryRecordSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});

export const accountBalanceQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  asOfDate: calendarDateSchema.optional(),
});

export const reconstructedAccountBalanceSchema = z.object({
  accountKey: z.string(),
  customerId: z.string(),
  branchId: z.string(),
  currency: z.string(),
  asOfDate: z.string().nullable(),
  entryCount: z.number().int().min(0),
  receivableMinor: z.number().int(),
  creditBalanceMinor: z.number().int(),
  deferredRevenueMinor: z.number().int(),
  earnedRevenueMinor: z.number().int(),
  taxLiabilityMinor: z.number().int(),
  netCashMinor: z.number().int(),
  contraRevenueMinor: z.number().int(),
  balanced: z.boolean(),
});

export const accountBalanceResponseSchema = z.object({
  balance: reconstructedAccountBalanceSchema,
  subscriptionWarning: z.boolean(),
});

export const paymentAllocationInputSchema = z
  .object({
    invoiceId: resourceIdSchema,
    amountMinor: z.number().int().min(1),
  })
  .strict();

export const recordPaymentBodySchema = z
  .object({
    customerId: resourceIdSchema,
    amountMinor: z.number().int().min(1),
    method: z.enum(PAYMENT_METHODS),
    effectiveDate: calendarDateSchema.optional(),
    backdateReason: z.string().trim().min(1).max(300).optional(),
    providerScope: z.string().trim().min(1).max(64).optional(),
    externalTransactionId: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .nullable()
      .optional(),
    gatewayConfirmed: z.boolean().optional(),
    notes: z.string().trim().min(1).max(500).nullable().optional(),
    allocations: z.array(paymentAllocationInputSchema).max(20).optional(),
    openingBalanceAllocations: z
      .array(
        z
          .object({
            openingBalanceId: resourceIdSchema,
            amountMinor: z.number().int().min(1),
          })
          .strict()
      )
      .max(20)
      .optional(),
  })
  .strict();

export const paymentAllocationRecordSchema = z.object({
  allocationId: z.string(),
  tenantId: z.string(),
  branchId: z.string(),
  customerId: z.string(),
  accountKey: z.string(),
  currency: z.string(),
  kind: z.enum(ALLOCATION_KINDS),
  invoiceId: z.string(),
  paymentId: z.string().nullable(),
  amountMinor: z.number().int(),
  effectiveDate: z.string(),
  postedAt: z.string(),
  actorUid: z.string(),
});

export const paymentRecordSchema = z.object({
  paymentId: z.string(),
  tenantId: z.string(),
  branchId: z.string(),
  branchName: z.string().nullable().optional(),
  branchTimeZone: z.string(),
  customerId: z.string(),
  customerName: z.string().nullable().optional(),
  customerPhone: z.string().nullable().optional(),
  accountKey: z.string(),
  currency: z.string(),
  amountMinor: z.number().int().min(1),
  method: z.enum(PAYMENT_METHODS),
  effectiveDate: z.string(),
  providerScope: z.string().nullable(),
  externalTransactionId: z.string().nullable(),
  gatewayConfirmed: z.boolean(),
  notes: z.string().nullable(),
  backdated: z.boolean(),
  backdateReason: z.string().nullable(),
  recordedByUid: z.string(),
  postedAt: z.string(),
  status: z.enum(PAYMENT_STATUSES),
  allocatedMinor: z.number().int().min(0),
  refundedMinor: z.number().int().min(0),
  unallocatedCreditMinor: z.number().int().min(0),
  version: z.number().int().min(1),
  reversedAt: z.string().nullable(),
  reversedByUid: z.string().nullable(),
  reverseReason: z.string().nullable(),
});

export const paymentResponseSchema = z.object({
  payment: paymentRecordSchema,
  allocations: z.array(paymentAllocationRecordSchema),
  subscriptionWarning: z.boolean(),
});

export const listPaymentsQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  customerId: resourceIdSchema.optional(),
  status: z.enum(PAYMENT_STATUSES).optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
  q: z.string().trim().min(1).max(120).optional(),
  ...cursorPaginationQueryShape,
});

export const listPaymentsResponseSchema = z.object({
  data: z.array(paymentRecordSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});

export const applyCustomerCreditBodySchema = z
  .object({
    customerId: resourceIdSchema,
    invoiceId: resourceIdSchema,
    amountMinor: z.number().int().min(1),
    effectiveDate: calendarDateSchema.optional(),
    backdateReason: z.string().trim().min(1).max(300).optional(),
    notes: z.string().trim().min(1).max(300).nullable().optional(),
  })
  .strict();

export const applyCustomerCreditResponseSchema = z.object({
  allocation: paymentAllocationRecordSchema,
  invoiceBalanceDueMinor: z.number().int().min(0),
  remainingCreditMinor: z.number().int().min(0),
  subscriptionWarning: z.boolean(),
});

export const listAllocationsResponseSchema = z.object({
  data: z.array(paymentAllocationRecordSchema),
  subscriptionWarning: z.boolean(),
});

export const voidInvoiceBodySchema = z
  .object({
    reason: z.string().trim().min(1).max(300),
  })
  .strict();

export const reversePaymentBodySchema = z
  .object({
    reason: z.string().trim().min(1).max(300),
  })
  .strict();

export const issueCreditNoteBodySchema = z
  .object({
    invoiceId: resourceIdSchema,
    amountMinor: z.number().int().min(1),
    effectiveDate: calendarDateSchema.optional(),
    backdateReason: z.string().trim().min(1).max(300).optional(),
    reason: z.string().trim().min(1).max(300),
  })
  .strict();

export const creditNoteRecordSchema = z.object({
  creditNoteId: z.string(),
  creditNoteNumber: z.string(),
  tenantId: z.string(),
  branchId: z.string(),
  branchName: z.string().nullable().optional(),
  branchTimeZone: z.string(),
  customerId: z.string(),
  customerName: z.string().nullable().optional(),
  customerPhone: z.string().nullable().optional(),
  accountKey: z.string(),
  currency: z.string(),
  originalInvoiceId: z.string(),
  originalInvoiceNumber: z.string(),
  effectiveDate: z.string(),
  netMinor: z.number().int().min(0),
  taxMinor: z.number().int().min(0),
  taxComponents: z.array(taxComponentSnapshotSchema),
  totalMinor: z.number().int().min(1),
  unpaidReductionMinor: z.number().int().min(0),
  creditCreatedMinor: z.number().int().min(0),
  reason: z.string(),
  issuedByUid: z.string(),
  issuedAt: z.string(),
});

export const creditNoteResponseSchema = z.object({
  creditNote: creditNoteRecordSchema,
  invoiceBalanceDueMinor: z.number().int().min(0),
  customerCreditBalanceMinor: z.number().int().min(0),
  subscriptionWarning: z.boolean(),
});

export const listCreditNotesQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  customerId: resourceIdSchema.optional(),
  invoiceId: resourceIdSchema.optional(),
  ...cursorPaginationQueryShape,
});

export const listCreditNotesResponseSchema = z.object({
  data: z.array(creditNoteRecordSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});

export const issueRefundBodySchema = z
  .object({
    paymentId: resourceIdSchema,
    creditNoteId: resourceIdSchema.nullable().optional(),
    amountMinor: z.number().int().min(1),
    method: z.enum(PAYMENT_METHODS),
    providerScope: z.string().trim().min(1).max(64).optional(),
    externalRefundRef: z.string().trim().min(1).max(128).nullable().optional(),
    effectiveDate: calendarDateSchema.optional(),
    backdateReason: z.string().trim().min(1).max(300).optional(),
    reason: z.string().trim().min(1).max(300),
  })
  .strict();

export const refundRecordSchema = z.object({
  refundId: z.string(),
  tenantId: z.string(),
  branchId: z.string(),
  branchName: z.string().nullable().optional(),
  branchTimeZone: z.string(),
  customerId: z.string(),
  customerName: z.string().nullable().optional(),
  customerPhone: z.string().nullable().optional(),
  accountKey: z.string(),
  currency: z.string(),
  paymentId: z.string(),
  originalExternalTransactionId: z.string().nullable(),
  creditNoteId: z.string().nullable(),
  amountMinor: z.number().int().min(1),
  method: z.enum(PAYMENT_METHODS),
  providerScope: z.string().nullable(),
  externalRefundRef: z.string().nullable(),
  effectiveDate: z.string(),
  backdated: z.boolean(),
  backdateReason: z.string().nullable(),
  reason: z.string(),
  issuedByUid: z.string(),
  postedAt: z.string(),
});

export const refundResponseSchema = z.object({
  refund: refundRecordSchema,
  paymentRefundedMinor: z.number().int().min(0),
  remainingCreditMinor: z.number().int().min(0),
  subscriptionWarning: z.boolean(),
});

export const listRefundsQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  customerId: resourceIdSchema.optional(),
  paymentId: resourceIdSchema.optional(),
  ...cursorPaginationQueryShape,
});

export const listRefundsResponseSchema = z.object({
  data: z.array(refundRecordSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});

export const reconciliationQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  customerId: resourceIdSchema.optional(),
});

export const reconciliationIssueSchema = z.object({
  severity: z.literal('error'),
  category: z.enum(RECONCILIATION_ISSUE_CATEGORIES),
  resourceId: z.string(),
  message: z.string(),
  details: z.record(z.string(), z.unknown()),
});

export const billingReconciliationReportSchema = z.object({
  checkedAt: z.string(),
  branchId: z.string().nullable(),
  customerId: z.string().nullable(),
  healthy: z.boolean(),
  summary: z.object({
    accountsChecked: z.number().int().min(0),
    invoicesChecked: z.number().int().min(0),
    paymentsChecked: z.number().int().min(0),
    ledgerEntriesChecked: z.number().int().min(0),
    issueCount: z.number().int().min(0),
  }),
  issues: z.array(reconciliationIssueSchema),
});

export const historicalReceiptLegacyPlanSnapshotSchema = z.object({
  planId: z.string().nullable(),
  planName: z.string().nullable(),
  durationMonths: z.number().int().nullable(),
});

export const historicalReceiptRecordSchema = z.object({
  receiptId: z.string(),
  tenantId: z.string(),
  branchId: z.string(),
  branchName: z.string().nullable().optional(),
  currency: z.string(),
  sourceSystem: z.string(),
  legacyPaymentId: z.string(),
  legacyTransactionId: z.string().nullable(),
  customerId: z.string().nullable(),
  customerName: z.string().nullable().optional(),
  customerPhone: z.string().nullable().optional(),
  legacyCustomerId: z.string(),
  resolutionStatus: z.enum(HISTORICAL_RECEIPT_RESOLUTION_STATUSES),
  planId: z.string().nullable(),
  legacyPlanId: z.string(),
  legacyMembershipSnapshot:
    historicalReceiptLegacyPlanSnapshotSchema.nullable(),
  amountMinor: z.number().int().min(0),
  amountPaidMinor: z.number().int().min(0),
  method: z.enum(PAYMENT_METHODS),
  legacyStatus: z.string(),
  paidAt: z.string().nullable(),
  effectiveDate: z.string().nullable(),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  notes: z.string().nullable(),
  readOnly: z.literal(true),
  importedAt: z.string(),
});

export const listHistoricalReceiptsQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  customerId: resourceIdSchema.optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  resolutionStatus: z.enum(HISTORICAL_RECEIPT_RESOLUTION_STATUSES).optional(),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
  q: z.string().trim().min(1).max(120).optional(),
  ...cursorPaginationQueryShape,
});

export const listHistoricalReceiptsResponseSchema = z.object({
  data: z.array(historicalReceiptRecordSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});

export const openingBalanceRecordSchema = z.object({
  openingBalanceId: z.string(),
  tenantId: z.string(),
  branchId: z.string(),
  customerId: z.string(),
  accountKey: z.string(),
  currency: z.string(),
  balanceType: z.enum(['receivable', 'customer_credit']),
  amountMinor: z.number().int().min(1),
  remainingDueMinor: z.number().int().min(0),
  settledMinor: z.number().int().min(0),
  remainingCreditMinor: z.number().int().min(0),
  consumedMinor: z.number().int().min(0),
  refundedMinor: z.number().int().min(0),
  asOfDate: z.string(),
  reference: z.string(),
  notes: z.string().nullable(),
  importJobId: z.string().nullable(),
  createdAt: z.string(),
});

export const listOpeningBalancesQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  customerId: resourceIdSchema.optional(),
  balanceType: z.enum(['receivable', 'customer_credit']).optional(),
});

export const listOpeningBalancesResponseSchema = z.object({
  data: z.array(openingBalanceRecordSchema),
  subscriptionWarning: z.boolean(),
});

export const billingReconciliationResponseSchema = z.object({
  reconciliation: billingReconciliationReportSchema,
  subscriptionWarning: z.boolean(),
});

export const invoicesSummaryQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
});

export const invoicesSummaryResponseSchema = z.object({
  summary: z.object({
    openInvoiceCount: z.number().int().min(0),
    paidInvoiceCount: z.number().int().min(0),
    voidInvoiceCount: z.number().int().min(0),
    totalInvoiceCount: z.number().int().min(0),
    openReceivablesByCurrency: z.array(
      z.object({
        currency: z.string(),
        amountMinor: z.number().int().min(0),
      })
    ),
  }),
  subscriptionWarning: z.boolean(),
});
