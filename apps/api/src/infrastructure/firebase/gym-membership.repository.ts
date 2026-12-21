import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import {
  buildBillingSourceLockId,
  buildCustomerBillingAccountKey,
  buildInvoiceIssuedJournalLines,
  calculateInvoiceTotals,
  evaluateEffectiveDatePolicy,
  formatSequentialInvoiceNumber,
  safeAddMinor,
} from '../../business/billing/billing-policy';
import {
  addCalendarDays,
  computeInvoiceRecognitionEndDate,
} from '../../business/billing/billing-reporting-policy';
import type { InvoiceStatus } from '../../business/billing/billing.types';
import { todayInTimeZone } from '../../business/branches/branch-policy';
import {
  CUSTOMER_SEARCH_INDEX_VERSION,
  selectCustomerSearchTrigram,
} from '../../business/customers/customer-policy';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import {
  computeCanonicalRequestHash,
  computeIdempotencyScopeHash,
} from '../../foundation/tenants/tenant-policy';
import {
  computeEnrollmentPeriod,
  computeForfeitedDaysOnRestart,
  computeRenewalPeriod,
  evaluatePlanEligibilityForBranch,
  hasOverlappingCurrentMembership,
  resolveMembershipEffectiveState,
} from '../../products/gym/gym-membership-policy';
import type {
  EffectiveMembershipStatus,
  GymMembershipHistoryEvent,
  GymMembershipPlanSnapshot,
  GymMembershipRecord,
  GymMembershipsSummary,
  GymPlanStatus,
  MembershipEventKind,
  MembershipRenewalMode,
  StandaloneActivationClassification,
  StoredMembershipStatus,
} from '../../products/gym/gym.types';
import { FirebaseService } from './firebase.service';
import {
  buildBranchScopedQueries,
  countAcrossQueries,
  IDEMPOTENCY_TTL_MS,
  isActiveIdempotencyRecord,
  paginateFilteredFirestoreQuery,
  paginateFirestoreQuery,
  revalidateTenantActorInTransaction,
  toIsoString,
} from './firestore-helpers';

async function prepareStandaloneReceivableInvoice(params: {
  db: FirebaseFirestore.Firestore;
  tx: FirebaseFirestore.Transaction;
  tenantId: string;
  tenantName: string;
  branchId: string;
  branchCode: string;
  branchName: string;
  branchLocation: string | null;
  branchTimeZone: string;
  customerId: string;
  customerFullName: string;
  currency: string;
  membershipId: string;
  cycleNumber: number;
  planName: string;
  periodStart: string;
  periodEnd: string;
  priceMinor: number;
  reason: string;
  actorUid: string;
  requestId: string;
  now: Timestamp;
  actionLabel: 'enrollment' | 'renewal';
}): Promise<{
  invoiceId: string;
  invoiceNumber: string;
  totalMinor: number;
  stageWrites: () => void;
}> {
  const { db, tx } = params;
  const datePolicy = evaluateEffectiveDatePolicy({
    branchTimeZone: params.branchTimeZone,
    now: params.now.toDate(),
  });
  const totals = calculateInvoiceTotals([
    {
      description: `${params.planName} (${params.periodStart} to ${params.periodEnd})`,
      quantity: 1,
      unitPriceMinor: params.priceMinor,
      discountMinor: 0,
      taxMode: 'exclusive',
      taxComponents: [],
    },
  ]);

  const invoiceId = randomUUID();
  const sourceRef = {
    productKey: 'gym',
    resourceType: 'membership_cycle',
    resourceId: `${params.membershipId}_cycle_${params.cycleNumber}`,
  };
  const sourceLockId = buildBillingSourceLockId(sourceRef);
  const sourceLockRef = db.doc(
    `tenants/${params.tenantId}/billingSourceLocks/${sourceLockId}`
  );
  const yearMonth = datePolicy.effectiveDate.slice(0, 7).replace('-', '');
  const sequenceKey = `${params.branchId}__INV__${yearMonth}`;
  const sequenceRef = db.doc(
    `tenants/${params.tenantId}/billingSequences/${sequenceKey}`
  );
  const accountKey = buildCustomerBillingAccountKey(
    params.customerId,
    params.branchId,
    params.currency
  );
  const accountRef = db.doc(
    `tenants/${params.tenantId}/customerBillingAccounts/${accountKey}`
  );

  const [sequenceSnap, accountSnap, sourceLockSnap] = await Promise.all([
    tx.get(sequenceRef),
    tx.get(accountRef),
    tx.get(sourceLockRef),
  ]);

  if (sourceLockSnap.exists) {
    throw new ConflictException({
      code: 'DUPLICATE_BILLING_SOURCE',
      message: 'This membership cycle has already been billed',
    });
  }

  const nextSequence =
    (sequenceSnap.exists && typeof sequenceSnap.get('lastSequence') === 'number'
      ? (sequenceSnap.get('lastSequence') as number)
      : 0) + 1;
  const invoiceNumber = formatSequentialInvoiceNumber({
    prefix: 'INV',
    branchCode: params.branchCode,
    effectiveDate: datePolicy.effectiveDate,
    sequence: nextSequence,
  });
  const invNumRef = db.doc(
    `tenants/${params.tenantId}/billingInvoiceNumberIndex/${invoiceNumber}`
  );
  const invNumSnap = await tx.get(invNumRef);
  if (invNumSnap.exists) {
    throw new ConflictException({
      code: 'INVOICE_NUMBER_COLLISION',
      message: 'Generated invoice number already exists',
    });
  }

  const prevAcc = accountSnap.exists
    ? (accountSnap.data() as Record<string, unknown>)
    : {};
  const nextLedgerSequence =
    (typeof prevAcc.ledgerSequence === 'number' ? prevAcc.ledgerSequence : 0) +
    1;
  const invoiceStatus: InvoiceStatus = 'issued';

  const invoiceDoc = {
    invoiceId,
    tenantId: params.tenantId,
    branchId: params.branchId,
    branchTimeZone: params.branchTimeZone,
    customerId: params.customerId,
    accountKey,
    currency: params.currency,
    invoiceNumber,
    effectiveDate: datePolicy.effectiveDate,
    dueDate: datePolicy.effectiveDate,
    recognitionEndDate: computeInvoiceRecognitionEndDate({
      effectiveDate: datePolicy.effectiveDate,
      sourceRef,
      lineItems: totals.lineItems,
    }),
    hasRecognitionEndDate: true,
    issuerSnapshot: {
      tenantName: params.tenantName,
      branchName: params.branchName,
      branchCode: params.branchCode,
      branchLocation: params.branchLocation,
    },
    customerSnapshot: {
      customerId: params.customerId,
      fullName: params.customerFullName,
    },
    lineItems: totals.lineItems,
    subtotalMinor: totals.subtotalMinor,
    discountTotalMinor: totals.discountTotalMinor,
    taxableTotalMinor: totals.taxableTotalMinor,
    taxTotalMinor: totals.taxTotalMinor,
    taxSummary: totals.taxSummary,
    totalMinor: totals.totalMinor,
    sourceRef,
    notes: params.reason,
    backdated: false,
    backdateReason: null,
    issuedByUid: params.actorUid,
    issuedAt: params.now,
  };

  const invoiceProjectionDoc = {
    invoiceId,
    tenantId: params.tenantId,
    branchId: params.branchId,
    customerId: params.customerId,
    accountKey,
    currency: params.currency,
    effectiveDate: datePolicy.effectiveDate,
    issuedAt: params.now,
    status: invoiceStatus,
    allocatedMinor: 0,
    creditedMinor: 0,
    balanceDueMinor: totals.totalMinor,
    version: 1,
    voidedAt: null,
    voidedByUid: null,
    voidReason: null,
    updatedAt: params.now,
  };

  const entryId = randomUUID();

  return {
    invoiceId,
    invoiceNumber,
    totalMinor: totals.totalMinor,
    stageWrites: () => {
      tx.set(sequenceRef, {
        sequenceKey,
        tenantId: params.tenantId,
        branchId: params.branchId,
        yearMonth,
        lastSequence: nextSequence,
        updatedAt: params.now,
      });
      tx.create(invNumRef, {
        invoiceNumber,
        invoiceId,
        branchId: params.branchId,
        createdAt: params.now,
      });
      tx.create(sourceLockRef, {
        lockId: sourceLockId,
        invoiceId,
        sourceRef,
        createdAt: params.now,
      });
      tx.create(
        db.doc(`tenants/${params.tenantId}/invoices/${invoiceId}`),
        invoiceDoc
      );
      tx.create(
        db.doc(`tenants/${params.tenantId}/invoiceProjections/${invoiceId}`),
        invoiceProjectionDoc
      );
      tx.create(db.doc(`tenants/${params.tenantId}/ledgerEntries/${entryId}`), {
        entryId,
        tenantId: params.tenantId,
        branchId: params.branchId,
        customerId: params.customerId,
        accountKey,
        currency: params.currency,
        sequence: nextLedgerSequence,
        sourceType: 'invoice_issued',
        sourceId: invoiceId,
        effectiveDate: datePolicy.effectiveDate,
        postedAt: params.now,
        actorUid: params.actorUid,
        requestId: params.requestId,
        description: `Issued invoice ${invoiceNumber} for unpaid gym ${params.actionLabel}`,
        lines: buildInvoiceIssuedJournalLines({
          invoiceId,
          taxableTotalMinor: totals.taxableTotalMinor,
          taxSummary: totals.taxSummary,
          totalMinor: totals.totalMinor,
        }),
      });
      tx.set(accountRef, {
        accountKey,
        tenantId: params.tenantId,
        customerId: params.customerId,
        branchId: params.branchId,
        currency: params.currency,
        receivableMinor: safeAddMinor(
          Number(prevAcc.receivableMinor ?? 0),
          totals.totalMinor
        ),
        creditBalanceMinor: Number(prevAcc.creditBalanceMinor ?? 0),
        deferredRevenueMinor: safeAddMinor(
          Number(prevAcc.deferredRevenueMinor ?? 0),
          totals.taxableTotalMinor
        ),
        earnedRevenueMinor: Number(prevAcc.earnedRevenueMinor ?? 0),
        taxLiabilityMinor: safeAddMinor(
          Number(prevAcc.taxLiabilityMinor ?? 0),
          totals.taxTotalMinor
        ),
        cashCollectedMinor: Number(prevAcc.cashCollectedMinor ?? 0),
        cashRefundedMinor: Number(prevAcc.cashRefundedMinor ?? 0),
        totalInvoicedMinor: safeAddMinor(
          Number(prevAcc.totalInvoicedMinor ?? 0),
          totals.totalMinor
        ),
        totalCreditedMinor: Number(prevAcc.totalCreditedMinor ?? 0),
        ledgerSequence: nextLedgerSequence,
        version: Number(prevAcc.version ?? 0) + 1,
        updatedAt: params.now,
      });
    },
  };
}

