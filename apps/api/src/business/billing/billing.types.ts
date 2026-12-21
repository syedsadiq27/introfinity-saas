export const LEDGER_ACCOUNTS = [
  'RECEIVABLE',
  'DEFERRED_REVENUE',
  'EARNED_REVENUE',
  'TAX_LIABILITY',
  'CASH_CLEARING',
  'CUSTOMER_CREDIT',
  'CONTRA_REVENUE',
  'OPENING_BALANCE_EQUITY',
] as const;
export type LedgerAccount = (typeof LEDGER_ACCOUNTS)[number];

export const LEDGER_DIRECTIONS = ['debit', 'credit'] as const;
export type LedgerDirection = (typeof LEDGER_DIRECTIONS)[number];

export const LEDGER_SOURCE_TYPES = [
  'invoice_issued',
  'invoice_voided',
  'payment_posted',
  'credit_applied',
  'payment_reversed',
  'credit_note_issued',
  'refund_issued',
  'opening_balance_recorded',
] as const;
export type LedgerSourceType = (typeof LEDGER_SOURCE_TYPES)[number];

export const TAX_MODES = ['exclusive', 'inclusive'] as const;
export type TaxMode = (typeof TAX_MODES)[number];

export const INVOICE_STATUSES = [
  'issued',
  'partially_paid',
  'paid',
  'void',
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const PAYMENT_METHODS = [
  'cash',
  'upi',
  'card',
  'bank_transfer',
  'other',
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = ['posted', 'reversed'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const ALLOCATION_KINDS = [
  'payment',
  'credit_application',
  'reversal',
] as const;
export type AllocationKind = (typeof ALLOCATION_KINDS)[number];

export type PaymentProjectionRecord = {
  paymentId: string;
  status: PaymentStatus;
  allocatedMinor: number;
  refundedMinor: number;
  unallocatedCreditMinor: number;
  version: number;
  reversedAt: string | null;
  reversedByUid: string | null;
  reverseReason: string | null;
  updatedAt: string;
};

export type PaymentRecord = {
  paymentId: string;
  tenantId: string;
  branchId: string;
  branchName?: string | null;
  branchTimeZone: string;
  customerId: string;
  customerName?: string | null;
  customerPhone?: string | null;
  accountKey: string;
  currency: string;
  amountMinor: number;
  method: PaymentMethod;
  effectiveDate: string;
  providerScope: string | null;
  externalTransactionId: string | null;
  gatewayConfirmed: boolean;
  notes: string | null;
  backdated: boolean;
  backdateReason: string | null;
  recordedByUid: string;
  postedAt: string;
  status: PaymentStatus;
  allocatedMinor: number;
  refundedMinor: number;
  unallocatedCreditMinor: number;
  version: number;
  reversedAt: string | null;
  reversedByUid: string | null;
  reverseReason: string | null;
};

export type PaymentAllocationRecord = {
  allocationId: string;
  tenantId: string;
  branchId: string;
  customerId: string;
  accountKey: string;
  currency: string;
  kind: AllocationKind;
  invoiceId: string;
  paymentId: string | null;
  amountMinor: number;
  effectiveDate: string;
  postedAt: string;
  actorUid: string;
};

export type CreditNoteRecord = {
  creditNoteId: string;
  creditNoteNumber: string;
  tenantId: string;
  branchId: string;
  branchName?: string | null;
  branchTimeZone: string;
  customerId: string;
  customerName?: string | null;
  customerPhone?: string | null;
  accountKey: string;
  currency: string;
  originalInvoiceId: string;
  originalInvoiceNumber: string;
  effectiveDate: string;
  netMinor: number;
  taxMinor: number;
  taxComponents: TaxComponentSnapshot[];
  totalMinor: number;
  unpaidReductionMinor: number;
  creditCreatedMinor: number;
  reason: string;
  issuedByUid: string;
  issuedAt: string;
};

export type RefundRecord = {
  refundId: string;
  tenantId: string;
  branchId: string;
  branchName?: string | null;
  branchTimeZone: string;
  customerId: string;
  customerName?: string | null;
  customerPhone?: string | null;
  accountKey: string;
  currency: string;
  paymentId: string;
  originalExternalTransactionId: string | null;
  creditNoteId: string | null;
  amountMinor: number;
  method: PaymentMethod;
  providerScope: string | null;
  externalRefundRef: string | null;
  effectiveDate: string;
  backdated: boolean;
  backdateReason: string | null;
  reason: string;
  issuedByUid: string;
  postedAt: string;
};

export type TaxComponentInput = {
  code: string;
  name: string;
  rateBps: number;
};

export type TaxComponentSnapshot = {
  code: string;
  name: string;
  rateBps: number;
  taxableMinor: number;
  taxMinor: number;
};

export type InvoiceSourceRef = {
  productKey: string;
  resourceType: string;
  resourceId: string;
  membershipId?: string | null;
  eventId?: string | null;
  planId?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
};

export type InvoiceLineItemInput = {
  description: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor?: number;
  discountReason?: string | null;
  taxMode?: TaxMode;
  taxComponents?: TaxComponentInput[];
  sourceRef?: InvoiceSourceRef | null;
};

export type InvoiceLineItemSnapshot = {
  lineId: string;
  description: string;
  quantity: number;
  unitPriceMinor: number;
  grossMinor: number;
  discountMinor: number;
  discountReason: string | null;
  taxMode: TaxMode;
  taxableMinor: number;
  taxMinor: number;
  totalMinor: number;
  taxComponents: TaxComponentSnapshot[];
  sourceRef: InvoiceSourceRef | null;
};

export type InvoiceIssuerSnapshot = {
  tenantName: string;
  branchName: string;
  branchCode: string;
  branchLocation: string | null;
};

export type InvoiceCustomerSnapshot = {
  customerId: string;
  fullName: string;
};

export type InvoiceProjectionRecord = {
  invoiceId: string;
  status: InvoiceStatus;
  allocatedMinor: number;
  creditedMinor: number;
  balanceDueMinor: number;
  version: number;
  voidedAt: string | null;
  voidedByUid: string | null;
  voidReason: string | null;
  updatedAt: string;
};

export type InvoiceRecord = {
  invoiceId: string;
  invoiceNumber: string;
  tenantId: string;
  branchId: string;
  branchName?: string | null;
  branchTimeZone: string;
  customerId: string;
  customerName?: string | null;
  customerPhone?: string | null;
  accountKey: string;
  currency: string;
  effectiveDate: string;
  dueDate: string;
  issuerSnapshot: InvoiceIssuerSnapshot;
  customerSnapshot: InvoiceCustomerSnapshot;
  lineItems: InvoiceLineItemSnapshot[];
  subtotalMinor: number;
  discountTotalMinor: number;
  taxableTotalMinor: number;
  taxTotalMinor: number;
  taxSummary: TaxComponentSnapshot[];
  totalMinor: number;
  sourceRef: InvoiceSourceRef | null;
  notes: string | null;
  backdated: boolean;
  backdateReason: string | null;
  issuedByUid: string;
  issuedAt: string;
  status: InvoiceStatus;
  allocatedMinor: number;
  creditedMinor: number;
  balanceDueMinor: number;
  version: number;
  voidedAt: string | null;
  voidedByUid: string | null;
  voidReason: string | null;
};

export type LedgerEntryLine = {
  account: LedgerAccount;
  direction: LedgerDirection;
  amountMinor: number;
  taxComponentCode?: string | null;
  invoiceId?: string | null;
  paymentId?: string | null;
  creditNoteId?: string | null;
  refundId?: string | null;
};

export type LedgerEntryRecord = {
  entryId: string;
  tenantId: string;
  branchId: string;
  customerId: string;
  customerName?: string | null;
  accountKey: string;
  currency: string;
  sequence: number;
  sourceType: LedgerSourceType;
  sourceId: string;
  effectiveDate: string;
  postedAt: string;
  actorUid: string;
  requestId: string;
  description: string;
  lines: LedgerEntryLine[];
};

export type CustomerBillingAccountRecord = {
  accountKey: string;
  tenantId: string;
  customerId: string;
  branchId: string;
  currency: string;
  receivableMinor: number;
  creditBalanceMinor: number;
  deferredRevenueMinor: number;
  earnedRevenueMinor: number;
  taxLiabilityMinor: number;
  cashCollectedMinor: number;
  cashRefundedMinor: number;
  totalInvoicedMinor: number;
  totalCreditedMinor: number;
  ledgerSequence: number;
  version: number;
  updatedAt: string;
};

export type ReconstructedAccountBalance = {
  accountKey: string;
  customerId: string;
  branchId: string;
  currency: string;
  asOfDate: string | null;
  entryCount: number;
  receivableMinor: number;
  creditBalanceMinor: number;
  deferredRevenueMinor: number;
  earnedRevenueMinor: number;
  taxLiabilityMinor: number;
  netCashMinor: number;
  contraRevenueMinor: number;
  balanced: boolean;
};

export const RECONCILIATION_ISSUE_CATEGORIES = [
  'unbalanced_ledger',
  'invoice_projection_mismatch',
  'payment_projection_mismatch',
  'account_projection_mismatch',
] as const;
export type ReconciliationIssueCategory =
  (typeof RECONCILIATION_ISSUE_CATEGORIES)[number];

export type ReconciliationIssue = {
  severity: 'error';
  category: ReconciliationIssueCategory;
  resourceId: string;
  message: string;
  details: Record<string, unknown>;
};

export const HISTORICAL_RECEIPT_RESOLUTION_STATUSES = [
  'linked',
  'unresolved_orphan_customer',
  'unresolved_quarantined_customer',
] as const;
export type HistoricalReceiptResolutionStatus =
  (typeof HISTORICAL_RECEIPT_RESOLUTION_STATUSES)[number];

export type HistoricalReceiptLegacyPlanSnapshot = {
  planId: string | null;
  planName: string | null;
  durationMonths: number | null;
};

export type HistoricalReceiptRecord = {
  receiptId: string;
  tenantId: string;
  branchId: string;
  branchName?: string | null;
  currency: string;
  sourceSystem: string;
  legacyPaymentId: string;
  legacyTransactionId: string | null;
  customerId: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  legacyCustomerId: string;
  resolutionStatus: HistoricalReceiptResolutionStatus;
  planId: string | null;
  legacyPlanId: string;
  legacyMembershipSnapshot: HistoricalReceiptLegacyPlanSnapshot | null;
  amountMinor: number;
  amountPaidMinor: number;
  method: PaymentMethod;
  legacyStatus: string;
  paidAt: string | null;
  effectiveDate: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  notes: string | null;
  readOnly: true;
  importedAt: string;
};

export type BillingReconciliationReport = {
  checkedAt: string;
  branchId: string | null;
  customerId: string | null;
  healthy: boolean;
  summary: {
    accountsChecked: number;
    invoicesChecked: number;
    paymentsChecked: number;
    ledgerEntriesChecked: number;
    issueCount: number;
  };
  issues: ReconciliationIssue[];
};
