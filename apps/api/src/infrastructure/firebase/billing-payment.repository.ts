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
  buildCreditAppliedJournalLines,
  buildCustomerBillingAccountKey,
  buildExternalReferenceKey,
  buildPaymentPostedJournalLines,
  evaluateEffectiveDatePolicy,
  safeAddMinor,
  safeSubMinor,
} from '../../business/billing/billing-policy';
import type {
  AllocationKind,
  HistoricalReceiptRecord,
  HistoricalReceiptResolutionStatus,
  InvoiceStatus,
  PaymentAllocationRecord,
  PaymentMethod,
  PaymentProjectionRecord,
  PaymentRecord,
  PaymentStatus,
} from '../../business/billing/billing.types';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import {
  computeCanonicalRequestHash,
  computeIdempotencyScopeHash,
} from '../../foundation/tenants/tenant-policy';
import { FirebaseService } from './firebase.service';
import {
  IDEMPOTENCY_TTL_MS,
  isActiveIdempotencyRecord,
  loadCustomerAndBranchIdentityMap,
  paginateFilteredFirestoreQuery,
  revalidateTenantActorInTransaction,
  toIsoString,
} from './firestore-helpers';

function parsePaymentStatus(raw: unknown): PaymentStatus {
  return raw === 'reversed' ? 'reversed' : 'posted';
}

function mapPaymentProjection(
  paymentId: string,
  data: Record<string, unknown>
): PaymentProjectionRecord {
  return {
    paymentId,
    status: parsePaymentStatus(data.status),
    allocatedMinor:
      typeof data.allocatedMinor === 'number' ? data.allocatedMinor : 0,
    refundedMinor:
      typeof data.refundedMinor === 'number' ? data.refundedMinor : 0,
    unallocatedCreditMinor:
      typeof data.unallocatedCreditMinor === 'number'
        ? data.unallocatedCreditMinor
        : 0,
    version: typeof data.version === 'number' ? data.version : 1,
    reversedAt: data.reversedAt ? toIsoString(data.reversedAt) : null,
    reversedByUid:
      typeof data.reversedByUid === 'string' && data.reversedByUid.trim()
        ? data.reversedByUid
        : null,
    reverseReason:
      typeof data.reverseReason === 'string' && data.reverseReason.trim()
        ? data.reverseReason
        : null,
    updatedAt: toIsoString(data.updatedAt),
  };
}

export function mapPaymentWithProjection(
  tenantId: string,
  paymentId: string,
  paymentData: Record<string, unknown>,
  projection: PaymentProjectionRecord
): PaymentRecord {
  return {
    paymentId,
    tenantId,
    branchId: String(paymentData.branchId ?? ''),
    branchTimeZone: String(paymentData.branchTimeZone ?? 'UTC'),
    customerId: String(paymentData.customerId ?? ''),
    accountKey: String(paymentData.accountKey ?? ''),
    currency: String(paymentData.currency ?? 'USD'),
    amountMinor:
      typeof paymentData.amountMinor === 'number' ? paymentData.amountMinor : 0,
    method: String(paymentData.method ?? 'cash') as PaymentMethod,
    effectiveDate: String(paymentData.effectiveDate ?? ''),
    providerScope:
      typeof paymentData.providerScope === 'string' &&
      paymentData.providerScope.trim()
        ? paymentData.providerScope
        : null,
    externalTransactionId:
      typeof paymentData.externalTransactionId === 'string' &&
      paymentData.externalTransactionId.trim()
        ? paymentData.externalTransactionId
        : null,
    gatewayConfirmed: Boolean(paymentData.gatewayConfirmed),
    notes:
      typeof paymentData.notes === 'string' && paymentData.notes.trim()
        ? paymentData.notes
        : null,
    backdated: Boolean(paymentData.backdated),
    backdateReason:
      typeof paymentData.backdateReason === 'string' &&
      paymentData.backdateReason.trim()
        ? paymentData.backdateReason
        : null,
    recordedByUid: String(paymentData.recordedByUid ?? 'unknown'),
    postedAt: toIsoString(paymentData.postedAt),
    status: projection.status,
    allocatedMinor: projection.allocatedMinor,
    refundedMinor: projection.refundedMinor,
    unallocatedCreditMinor: projection.unallocatedCreditMinor,
    version: projection.version,
    reversedAt: projection.reversedAt,
    reversedByUid: projection.reversedByUid,
    reverseReason: projection.reverseReason,
  };
}

export function mapAllocationRecord(
  tenantId: string,
  allocationId: string,
  data: Record<string, unknown>
): PaymentAllocationRecord {
  return {
    allocationId,
    tenantId,
    branchId: String(data.branchId ?? ''),
    customerId: String(data.customerId ?? ''),
    accountKey: String(data.accountKey ?? ''),
    currency: String(data.currency ?? 'USD'),
    kind: String(data.kind ?? 'payment') as AllocationKind,
    invoiceId: String(data.invoiceId ?? ''),
    paymentId:
      typeof data.paymentId === 'string' && data.paymentId.trim()
        ? data.paymentId
        : null,
    amountMinor: typeof data.amountMinor === 'number' ? data.amountMinor : 0,
    effectiveDate: String(data.effectiveDate ?? ''),
    postedAt: toIsoString(data.postedAt),
    actorUid: String(data.actorUid ?? 'unknown'),
  };
}

