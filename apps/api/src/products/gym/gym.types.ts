export type GymReceiptSettings = {
  prefix: string;
  footerNote: string | null;
};

export type GymReminderSettings = {
  enabled: boolean;
  offsetsDays: number[];
  automatedDispatchEnabled: boolean;
};

export type GymSettingsRecord = {
  settingId: 'default';
  tenantId: string;
  receipt: GymReceiptSettings;
  reminders: GymReminderSettings;
  updatedByUid: string | null;
  updatedAt: string | null;
};

export type GymCustomerProfileRecord = {
  customerId: string;
  tenantId: string;
  branchId: string;
  memberCode: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  healthNotes: string | null;
  fitnessGoal: string | null;
  updatedByUid: string | null;
  updatedAt: string | null;
};

export const GYM_PLAN_STATUSES = ['active', 'archived'] as const;
export type GymPlanStatus = (typeof GYM_PLAN_STATUSES)[number];

export type GymPlanRecord = {
  planId: string;
  tenantId: string;
  branchId: string | null;
  name: string;
  description: string | null;
  category: string | null;
  durationMonths: number;
  priceMinor: number;
  currency: string;
  features: string[];
  status: GymPlanStatus;
  archivedAt: string | null;
  archivedByUid: string | null;
  createdByUid: string;
  updatedByUid: string;
  createdAt: string;
  updatedAt: string;
};

export type GymMembershipPlanSnapshot = {
  planId: string;
  name: string;
  category: string | null;
  durationMonths: number;
  priceMinor: number;
  currency: string;
  features: string[];
  capturedAt: string;
};

export const STORED_MEMBERSHIP_STATUSES = [
  'scheduled',
  'active',
  'canceled',
] as const;
export type StoredMembershipStatus =
  (typeof STORED_MEMBERSHIP_STATUSES)[number];

export const EFFECTIVE_MEMBERSHIP_STATUSES = [
  'scheduled',
  'active',
  'expired',
  'canceled',
  'archived',
] as const;
export type EffectiveMembershipStatus =
  (typeof EFFECTIVE_MEMBERSHIP_STATUSES)[number];

export const MEMBERSHIP_RENEWAL_MODES = [
  'extend',
  'restart_from_today',
] as const;
export type MembershipRenewalMode = (typeof MEMBERSHIP_RENEWAL_MODES)[number];

export const MEMBERSHIP_EVENT_KINDS = [
  'enrolled',
  'renewed',
  'canceled',
  'correction_impact_reviewed',
] as const;
export type MembershipEventKind = (typeof MEMBERSHIP_EVENT_KINDS)[number];

export const MEMBERSHIP_ACTIVATION_BASES = [
  'full_payment',
  'partial_payment',
  'zero_payment_authorized',
  'complimentary_authorized',
] as const;
export type MembershipActivationBasis =
  (typeof MEMBERSHIP_ACTIVATION_BASES)[number];

export const STANDALONE_ACTIVATION_CLASSIFICATIONS = [
  'complimentary',
  'migrated',
] as const;
export type StandaloneActivationClassification =
  (typeof STANDALONE_ACTIVATION_CLASSIFICATIONS)[number];

export const MEMBERSHIP_CORRECTION_IMPACT_DECISIONS = [
  'keep_active',
  'cancel_membership',
] as const;
export type MembershipCorrectionImpactDecision =
  (typeof MEMBERSHIP_CORRECTION_IMPACT_DECISIONS)[number];

export type GymMembershipRecord = {
  membershipId: string;
  tenantId: string;
  customerId: string;
  customerFullName?: string | null;
  customerPhone?: string | null;
  branchId: string;
  branchTimeZone: string;
  planId: string;
  planSnapshot: GymMembershipPlanSnapshot;
  status: StoredMembershipStatus;
  effectiveStatus: EffectiveMembershipStatus;
  startDate: string;
  endDate: string;
  daysRemaining: number;
  renewalCount: number;
  canceledAt: string | null;
  canceledByUid: string | null;
  cancelReason: string | null;
  createdByUid: string;
  updatedByUid: string;
  createdAt: string;
  updatedAt: string;
};

export type GymMembershipCheckoutLineItem = {
  description: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  source: 'membership_plan' | 'catalog_auto' | 'catalog_manual';
  catalogItemId: string | null;
  itemType: 'product' | 'service' | 'fee' | null;
  mandatory: boolean;
};

export type GymMembershipAutomaticCatalogItem = {
  itemId: string;
  name: string;
  itemType: 'product' | 'service' | 'fee';
  priceMinor: number;
  taxRateBps: number | null;
  taxName: string | null;
  application: 'manual' | 'first_enrollment' | 'every_enrollment' | 'renewal';
  mandatory: boolean;
  included: boolean;
};

export type GymMembershipCheckoutPreview = {
  mode: 'enroll' | 'renew';
  branchId: string;
  branchTimeZone: string;
  currency: string;
  isFirstEnrollment: boolean;
  plan: {
    planId: string;
    name: string;
    durationMonths: number;
    priceMinor: number;
  };
  period: {
    startDate: string;
    endDate: string;
    forfeitedDays: number;
  };
  lineItems: GymMembershipCheckoutLineItem[];
  automaticCatalogItems: GymMembershipAutomaticCatalogItem[];
  pricing: {
    subtotalMinor: number;
    discountMinor: number;
    taxableMinor: number;
    taxTotalMinor: number;
    taxMode: 'exclusive' | 'inclusive';
    taxSummary: Array<{
      code: string;
      name: string;
      rateBps: number;
      taxableMinor: number;
      taxMinor: number;
    }>;
    totalMinor: number;
    payableMinor: number;
    initialPaymentMinor: number;
    remainingBalanceMinor: number;
    overpaymentCreditMinor: number;
  };
  customerCreditBalanceMinor: number;
  eligibility: {
    allowed: boolean;
    warnings: string[];
  };
};

export type GymMembershipsSummary = {
  activeCount: number;
  expiringIn7DaysCount: number;
  expiringIn30DaysCount: number;
  scheduledCount: number;
  expiredCount: number;
  archivedCount: number;
  canceledCount: number;
  totalCount: number;
};

export type GymMembershipHistoryEvent = {
  eventId: string;
  membershipId: string;
  tenantId: string;
  customerId: string;
  branchId: string;
  sequence: number;
  kind: MembershipEventKind;
  planSnapshot: GymMembershipPlanSnapshot | null;
  periodStart: string | null;
  periodEnd: string | null;
  previousEndDate: string | null;
  reason: string | null;
  actorUid: string;
  createdAt: string;
};
