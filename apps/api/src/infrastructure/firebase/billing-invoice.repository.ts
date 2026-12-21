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
  reconstructBalancesFromLedger,
  safeAddMinor,
} from '../../business/billing/billing-policy';
import { computeInvoiceRecognitionEndDate } from '../../business/billing/billing-reporting-policy';
import type {
  InvoiceLineItemInput,
  InvoiceLineItemSnapshot,
  InvoiceProjectionRecord,
  InvoiceRecord,
  InvoiceSourceRef,
  InvoiceStatus,
  LedgerEntryLine,
  LedgerEntryRecord,
  LedgerSourceType,
  ReconstructedAccountBalance,
  TaxComponentSnapshot,
} from '../../business/billing/billing.types';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import {
  computeCanonicalRequestHash,
  computeIdempotencyScopeHash,
} from '../../foundation/tenants/tenant-policy';
import { FirebaseService } from './firebase.service';
import {
  buildBranchScopedQueries,
  countAcrossQueries,
  countAndSumAcrossQueries,
  IDEMPOTENCY_TTL_MS,
  isActiveIdempotencyRecord,
  loadCustomerAndBranchIdentityMap,
  paginateFilteredFirestoreQuery,
  paginateFirestoreQuery,
  revalidateTenantActorInTransaction,
  toIsoString,
} from './firestore-helpers';

function parseInvoiceStatus(raw: unknown): InvoiceStatus {
  if (
    raw === 'issued' ||
    raw === 'partially_paid' ||
    raw === 'paid' ||
    raw === 'void'
  ) {
    return raw;
  }
  return 'issued';
}

export function mapInvoiceProjection(
  invoiceId: string,
  data: Record<string, unknown>
): InvoiceProjectionRecord {
  return {
    invoiceId,
    status: parseInvoiceStatus(data.status),
    allocatedMinor:
      typeof data.allocatedMinor === 'number' ? data.allocatedMinor : 0,
    creditedMinor:
      typeof data.creditedMinor === 'number' ? data.creditedMinor : 0,
    balanceDueMinor:
      typeof data.balanceDueMinor === 'number' ? data.balanceDueMinor : 0,
    version: typeof data.version === 'number' ? data.version : 1,
    voidedAt: data.voidedAt ? toIsoString(data.voidedAt) : null,
    voidedByUid:
      typeof data.voidedByUid === 'string' && data.voidedByUid.trim()
        ? data.voidedByUid
        : null,
    voidReason:
      typeof data.voidReason === 'string' && data.voidReason.trim()
        ? data.voidReason
        : null,
    updatedAt: toIsoString(data.updatedAt),
  };
}