@Injectable()
export class BillingPaymentRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  private async hydratePaymentProjections(
    tenantId: string,
    projections: Array<{ paymentId: string; data: Record<string, unknown> }>
  ): Promise<PaymentRecord[]> {
    if (projections.length === 0) {
      return [];
    }
    const db = this.firebase.firestore;
    const refs = projections.map((p) =>
      db.doc(`tenants/${tenantId}/payments/${p.paymentId}`)
    );
    const snaps = await db.getAll(...refs);
    const items: PaymentRecord[] = [];
    for (let i = 0; i < projections.length; i += 1) {
      const snap = snaps[i];
      const proj = projections[i];
      if (!snap?.exists || !proj) {
        continue;
      }
      items.push(
        mapPaymentWithProjection(
          tenantId,
          proj.paymentId,
          snap.data() as Record<string, unknown>,
          mapPaymentProjection(proj.paymentId, proj.data)
        )
      );
    }
    return items;
  }

  private async enrichPaymentIdentities(
    tenantId: string,
    items: PaymentRecord[]
  ): Promise<PaymentRecord[]> {
    if (items.length === 0) {
      return items;
    }
    const { customers, branches } = await loadCustomerAndBranchIdentityMap(
      this.firebase.firestore,
      tenantId,
      items.map((item) => item.customerId),
      items.map((item) => item.branchId)
    );
    return items.map((item) => {
      const cust = customers.get(item.customerId);
      const branch = branches.get(item.branchId);
      return {
        ...item,
        customerName: cust?.fullName ?? null,
        customerPhone: cust?.phone ?? null,
        branchName: branch?.name ?? null,
      };
    });
  }

  async listPayments(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    customerId?: string;
    status?: PaymentStatus;
    method?: PaymentMethod;
    from?: string;
    to?: string;
    q?: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: PaymentRecord[]; nextCursor: string | null }> {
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
    const normalizedQ = params.q?.trim().toLowerCase() ?? '';
    const hasPaymentFieldFilter = Boolean(
      params.method || params.from || params.to || normalizedQ.length > 0
    );

    if (hasPaymentFieldFilter) {
      const paymentsPath = `tenants/${params.tenantId}/payments`;
      let baseQuery: FirebaseFirestore.Query = db.collection(paymentsPath);
      if (params.branchId) {
        baseQuery = baseQuery.where('branchId', '==', params.branchId);
      }
      if (params.customerId) {
        baseQuery = baseQuery.where('customerId', '==', params.customerId);
      }
      if (params.method) {
        baseQuery = baseQuery.where('method', '==', params.method);
      }
      baseQuery = baseQuery.orderBy('postedAt', 'desc');

      const matched: PaymentRecord[] = [];
      let lastCursorId: string | null = params.cursor ?? null;
      let exhausted = false;
      const batchSize = Math.max(params.limit * 2, 40);
      let safetyRounds = 0;

      while (
        matched.length <= params.limit &&
        !exhausted &&
        safetyRounds < 15
      ) {
        safetyRounds += 1;
        let q = baseQuery.limit(batchSize);
        if (lastCursorId) {
          const cursorSnap = await db
            .doc(`${paymentsPath}/${lastCursorId}`)
            .get();
          if (!cursorSnap.exists) {
            break;
          }
          q = q.startAfter(cursorSnap);
        }
        const snap = await q.get();
        if (snap.empty) {
          break;
        }
        lastCursorId = snap.docs[snap.docs.length - 1]!.id;
        if (snap.docs.length < batchSize) {
          exhausted = true;
        }

        const candidates = snap.docs.filter((doc) => {
          const data = doc.data() as Record<string, unknown>;
          const branchId = String(data.branchId ?? '');
          if (
            !scopeCovers(params.actorScope, {
              type: 'branches',
              branchIds: [branchId],
            })
          ) {
            return false;
          }
          const eff = String(data.effectiveDate ?? '');
          if (params.from && eff < params.from) {
            return false;
          }
          if (params.to && eff > params.to) {
            return false;
          }
          return true;
        });

        if (candidates.length === 0) {
          continue;
        }

        const projRefs = candidates.map((doc) =>
          db.doc(`tenants/${params.tenantId}/paymentProjections/${doc.id}`)
        );
        const projSnaps = await db.getAll(...projRefs);
        const hydratedBatch: PaymentRecord[] = [];
        for (let i = 0; i < candidates.length; i += 1) {
          const doc = candidates[i]!;
          const projSnap = projSnaps[i];
          if (!projSnap?.exists) {
            continue;
          }
          const proj = mapPaymentProjection(
            doc.id,
            projSnap.data() as Record<string, unknown>
          );
          if (params.status && proj.status !== params.status) {
            continue;
          }
          hydratedBatch.push(
            mapPaymentWithProjection(
              params.tenantId,
              doc.id,
              doc.data() as Record<string, unknown>,
              proj
            )
          );
        }
        const enrichedBatch = await this.enrichPaymentIdentities(
          params.tenantId,
          hydratedBatch
        );
        for (const item of enrichedBatch) {
          if (normalizedQ) {
            const haystack = [
              item.customerName ?? '',
              item.customerPhone ?? '',
              item.externalTransactionId ?? '',
              item.notes ?? '',
              item.paymentId,
            ]
              .join(' ')
              .toLowerCase();
            if (!haystack.includes(normalizedQ)) {
              continue;
            }
          }
          matched.push(item);
          if (matched.length > params.limit) {
            break;
          }
        }
      }

      const hasMore = matched.length > params.limit;
      const items = hasMore ? matched.slice(0, params.limit) : matched;
      return {
        items,
        nextCursor: hasMore
          ? (items[items.length - 1]?.paymentId ?? null)
          : null,
      };
    }

    const collectionPath = `tenants/${params.tenantId}/paymentProjections`;
    let query: FirebaseFirestore.Query = db.collection(collectionPath);

    if (params.branchId) {
      query = query.where('branchId', '==', params.branchId);
    }
    if (params.customerId) {
      query = query.where('customerId', '==', params.customerId);
    }
    if (params.status) {
      query = query.where('status', '==', params.status);
    }
    query = query.orderBy('postedAt', 'desc');

    const paged = await paginateFilteredFirestoreQuery({
      firestore: db,
      baseQuery: query,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => ({
        paymentId: id,
        branchId: String(data.branchId ?? ''),
        customerId: String(data.customerId ?? ''),
        status: parsePaymentStatus(data.status),
        data,
      }),
      isAuthorized: (item) =>
        scopeCovers(params.actorScope, {
          type: 'branches',
          branchIds: [item.branchId],
        }),
      matchesFilter: (item) => {
        if (params.branchId && item.branchId !== params.branchId) {
          return false;
        }
        if (params.customerId && item.customerId !== params.customerId) {
          return false;
        }
        if (params.status && item.status !== params.status) {
          return false;
        }
        return true;
      },
      getItemId: (item) => item.paymentId,
      exactBatchSize:
        params.actorScope.type === 'tenant' || Boolean(params.branchId),
    });

    const items = await this.hydratePaymentProjections(
      params.tenantId,
      paged.items
    );
    const enriched = await this.enrichPaymentIdentities(params.tenantId, items);
    return { items: enriched, nextCursor: paged.nextCursor };
  }

  async listHistoricalReceipts(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    customerId?: string;
    method?: PaymentMethod;
    resolutionStatus?: HistoricalReceiptResolutionStatus;
    from?: string;
    to?: string;
    q?: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: HistoricalReceiptRecord[]; nextCursor: string | null }> {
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
    const collectionPath = `tenants/${params.tenantId}/historicalReceipts`;
    const baseQuery = db.collection(collectionPath).orderBy('paidAt', 'desc');

    const mapReceipt = (
      id: string,
      data: Record<string, unknown>
    ): HistoricalReceiptRecord => {
      const rawRes = data.resolutionStatus;
      const resolutionStatus: HistoricalReceiptResolutionStatus =
        rawRes === 'unresolved_orphan_customer' ||
        rawRes === 'unresolved_quarantined_customer'
          ? rawRes
          : 'linked';
      const rawMethod = data.method;
      const method: PaymentMethod =
        rawMethod === 'cash' ||
        rawMethod === 'upi' ||
        rawMethod === 'card' ||
        rawMethod === 'bank_transfer'
          ? rawMethod
          : 'other';
      const rawSnap =
        data.legacyMembershipSnapshot &&
        typeof data.legacyMembershipSnapshot === 'object' &&
        !Array.isArray(data.legacyMembershipSnapshot)
          ? (data.legacyMembershipSnapshot as Record<string, unknown>)
          : null;

      return {
        receiptId: id,
        tenantId: params.tenantId,
        branchId: typeof data.branchId === 'string' ? data.branchId : '',
        currency: typeof data.currency === 'string' ? data.currency : 'USD',
        sourceSystem:
          typeof data.sourceSystem === 'string' ? data.sourceSystem : 'legacy',
        legacyPaymentId:
          typeof data.legacyPaymentId === 'string' ? data.legacyPaymentId : id,
        legacyTransactionId:
          typeof data.legacyTransactionId === 'string' &&
          data.legacyTransactionId.trim()
            ? data.legacyTransactionId
            : null,
        customerId:
          typeof data.customerId === 'string' && data.customerId.trim()
            ? data.customerId
            : null,
        legacyCustomerId:
          typeof data.legacyCustomerId === 'string'
            ? data.legacyCustomerId
            : '',
        resolutionStatus,
        planId:
          typeof data.planId === 'string' && data.planId.trim()
            ? data.planId
            : null,
        legacyPlanId:
          typeof data.legacyPlanId === 'string' ? data.legacyPlanId : '',
        legacyMembershipSnapshot: rawSnap
          ? {
              planId:
                typeof rawSnap.planId === 'string' ? rawSnap.planId : null,
              planName:
                typeof rawSnap.planName === 'string' ? rawSnap.planName : null,
              durationMonths:
                typeof rawSnap.durationMonths === 'number'
                  ? rawSnap.durationMonths
                  : null,
            }
          : null,
        amountMinor:
          typeof data.amountMinor === 'number' ? data.amountMinor : 0,
        amountPaidMinor:
          typeof data.amountPaidMinor === 'number' ? data.amountPaidMinor : 0,
        method,
        legacyStatus:
          typeof data.legacyStatus === 'string' ? data.legacyStatus : 'paid',
        paidAt: data.paidAt ? toIsoString(data.paidAt) : null,
        effectiveDate:
          typeof data.effectiveDate === 'string' && data.effectiveDate.trim()
            ? data.effectiveDate
            : null,
        periodStart:
          typeof data.periodStart === 'string' && data.periodStart.trim()
            ? data.periodStart
            : null,
        periodEnd:
          typeof data.periodEnd === 'string' && data.periodEnd.trim()
            ? data.periodEnd
            : null,
        notes:
          typeof data.notes === 'string' && data.notes.trim()
            ? data.notes
            : null,
        readOnly: true,
        importedAt: toIsoString(data.importedAt),
      };
    };

    const matches = (item: HistoricalReceiptRecord): boolean => {
      if (
        !scopeCovers(params.actorScope, {
          type: 'branches',
          branchIds: [item.branchId],
        })
      ) {
        return false;
      }
      if (params.branchId && item.branchId !== params.branchId) {
        return false;
      }
      if (params.customerId) {
        if (item.customerId !== params.customerId) {
          return false;
        }
      }
      if (params.method && item.method !== params.method) {
        return false;
      }
      if (
        params.resolutionStatus &&
        item.resolutionStatus !== params.resolutionStatus
      ) {
        return false;
      }
      const effDate = item.effectiveDate ?? item.paidAt?.slice(0, 10) ?? '';
      if (params.from && effDate < params.from) {
        return false;
      }
      if (params.to && effDate > params.to) {
        return false;
      }
      return true;
    };

    const normalizedQ = params.q?.trim().toLowerCase() ?? '';
    const paged = await paginateFilteredFirestoreQuery({
      firestore: db,
      baseQuery,
      collectionPath,
      limit: normalizedQ ? Math.min(params.limit * 3, 100) : params.limit,
      cursor: params.cursor,
      mapDoc: mapReceipt,
      isAuthorized: matches,
      matchesFilter: matches,
      getItemId: (item) => item.receiptId,
    });

    if (paged.items.length === 0) {
      return paged;
    }

    const { customers, branches } = await loadCustomerAndBranchIdentityMap(
      db,
      params.tenantId,
      paged.items.map((item) => item.customerId),
      paged.items.map((item) => item.branchId)
    );

    let enriched = paged.items.map((item) => {
      const cust = item.customerId ? customers.get(item.customerId) : undefined;
      const branch = branches.get(item.branchId);
      return {
        ...item,
        customerName: cust?.fullName ?? null,
        customerPhone: cust?.phone ?? null,
        branchName: branch?.name ?? null,
      };
    });

    if (normalizedQ) {
      enriched = enriched
        .filter((item) => {
          const haystack = [
            item.customerName ?? '',
            item.customerPhone ?? '',
            item.legacyPaymentId,
            item.legacyTransactionId ?? '',
            item.legacyCustomerId,
            item.notes ?? '',
          ]
            .join(' ')
            .toLowerCase();
          return haystack.includes(normalizedQ);
        })
        .slice(0, params.limit);
    }

    return {
      items: enriched,
      nextCursor: paged.nextCursor,
    };
  }

  async getPayment(params: {
    tenantId: string;
    paymentId: string;
    actorScope: TenantScope;
  }): Promise<{
    payment: PaymentRecord;
    allocations: PaymentAllocationRecord[];
  }> {
    const db = this.firebase.firestore;
    const [paymentSnap, projSnap, allocSnap] = await Promise.all([
      db.doc(`tenants/${params.tenantId}/payments/${params.paymentId}`).get(),
      db
        .doc(
          `tenants/${params.tenantId}/paymentProjections/${params.paymentId}`
        )
        .get(),
      db
        .collection(`tenants/${params.tenantId}/paymentAllocations`)
        .where('paymentId', '==', params.paymentId)
        .orderBy('postedAt', 'asc')
        .get(),
    ]);

    if (!paymentSnap.exists || !projSnap.exists) {
      if (params.actorScope.type !== 'tenant') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Payment is outside caller scope',
        });
      }
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Payment not found',
      });
    }

    const branchId = String(paymentSnap.get('branchId') ?? '');
    if (
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Payment is outside caller branch scope',
      });
    }

    return {
      payment: mapPaymentWithProjection(
        params.tenantId,
        paymentSnap.id,
        paymentSnap.data() as Record<string, unknown>,
        mapPaymentProjection(
          projSnap.id,
          projSnap.data() as Record<string, unknown>
        )
      ),
      allocations: allocSnap.docs.map((doc) =>
        mapAllocationRecord(
          params.tenantId,
          doc.id,
          doc.data() as Record<string, unknown>
        )
      ),
    };
  }

  async listInvoiceAllocations(params: {
    tenantId: string;
    invoiceId: string;
    actorScope: TenantScope;
  }): Promise<PaymentAllocationRecord[]> {
    const db = this.firebase.firestore;
    const invoiceSnap = await db
      .doc(`tenants/${params.tenantId}/invoices/${params.invoiceId}`)
      .get();
    if (!invoiceSnap.exists) {
      if (params.actorScope.type !== 'tenant') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Invoice is outside caller scope',
        });
      }
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Invoice not found',
      });
    }

    const branchId = String(invoiceSnap.get('branchId') ?? '');
    if (
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Invoice is outside caller branch scope',
      });
    }

    const allocSnap = await db
      .collection(`tenants/${params.tenantId}/paymentAllocations`)
      .where('invoiceId', '==', params.invoiceId)
      .orderBy('postedAt', 'asc')
      .get();

    return allocSnap.docs.map((doc) =>
      mapAllocationRecord(
        params.tenantId,
        doc.id,
        doc.data() as Record<string, unknown>
      )
    );
  }

  async recordPayment(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    input: {
      customerId: string;
      amountMinor: number;
      method: PaymentMethod;
      effectiveDate?: string;
      backdateReason?: string;
      providerScope?: string;
      externalTransactionId?: string | null;
      gatewayConfirmed?: boolean;
      notes?: string | null;
      allocations?: Array<{ invoiceId: string; amountMinor: number }>;
      openingBalanceAllocations?: Array<{
        openingBalanceId: string;
        amountMinor: number;
      }>;
    };
  }): Promise<{
    payment: PaymentRecord;
    allocations: PaymentAllocationRecord[];
    replayed: boolean;
  }> {
    const requestedAllocations = params.input.allocations ?? [];
    const requestedOpeningAllocations =
      params.input.openingBalanceAllocations ?? [];
    const seenInvoiceIds = new Set<string>();
    const seenOpeningIds = new Set<string>();
    let totalAllocatedMinor = 0;
    for (const allocation of requestedAllocations) {
      if (seenInvoiceIds.has(allocation.invoiceId)) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: `Duplicate invoiceId in allocations: ${allocation.invoiceId}`,
        });
      }
      seenInvoiceIds.add(allocation.invoiceId);
      totalAllocatedMinor = safeAddMinor(
        totalAllocatedMinor,
        allocation.amountMinor
      );
    }
    for (const allocation of requestedOpeningAllocations) {
      if (seenOpeningIds.has(allocation.openingBalanceId)) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: `Duplicate openingBalanceId in openingBalanceAllocations: ${allocation.openingBalanceId}`,
        });
      }
      seenOpeningIds.add(allocation.openingBalanceId);
      totalAllocatedMinor = safeAddMinor(
        totalAllocatedMinor,
        allocation.amountMinor
      );
    }
    if (totalAllocatedMinor > params.input.amountMinor) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Total allocation amount cannot exceed payment amountMinor',
      });
    }
    const unallocatedCreditMinor = safeSubMinor(
      params.input.amountMinor,
      totalAllocatedMinor
    );

    const db = this.firebase.firestore;
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey: 'POST /v1/tenants/:tenantId/billing/payments',
      scopeId: params.tenantId,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash(params.input);
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);
    const customerRef = db.doc(
      `tenants/${params.tenantId}/customers/${params.input.customerId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:payments:record'
      );

      const [idemSnap, customerSnap] = await Promise.all([
        tx.get(idemRef),
        tx.get(customerRef),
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
          payment: PaymentRecord;
          allocations: PaymentAllocationRecord[];
        };
        return {
          payment: stored.payment,
          allocations: stored.allocations,
          replayed: true,
        };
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
          message: 'Cannot record a payment for an archived customer',
        });
      }

      const branchSnap = await tx.get(
        db.doc(`tenants/${params.tenantId}/branches/${branchId}`)
      );
      if (!branchSnap.exists || branchSnap.get('status') !== 'active') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Customer branch must be active to record a payment',
        });
      }

      const branchTimeZone =
        typeof branchSnap.get('timezone') === 'string' &&
        String(branchSnap.get('timezone')).trim()
          ? String(branchSnap.get('timezone'))
          : 'UTC';
      const currency = String(
        branchSnap.get('currency') ?? 'USD'
      ).toUpperCase();

      const datePolicy = evaluateEffectiveDatePolicy({
        effectiveDate: params.input.effectiveDate,
        branchTimeZone,
        now: now.toDate(),
      });
      if (!datePolicy.allowed) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: datePolicy.errorMessage ?? 'Invalid effectiveDate',
        });
      }

      const actorIsOwner = actor.role.isSystem && actor.role.roleId === 'owner';
      const backdateReason =
        typeof params.input.backdateReason === 'string' &&
        params.input.backdateReason.trim()
          ? params.input.backdateReason.trim()
          : null;
      if (datePolicy.backdated) {
        const canBackdate =
          actorIsOwner ||
          actor.role.permissions.includes('tenant:billing_backdate:record');
        if (!canBackdate) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message:
              'Backdating payments requires tenant:billing_backdate:record permission',
          });
        }
        if (!backdateReason) {
          throw new BadRequestException({
            code: 'VALIDATION_ERROR',
            message:
              'backdateReason is required when effectiveDate is backdated',
          });
        }
      }

      const externalTxId =
        typeof params.input.externalTransactionId === 'string' &&
        params.input.externalTransactionId.trim()
          ? params.input.externalTransactionId.trim()
          : null;
      const providerScope = externalTxId
        ? params.input.providerScope?.trim() ||
          `${branchId}:${params.input.method}`
        : null;
      const extRefKey =
        externalTxId && providerScope
          ? buildExternalReferenceKey(providerScope, externalTxId)
          : null;
      const extRefDoc = extRefKey
        ? db.doc(
            `tenants/${params.tenantId}/billingExternalRefIndex/${extRefKey}`
          )
        : null;

      const accountKey = buildCustomerBillingAccountKey(
        params.input.customerId,
        branchId,
        currency
      );
      const accountRef = db.doc(
        `tenants/${params.tenantId}/customerBillingAccounts/${accountKey}`
      );

      const invoiceRefs = requestedAllocations.map((a) => ({
        invoiceRef: db.doc(
          `tenants/${params.tenantId}/invoices/${a.invoiceId}`
        ),
        projRef: db.doc(
          `tenants/${params.tenantId}/invoiceProjections/${a.invoiceId}`
        ),
        amountMinor: a.amountMinor,
        invoiceId: a.invoiceId,
      }));

      const openingRefs = requestedOpeningAllocations.map((a) => ({
        openingRef: db.doc(
          `tenants/${params.tenantId}/openingBalances/${a.openingBalanceId}`
        ),
        openingBalanceId: a.openingBalanceId,
        amountMinor: a.amountMinor,
      }));

      const [accountSnap, extRefSnap, ...combinedSnaps] = await Promise.all([
        tx.get(accountRef),
        extRefDoc ? tx.get(extRefDoc) : Promise.resolve(null),
        ...invoiceRefs.flatMap((pair) => [
          tx.get(pair.invoiceRef),
          tx.get(pair.projRef),
        ]),
        ...openingRefs.map((item) => tx.get(item.openingRef)),
      ]);
      const invoicePairSnaps = combinedSnaps.slice(0, invoiceRefs.length * 2);
      const openingSnaps = combinedSnaps.slice(invoiceRefs.length * 2);

      if (extRefSnap?.exists) {
        const refStatus = String(extRefSnap.get('status') ?? 'active');
        throw new ConflictException({
          code: 'DUPLICATE_EXTERNAL_REFERENCE',
          message:
            refStatus === 'reversed'
              ? 'External transaction reference belongs to a previously reversed payment and cannot be reused'
              : 'External transaction reference has already been recorded for this provider scope',
        });
      }

      const invoiceUpdates: Array<{
        projRef: FirebaseFirestore.DocumentReference;
        invoiceId: string;
        amountMinor: number;
        nextAllocatedMinor: number;
        nextBalanceDueMinor: number;
        nextStatus: InvoiceStatus;
        nextVersion: number;
      }> = [];

      for (let i = 0; i < invoiceRefs.length; i += 1) {
        const meta = invoiceRefs[i]!;
        const invSnap = invoicePairSnaps[i * 2];
        const projSnap = invoicePairSnaps[i * 2 + 1];
        if (!invSnap?.exists || !projSnap?.exists) {
          throw new NotFoundException({
            code: 'NOT_FOUND',
            message: `Invoice not found: ${meta.invoiceId}`,
          });
        }
        if (
          invSnap.get('customerId') !== params.input.customerId ||
          invSnap.get('branchId') !== branchId ||
          invSnap.get('currency') !== currency
        ) {
          throw new ConflictException({
            code: 'CONFLICT',
            message: `Invoice ${meta.invoiceId} does not match customer, branch, or currency`,
          });
        }
        const status = String(projSnap.get('status') ?? 'issued');
        if (status === 'void') {
          throw new ConflictException({
            code: 'CONFLICT',
            message: `Cannot allocate payment to void invoice ${meta.invoiceId}`,
          });
        }
        const balanceDueMinor = Number(projSnap.get('balanceDueMinor') ?? 0);
        if (meta.amountMinor > balanceDueMinor) {
          throw new ConflictException({
            code: 'OVER_ALLOCATION',
            message: `Allocation (${meta.amountMinor}) exceeds invoice ${meta.invoiceId} balance due (${balanceDueMinor})`,
          });
        }
        const prevAllocated = Number(projSnap.get('allocatedMinor') ?? 0);
        const nextAllocatedMinor = safeAddMinor(
          prevAllocated,
          meta.amountMinor
        );
        const nextBalanceDueMinor = safeSubMinor(
          balanceDueMinor,
          meta.amountMinor
        );
        const nextStatus: InvoiceStatus =
          nextBalanceDueMinor === 0 ? 'paid' : 'partially_paid';
        const nextVersion = Number(projSnap.get('version') ?? 1) + 1;
        invoiceUpdates.push({
          projRef: meta.projRef,
          invoiceId: meta.invoiceId,
          amountMinor: meta.amountMinor,
          nextAllocatedMinor,
          nextBalanceDueMinor,
          nextStatus,
          nextVersion,
        });
      }

      const openingUpdates: Array<{
        openingRef: FirebaseFirestore.DocumentReference;
        openingBalanceId: string;
        amountMinor: number;
        nextRemainingDueMinor: number;
        nextSettledMinor: number;
        nextVersion: number;
      }> = [];

      for (let i = 0; i < openingRefs.length; i += 1) {
        const meta = openingRefs[i]!;
        const obSnap = openingSnaps[i];
        if (!obSnap?.exists) {
          throw new NotFoundException({
            code: 'NOT_FOUND',
            message: `Opening balance not found: ${meta.openingBalanceId}`,
          });
        }
        if (
          obSnap.get('customerId') !== params.input.customerId ||
          obSnap.get('branchId') !== branchId ||
          obSnap.get('currency') !== currency
        ) {
          throw new ConflictException({
            code: 'CONFLICT',
            message: `Opening balance ${meta.openingBalanceId} does not match customer, branch, or currency`,
          });
        }
        if (obSnap.get('balanceType') !== 'receivable') {
          throw new ConflictException({
            code: 'CONFLICT',
            message: `Opening balance ${meta.openingBalanceId} is not a receivable balance`,
          });
        }
        const totalObMinor = Number(obSnap.get('amountMinor') ?? 0);
        const remDue =
          typeof obSnap.get('remainingDueMinor') === 'number'
            ? Number(obSnap.get('remainingDueMinor'))
            : totalObMinor;
        if (meta.amountMinor > remDue) {
          throw new ConflictException({
            code: 'OVER_ALLOCATION',
            message: `Allocation (${meta.amountMinor}) exceeds opening balance ${meta.openingBalanceId} remaining due (${remDue})`,
          });
        }
        const prevSettled = Number(obSnap.get('settledMinor') ?? 0);
        openingUpdates.push({
          openingRef: meta.openingRef,
          openingBalanceId: meta.openingBalanceId,
          amountMinor: meta.amountMinor,
          nextRemainingDueMinor: safeSubMinor(remDue, meta.amountMinor),
          nextSettledMinor: safeAddMinor(prevSettled, meta.amountMinor),
          nextVersion: Number(obSnap.get('version') ?? 1) + 1,
        });
      }

      const prevAccount = accountSnap.exists
        ? (accountSnap.data() as Record<string, unknown>)
        : {};
      const prevReceivable =
        typeof prevAccount.receivableMinor === 'number'
          ? prevAccount.receivableMinor
          : 0;
      const prevCredit =
        typeof prevAccount.creditBalanceMinor === 'number'
          ? prevAccount.creditBalanceMinor
          : 0;
      const nextLedgerSequence =
        (typeof prevAccount.ledgerSequence === 'number'
          ? prevAccount.ledgerSequence
          : 0) + 1;
      const nextAccountVersion =
        (typeof prevAccount.version === 'number' ? prevAccount.version : 0) + 1;

      const paymentId = randomUUID();
      const entryId = randomUUID();
      const auditId = randomUUID();
      const paymentRef = db.doc(
        `tenants/${params.tenantId}/payments/${paymentId}`
      );
      const paymentProjRef = db.doc(
        `tenants/${params.tenantId}/paymentProjections/${paymentId}`
      );

      const paymentDoc = {
        paymentId,
        tenantId: params.tenantId,
        branchId,
        branchTimeZone,
        customerId: params.input.customerId,
        accountKey,
        currency,
        amountMinor: params.input.amountMinor,
        method: params.input.method,
        effectiveDate: datePolicy.effectiveDate,
        providerScope,
        externalTransactionId: externalTxId,
        gatewayConfirmed: Boolean(params.input.gatewayConfirmed),
        notes:
          typeof params.input.notes === 'string' && params.input.notes.trim()
            ? params.input.notes.trim()
            : null,
        backdated: datePolicy.backdated,
        backdateReason,
        recordedByUid: params.actorUid,
        postedAt: now,
      };
      const paymentProjDoc = {
        paymentId,
        tenantId: params.tenantId,
        branchId,
        customerId: params.input.customerId,
        accountKey,
        currency,
        postedAt: now,
        status: 'posted' as const,
        allocatedMinor: totalAllocatedMinor,
        refundedMinor: 0,
        unallocatedCreditMinor,
        remainingCreditMinor: unallocatedCreditMinor,
        version: 1,
        reversedAt: null,
        reversedByUid: null,
        reverseReason: null,
        updatedAt: now,
      };

      const paymentRecord = mapPaymentWithProjection(
        params.tenantId,
        paymentId,
        paymentDoc,
        mapPaymentProjection(paymentId, paymentProjDoc)
      );

      if (extRefDoc && externalTxId && providerScope) {
        tx.create(extRefDoc, {
          key: extRefKey,
          providerScope,
          externalTransactionId: externalTxId,
          paymentId,
          branchId,
          status: 'active' as const,
          createdAt: now,
        });
      }

      tx.create(paymentRef, paymentDoc);
      tx.create(paymentProjRef, paymentProjDoc);

      const allocationRecords: PaymentAllocationRecord[] = [];
      for (const update of invoiceUpdates) {
        const allocationId = randomUUID();
        const allocDoc = {
          allocationId,
          tenantId: params.tenantId,
          branchId,
          customerId: params.input.customerId,
          accountKey,
          currency,
          kind: 'payment' as const,
          invoiceId: update.invoiceId,
          paymentId,
          amountMinor: update.amountMinor,
          effectiveDate: datePolicy.effectiveDate,
          postedAt: now,
          actorUid: params.actorUid,
        };
        tx.create(
          db.doc(
            `tenants/${params.tenantId}/paymentAllocations/${allocationId}`
          ),
          allocDoc
        );
        tx.update(update.projRef, {
          allocatedMinor: update.nextAllocatedMinor,
          balanceDueMinor: update.nextBalanceDueMinor,
          status: update.nextStatus,
          version: update.nextVersion,
          updatedAt: now,
        });
        allocationRecords.push(
          mapAllocationRecord(params.tenantId, allocationId, allocDoc)
        );
      }

      for (const obUpdate of openingUpdates) {
        const allocationId = randomUUID();
        const allocDoc = {
          allocationId,
          tenantId: params.tenantId,
          branchId,
          customerId: params.input.customerId,
          accountKey,
          currency,
          kind: 'payment' as const,
          invoiceId: `opening_balance:${obUpdate.openingBalanceId}`,
          paymentId,
          amountMinor: obUpdate.amountMinor,
          effectiveDate: datePolicy.effectiveDate,
          postedAt: now,
          actorUid: params.actorUid,
        };
        tx.create(
          db.doc(
            `tenants/${params.tenantId}/paymentAllocations/${allocationId}`
          ),
          allocDoc
        );
        tx.update(obUpdate.openingRef, {
          remainingDueMinor: obUpdate.nextRemainingDueMinor,
          settledMinor: obUpdate.nextSettledMinor,
          version: obUpdate.nextVersion,
          updatedAt: now,
        });
        allocationRecords.push(
          mapAllocationRecord(params.tenantId, allocationId, allocDoc)
        );
      }

      tx.set(accountRef, {
        accountKey,
        tenantId: params.tenantId,
        customerId: params.input.customerId,
        branchId,
        currency,
        receivableMinor: safeSubMinor(prevReceivable, totalAllocatedMinor),
        creditBalanceMinor: safeAddMinor(prevCredit, unallocatedCreditMinor),
        deferredRevenueMinor:
          typeof prevAccount.deferredRevenueMinor === 'number'
            ? prevAccount.deferredRevenueMinor
            : 0,
        earnedRevenueMinor:
          typeof prevAccount.earnedRevenueMinor === 'number'
            ? prevAccount.earnedRevenueMinor
            : 0,
        taxLiabilityMinor:
          typeof prevAccount.taxLiabilityMinor === 'number'
            ? prevAccount.taxLiabilityMinor
            : 0,
        cashCollectedMinor: safeAddMinor(
          typeof prevAccount.cashCollectedMinor === 'number'
            ? prevAccount.cashCollectedMinor
            : 0,
          params.input.amountMinor
        ),
        cashRefundedMinor:
          typeof prevAccount.cashRefundedMinor === 'number'
            ? prevAccount.cashRefundedMinor
            : 0,
        totalInvoicedMinor:
          typeof prevAccount.totalInvoicedMinor === 'number'
            ? prevAccount.totalInvoicedMinor
            : 0,
        totalCreditedMinor:
          typeof prevAccount.totalCreditedMinor === 'number'
            ? prevAccount.totalCreditedMinor
            : 0,
        ledgerSequence: nextLedgerSequence,
        version: nextAccountVersion,
        updatedAt: now,
      });

      const journalLines = buildPaymentPostedJournalLines({
        paymentId,
        amountMinor: params.input.amountMinor,
        allocations: [
          ...invoiceUpdates.map((u) => ({
            invoiceId: u.invoiceId,
            amountMinor: u.amountMinor,
          })),
          ...openingUpdates.map((u) => ({
            invoiceId: `opening_balance:${u.openingBalanceId}`,
            amountMinor: u.amountMinor,
          })),
        ],
        unallocatedCreditMinor,
      });
      tx.create(db.doc(`tenants/${params.tenantId}/ledgerEntries/${entryId}`), {
        entryId,
        tenantId: params.tenantId,
        branchId,
        customerId: params.input.customerId,
        accountKey,
        currency,
        sequence: nextLedgerSequence,
        sourceType: 'payment_posted' as const,
        sourceId: paymentId,
        effectiveDate: datePolicy.effectiveDate,
        postedAt: now,
        actorUid: params.actorUid,
        requestId: params.requestId,
        description: `Payment (${params.input.method}) recorded`,
        lines: journalLines,
      });

      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 201,
        responseBody: {
          payment: paymentRecord,
          allocations: allocationRecords,
        },
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });

      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'billing.payment_recorded',
        targetType: 'payment',
        targetId: paymentId,
        requestId: params.requestId,
        metadata: {
          actorRole: actor.role.roleId,
          branchId,
          customerId: params.input.customerId,
          currency,
          amountMinor: params.input.amountMinor,
          allocatedMinor: totalAllocatedMinor,
          unallocatedCreditMinor,
          method: params.input.method,
          providerScope,
          externalTransactionId: externalTxId,
          allocatedInvoiceIds: invoiceUpdates.map((u) => u.invoiceId),
          gatewayConfirmed: Boolean(params.input.gatewayConfirmed),
          effectiveDate: datePolicy.effectiveDate,
          backdated: datePolicy.backdated,
          hasBackdateReason: backdateReason !== null,
        },
        createdAt: now,
      });

      return {
        payment: paymentRecord,
        allocations: allocationRecords,
        replayed: false,
      };
    });
  }

  async applyCustomerCredit(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    input: {
      customerId: string;
      invoiceId: string;
      amountMinor: number;
      effectiveDate?: string;
      backdateReason?: string;
      notes?: string | null;
    };
  }): Promise<{
    allocation: PaymentAllocationRecord;
    invoiceBalanceDueMinor: number;
    remainingCreditMinor: number;
    replayed: boolean;
  }> {
    const db = this.firebase.firestore;
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey: 'POST /v1/tenants/:tenantId/billing/credits/apply',
      scopeId: params.tenantId,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash(params.input);
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);
    const invoiceRef = db.doc(
      `tenants/${params.tenantId}/invoices/${params.input.invoiceId}`
    );
    const invoiceProjRef = db.doc(
      `tenants/${params.tenantId}/invoiceProjections/${params.input.invoiceId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:payments:record'
      );

      const [idemSnap, invoiceSnap, invoiceProjSnap] = await Promise.all([
        tx.get(idemRef),
        tx.get(invoiceRef),
        tx.get(invoiceProjRef),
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
          allocation: PaymentAllocationRecord;
          invoiceBalanceDueMinor: number;
          remainingCreditMinor: number;
        };
        return { ...stored, replayed: true };
      }

      if (!invoiceSnap.exists || !invoiceProjSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Invoice is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Invoice not found',
        });
      }

      const branchId = String(invoiceSnap.get('branchId') ?? '');
      const currency = String(invoiceSnap.get('currency') ?? 'USD');
      const branchTimeZone = String(invoiceSnap.get('branchTimeZone') ?? 'UTC');

      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Invoice is outside caller branch scope',
        });
      }
      if (invoiceSnap.get('customerId') !== params.input.customerId) {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Invoice does not belong to the specified customer',
        });
      }
      if (invoiceProjSnap.get('status') === 'void') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Cannot apply customer credit to a void invoice',
        });
      }

      const datePolicy = evaluateEffectiveDatePolicy({
        effectiveDate: params.input.effectiveDate,
        branchTimeZone,
        now: now.toDate(),
      });
      if (!datePolicy.allowed) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: datePolicy.errorMessage ?? 'Invalid effectiveDate',
        });
      }

      const actorIsOwner = actor.role.isSystem && actor.role.roleId === 'owner';
      const backdateReason =
        typeof params.input.backdateReason === 'string' &&
        params.input.backdateReason.trim()
          ? params.input.backdateReason.trim()
          : null;
      if (datePolicy.backdated) {
        const canBackdate =
          actorIsOwner ||
          actor.role.permissions.includes('tenant:billing_backdate:record');
        if (!canBackdate) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message:
              'Backdating credit applications requires tenant:billing_backdate:record permission',
          });
        }
        if (!backdateReason) {
          throw new BadRequestException({
            code: 'VALIDATION_ERROR',
            message:
              'backdateReason is required when effectiveDate is backdated',
          });
        }
      }

      const accountKey = buildCustomerBillingAccountKey(
        params.input.customerId,
        branchId,
        currency
      );
      const accountRef = db.doc(
        `tenants/${params.tenantId}/customerBillingAccounts/${accountKey}`
      );
      const paymentCreditQuery = db
        .collection(`tenants/${params.tenantId}/paymentProjections`)
        .where('accountKey', '==', accountKey);
      const creditNoteCreditQuery = db
        .collection(`tenants/${params.tenantId}/creditNoteProjections`)
        .where('accountKey', '==', accountKey);
      const openingBalanceCreditQuery = db
        .collection(`tenants/${params.tenantId}/openingBalances`)
        .where('accountKey', '==', accountKey);
      const [
        accountSnap,
        paymentCreditSnap,
        creditNoteCreditSnap,
        openingBalanceCreditSnap,
      ] = await Promise.all([
        tx.get(accountRef),
        tx.get(paymentCreditQuery),
        tx.get(creditNoteCreditQuery),
        tx.get(openingBalanceCreditQuery),
      ]);
      const prevAccount = accountSnap.exists
        ? (accountSnap.data() as Record<string, unknown>)
        : {};
      const creditBalanceMinor =
        typeof prevAccount.creditBalanceMinor === 'number'
          ? prevAccount.creditBalanceMinor
          : 0;
      const receivableMinor =
        typeof prevAccount.receivableMinor === 'number'
          ? prevAccount.receivableMinor
          : 0;

      if (params.input.amountMinor > creditBalanceMinor) {
        throw new ConflictException({
          code: 'INSUFFICIENT_CREDIT',
          message: `Requested credit (${params.input.amountMinor}) exceeds available customer credit (${creditBalanceMinor})`,
        });
      }

      const balanceDueMinor = Number(
        invoiceProjSnap.get('balanceDueMinor') ?? 0
      );
      if (params.input.amountMinor > balanceDueMinor) {
        throw new ConflictException({
          code: 'OVER_ALLOCATION',
          message: `Credit application (${params.input.amountMinor}) exceeds invoice balance due (${balanceDueMinor})`,
        });
      }

      const toTimestampMs = (raw: unknown): number => {
        if (raw instanceof Timestamp) {
          return raw.toMillis();
        }
        const parsed = Date.parse(String(raw ?? ''));
        return Number.isNaN(parsed) ? 0 : parsed;
      };

      type CreditSourceSlot = {
        sourceType: 'payment' | 'credit_note' | 'opening_balance';
        sourceId: string;
        ref: FirebaseFirestore.DocumentReference;
        createdAtMs: number;
        remainingMinor: number;
        consumedMinor: number;
        version: number;
      };

      const openCreditSources: CreditSourceSlot[] = [];
      for (const doc of paymentCreditSnap.docs) {
        const data = doc.data() as Record<string, unknown>;
        if (data.status !== 'posted') {
          continue;
        }
        const rem =
          typeof data.remainingCreditMinor === 'number'
            ? data.remainingCreditMinor
            : Number(data.unallocatedCreditMinor ?? 0);
        if (rem > 0) {
          openCreditSources.push({
            sourceType: 'payment',
            sourceId: doc.id,
            ref: doc.ref,
            createdAtMs: toTimestampMs(data.postedAt),
            remainingMinor: rem,
            consumedMinor: 0,
            version: Number(data.version ?? 1),
          });
        }
      }
      for (const doc of creditNoteCreditSnap.docs) {
        const data = doc.data() as Record<string, unknown>;
        const rem = Number(data.remainingCreditMinor ?? 0);
        if (rem > 0) {
          openCreditSources.push({
            sourceType: 'credit_note',
            sourceId: doc.id,
            ref: doc.ref,
            createdAtMs: toTimestampMs(data.issuedAt),
            remainingMinor: rem,
            consumedMinor: Number(data.consumedMinor ?? 0),
            version: Number(data.version ?? 1),
          });
        }
      }
      for (const doc of openingBalanceCreditSnap.docs) {
        const data = doc.data() as Record<string, unknown>;
        if (data.balanceType !== 'customer_credit') {
          continue;
        }
        const rem = Number(data.remainingCreditMinor ?? 0);
        if (rem > 0) {
          openCreditSources.push({
            sourceType: 'opening_balance',
            sourceId: doc.id,
            ref: doc.ref,
            createdAtMs: toTimestampMs(data.createdAt),
            remainingMinor: rem,
            consumedMinor: Number(data.consumedMinor ?? 0),
            version: Number(data.version ?? 1),
          });
        }
      }
      openCreditSources.sort((a, b) => {
        if (a.createdAtMs !== b.createdAtMs) {
          return a.createdAtMs - b.createdAtMs;
        }
        if (a.sourceType !== b.sourceType) {
          return a.sourceType.localeCompare(b.sourceType);
        }
        return a.sourceId.localeCompare(b.sourceId);
      });

      const totalOpenSourceCredit = openCreditSources.reduce(
        (sum, s) => safeAddMinor(sum, s.remainingMinor),
        0
      );
      if (params.input.amountMinor > totalOpenSourceCredit) {
        throw new ConflictException({
          code: 'INSUFFICIENT_CREDIT',
          message: `Requested credit (${params.input.amountMinor}) exceeds traceable unconsumed customer credit (${totalOpenSourceCredit})`,
        });
      }

      let remainingToConsume = params.input.amountMinor;
      const consumedSources: Array<{
        sourceType: 'payment' | 'credit_note' | 'opening_balance';
        sourceId: string;
        amountMinor: number;
      }> = [];
      const sourceUpdates: Array<{
        slot: CreditSourceSlot;
        nextRemainingMinor: number;
        consumedDelta: number;
      }> = [];
      for (const slot of openCreditSources) {
        if (remainingToConsume <= 0) {
          break;
        }
        const take = Math.min(slot.remainingMinor, remainingToConsume);
        remainingToConsume = safeSubMinor(remainingToConsume, take);
        consumedSources.push({
          sourceType: slot.sourceType,
          sourceId: slot.sourceId,
          amountMinor: take,
        });
        sourceUpdates.push({
          slot,
          nextRemainingMinor: safeSubMinor(slot.remainingMinor, take),
          consumedDelta: take,
        });
      }

      const nextBalanceDueMinor = safeSubMinor(
        balanceDueMinor,
        params.input.amountMinor
      );
      const nextAllocatedMinor = safeAddMinor(
        Number(invoiceProjSnap.get('allocatedMinor') ?? 0),
        params.input.amountMinor
      );
      const nextStatus: InvoiceStatus =
        nextBalanceDueMinor === 0 ? 'paid' : 'partially_paid';
      const remainingCreditMinor = safeSubMinor(
        creditBalanceMinor,
        params.input.amountMinor
      );
      const nextLedgerSequence =
        (typeof prevAccount.ledgerSequence === 'number'
          ? prevAccount.ledgerSequence
          : 0) + 1;
      const nextAccountVersion =
        (typeof prevAccount.version === 'number' ? prevAccount.version : 0) + 1;

      const allocationId = randomUUID();
      const entryId = randomUUID();
      const auditId = randomUUID();
      const allocDoc = {
        allocationId,
        tenantId: params.tenantId,
        branchId,
        customerId: params.input.customerId,
        accountKey,
        currency,
        kind: 'credit_application' as const,
        invoiceId: params.input.invoiceId,
        paymentId: null,
        amountMinor: params.input.amountMinor,
        consumedSources,
        effectiveDate: datePolicy.effectiveDate,
        postedAt: now,
        actorUid: params.actorUid,
      };
      const allocationRecord = mapAllocationRecord(
        params.tenantId,
        allocationId,
        allocDoc
      );

      for (const upd of sourceUpdates) {
        if (upd.slot.sourceType === 'payment') {
          tx.update(upd.slot.ref, {
            remainingCreditMinor: upd.nextRemainingMinor,
            version: upd.slot.version + 1,
            updatedAt: now,
          });
        } else {
          tx.update(upd.slot.ref, {
            remainingCreditMinor: upd.nextRemainingMinor,
            consumedMinor: safeAddMinor(
              upd.slot.consumedMinor,
              upd.consumedDelta
            ),
            version: upd.slot.version + 1,
            updatedAt: now,
          });
        }
      }

      tx.create(
        db.doc(`tenants/${params.tenantId}/paymentAllocations/${allocationId}`),
        allocDoc
      );
      tx.update(invoiceProjRef, {
        allocatedMinor: nextAllocatedMinor,
        balanceDueMinor: nextBalanceDueMinor,
        status: nextStatus,
        version: Number(invoiceProjSnap.get('version') ?? 1) + 1,
        updatedAt: now,
      });
      tx.set(accountRef, {
        ...prevAccount,
        accountKey,
        tenantId: params.tenantId,
        customerId: params.input.customerId,
        branchId,
        currency,
        receivableMinor: safeSubMinor(
          receivableMinor,
          params.input.amountMinor
        ),
        creditBalanceMinor: remainingCreditMinor,
        ledgerSequence: nextLedgerSequence,
        version: nextAccountVersion,
        updatedAt: now,
      });

      const lines = buildCreditAppliedJournalLines({
        invoiceId: params.input.invoiceId,
        amountMinor: params.input.amountMinor,
      });
      tx.create(db.doc(`tenants/${params.tenantId}/ledgerEntries/${entryId}`), {
        entryId,
        tenantId: params.tenantId,
        branchId,
        customerId: params.input.customerId,
        accountKey,
        currency,
        sequence: nextLedgerSequence,
        sourceType: 'credit_applied' as const,
        sourceId: allocationId,
        effectiveDate: datePolicy.effectiveDate,
        postedAt: now,
        actorUid: params.actorUid,
        requestId: params.requestId,
        description: `Customer credit applied to invoice ${String(invoiceSnap.get('invoiceNumber') ?? params.input.invoiceId)}`,
        lines,
      });

      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 200,
        responseBody: {
          allocation: allocationRecord,
          invoiceBalanceDueMinor: nextBalanceDueMinor,
          remainingCreditMinor,
        },
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });

      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'billing.credit_applied',
        targetType: 'invoice',
        targetId: params.input.invoiceId,
        requestId: params.requestId,
        metadata: {
          actorRole: actor.role.roleId,
          allocationId,
          branchId,
          customerId: params.input.customerId,
          invoiceId: params.input.invoiceId,
          currency,
          amountMinor: params.input.amountMinor,
          remainingCreditMinor,
          invoiceBalanceDueMinor: nextBalanceDueMinor,
          effectiveDate: datePolicy.effectiveDate,
          backdated: datePolicy.backdated,
        },
        createdAt: now,
      });

      return {
        allocation: allocationRecord,
        invoiceBalanceDueMinor: nextBalanceDueMinor,
        remainingCreditMinor,
        replayed: false,
      };
    });
  }

  async listOpeningBalances(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    customerId?: string;
    balanceType?: 'receivable' | 'customer_credit';
  }): Promise<
    Array<{
      openingBalanceId: string;
      tenantId: string;
      branchId: string;
      customerId: string;
      accountKey: string;
      currency: string;
      balanceType: 'receivable' | 'customer_credit';
      amountMinor: number;
      remainingDueMinor: number;
      settledMinor: number;
      remainingCreditMinor: number;
      consumedMinor: number;
      refundedMinor: number;
      asOfDate: string;
      reference: string;
      notes: string | null;
      importJobId: string | null;
      createdAt: string;
    }>
  > {
    if (
      params.branchId &&
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [params.branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Requested branch is outside caller scope',
      });
    }
    const db = this.firebase.firestore;
    const snap = await db
      .collection(`tenants/${params.tenantId}/openingBalances`)
      .get();

    const rows = snap.docs
      .map((doc) => {
        const d = doc.data() as Record<string, unknown>;
        const amountMinor = Number(d.amountMinor ?? 0);
        const balanceType: 'receivable' | 'customer_credit' =
          d.balanceType === 'customer_credit'
            ? 'customer_credit'
            : 'receivable';
        return {
          openingBalanceId: doc.id,
          tenantId: params.tenantId,
          branchId: String(d.branchId ?? ''),
          customerId: String(d.customerId ?? ''),
          accountKey: String(d.accountKey ?? ''),
          currency: String(d.currency ?? 'USD'),
          balanceType,
          amountMinor,
          remainingDueMinor:
            balanceType === 'receivable'
              ? typeof d.remainingDueMinor === 'number'
                ? d.remainingDueMinor
                : amountMinor
              : 0,
          settledMinor:
            balanceType === 'receivable' ? Number(d.settledMinor ?? 0) : 0,
          remainingCreditMinor:
            balanceType === 'customer_credit'
              ? Number(d.remainingCreditMinor ?? 0)
              : 0,
          consumedMinor:
            balanceType === 'customer_credit'
              ? Number(d.consumedMinor ?? 0)
              : 0,
          refundedMinor:
            balanceType === 'customer_credit'
              ? Number(d.refundedMinor ?? 0)
              : 0,
          asOfDate: String(d.asOfDate ?? ''),
          reference: String(d.reference ?? ''),
          notes: typeof d.notes === 'string' ? d.notes : null,
          importJobId: typeof d.importJobId === 'string' ? d.importJobId : null,
          createdAt: toIsoString(d.createdAt),
        };
      })
      .filter((row) => {
        if (
          !scopeCovers(params.actorScope, {
            type: 'branches',
            branchIds: [row.branchId],
          })
        ) {
          return false;
        }
        if (params.branchId && row.branchId !== params.branchId) {
          return false;
        }
        if (params.customerId && row.customerId !== params.customerId) {
          return false;
        }
        if (params.balanceType && row.balanceType !== params.balanceType) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    return rows;
  }
}