function mapPlanSnapshot(raw: unknown): GymMembershipPlanSnapshot {
  const data =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    planId: typeof data.planId === 'string' ? data.planId : '',
    name: typeof data.name === 'string' ? data.name : '',
    category:
      typeof data.category === 'string' && data.category.trim()
        ? data.category
        : null,
    durationMonths:
      typeof data.durationMonths === 'number' &&
      Number.isInteger(data.durationMonths) &&
      data.durationMonths >= 1
        ? data.durationMonths
        : 1,
    priceMinor:
      typeof data.priceMinor === 'number' &&
      Number.isInteger(data.priceMinor) &&
      data.priceMinor >= 0
        ? data.priceMinor
        : 0,
    currency: typeof data.currency === 'string' ? data.currency : 'USD',
    features: Array.isArray(data.features)
      ? data.features.filter((item): item is string => typeof item === 'string')
      : [],
    capturedAt: toIsoString(data.capturedAt),
  };
}

function parseStoredStatus(raw: unknown): StoredMembershipStatus {
  if (raw === 'scheduled' || raw === 'canceled') {
    return raw;
  }
  return 'active';
}

function mapGymMembership(
  tenantId: string,
  membershipId: string,
  data: Record<string, unknown>,
  now: Date = new Date()
): GymMembershipRecord {
  const status = parseStoredStatus(data.status);
  const startDate = typeof data.startDate === 'string' ? data.startDate : '';
  const endDate = typeof data.endDate === 'string' ? data.endDate : '';
  const branchTimeZone =
    typeof data.branchTimeZone === 'string' && data.branchTimeZone.trim()
      ? data.branchTimeZone
      : 'UTC';
  const effective = resolveMembershipEffectiveState({
    status,
    startDate,
    endDate,
    branchTimeZone,
    customerArchived: Boolean(data.customerArchived),
    now,
  });

  return {
    membershipId,
    tenantId,
    customerId: typeof data.customerId === 'string' ? data.customerId : '',
    branchId: typeof data.branchId === 'string' ? data.branchId : '',
    branchTimeZone,
    planId: typeof data.planId === 'string' ? data.planId : '',
    planSnapshot: mapPlanSnapshot(data.planSnapshot),
    status,
    effectiveStatus: effective.effectiveStatus,
    startDate,
    endDate,
    daysRemaining: effective.daysRemaining,
    renewalCount:
      typeof data.renewalCount === 'number' &&
      Number.isInteger(data.renewalCount) &&
      data.renewalCount >= 0
        ? data.renewalCount
        : 0,
    canceledAt: data.canceledAt ? toIsoString(data.canceledAt) : null,
    canceledByUid:
      typeof data.canceledByUid === 'string' && data.canceledByUid.trim()
        ? data.canceledByUid
        : null,
    cancelReason:
      typeof data.cancelReason === 'string' && data.cancelReason.trim()
        ? data.cancelReason
        : null,
    createdByUid:
      typeof data.createdByUid === 'string' ? data.createdByUid : 'unknown',
    updatedByUid:
      typeof data.updatedByUid === 'string' ? data.updatedByUid : 'unknown',
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapHistoryEvent(
  tenantId: string,
  membershipId: string,
  eventId: string,
  data: Record<string, unknown>
): GymMembershipHistoryEvent {
  const kind: MembershipEventKind =
    data.kind === 'renewed' ||
    data.kind === 'canceled' ||
    data.kind === 'correction_impact_reviewed'
      ? data.kind
      : 'enrolled';
  return {
    eventId,
    membershipId,
    tenantId,
    customerId: typeof data.customerId === 'string' ? data.customerId : '',
    branchId: typeof data.branchId === 'string' ? data.branchId : '',
    sequence:
      typeof data.sequence === 'number' && Number.isInteger(data.sequence)
        ? data.sequence
        : 1,
    kind,
    planSnapshot: data.planSnapshot ? mapPlanSnapshot(data.planSnapshot) : null,
    periodStart:
      typeof data.periodStart === 'string' && data.periodStart.trim()
        ? data.periodStart
        : null,
    periodEnd:
      typeof data.periodEnd === 'string' && data.periodEnd.trim()
        ? data.periodEnd
        : null,
    previousEndDate:
      typeof data.previousEndDate === 'string' && data.previousEndDate.trim()
        ? data.previousEndDate
        : null,
    reason:
      typeof data.reason === 'string' && data.reason.trim()
        ? data.reason
        : null,
    actorUid: typeof data.actorUid === 'string' ? data.actorUid : 'unknown',
    createdAt: toIsoString(data.createdAt),
  };
}

function buildPlanSnapshotFromDoc(
  planId: string,
  planData: Record<string, unknown>,
  now: Timestamp
): GymMembershipPlanSnapshot {
  return {
    planId,
    name: typeof planData.name === 'string' ? planData.name : '',
    category:
      typeof planData.category === 'string' && planData.category.trim()
        ? planData.category
        : null,
    durationMonths:
      typeof planData.durationMonths === 'number' &&
      Number.isInteger(planData.durationMonths) &&
      planData.durationMonths >= 1
        ? planData.durationMonths
        : 1,
    priceMinor:
      typeof planData.priceMinor === 'number' &&
      Number.isInteger(planData.priceMinor) &&
      planData.priceMinor >= 0
        ? planData.priceMinor
        : 0,
    currency: typeof planData.currency === 'string' ? planData.currency : 'USD',
    features: Array.isArray(planData.features)
      ? planData.features.filter(
          (item): item is string => typeof item === 'string'
        )
      : [],
    capturedAt: now.toDate().toISOString(),
  };
}

@Injectable()
export class GymMembershipRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  async listMemberships(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    customerId?: string;
    customerIds?: string[];
    planId?: string;
    q?: string;
    status?: StoredMembershipStatus;
    effectiveStatus?: EffectiveMembershipStatus;
    expiringWithinDays?: number;
    expiryWindow?: 'today' | 'tomorrow' | '7d' | '30d' | 'this_month';
    limit: number;
    cursor?: string;
  }): Promise<{ items: GymMembershipRecord[]; nextCursor: string | null }> {
    if (
      params.branchId &&
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [params.branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Requested branchId is outside caller scope',
      });
    }

    const db = this.firebase.firestore;
    let customerIdSet =
      params.customerIds && params.customerIds.length > 0
        ? new Set(params.customerIds.slice(0, 50))
        : null;

    const searchLower = params.q?.trim().toLowerCase() ?? '';
    if (searchLower.length > 0 && !params.customerId) {
      const searchDigits = searchLower.replace(/\D/g, '');
      const custPath = `tenants/${params.tenantId}/customers`;
      const custCol = db.collection(custPath);
      const effectiveBranch =
        params.branchId ??
        (params.actorScope.type === 'branches' &&
        params.actorScope.branchIds.length === 1
          ? params.actorScope.branchIds[0]
          : undefined);
      const trigram = selectCustomerSearchTrigram(searchLower);
      let custQuery: FirebaseFirestore.Query = custCol;
      if (effectiveBranch) {
        custQuery = custQuery.where('branchId', '==', effectiveBranch);
      }
      if (trigram) {
        const [totalSnap, indexedSnap] = await Promise.all([
          custQuery.count().get(),
          custQuery
            .where('searchIndexVersion', '==', CUSTOMER_SEARCH_INDEX_VERSION)
            .count()
            .get(),
        ]);
        const total = Number(totalSnap.data().count ?? 0);
        const indexed = Number(indexedSnap.data().count ?? 0);
        if (total > 0 && indexed === total) {
          custQuery = custQuery.where(
            'searchTrigrams',
            'array-contains',
            trigram
          );
        }
      }
      const custSnap = await custQuery.limit(200).get();
      const matchedIds: string[] = [];
      for (const doc of custSnap.docs) {
        const data = doc.data() as Record<string, unknown>;
        const bId = String(data.branchId ?? '');
        if (
          !scopeCovers(params.actorScope, {
            type: 'branches',
            branchIds: [bId],
          })
        ) {
          continue;
        }
        const name = String(data.fullName ?? '').toLowerCase();
        const phone = String(data.phone ?? '').toLowerCase();
        const email = String(data.email ?? '').toLowerCase();
        const phoneDigits = phone.replace(/\D/g, '');
        if (
          name.includes(searchLower) ||
          phone.includes(searchLower) ||
          email.includes(searchLower) ||
          (searchDigits.length >= 3 && phoneDigits.includes(searchDigits))
        ) {
          matchedIds.push(doc.id);
          if (matchedIds.length >= 50) {
            break;
          }
        }
      }
      if (matchedIds.length === 0) {
        return { items: [], nextCursor: null };
      }
      customerIdSet = customerIdSet
        ? new Set(matchedIds.filter((id) => customerIdSet!.has(id)))
        : new Set(matchedIds);
      if (customerIdSet.size === 0) {
        return { items: [], nextCursor: null };
      }
    }

    const collectionPath = `tenants/${params.tenantId}/gymMemberships`;
    let query: FirebaseFirestore.Query = db.collection(collectionPath);

    if (params.branchId) {
      query = query.where('branchId', '==', params.branchId);
    }
    if (params.customerId) {
      query = query.where('customerId', '==', params.customerId);
    }
    if (params.planId) {
      query = query.where('planId', '==', params.planId);
    }
    if (params.status) {
      query = query.where('status', '==', params.status);
    }
    query = query.orderBy('createdAt', 'desc');

    const now = new Date();
    const paged = await paginateFilteredFirestoreQuery({
      firestore: db,
      baseQuery: query,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => mapGymMembership(params.tenantId, id, data, now),
      isAuthorized: (membership) =>
        scopeCovers(params.actorScope, {
          type: 'branches',
          branchIds: [membership.branchId],
        }),
      matchesFilter: (membership) => {
        if (params.branchId && membership.branchId !== params.branchId) {
          return false;
        }
        if (params.customerId && membership.customerId !== params.customerId) {
          return false;
        }
        if (customerIdSet && !customerIdSet.has(membership.customerId)) {
          return false;
        }
        if (params.planId && membership.planId !== params.planId) {
          return false;
        }
        if (params.status && membership.status !== params.status) {
          return false;
        }
        if (
          params.effectiveStatus &&
          membership.effectiveStatus !== params.effectiveStatus
        ) {
          return false;
        }
        if (
          params.expiringWithinDays !== undefined &&
          (membership.effectiveStatus !== 'active' ||
            membership.daysRemaining < 0 ||
            membership.daysRemaining > params.expiringWithinDays)
        ) {
          return false;
        }
        if (params.expiryWindow) {
          if (membership.effectiveStatus !== 'active') {
            return false;
          }
          if (
            params.expiryWindow === 'today' &&
            membership.daysRemaining !== 0
          ) {
            return false;
          }
          if (
            params.expiryWindow === 'tomorrow' &&
            membership.daysRemaining !== 1
          ) {
            return false;
          }
          if (
            params.expiryWindow === '7d' &&
            (membership.daysRemaining < 0 || membership.daysRemaining > 7)
          ) {
            return false;
          }
          if (
            params.expiryWindow === '30d' &&
            (membership.daysRemaining < 0 || membership.daysRemaining > 30)
          ) {
            return false;
          }
          if (params.expiryWindow === 'this_month') {
            const todayIso = todayInTimeZone(membership.branchTimeZone, now);
            if (
              membership.daysRemaining < 0 ||
              membership.endDate.slice(0, 7) !== todayIso.slice(0, 7)
            ) {
              return false;
            }
          }
        }
        return true;
      },
      getItemId: (membership) => membership.membershipId,
      exactBatchSize:
        !customerIdSet &&
        !params.effectiveStatus &&
        !params.expiryWindow &&
        params.expiringWithinDays === undefined &&
        (params.actorScope.type === 'tenant' || Boolean(params.branchId)),
    });

    if (paged.items.length === 0) {
      return paged;
    }

    const uniqueCustomerIds = Array.from(
      new Set(paged.items.map((item) => item.customerId).filter(Boolean))
    );
    const customerRefs = uniqueCustomerIds.map((customerId) =>
      db.doc(`tenants/${params.tenantId}/customers/${customerId}`)
    );
    const customerSnaps =
      customerRefs.length > 0 ? await db.getAll(...customerRefs) : [];
    const customerById = new Map<
      string,
      { fullName: string | null; phone: string | null }
    >();
    for (const snap of customerSnaps) {
      if (snap.exists) {
        customerById.set(snap.id, {
          fullName:
            typeof snap.get('fullName') === 'string'
              ? String(snap.get('fullName'))
              : null,
          phone:
            typeof snap.get('phone') === 'string'
              ? String(snap.get('phone'))
              : null,
        });
      }
    }

    return {
      items: paged.items.map((item) => {
        const cust = customerById.get(item.customerId);
        return {
          ...item,
          customerFullName: cust?.fullName ?? null,
          customerPhone: cust?.phone ?? null,
        };
      }),
      nextCursor: paged.nextCursor,
    };
  }

  async getMembershipsSummary(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
  }): Promise<GymMembershipsSummary> {
    if (
      params.branchId &&
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [params.branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Requested branchId is outside caller scope',
      });
    }

    const db = this.firebase.firestore;
    const summary: GymMembershipsSummary = {
      activeCount: 0,
      expiringIn7DaysCount: 0,
      expiringIn30DaysCount: 0,
      scheduledCount: 0,
      expiredCount: 0,
      archivedCount: 0,
      canceledCount: 0,
      totalCount: 0,
    };

    const now = new Date();
    const branchesSnap = await db
      .collection(`tenants/${params.tenantId}/branches`)
      .get();

    const groupsByToday = new Map<string, string[]>();
    let totalBranchesCount = 0;
    let authorizedBranchesCount = 0;
    for (const doc of branchesSnap.docs) {
      totalBranchesCount += 1;
      if (params.branchId && doc.id !== params.branchId) {
        continue;
      }
      if (
        !scopeCovers(params.actorScope, {
          type: 'branches',
          branchIds: [doc.id],
        })
      ) {
        continue;
      }
      authorizedBranchesCount += 1;
      const rawTz = doc.get('timezone');
      const tz =
        typeof rawTz === 'string' && rawTz.trim() ? rawTz.trim() : 'UTC';
      const today = todayInTimeZone(tz, now);
      const list = groupsByToday.get(today) ?? [];
      list.push(doc.id);
      groupsByToday.set(today, list);
    }

    if (authorizedBranchesCount === 0) {
      return summary;
    }

    const collectionRef = db.collection(
      `tenants/${params.tenantId}/gymMemberships`
    );

    const accumulateFromScan = async (
      queries: FirebaseFirestore.Query[]
    ): Promise<void> => {
      const snaps = await Promise.all(queries.map((q) => q.get()));
      for (const snap of snaps) {
        for (const doc of snap.docs) {
          const record = mapGymMembership(
            params.tenantId,
            doc.id,
            doc.data() as Record<string, unknown>,
            now
          );
          if (
            !scopeCovers(params.actorScope, {
              type: 'branches',
              branchIds: [record.branchId],
            })
          ) {
            continue;
          }
          summary.totalCount += 1;
          if (record.effectiveStatus === 'active') {
            summary.activeCount += 1;
            if (record.daysRemaining <= 7) {
              summary.expiringIn7DaysCount += 1;
            }
            if (record.daysRemaining <= 30) {
              summary.expiringIn30DaysCount += 1;
            }
          } else if (record.effectiveStatus === 'scheduled') {
            summary.scheduledCount += 1;
          } else if (record.effectiveStatus === 'expired') {
            summary.expiredCount += 1;
          } else if (record.effectiveStatus === 'archived') {
            summary.archivedCount += 1;
          } else if (record.effectiveStatus === 'canceled') {
            summary.canceledCount += 1;
          }
        }
      }
    };

    const singleTenantWideGroup =
      groupsByToday.size === 1 &&
      params.actorScope.type === 'tenant' &&
      !params.branchId &&
      authorizedBranchesCount === totalBranchesCount;

    for (const [today, branchIds] of groupsByToday.entries()) {
      const todayPlus7 = addCalendarDays(today, 7);
      const todayPlus30 = addCalendarDays(today, 30);

      const baseQueries = singleTenantWideGroup
        ? [collectionRef]
        : buildBranchScopedQueries({
            baseQuery: collectionRef,
            actorScope: { type: 'branches', branchIds },
            useEqualityPerBranch: true,
          });
      if (baseQueries.length === 0) {
        continue;
      }

      const nonCanceledQueries = baseQueries.map((q) =>
        q.where('status', 'in', ['active', 'scheduled'])
      );

      const [
        total,
        canceled,
        knownNonCanceled,
        archived,
        rawScheduled,
        rawExpired,
        rawExp7,
        rawExp30,
      ] = await Promise.all([
        countAcrossQueries(baseQueries),
        countAcrossQueries(
          baseQueries.map((q) => q.where('status', '==', 'canceled'))
        ),
        countAcrossQueries(nonCanceledQueries),
        countAcrossQueries(
          nonCanceledQueries.map((q) => q.where('customerArchived', '==', true))
        ),
        countAcrossQueries(
          nonCanceledQueries.map((q) => q.where('startDate', '>', today))
        ),
        countAcrossQueries(
          nonCanceledQueries.map((q) => q.where('endDate', '<', today))
        ),
        countAcrossQueries(
          nonCanceledQueries.map((q) =>
            q.where('endDate', '>=', today).where('endDate', '<=', todayPlus7)
          )
        ),
        countAcrossQueries(
          nonCanceledQueries.map((q) =>
            q.where('endDate', '>=', today).where('endDate', '<=', todayPlus30)
          )
        ),
      ]);

      if (knownNonCanceled + canceled !== total) {
        await accumulateFromScan(baseQueries);
        continue;
      }

      let archivedScheduled = 0;
      let archivedExpired = 0;
      let archivedExp7 = 0;
      let archivedExp30 = 0;
      if (archived > 0) {
        const archivedQueries = nonCanceledQueries.map((q) =>
          q.where('customerArchived', '==', true)
        );
        [archivedScheduled, archivedExpired, archivedExp7, archivedExp30] =
          await Promise.all([
            countAcrossQueries(
              archivedQueries.map((q) => q.where('startDate', '>', today))
            ),
            countAcrossQueries(
              archivedQueries.map((q) => q.where('endDate', '<', today))
            ),
            countAcrossQueries(
              archivedQueries.map((q) =>
                q
                  .where('endDate', '>=', today)
                  .where('endDate', '<=', todayPlus7)
              )
            ),
            countAcrossQueries(
              archivedQueries.map((q) =>
                q
                  .where('endDate', '>=', today)
                  .where('endDate', '<=', todayPlus30)
              )
            ),
          ]);
      }

      const scheduled = Math.max(0, rawScheduled - archivedScheduled);
      let scheduledExp7 = 0;
      let scheduledExp30 = 0;
      if (scheduled > 0) {
        const schedSnaps = await Promise.all(
          nonCanceledQueries.map((q) => q.where('startDate', '>', today).get())
        );
        for (const snap of schedSnaps) {
          for (const doc of snap.docs) {
            if (doc.get('customerArchived') === true) {
              continue;
            }
            const endDate = String(doc.get('endDate') ?? '');
            if (endDate >= today && endDate <= todayPlus7) {
              scheduledExp7 += 1;
            }
            if (endDate >= today && endDate <= todayPlus30) {
              scheduledExp30 += 1;
            }
          }
        }
      }

      const expired = Math.max(0, rawExpired - archivedExpired);
      const active = Math.max(
        0,
        total - canceled - archived - scheduled - expired
      );

      summary.totalCount += total;
      summary.canceledCount += canceled;
      summary.archivedCount += archived;
      summary.scheduledCount += scheduled;
      summary.expiredCount += expired;
      summary.activeCount += active;
      summary.expiringIn7DaysCount += Math.max(
        0,
        rawExp7 - archivedExp7 - scheduledExp7
      );
      summary.expiringIn30DaysCount += Math.max(
        0,
        rawExp30 - archivedExp30 - scheduledExp30
      );
    }

    return summary;
  }

  async listMembershipsForSelf(params: {
    tenantId: string;
    customerId: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: GymMembershipRecord[]; nextCursor: string | null }> {
    const db = this.firebase.firestore;
    const collectionPath = `tenants/${params.tenantId}/gymMemberships`;
    const query = db
      .collection(collectionPath)
      .where('customerId', '==', params.customerId)
      .orderBy('createdAt', 'desc');

    const now = new Date();
    return paginateFirestoreQuery({
      firestore: db,
      query,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      validateCursor: (snap) => snap.get('customerId') === params.customerId,
      mapDoc: (id, data) => mapGymMembership(params.tenantId, id, data, now),
    });
  }

  async getMembership(params: {
    tenantId: string;
    membershipId: string;
    actorScope: TenantScope;
  }): Promise<GymMembershipRecord> {
    const snap = await this.firebase.firestore
      .doc(`tenants/${params.tenantId}/gymMemberships/${params.membershipId}`)
      .get();

    if (!snap.exists) {
      if (params.actorScope.type !== 'tenant') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Membership is outside caller scope',
        });
      }
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Membership not found',
      });
    }

    const branchId = String(snap.get('branchId') ?? '');
    if (
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Membership is outside caller scope',
      });
    }

    return mapGymMembership(
      params.tenantId,
      snap.id,
      snap.data() as Record<string, unknown>
    );
  }

  async enrollMembership(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    input: {
      customerId: string;
      planId: string;
      startDate?: string;
      reason?: string;
      classification?: StandaloneActivationClassification;
    };
  }): Promise<{ membership: GymMembershipRecord; replayed: boolean }> {
    const db = this.firebase.firestore;
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey: 'POST /v1/tenants/:tenantId/gym/memberships',
      scopeId: params.tenantId,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({
      customerId: params.input.customerId,
      planId: params.input.planId,
      startDate: params.input.startDate ?? null,
      reason: params.input.reason?.trim() || null,
      classification: params.input.classification ?? null,
    });
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);
    const customerRef = db.doc(
      `tenants/${params.tenantId}/customers/${params.input.customerId}`
    );
    const customerLockRef = db.doc(
      `tenants/${params.tenantId}/gymCustomerMembershipLocks/${params.input.customerId}`
    );
    const planRef = db.doc(
      `tenants/${params.tenantId}/gymPlans/${params.input.planId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'gym:memberships:write'
      );

      const [
        idemSnap,
        customerSnap,
        customerLockSnap,
        planSnap,
        existingMembershipsSnap,
      ] = await Promise.all([
        tx.get(idemRef),
        tx.get(customerRef),
        tx.get(customerLockRef),
        tx.get(planRef),
        tx.get(
          db
            .collection(`tenants/${params.tenantId}/gymMemberships`)
            .where('customerId', '==', params.input.customerId)
        ),
      ]);

      const now = Timestamp.now();
      if (isActiveIdempotencyRecord(idemSnap, now.toMillis())) {
        const idemData = idemSnap.data() as Record<string, unknown>;
        if (idemData.requestHash !== requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message:
              'Idempotency-Key was already used with a different request payload',
          });
        }
        const stored = idemData.responseBody as {
          membership: GymMembershipRecord;
        };
        return { membership: stored.membership, replayed: true };
      }

      if (!customerSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Customer is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Customer not found',
        });
      }

      const branchId = String(customerSnap.get('branchId') ?? '');
      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Customer is outside caller branch scope',
        });
      }
      if (customerSnap.get('status') !== 'active') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Archived customers cannot be enrolled in a membership',
        });
      }

      if (!planSnap.exists) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Membership plan does not exist',
        });
      }

      const branchSnap = await tx.get(
        db.doc(`tenants/${params.tenantId}/branches/${branchId}`)
      );
      if (!branchSnap.exists || branchSnap.get('status') !== 'active') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Customer branch must be active to enroll a membership',
        });
      }

      const branchTimeZone =
        typeof branchSnap.get('timezone') === 'string' &&
        String(branchSnap.get('timezone')).trim()
          ? String(branchSnap.get('timezone'))
          : 'UTC';
      const branchCurrency = String(
        branchSnap.get('currency') ?? 'USD'
      ).toUpperCase();

      const planData = planSnap.data() as Record<string, unknown>;
      const planBranchId =
        typeof planData.branchId === 'string' && planData.branchId.trim()
          ? planData.branchId
          : null;
      const planStatus: GymPlanStatus =
        planData.status === 'archived' ? 'archived' : 'active';
      const planCurrency = String(planData.currency ?? 'USD').toUpperCase();

      const eligibility = evaluatePlanEligibilityForBranch({
        planBranchId,
        planCurrency,
        planStatus,
        targetBranchId: branchId,
        targetBranchCurrency: branchCurrency,
      });
      if (!eligibility.eligible) {
        throw new ConflictException({
          code: 'CONFLICT',
          message: eligibility.message,
        });
      }

      const planSnapshot = buildPlanSnapshotFromDoc(
        params.input.planId,
        planData,
        now
      );

      const actorIsOwner = actor.role.isSystem && actor.role.roleId === 'owner';
      const normalizedReason = params.input.reason?.trim() || null;
      const classification = params.input.classification ?? null;
      const isComplimentary =
        planSnapshot.priceMinor === 0 || classification === 'complimentary';
      const isMigrated = !isComplimentary && classification === 'migrated';
      const requiredFinancialPermission = isComplimentary
        ? 'gym:memberships:grant_complimentary'
        : 'gym:memberships:activate_unpaid';
      const hasFinancialAuthorization =
        actorIsOwner ||
        actor.role.permissions.includes(requiredFinancialPermission);
      if (!hasFinancialAuthorization) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: isComplimentary
            ? 'Standalone complimentary enrollment without billing requires gym:memberships:grant_complimentary permission'
            : 'Standalone unpaid enrollment requires gym:memberships:activate_unpaid permission (or use /gym/memberships/enroll-and-bill with payment)',
        });
      }
      if (!normalizedReason) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: isComplimentary
            ? 'reason is required when activating a complimentary membership without billing'
            : isMigrated
              ? 'reason is required when recording a migrated membership without billing'
              : 'reason is required when activating a paid membership without payment',
        });
      }
      const activationBasis = isComplimentary
        ? 'complimentary_authorized'
        : isMigrated
          ? 'migrated_authorized'
          : 'zero_payment_authorized';

      const period = computeEnrollmentPeriod({
        durationMonths: planSnapshot.durationMonths,
        branchTimeZone,
        startDate: params.input.startDate,
        now: now.toDate(),
      });

      const existingMemberships = existingMembershipsSnap.docs.map((doc) => ({
        status: parseStoredStatus(doc.get('status')),
        startDate: String(doc.get('startDate') ?? ''),
        endDate: String(doc.get('endDate') ?? ''),
      }));
      if (
        hasOverlappingCurrentMembership({
          existingMemberships,
          branchTimeZone,
          proposedStartDate: period.startDate,
          proposedEndDate: period.endDate,
          now: now.toDate(),
        })
      ) {
        throw new ConflictException({
          code: 'CONFLICT',
          message:
            'Customer already has an active, scheduled, or overlapping membership; renew or cancel it first',
        });
      }

      const previousLockVersion =
        customerLockSnap.exists &&
        typeof customerLockSnap.get('version') === 'number'
          ? (customerLockSnap.get('version') as number)
          : 0;

      const membershipId = randomUUID();
      const eventId = randomUUID();
      const auditId = randomUUID();
      const membershipRef = db.doc(
        `tenants/${params.tenantId}/gymMemberships/${membershipId}`
      );
      const eventRef = db.doc(
        `tenants/${params.tenantId}/gymMemberships/${membershipId}/events/${eventId}`
      );

      const branchCode = String(branchSnap.get('code') ?? 'MAIN').toUpperCase();
      const branchName = String(branchSnap.get('name') ?? '');
      const branchLocation =
        typeof branchSnap.get('location') === 'string' &&
        String(branchSnap.get('location')).trim()
          ? String(branchSnap.get('location'))
          : null;
      const receivableInvoice =
        planSnapshot.priceMinor > 0 && !isComplimentary && !isMigrated
          ? await prepareStandaloneReceivableInvoice({
              db,
              tx,
              tenantId: params.tenantId,
              tenantName: actor.tenant.name,
              branchId,
              branchCode,
              branchName,
              branchLocation,
              branchTimeZone,
              customerId: params.input.customerId,
              customerFullName: String(customerSnap.get('fullName') ?? ''),
              currency: branchCurrency,
              membershipId,
              cycleNumber: 0,
              planName: planSnapshot.name,
              periodStart: period.startDate,
              periodEnd: period.endDate,
              priceMinor: planSnapshot.priceMinor,
              reason: normalizedReason,
              actorUid: params.actorUid,
              requestId: params.requestId,
              now,
              actionLabel: 'enrollment',
            })
          : null;

      const membershipDoc = {
        membershipId,
        tenantId: params.tenantId,
        customerId: params.input.customerId,
        branchId,
        branchTimeZone,
        planId: params.input.planId,
        planSnapshot,
        status: period.storedStatus,
        startDate: period.startDate,
        endDate: period.endDate,
        renewalCount: 0,
        eventCount: 1,
        activationBasis,
        canceledAt: null,
        canceledByUid: null,
        cancelReason: null,
        createdByUid: params.actorUid,
        updatedByUid: params.actorUid,
        createdAt: now,
        updatedAt: now,
      };
      const membershipRecord = mapGymMembership(
        params.tenantId,
        membershipId,
        membershipDoc,
        now.toDate()
      );

      if (receivableInvoice) {
        receivableInvoice.stageWrites();
      }
      tx.set(customerLockRef, {
        customerId: params.input.customerId,
        tenantId: params.tenantId,
        version: previousLockVersion + 1,
        lastMembershipId: membershipId,
        updatedAt: now,
      });
      tx.set(membershipRef, membershipDoc);
      const eventPayload = {
        eventId,
        membershipId,
        tenantId: params.tenantId,
        customerId: params.input.customerId,
        branchId,
        sequence: 1,
        kind: 'enrolled' as const,
        planSnapshot,
        periodStart: period.startDate,
        periodEnd: period.endDate,
        effectiveDate: period.startDate,
        previousEndDate: null,
        reason: normalizedReason,
        actorUid: params.actorUid,
        createdAt: now,
      };
      tx.set(eventRef, eventPayload);
      tx.set(
        db.doc(`tenants/${params.tenantId}/gymMembershipHistory/${eventId}`),
        eventPayload
      );
      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 201,
        responseBody: { membership: membershipRecord },
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'gym_membership.enrolled',
        targetType: 'gymMembership',
        targetId: membershipId,
        requestId: params.requestId,
        metadata: {
          actorRole: actor.role.roleId,
          branchId,
          customerId: params.input.customerId,
          planId: params.input.planId,
          classification,
          activationBasis,
          invoiceId: receivableInvoice?.invoiceId ?? null,
          invoiceNumber: receivableInvoice?.invoiceNumber ?? null,
          receivableMinor: receivableInvoice?.totalMinor ?? 0,
          hasReason: true,
          startDate: period.startDate,
          endDate: period.endDate,
          durationMonths: planSnapshot.durationMonths,
          priceMinor: planSnapshot.priceMinor,
          currency: planSnapshot.currency,
        },
        createdAt: now,
      });

      return { membership: membershipRecord, replayed: false };
    });
  }

  async renewMembership(params: {
    tenantId: string;
    membershipId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    input: {
      planId?: string;
      mode?: MembershipRenewalMode;
      reason?: string;
      expectedRenewalCount?: number;
      classification?: StandaloneActivationClassification;
    };
  }): Promise<{ membership: GymMembershipRecord; replayed: boolean }> {
    const mode: MembershipRenewalMode = params.input.mode ?? 'extend';
    const normalizedReason =
      typeof params.input.reason === 'string' && params.input.reason.trim()
        ? params.input.reason.trim()
        : null;
    const db = this.firebase.firestore;
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey:
        'POST /v1/tenants/:tenantId/gym/memberships/:membershipId/renew',
      scopeId: `${params.tenantId}:${params.membershipId}`,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({
      planId: params.input.planId ?? null,
      mode,
      reason: normalizedReason,
      expectedRenewalCount: params.input.expectedRenewalCount ?? null,
      classification: params.input.classification ?? null,
    });
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);
    const membershipRef = db.doc(
      `tenants/${params.tenantId}/gymMemberships/${params.membershipId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'gym:memberships:write'
      );

      const [idemSnap, membershipSnap] = await Promise.all([
        tx.get(idemRef),
        tx.get(membershipRef),
      ]);

      const now = Timestamp.now();
      if (isActiveIdempotencyRecord(idemSnap, now.toMillis())) {
        const idemData = idemSnap.data() as Record<string, unknown>;
        if (idemData.requestHash !== requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message:
              'Idempotency-Key was already used with a different request payload',
          });
        }
        const stored = idemData.responseBody as {
          membership: GymMembershipRecord;
        };
        return { membership: stored.membership, replayed: true };
      }

      if (!membershipSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Membership is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Membership not found',
        });
      }

      const rawMembership = membershipSnap.data() as Record<string, unknown>;
      const branchId = String(rawMembership.branchId ?? '');
      const customerId = String(rawMembership.customerId ?? '');
      const storedStatus = parseStoredStatus(rawMembership.status);

      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Membership is outside caller branch scope',
        });
      }

      if (storedStatus === 'canceled') {
        throw new ConflictException({
          code: 'CONFLICT',
          message:
            'Canceled memberships cannot be renewed; enroll a new membership instead',
        });
      }

      const targetPlanId =
        params.input.planId ?? String(rawMembership.planId ?? '');
      const customerLockRef = db.doc(
        `tenants/${params.tenantId}/gymCustomerMembershipLocks/${customerId}`
      );
      const [customerSnap, customerLockSnap, branchSnap, planSnap] =
        await Promise.all([
          tx.get(db.doc(`tenants/${params.tenantId}/customers/${customerId}`)),
          tx.get(customerLockRef),
          tx.get(db.doc(`tenants/${params.tenantId}/branches/${branchId}`)),
          tx.get(db.doc(`tenants/${params.tenantId}/gymPlans/${targetPlanId}`)),
        ]);

      if (!customerSnap.exists || customerSnap.get('status') !== 'active') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Customer must be active to renew a membership',
        });
      }
      if (!branchSnap.exists || branchSnap.get('status') !== 'active') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Branch must be active to renew a membership',
        });
      }
      if (!planSnap.exists) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Target renewal plan does not exist',
        });
      }

      const branchTimeZone =
        typeof branchSnap.get('timezone') === 'string' &&
        String(branchSnap.get('timezone')).trim()
          ? String(branchSnap.get('timezone'))
          : 'UTC';
      const branchCurrency = String(
        branchSnap.get('currency') ?? 'USD'
      ).toUpperCase();

      const planData = planSnap.data() as Record<string, unknown>;
      const planBranchId =
        typeof planData.branchId === 'string' && planData.branchId.trim()
          ? planData.branchId
          : null;
      const planStatus: GymPlanStatus =
        planData.status === 'archived' ? 'archived' : 'active';
      const planCurrency = String(planData.currency ?? 'USD').toUpperCase();

      const eligibility = evaluatePlanEligibilityForBranch({
        planBranchId,
        planCurrency,
        planStatus,
        targetBranchId: branchId,
        targetBranchCurrency: branchCurrency,
      });
      if (!eligibility.eligible) {
        throw new ConflictException({
          code: 'CONFLICT',
          message: eligibility.message,
        });
      }

      const currentStartDate = String(rawMembership.startDate ?? '');
      const currentEndDate = String(rawMembership.endDate ?? '');
      const currentRenewalCount =
        typeof rawMembership.renewalCount === 'number'
          ? rawMembership.renewalCount
          : 0;
      const currentEventCount =
        typeof rawMembership.eventCount === 'number'
          ? rawMembership.eventCount
          : 1;

      if (
        params.input.expectedRenewalCount !== undefined &&
        currentRenewalCount !== params.input.expectedRenewalCount
      ) {
        throw new ConflictException({
          code: 'CONFLICT',
          message:
            'Membership was modified or renewed concurrently; reload and retry',
        });
      }

      const forfeitedDays =
        mode === 'restart_from_today'
          ? computeForfeitedDaysOnRestart({
              currentEndDate,
              branchTimeZone,
              now: now.toDate(),
            })
          : 0;
      const actorIsOwner = actor.role.isSystem && actor.role.roleId === 'owner';
      const overrideAuthorized =
        forfeitedDays > 0 &&
        (actorIsOwner ||
          actor.role.permissions.includes('gym:memberships:override_restart'));
      if (forfeitedDays > 0) {
        if (!overrideAuthorized) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message:
              'Restarting an unexpired membership from today forfeits remaining days and requires gym:memberships:override_restart permission',
          });
        }
        if (!normalizedReason) {
          throw new BadRequestException({
            code: 'VALIDATION_ERROR',
            message:
              'A reason is required when restart_from_today forfeits remaining membership days',
          });
        }
      }

      const previousLockVersion =
        customerLockSnap.exists &&
        typeof customerLockSnap.get('version') === 'number'
          ? (customerLockSnap.get('version') as number)
          : 0;

      const planSnapshot = buildPlanSnapshotFromDoc(
        targetPlanId,
        planData,
        now
      );

      const classification = params.input.classification ?? null;
      const isComplimentary =
        planSnapshot.priceMinor === 0 || classification === 'complimentary';
      const isMigrated = !isComplimentary && classification === 'migrated';
      const requiredFinancialPermission = isComplimentary
        ? 'gym:memberships:grant_complimentary'
        : 'gym:memberships:activate_unpaid';
      const hasFinancialAuthorization =
        actorIsOwner ||
        actor.role.permissions.includes(requiredFinancialPermission);
      if (!hasFinancialAuthorization) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: isComplimentary
            ? 'Standalone complimentary renewal without billing requires gym:memberships:grant_complimentary permission'
            : 'Standalone unpaid renewal requires gym:memberships:activate_unpaid permission (or use /gym/memberships/:membershipId/renew-and-bill with payment)',
        });
      }
      if (!normalizedReason) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: isComplimentary
            ? 'reason is required when renewing a complimentary membership without billing'
            : isMigrated
              ? 'reason is required when recording a migrated renewal without billing'
              : 'reason is required when renewing a paid membership without payment',
        });
      }
      const activationBasis = isComplimentary
        ? 'complimentary_authorized'
        : isMigrated
          ? 'migrated_authorized'
          : 'zero_payment_authorized';

      const renewal = computeRenewalPeriod({
        currentStartDate,
        currentEndDate,
        durationMonths: planSnapshot.durationMonths,
        branchTimeZone,
        mode,
        now: now.toDate(),
      });

      const nextCycleNumber = currentRenewalCount + 1;
      const branchCode = String(branchSnap.get('code') ?? 'MAIN').toUpperCase();
      const branchName = String(branchSnap.get('name') ?? '');
      const branchLocation =
        typeof branchSnap.get('location') === 'string' &&
        String(branchSnap.get('location')).trim()
          ? String(branchSnap.get('location'))
          : null;
      const receivableInvoice =
        planSnapshot.priceMinor > 0 && !isComplimentary && !isMigrated
          ? await prepareStandaloneReceivableInvoice({
              db,
              tx,
              tenantId: params.tenantId,
              tenantName: actor.tenant.name,
              branchId,
              branchCode,
              branchName,
              branchLocation,
              branchTimeZone,
              customerId,
              customerFullName: String(customerSnap.get('fullName') ?? ''),
              currency: branchCurrency,
              membershipId: params.membershipId,
              cycleNumber: nextCycleNumber,
              planName: planSnapshot.name,
              periodStart: renewal.periodStart,
              periodEnd: renewal.periodEnd,
              priceMinor: planSnapshot.priceMinor,
              reason: normalizedReason,
              actorUid: params.actorUid,
              requestId: params.requestId,
              now,
              actionLabel: 'renewal',
            })
          : null;

      const nextSequence = currentEventCount + 1;
      const eventId = randomUUID();
      const auditId = randomUUID();
      const eventRef = db.doc(
        `tenants/${params.tenantId}/gymMemberships/${params.membershipId}/events/${eventId}`
      );

      const updates = {
        planId: targetPlanId,
        planSnapshot,
        branchTimeZone,
        status: renewal.nextStoredStatus,
        startDate: renewal.nextStartDate,
        endDate: renewal.nextEndDate,
        renewalCount: nextCycleNumber,
        eventCount: nextSequence,
        activationBasis,
        updatedByUid: params.actorUid,
        updatedAt: now,
      };
      const updatedRecord = mapGymMembership(
        params.tenantId,
        params.membershipId,
        {
          ...rawMembership,
          ...updates,
        },
        now.toDate()
      );

      if (receivableInvoice) {
        receivableInvoice.stageWrites();
      }
      tx.set(customerLockRef, {
        customerId,
        tenantId: params.tenantId,
        version: previousLockVersion + 1,
        lastMembershipId: params.membershipId,
        updatedAt: now,
      });
      tx.update(membershipRef, updates);
      const renewEventPayload = {
        eventId,
        membershipId: params.membershipId,
        tenantId: params.tenantId,
        customerId,
        branchId,
        sequence: nextSequence,
        kind: 'renewed' as const,
        planSnapshot,
        periodStart: renewal.periodStart,
        periodEnd: renewal.periodEnd,
        effectiveDate: todayInTimeZone(branchTimeZone, now.toDate()),
        previousEndDate: currentEndDate,
        reason: normalizedReason,
        actorUid: params.actorUid,
        createdAt: now,
      };
      tx.set(eventRef, renewEventPayload);
      tx.set(
        db.doc(`tenants/${params.tenantId}/gymMembershipHistory/${eventId}`),
        renewEventPayload
      );
      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 200,
        responseBody: { membership: updatedRecord },
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'gym_membership.renewed',
        targetType: 'gymMembership',
        targetId: params.membershipId,
        requestId: params.requestId,
        metadata: {
          actorRole: actor.role.roleId,
          branchId,
          customerId,
          planId: targetPlanId,
          classification,
          activationBasis,
          invoiceId: receivableInvoice?.invoiceId ?? null,
          invoiceNumber: receivableInvoice?.invoiceNumber ?? null,
          receivableMinor: receivableInvoice?.totalMinor ?? 0,
          mode,
          previousEndDate: currentEndDate,
          periodStart: renewal.periodStart,
          periodEnd: renewal.periodEnd,
          durationMonths: planSnapshot.durationMonths,
          priceMinor: planSnapshot.priceMinor,
          currency: planSnapshot.currency,
          forfeitedDays,
          overrideAuthorized,
          hasReason: normalizedReason !== null,
        },
        createdAt: now,
      });

      return { membership: updatedRecord, replayed: false };
    });
  }

  async cancelMembership(params: {
    tenantId: string;
    membershipId: string;
    actorUid: string;
    requestId: string;
    reason?: string | null;
  }): Promise<GymMembershipRecord> {
    const db = this.firebase.firestore;
    const membershipRef = db.doc(
      `tenants/${params.tenantId}/gymMemberships/${params.membershipId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'gym:memberships:write'
      );

      const membershipSnap = await tx.get(membershipRef);
      if (!membershipSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Membership is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Membership not found',
        });
      }

      const rawMembership = membershipSnap.data() as Record<string, unknown>;
      const branchId = String(rawMembership.branchId ?? '');
      const customerId = String(rawMembership.customerId ?? '');
      const storedStatus = parseStoredStatus(rawMembership.status);

      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Membership is outside caller branch scope',
        });
      }

      if (storedStatus === 'canceled') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Membership is already canceled',
        });
      }

      const customerLockRef = db.doc(
        `tenants/${params.tenantId}/gymCustomerMembershipLocks/${customerId}`
      );
      const customerLockSnap = await tx.get(customerLockRef);
      const previousLockVersion =
        customerLockSnap.exists &&
        typeof customerLockSnap.get('version') === 'number'
          ? (customerLockSnap.get('version') as number)
          : 0;

      const currentEventCount =
        typeof rawMembership.eventCount === 'number'
          ? rawMembership.eventCount
          : 1;
      const nextSequence = currentEventCount + 1;
      const now = Timestamp.now();
      const eventId = randomUUID();
      const auditId = randomUUID();
      const normalizedReason =
        typeof params.reason === 'string' && params.reason.trim()
          ? params.reason.trim()
          : null;

      const updates = {
        status: 'canceled' as const,
        canceledAt: now,
        canceledByUid: params.actorUid,
        cancelReason: normalizedReason,
        eventCount: nextSequence,
        updatedByUid: params.actorUid,
        updatedAt: now,
      };

      tx.set(customerLockRef, {
        customerId,
        tenantId: params.tenantId,
        version: previousLockVersion + 1,
        lastMembershipId: params.membershipId,
        updatedAt: now,
      });
      tx.update(membershipRef, updates);
      const cancelEventPayload = {
        eventId,
        membershipId: params.membershipId,
        tenantId: params.tenantId,
        customerId,
        branchId,
        sequence: nextSequence,
        kind: 'canceled' as const,
        planSnapshot: null,
        periodStart: null,
        periodEnd: null,
        effectiveDate: todayInTimeZone(
          typeof rawMembership.branchTimeZone === 'string' &&
            rawMembership.branchTimeZone.trim()
            ? rawMembership.branchTimeZone
            : 'UTC',
          now.toDate()
        ),
        previousEndDate: String(rawMembership.endDate ?? ''),
        reason: normalizedReason,
        actorUid: params.actorUid,
        createdAt: now,
      };
      tx.set(
        db.doc(
          `tenants/${params.tenantId}/gymMemberships/${params.membershipId}/events/${eventId}`
        ),
        cancelEventPayload
      );
      tx.set(
        db.doc(`tenants/${params.tenantId}/gymMembershipHistory/${eventId}`),
        cancelEventPayload
      );
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'gym_membership.canceled',
        targetType: 'gymMembership',
        targetId: params.membershipId,
        requestId: params.requestId,
        metadata: {
          branchId,
          customerId,
          hasReason: normalizedReason !== null,
        },
        createdAt: now,
      });

      return mapGymMembership(
        params.tenantId,
        params.membershipId,
        {
          ...rawMembership,
          ...updates,
        },
        now.toDate()
      );
    });
  }

  async listMembershipHistory(params: {
    tenantId: string;
    membershipId: string;
    actorScope: TenantScope;
    limit: number;
    cursor?: string;
  }): Promise<{
    items: GymMembershipHistoryEvent[];
    nextCursor: string | null;
  }> {
    await this.getMembership({
      tenantId: params.tenantId,
      membershipId: params.membershipId,
      actorScope: params.actorScope,
    });

    const db = this.firebase.firestore;
    const collectionPath = `tenants/${params.tenantId}/gymMemberships/${params.membershipId}/events`;
    const query = db.collection(collectionPath).orderBy('sequence', 'asc');

    return paginateFirestoreQuery({
      firestore: db,
      query,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) =>
        mapHistoryEvent(params.tenantId, params.membershipId, id, data),
    });
  }
}