export function mapInvoiceWithProjection(
  tenantId: string,
  invoiceId: string,
  invoiceData: Record<string, unknown>,
  projection: InvoiceProjectionRecord
): InvoiceRecord {
  const issuerRaw = (invoiceData.issuerSnapshot ?? {}) as Record<
    string,
    unknown
  >;
  const customerRaw = (invoiceData.customerSnapshot ?? {}) as Record<
    string,
    unknown
  >;

  return {
    invoiceId,
    invoiceNumber: String(invoiceData.invoiceNumber ?? ''),
    tenantId,
    branchId: String(invoiceData.branchId ?? ''),
    branchTimeZone: String(invoiceData.branchTimeZone ?? 'UTC'),
    customerId: String(invoiceData.customerId ?? ''),
    accountKey: String(invoiceData.accountKey ?? ''),
    currency: String(invoiceData.currency ?? 'USD'),
    effectiveDate: String(invoiceData.effectiveDate ?? ''),
    dueDate: String(invoiceData.dueDate ?? ''),
    issuerSnapshot: {
      tenantName: String(issuerRaw.tenantName ?? ''),
      branchName: String(issuerRaw.branchName ?? ''),
      branchCode: String(issuerRaw.branchCode ?? ''),
      branchLocation:
        typeof issuerRaw.branchLocation === 'string' &&
        issuerRaw.branchLocation.trim()
          ? issuerRaw.branchLocation
          : null,
    },
    customerSnapshot: {
      customerId: String(
        customerRaw.customerId ?? invoiceData.customerId ?? ''
      ),
      fullName: String(customerRaw.fullName ?? ''),
    },
    lineItems: Array.isArray(invoiceData.lineItems)
      ? (invoiceData.lineItems as InvoiceLineItemSnapshot[])
      : [],
    subtotalMinor:
      typeof invoiceData.subtotalMinor === 'number'
        ? invoiceData.subtotalMinor
        : 0,
    discountTotalMinor:
      typeof invoiceData.discountTotalMinor === 'number'
        ? invoiceData.discountTotalMinor
        : 0,
    taxableTotalMinor:
      typeof invoiceData.taxableTotalMinor === 'number'
        ? invoiceData.taxableTotalMinor
        : 0,
    taxTotalMinor:
      typeof invoiceData.taxTotalMinor === 'number'
        ? invoiceData.taxTotalMinor
        : 0,
    taxSummary: Array.isArray(invoiceData.taxSummary)
      ? (invoiceData.taxSummary as TaxComponentSnapshot[])
      : [],
    totalMinor:
      typeof invoiceData.totalMinor === 'number' ? invoiceData.totalMinor : 0,
    sourceRef: (invoiceData.sourceRef as InvoiceSourceRef | null) ?? null,
    notes:
      typeof invoiceData.notes === 'string' && invoiceData.notes.trim()
        ? invoiceData.notes
        : null,
    backdated: Boolean(invoiceData.backdated),
    backdateReason:
      typeof invoiceData.backdateReason === 'string' &&
      invoiceData.backdateReason.trim()
        ? invoiceData.backdateReason
        : null,
    issuedByUid: String(invoiceData.issuedByUid ?? 'unknown'),
    issuedAt: toIsoString(invoiceData.issuedAt),
    status: projection.status,
    allocatedMinor: projection.allocatedMinor,
    creditedMinor: projection.creditedMinor,
    balanceDueMinor: projection.balanceDueMinor,
    version: projection.version,
    voidedAt: projection.voidedAt,
    voidedByUid: projection.voidedByUid,
    voidReason: projection.voidReason,
  };
}

export function mapLedgerEntry(
  tenantId: string,
  entryId: string,
  data: Record<string, unknown>
): LedgerEntryRecord {
  return {
    entryId,
    tenantId,
    branchId: String(data.branchId ?? ''),
    customerId: String(data.customerId ?? ''),
    accountKey: String(data.accountKey ?? ''),
    currency: String(data.currency ?? 'USD'),
    sequence: typeof data.sequence === 'number' ? data.sequence : 1,
    sourceType: String(data.sourceType ?? 'invoice_issued') as LedgerSourceType,
    sourceId: String(data.sourceId ?? ''),
    effectiveDate: String(data.effectiveDate ?? ''),
    postedAt: toIsoString(data.postedAt),
    actorUid: String(data.actorUid ?? 'unknown'),
    requestId: String(data.requestId ?? 'unknown'),
    description: String(data.description ?? ''),
    lines: Array.isArray(data.lines) ? (data.lines as LedgerEntryLine[]) : [],
  };
}

@Injectable()
export class BillingInvoiceRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  private async hydrateInvoiceProjections(
    tenantId: string,
    projections: Array<{ invoiceId: string; data: Record<string, unknown> }>
  ): Promise<InvoiceRecord[]> {
    if (projections.length === 0) {
      return [];
    }
    const db = this.firebase.firestore;
    const refs = projections.map((entry) =>
      db.doc(`tenants/${tenantId}/invoices/${entry.invoiceId}`)
    );
    const snaps = await db.getAll(...refs);
    const results: InvoiceRecord[] = [];
    for (let i = 0; i < projections.length; i += 1) {
      const snap = snaps[i];
      const proj = projections[i];
      if (!snap?.exists || !proj) {
        continue;
      }
      results.push(
        mapInvoiceWithProjection(
          tenantId,
          proj.invoiceId,
          snap.data() as Record<string, unknown>,
          mapInvoiceProjection(proj.invoiceId, proj.data)
        )
      );
    }
    return results;
  }

  async listInvoices(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    customerId?: string;
    status?: InvoiceStatus | 'open';
    q?: string;
    from?: string;
    to?: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: InvoiceRecord[]; nextCursor: string | null }> {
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
    const hasInvoiceFieldFilter = Boolean(
      normalizedQ.length > 0 || params.from || params.to
    );

    const statusMatches = (status: InvoiceStatus): boolean => {
      if (!params.status) {
        return true;
      }
      if (params.status === 'open') {
        return status === 'issued' || status === 'partially_paid';
      }
      return status === params.status;
    };

    if (hasInvoiceFieldFilter) {
      const invoicesPath = `tenants/${params.tenantId}/invoices`;
      let baseQuery: FirebaseFirestore.Query = db.collection(invoicesPath);
      if (params.branchId) {
        baseQuery = baseQuery.where('branchId', '==', params.branchId);
      }
      if (params.customerId) {
        baseQuery = baseQuery.where('customerId', '==', params.customerId);
      }
      baseQuery = baseQuery.orderBy('issuedAt', 'desc');

      const matched: InvoiceRecord[] = [];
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
            .doc(`${invoicesPath}/${lastCursorId}`)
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
          if (normalizedQ) {
            const invNum = String(data.invoiceNumber ?? '').toLowerCase();
            const custRaw = (data.customerSnapshot ?? {}) as Record<
              string,
              unknown
            >;
            const custName = String(custRaw.fullName ?? '').toLowerCase();
            if (
              !invNum.includes(normalizedQ) &&
              !custName.includes(normalizedQ)
            ) {
              return false;
            }
          }
          return true;
        });

        if (candidates.length === 0) {
          continue;
        }

        const projRefs = candidates.map((doc) =>
          db.doc(`tenants/${params.tenantId}/invoiceProjections/${doc.id}`)
        );
        const projSnaps = await db.getAll(...projRefs);
        for (let i = 0; i < candidates.length; i += 1) {
          const doc = candidates[i]!;
          const projSnap = projSnaps[i];
          if (!projSnap?.exists) {
            continue;
          }
          const proj = mapInvoiceProjection(
            doc.id,
            projSnap.data() as Record<string, unknown>
          );
          if (!statusMatches(proj.status)) {
            continue;
          }
          matched.push(
            mapInvoiceWithProjection(
              params.tenantId,
              doc.id,
              doc.data() as Record<string, unknown>,
              proj
            )
          );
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
          ? (items[items.length - 1]?.invoiceId ?? null)
          : null,
      };
    }

    const collectionPath = `tenants/${params.tenantId}/invoiceProjections`;
    let query: FirebaseFirestore.Query = db.collection(collectionPath);

    if (params.branchId) {
      query = query.where('branchId', '==', params.branchId);
    }
    if (params.customerId) {
      query = query.where('customerId', '==', params.customerId);
    }
    if (params.status === 'open') {
      query = query.where('status', 'in', ['issued', 'partially_paid']);
    } else if (params.status) {
      query = query.where('status', '==', params.status);
    }
    query = query.orderBy('issuedAt', 'desc');

    const paged = await paginateFilteredFirestoreQuery({
      firestore: db,
      baseQuery: query,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => ({
        invoiceId: id,
        branchId: String(data.branchId ?? ''),
        customerId: String(data.customerId ?? ''),
        status: parseInvoiceStatus(data.status),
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
        if (!statusMatches(item.status)) {
          return false;
        }
        return true;
      },
      getItemId: (item) => item.invoiceId,
      exactBatchSize:
        params.actorScope.type === 'tenant' || Boolean(params.branchId),
    });

    const items = await this.hydrateInvoiceProjections(
      params.tenantId,
      paged.items
    );
    return { items, nextCursor: paged.nextCursor };
  }

  async getInvoicesSummary(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
  }): Promise<{
    openInvoiceCount: number;
    paidInvoiceCount: number;
    voidInvoiceCount: number;
    totalInvoiceCount: number;
    openReceivablesByCurrency: Array<{
      currency: string;
      amountMinor: number;
    }>;
  }> {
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
    const collectionRef = db.collection(
      `tenants/${params.tenantId}/invoiceProjections`
    );
    const scopedQueries = buildBranchScopedQueries({
      baseQuery: collectionRef,
      actorScope: params.actorScope,
      branchId: params.branchId,
    });
    if (scopedQueries.length === 0) {
      return {
        openInvoiceCount: 0,
        paidInvoiceCount: 0,
        voidInvoiceCount: 0,
        totalInvoiceCount: 0,
        openReceivablesByCurrency: [],
      };
    }

    const [branchesSnap, totalInvoiceCount, voidInvoiceCount, openAggregate] =
      await Promise.all([
        db.collection(`tenants/${params.tenantId}/branches`).get(),
        countAcrossQueries(scopedQueries),
        countAcrossQueries(
          scopedQueries.map((q) => q.where('status', '==', 'void'))
        ),
        countAndSumAcrossQueries(
          scopedQueries.map((q) => q.where('balanceDueMinor', '>', 0)),
          'balanceDueMinor'
        ),
      ]);

    const openInvoiceCount = openAggregate.count;
    const paidInvoiceCount = Math.max(
      0,
      totalInvoiceCount - voidInvoiceCount - openInvoiceCount
    );

    if (openInvoiceCount === 0) {
      return {
        openInvoiceCount: 0,
        paidInvoiceCount,
        voidInvoiceCount,
        totalInvoiceCount,
        openReceivablesByCurrency: [],
      };
    }

    const knownCurrencies = new Set<string>();
    for (const doc of branchesSnap.docs) {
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
      const currency = String(doc.get('currency') ?? 'USD')
        .trim()
        .toUpperCase();
      if (currency) {
        knownCurrencies.add(currency);
      }
    }

    const sortedCurrencies = Array.from(knownCurrencies).sort((a, b) =>
      a.localeCompare(b)
    );
    const currencyResults = await Promise.all(
      sortedCurrencies.map(async (currency) => {
        const agg = await countAndSumAcrossQueries(
          scopedQueries.map((q) =>
            q.where('currency', '==', currency).where('balanceDueMinor', '>', 0)
          ),
          'balanceDueMinor'
        );
        return { currency, count: agg.count, amountMinor: agg.sum };
      })
    );

    const accountedOpenCount = currencyResults.reduce(
      (sum, entry) => sum + entry.count,
      0
    );

    let openReceivablesByCurrency: Array<{
      currency: string;
      amountMinor: number;
    }>;

    if (accountedOpenCount === openInvoiceCount) {
      openReceivablesByCurrency = currencyResults
        .filter((entry) => entry.count > 0 && entry.amountMinor > 0)
        .map(({ currency, amountMinor }) => ({ currency, amountMinor }));
    } else {
      const openSnaps = await Promise.all(
        scopedQueries.map((q) => q.where('balanceDueMinor', '>', 0).get())
      );
      const receivablesMap = new Map<string, number>();
      for (const snap of openSnaps) {
        for (const doc of snap.docs) {
          const status = parseInvoiceStatus(doc.get('status'));
          const balanceDueMinor = Number(doc.get('balanceDueMinor') ?? 0);
          if (status === 'void' || balanceDueMinor <= 0) {
            continue;
          }
          const currency = String(doc.get('currency') ?? 'USD').toUpperCase();
          receivablesMap.set(
            currency,
            safeAddMinor(receivablesMap.get(currency) ?? 0, balanceDueMinor)
          );
        }
      }
      openReceivablesByCurrency = Array.from(receivablesMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([currency, amountMinor]) => ({ currency, amountMinor }));
    }

    return {
      openInvoiceCount,
      paidInvoiceCount,
      voidInvoiceCount,
      totalInvoiceCount,
      openReceivablesByCurrency,
    };
  }

  async listInvoicesForSelf(params: {
    tenantId: string;
    customerId: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: InvoiceRecord[]; nextCursor: string | null }> {
    const db = this.firebase.firestore;
    const collectionPath = `tenants/${params.tenantId}/invoiceProjections`;
    const query = db
      .collection(collectionPath)
      .where('customerId', '==', params.customerId)
      .orderBy('issuedAt', 'desc');

    const paged = await paginateFirestoreQuery({
      firestore: db,
      query,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      validateCursor: (snap) => snap.get('customerId') === params.customerId,
      mapDoc: (id, data) => ({ invoiceId: id, data }),
    });

    const items = await this.hydrateInvoiceProjections(
      params.tenantId,
      paged.items
    );
    return { items, nextCursor: paged.nextCursor };
  }

  async getInvoice(params: {
    tenantId: string;
    invoiceId: string;
    actorScope: TenantScope;
  }): Promise<InvoiceRecord> {
    const db = this.firebase.firestore;
    const [invoiceSnap, projSnap] = await Promise.all([
      db.doc(`tenants/${params.tenantId}/invoices/${params.invoiceId}`).get(),
      db
        .doc(
          `tenants/${params.tenantId}/invoiceProjections/${params.invoiceId}`
        )
        .get(),
    ]);

    if (!invoiceSnap.exists || !projSnap.exists) {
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

    return mapInvoiceWithProjection(
      params.tenantId,
      invoiceSnap.id,
      invoiceSnap.data() as Record<string, unknown>,
      mapInvoiceProjection(
        projSnap.id,
        projSnap.data() as Record<string, unknown>
      )
    );
  }

  async issueInvoice(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    input: {
      customerId: string;
      effectiveDate?: string;
      dueDate?: string;
      backdateReason?: string;
      invoicePrefix?: string;
      lineItems: InvoiceLineItemInput[];
      sourceRef?: InvoiceSourceRef | null;
      notes?: string | null;
    };
  }): Promise<{ invoice: InvoiceRecord; replayed: boolean }> {
    let totals: ReturnType<typeof calculateInvoiceTotals>;
    try {
      totals = calculateInvoiceTotals(params.input.lineItems);
    } catch (error) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message:
          error instanceof Error ? error.message : 'Invalid invoice line items',
      });
    }

    const db = this.firebase.firestore;
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey: 'POST /v1/tenants/:tenantId/billing/invoices',
      scopeId: params.tenantId,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash(params.input);
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);
    const customerRef = db.doc(
      `tenants/${params.tenantId}/customers/${params.input.customerId}`
    );
    const sourceLockId = params.input.sourceRef
      ? buildBillingSourceLockId(params.input.sourceRef)
      : null;
    const sourceLockRef = sourceLockId
      ? db.doc(`tenants/${params.tenantId}/billingSourceLocks/${sourceLockId}`)
      : null;

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:invoices:write'
      );

      const [idemSnap, customerSnap, sourceLockSnap] = await Promise.all([
        tx.get(idemRef),
        tx.get(customerRef),
        sourceLockRef ? tx.get(sourceLockRef) : Promise.resolve(null),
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
        const stored = idemData.responseBody as { invoice: InvoiceRecord };
        return { invoice: stored.invoice, replayed: true };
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
          message: 'Cannot issue an invoice for an archived customer',
        });
      }

      if (sourceLockSnap?.exists) {
        throw new ConflictException({
          code: 'DUPLICATE_BILLING_SOURCE',
          message:
            'An active invoice already exists for this billable resource/cycle',
        });
      }

      const actorIsOwner = actor.role.isSystem && actor.role.roleId === 'owner';
      if (totals.discountTotalMinor > 0) {
        const canDiscount =
          actorIsOwner ||
          actor.role.permissions.includes('tenant:billing_discounts:apply');
        if (!canDiscount) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message:
              'Applying discounts requires tenant:billing_discounts:apply permission',
          });
        }
      }

      const branchRef = db.doc(
        `tenants/${params.tenantId}/branches/${branchId}`
      );
      const branchSnap = await tx.get(branchRef);
      if (!branchSnap.exists || branchSnap.get('status') !== 'active') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Customer branch must be active to issue an invoice',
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
      const branchCode = String(branchSnap.get('code') ?? branchId.slice(0, 6));
      const branchName = String(branchSnap.get('name') ?? '');
      const branchLocation =
        typeof branchSnap.get('location') === 'string' &&
        String(branchSnap.get('location')).trim()
          ? String(branchSnap.get('location'))
          : null;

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
              'Backdating invoices requires tenant:billing_backdate:record permission',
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

      const dueDate = params.input.dueDate ?? datePolicy.effectiveDate;
      if (dueDate < datePolicy.effectiveDate) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'dueDate cannot be earlier than effectiveDate',
        });
      }

      const yearMonth = datePolicy.effectiveDate.slice(0, 7).replace('-', '');
      const invoicePrefix = (params.input.invoicePrefix ?? 'INV').toUpperCase();
      const sequenceKey = `${branchId}__${invoicePrefix}__${yearMonth}`;
      const sequenceRef = db.doc(
        `tenants/${params.tenantId}/billingSequences/${sequenceKey}`
      );
      const accountKey = buildCustomerBillingAccountKey(
        params.input.customerId,
        branchId,
        currency
      );
      const accountRef = db.doc(
        `tenants/${params.tenantId}/customerBillingAccounts/${accountKey}`
      );

      const [sequenceSnap, accountSnap] = await Promise.all([
        tx.get(sequenceRef),
        tx.get(accountRef),
      ]);

      const nextSequence =
        (sequenceSnap.exists &&
        typeof sequenceSnap.get('lastSequence') === 'number'
          ? (sequenceSnap.get('lastSequence') as number)
          : 0) + 1;

      const invoiceNumber = formatSequentialInvoiceNumber({
        prefix: invoicePrefix,
        branchCode,
        effectiveDate: datePolicy.effectiveDate,
        sequence: nextSequence,
      });
      const invoiceNumberIndexRef = db.doc(
        `tenants/${params.tenantId}/billingInvoiceNumberIndex/${invoiceNumber}`
      );
      const invoiceNumberIndexSnap = await tx.get(invoiceNumberIndexRef);
      if (invoiceNumberIndexSnap.exists) {
        throw new ConflictException({
          code: 'INVOICE_NUMBER_COLLISION',
          message: 'Generated invoice number already exists',
        });
      }

      const invoiceId = randomUUID();
      const auditId = randomUUID();
      const invoiceRef = db.doc(
        `tenants/${params.tenantId}/invoices/${invoiceId}`
      );
      const projectionRef = db.doc(
        `tenants/${params.tenantId}/invoiceProjections/${invoiceId}`
      );

      const prevAccount = accountSnap.exists
        ? (accountSnap.data() as Record<string, unknown>)
        : {};
      const nextLedgerSequence =
        (typeof prevAccount.ledgerSequence === 'number'
          ? prevAccount.ledgerSequence
          : 0) + (totals.totalMinor > 0 ? 1 : 0);
      const nextAccountVersion =
        (typeof prevAccount.version === 'number' ? prevAccount.version : 0) + 1;

      const invoiceDoc = {
        invoiceId,
        invoiceNumber,
        tenantId: params.tenantId,
        branchId,
        branchTimeZone,
        customerId: params.input.customerId,
        accountKey,
        currency,
        effectiveDate: datePolicy.effectiveDate,
        dueDate,
        recognitionEndDate: computeInvoiceRecognitionEndDate({
          effectiveDate: datePolicy.effectiveDate,
          sourceRef: params.input.sourceRef ?? null,
          lineItems: totals.lineItems,
        }),
        hasRecognitionEndDate: true,
        issuerSnapshot: {
          tenantName: actor.tenant.name,
          branchName,
          branchCode,
          branchLocation,
        },
        customerSnapshot: {
          customerId: params.input.customerId,
          fullName: String(customerSnap.get('fullName') ?? ''),
        },
        lineItems: totals.lineItems,
        subtotalMinor: totals.subtotalMinor,
        discountTotalMinor: totals.discountTotalMinor,
        taxableTotalMinor: totals.taxableTotalMinor,
        taxTotalMinor: totals.taxTotalMinor,
        taxSummary: totals.taxSummary,
        totalMinor: totals.totalMinor,
        sourceRef: params.input.sourceRef ?? null,
        notes:
          typeof params.input.notes === 'string' && params.input.notes.trim()
            ? params.input.notes.trim()
            : null,
        backdated: datePolicy.backdated,
        backdateReason,
        issuedByUid: params.actorUid,
        issuedAt: now,
      };

      const initialStatus: InvoiceStatus =
        totals.totalMinor === 0 ? 'paid' : 'issued';
      const projectionDoc = {
        invoiceId,
        tenantId: params.tenantId,
        branchId,
        customerId: params.input.customerId,
        accountKey,
        currency,
        effectiveDate: datePolicy.effectiveDate,
        issuedAt: now,
        status: initialStatus,
        allocatedMinor: 0,
        creditedMinor: 0,
        balanceDueMinor: totals.totalMinor,
        version: 1,
        voidedAt: null,
        voidedByUid: null,
        voidReason: null,
        updatedAt: now,
      };

      const invoiceRecord = mapInvoiceWithProjection(
        params.tenantId,
        invoiceId,
        invoiceDoc,
        mapInvoiceProjection(invoiceId, projectionDoc)
      );

      tx.set(sequenceRef, {
        sequenceKey,
        tenantId: params.tenantId,
        branchId,
        yearMonth,
        lastSequence: nextSequence,
        updatedAt: now,
      });
      tx.create(invoiceNumberIndexRef, {
        invoiceNumber,
        invoiceId,
        branchId,
        createdAt: now,
      });
      if (sourceLockRef && params.input.sourceRef) {
        tx.create(sourceLockRef, {
          lockId: sourceLockId,
          invoiceId,
          sourceRef: params.input.sourceRef,
          createdAt: now,
        });
      }
      tx.create(invoiceRef, invoiceDoc);
      tx.create(projectionRef, projectionDoc);

      tx.set(accountRef, {
        accountKey,
        tenantId: params.tenantId,
        customerId: params.input.customerId,
        branchId,
        currency,
        receivableMinor: safeAddMinor(
          typeof prevAccount.receivableMinor === 'number'
            ? prevAccount.receivableMinor
            : 0,
          totals.totalMinor
        ),
        creditBalanceMinor:
          typeof prevAccount.creditBalanceMinor === 'number'
            ? prevAccount.creditBalanceMinor
            : 0,
        deferredRevenueMinor: safeAddMinor(
          typeof prevAccount.deferredRevenueMinor === 'number'
            ? prevAccount.deferredRevenueMinor
            : 0,
          totals.taxableTotalMinor
        ),
        earnedRevenueMinor:
          typeof prevAccount.earnedRevenueMinor === 'number'
            ? prevAccount.earnedRevenueMinor
            : 0,
        taxLiabilityMinor: safeAddMinor(
          typeof prevAccount.taxLiabilityMinor === 'number'
            ? prevAccount.taxLiabilityMinor
            : 0,
          totals.taxTotalMinor
        ),
        cashCollectedMinor:
          typeof prevAccount.cashCollectedMinor === 'number'
            ? prevAccount.cashCollectedMinor
            : 0,
        cashRefundedMinor:
          typeof prevAccount.cashRefundedMinor === 'number'
            ? prevAccount.cashRefundedMinor
            : 0,
        totalInvoicedMinor: safeAddMinor(
          typeof prevAccount.totalInvoicedMinor === 'number'
            ? prevAccount.totalInvoicedMinor
            : 0,
          totals.totalMinor
        ),
        totalCreditedMinor:
          typeof prevAccount.totalCreditedMinor === 'number'
            ? prevAccount.totalCreditedMinor
            : 0,
        ledgerSequence: nextLedgerSequence,
        version: nextAccountVersion,
        updatedAt: now,
      });

      if (totals.totalMinor > 0) {
        const entryId = randomUUID();
        const lines = buildInvoiceIssuedJournalLines({
          invoiceId,
          taxableTotalMinor: totals.taxableTotalMinor,
          taxSummary: totals.taxSummary,
          totalMinor: totals.totalMinor,
        });
        tx.create(
          db.doc(`tenants/${params.tenantId}/ledgerEntries/${entryId}`),
          {
            entryId,
            tenantId: params.tenantId,
            branchId,
            customerId: params.input.customerId,
            accountKey,
            currency,
            sequence: nextLedgerSequence,
            sourceType: 'invoice_issued' as const,
            sourceId: invoiceId,
            effectiveDate: datePolicy.effectiveDate,
            postedAt: now,
            actorUid: params.actorUid,
            requestId: params.requestId,
            description: `Invoice ${invoiceNumber} issued`,
            lines,
          }
        );
      }

      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 201,
        responseBody: { invoice: invoiceRecord },
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });

      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'billing.invoice_issued',
        targetType: 'invoice',
        targetId: invoiceId,
        requestId: params.requestId,
        metadata: {
          actorRole: actor.role.roleId,
          branchId,
          customerId: params.input.customerId,
          invoiceNumber,
          currency,
          totalMinor: totals.totalMinor,
          taxableTotalMinor: totals.taxableTotalMinor,
          taxTotalMinor: totals.taxTotalMinor,
          discountTotalMinor: totals.discountTotalMinor,
          sourceRef: params.input.sourceRef ?? null,
          effectiveDate: datePolicy.effectiveDate,
          backdated: datePolicy.backdated,
          hasBackdateReason: backdateReason !== null,
        },
        createdAt: now,
      });

      return { invoice: invoiceRecord, replayed: false };
    });
  }

  async listLedgerEntries(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    customerId?: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: LedgerEntryRecord[]; nextCursor: string | null }> {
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
    const collectionPath = `tenants/${params.tenantId}/ledgerEntries`;
    let query: FirebaseFirestore.Query = db.collection(collectionPath);

    if (params.branchId) {
      query = query.where('branchId', '==', params.branchId);
    }
    if (params.customerId) {
      query = query.where('customerId', '==', params.customerId);
    }
    query = query.orderBy('postedAt', 'desc');

    const paged = await paginateFilteredFirestoreQuery({
      firestore: db,
      baseQuery: query,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => mapLedgerEntry(params.tenantId, id, data),
      isAuthorized: (entry) =>
        scopeCovers(params.actorScope, {
          type: 'branches',
          branchIds: [entry.branchId],
        }),
      matchesFilter: (entry) => {
        if (params.branchId && entry.branchId !== params.branchId) {
          return false;
        }
        if (params.customerId && entry.customerId !== params.customerId) {
          return false;
        }
        return true;
      },
      getItemId: (entry) => entry.entryId,
    });

    if (paged.items.length === 0) {
      return paged;
    }

    const { customers } = await loadCustomerAndBranchIdentityMap(
      db,
      params.tenantId,
      paged.items.map((entry) => entry.customerId),
      []
    );

    return {
      items: paged.items.map((entry) => ({
        ...entry,
        customerName: customers.get(entry.customerId)?.fullName ?? null,
      })),
      nextCursor: paged.nextCursor,
    };
  }

  async reconstructAccountBalance(params: {
    tenantId: string;
    customerId: string;
    actorScope: TenantScope;
    branchId?: string;
    asOfDate?: string;
  }): Promise<ReconstructedAccountBalance> {
    const db = this.firebase.firestore;
    const customerSnap = await db
      .doc(`tenants/${params.tenantId}/customers/${params.customerId}`)
      .get();

    if (!customerSnap.exists) {
      if (params.actorScope.type !== 'tenant') {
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

    const branchId =
      params.branchId ?? String(customerSnap.get('branchId') ?? '');
    if (
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Customer branch is outside caller scope',
      });
    }

    const branchSnap = await db
      .doc(`tenants/${params.tenantId}/branches/${branchId}`)
      .get();
    const currency = branchSnap.exists
      ? String(branchSnap.get('currency') ?? 'USD').toUpperCase()
      : 'USD';
    const accountKey = buildCustomerBillingAccountKey(
      params.customerId,
      branchId,
      currency
    );

    const ledgerSnap = await db
      .collection(`tenants/${params.tenantId}/ledgerEntries`)
      .where('accountKey', '==', accountKey)
      .orderBy('sequence', 'asc')
      .get();

    const entries = ledgerSnap.docs.map((doc) =>
      mapLedgerEntry(
        params.tenantId,
        doc.id,
        doc.data() as Record<string, unknown>
      )
    );

    return reconstructBalancesFromLedger({
      accountKey,
      customerId: params.customerId,
      branchId,
      currency,
      entries,
      asOfDate: params.asOfDate ?? null,
    });
  }
}
