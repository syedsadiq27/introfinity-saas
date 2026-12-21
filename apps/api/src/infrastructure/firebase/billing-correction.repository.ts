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
  buildCreditNoteJournalLines,
  buildCustomerBillingAccountKey,
  buildExternalReferenceKey,
  buildInvoiceVoidJournalLines,
  buildPaymentReversedJournalLines,
  buildRefundJournalLines,
  calculateProportionalCreditTaxReversal,
  evaluateClericalReversalWindow,
  evaluateEffectiveDatePolicy,
  formatSequentialInvoiceNumber,
  safeAddMinor,
  safeSubMinor,
} from '../../business/billing/billing-policy';
import type {
  CreditNoteRecord,
  InvoiceRecord,
  InvoiceSourceRef,
  InvoiceStatus,
  PaymentMethod,
  PaymentRecord,
  RefundRecord,
  TaxComponentSnapshot,
} from '../../business/billing/billing.types';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import {
  computeCanonicalRequestHash,
  computeIdempotencyScopeHash,
} from '../../foundation/tenants/tenant-policy';
import { mapInvoiceWithProjection } from './billing-invoice.repository';
import { mapPaymentWithProjection } from './billing-payment.repository';
import { FirebaseService } from './firebase.service';
import {
  IDEMPOTENCY_TTL_MS,
  isActiveIdempotencyRecord,
  loadCustomerAndBranchIdentityMap,
  paginateFilteredFirestoreQuery,
  revalidateTenantActorInTransaction,
  toIsoString,
} from './firestore-helpers';

function mapCreditNote(
  tenantId: string,
  creditNoteId: string,
  data: Record<string, unknown>
): CreditNoteRecord {
  return {
    creditNoteId,
    creditNoteNumber: String(data.creditNoteNumber ?? ''),
    tenantId,
    branchId: String(data.branchId ?? ''),
    branchTimeZone: String(data.branchTimeZone ?? 'UTC'),
    customerId: String(data.customerId ?? ''),
    accountKey: String(data.accountKey ?? ''),
    currency: String(data.currency ?? 'USD'),
    originalInvoiceId: String(data.originalInvoiceId ?? ''),
    originalInvoiceNumber: String(data.originalInvoiceNumber ?? ''),
    effectiveDate: String(data.effectiveDate ?? ''),
    netMinor: typeof data.netMinor === 'number' ? data.netMinor : 0,
    taxMinor: typeof data.taxMinor === 'number' ? data.taxMinor : 0,
    taxComponents: Array.isArray(data.taxComponents)
      ? (data.taxComponents as TaxComponentSnapshot[])
      : [],
    totalMinor: typeof data.totalMinor === 'number' ? data.totalMinor : 0,
    unpaidReductionMinor:
      typeof data.unpaidReductionMinor === 'number'
        ? data.unpaidReductionMinor
        : 0,
    creditCreatedMinor:
      typeof data.creditCreatedMinor === 'number' ? data.creditCreatedMinor : 0,
    reason: String(data.reason ?? ''),
    issuedByUid: String(data.issuedByUid ?? 'unknown'),
    issuedAt: toIsoString(data.issuedAt),
  };
}

function mapRefund(
  tenantId: string,
  refundId: string,
  data: Record<string, unknown>
): RefundRecord {
  return {
    refundId,
    tenantId,
    branchId: String(data.branchId ?? ''),
    branchTimeZone: String(data.branchTimeZone ?? 'UTC'),
    customerId: String(data.customerId ?? ''),
    accountKey: String(data.accountKey ?? ''),
    currency: String(data.currency ?? 'USD'),
    paymentId: String(data.paymentId ?? ''),
    originalExternalTransactionId:
      typeof data.originalExternalTransactionId === 'string' &&
      data.originalExternalTransactionId.trim()
        ? data.originalExternalTransactionId
        : null,
    creditNoteId:
      typeof data.creditNoteId === 'string' && data.creditNoteId.trim()
        ? data.creditNoteId
        : null,
    amountMinor: typeof data.amountMinor === 'number' ? data.amountMinor : 0,
    method: String(data.method ?? 'cash') as PaymentMethod,
    providerScope:
      typeof data.providerScope === 'string' && data.providerScope.trim()
        ? data.providerScope
        : null,
    externalRefundRef:
      typeof data.externalRefundRef === 'string' &&
      data.externalRefundRef.trim()
        ? data.externalRefundRef
        : null,
    effectiveDate: String(data.effectiveDate ?? ''),
    backdated: Boolean(data.backdated),
    backdateReason:
      typeof data.backdateReason === 'string' && data.backdateReason.trim()
        ? data.backdateReason
        : null,
    reason: String(data.reason ?? ''),
    issuedByUid: String(data.issuedByUid ?? 'unknown'),
    postedAt: toIsoString(data.postedAt),
  };
}

@Injectable()
export class BillingCorrectionRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  async voidInvoice(params: {
    tenantId: string;
    invoiceId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    reason: string;
  }): Promise<{ invoice: InvoiceRecord; replayed: boolean }> {
    const db = this.firebase.firestore;
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey: 'POST /v1/tenants/:tenantId/billing/invoices/:invoiceId/void',
      scopeId: `${params.tenantId}:${params.invoiceId}`,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({ reason: params.reason });
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);
    const invoiceRef = db.doc(
      `tenants/${params.tenantId}/invoices/${params.invoiceId}`
    );
    const projRef = db.doc(
      `tenants/${params.tenantId}/invoiceProjections/${params.invoiceId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:invoices:void'
      );

      const [idemSnap, invoiceSnap, projSnap] = await Promise.all([
        tx.get(idemRef),
        tx.get(invoiceRef),
        tx.get(projRef),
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

      if (!invoiceSnap.exists || !projSnap.exists) {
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

      const invoiceData = invoiceSnap.data() as Record<string, unknown>;
      const projData = projSnap.data() as Record<string, unknown>;
      const branchId = String(invoiceData.branchId ?? '');
      const customerId = String(invoiceData.customerId ?? '');
      const currency = String(invoiceData.currency ?? 'USD');
      const branchTimeZone = String(invoiceData.branchTimeZone ?? 'UTC');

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

      if (projData.status === 'void') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Invoice is already void',
        });
      }
      const allocatedMinor = Number(projData.allocatedMinor ?? 0);
      const creditedMinor = Number(projData.creditedMinor ?? 0);
      if (allocatedMinor > 0 || creditedMinor > 0) {
        throw new ConflictException({
          code: 'CONFLICT',
          message:
            'Invoices with payments or credit notes cannot be voided; use a credit note or refund instead',
        });
      }

      const accountKey = buildCustomerBillingAccountKey(
        customerId,
        branchId,
        currency
      );
      const accountRef = db.doc(
        `tenants/${params.tenantId}/customerBillingAccounts/${accountKey}`
      );
      const sourceRef =
        (invoiceData.sourceRef as InvoiceSourceRef | null) ?? null;
      const sourceLockRef = sourceRef
        ? db.doc(
            `tenants/${params.tenantId}/billingSourceLocks/${buildBillingSourceLockId(sourceRef)}`
          )
        : null;

      const [accountSnap, sourceLockSnap] = await Promise.all([
        tx.get(accountRef),
        sourceLockRef ? tx.get(sourceLockRef) : Promise.resolve(null),
      ]);

      const totalMinor = Number(invoiceData.totalMinor ?? 0);
      const taxableTotalMinor = Number(invoiceData.taxableTotalMinor ?? 0);
      const taxTotalMinor = Number(invoiceData.taxTotalMinor ?? 0);
      const taxSummary = Array.isArray(invoiceData.taxSummary)
        ? (invoiceData.taxSummary as TaxComponentSnapshot[])
        : [];
      const effectiveDate = evaluateEffectiveDatePolicy({
        branchTimeZone,
        now: now.toDate(),
      }).effectiveDate;

      const prevAccount = accountSnap.exists
        ? (accountSnap.data() as Record<string, unknown>)
        : {};
      const nextLedgerSequence =
        (typeof prevAccount.ledgerSequence === 'number'
          ? prevAccount.ledgerSequence
          : 0) + (totalMinor > 0 ? 1 : 0);
      const nextVersion = Number(projData.version ?? 1) + 1;

      const updatedProjection = {
        ...projData,
        status: 'void' as const,
        balanceDueMinor: 0,
        version: nextVersion,
        voidedAt: now,
        voidedByUid: params.actorUid,
        voidReason: params.reason,
        updatedAt: now,
      };

      const invoiceRecord = mapInvoiceWithProjection(
        params.tenantId,
        params.invoiceId,
        invoiceData,
        {
          invoiceId: params.invoiceId,
          status: 'void',
          allocatedMinor: 0,
          creditedMinor: 0,
          balanceDueMinor: 0,
          version: nextVersion,
          voidedAt: now.toDate().toISOString(),
          voidedByUid: params.actorUid,
          voidReason: params.reason,
          updatedAt: now.toDate().toISOString(),
        }
      );

      tx.update(projRef, updatedProjection);
      if (sourceLockRef && sourceLockSnap?.exists) {
        tx.delete(sourceLockRef);
      }

      tx.set(accountRef, {
        ...prevAccount,
        accountKey,
        tenantId: params.tenantId,
        customerId,
        branchId,
        currency,
        receivableMinor: safeSubMinor(
          Number(prevAccount.receivableMinor ?? 0),
          totalMinor
        ),
        deferredRevenueMinor: safeSubMinor(
          Number(prevAccount.deferredRevenueMinor ?? 0),
          taxableTotalMinor
        ),
        taxLiabilityMinor: safeSubMinor(
          Number(prevAccount.taxLiabilityMinor ?? 0),
          taxTotalMinor
        ),
        totalInvoicedMinor: safeSubMinor(
          Number(prevAccount.totalInvoicedMinor ?? 0),
          totalMinor
        ),
        ledgerSequence: nextLedgerSequence,
        version: Number(prevAccount.version ?? 0) + 1,
        updatedAt: now,
      });

      if (totalMinor > 0) {
        const entryId = randomUUID();
        const lines = buildInvoiceVoidJournalLines({
          invoiceId: params.invoiceId,
          taxableTotalMinor,
          taxSummary,
          totalMinor,
        });
        tx.create(
          db.doc(`tenants/${params.tenantId}/ledgerEntries/${entryId}`),
          {
            entryId,
            tenantId: params.tenantId,
            branchId,
            customerId,
            accountKey,
            currency,
            sequence: nextLedgerSequence,
            sourceType: 'invoice_voided' as const,
            sourceId: params.invoiceId,
            effectiveDate,
            postedAt: now,
            actorUid: params.actorUid,
            requestId: params.requestId,
            description: `Invoice ${String(invoiceData.invoiceNumber ?? params.invoiceId)} voided`,
            lines,
          }
        );
      }

      const auditId = randomUUID();
      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 200,
        responseBody: { invoice: invoiceRecord },
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'billing.invoice_voided',
        targetType: 'invoice',
        targetId: params.invoiceId,
        requestId: params.requestId,
        metadata: {
          actorRole: actor.role.roleId,
          branchId,
          customerId,
          invoiceNumber: String(invoiceData.invoiceNumber ?? ''),
          currency,
          totalMinor,
          effectiveDate,
          hasReason: true,
        },
        createdAt: now,
      });

      return { invoice: invoiceRecord, replayed: false };
    });
  }

  async reversePayment(params: {
    tenantId: string;
    paymentId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    reason: string;
  }): Promise<{ payment: PaymentRecord; replayed: boolean }> {
    const db = this.firebase.firestore;
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey:
        'POST /v1/tenants/:tenantId/billing/payments/:paymentId/reverse',
      scopeId: `${params.tenantId}:${params.paymentId}`,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({ reason: params.reason });
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);
    const paymentRef = db.doc(
      `tenants/${params.tenantId}/payments/${params.paymentId}`
    );
    const paymentProjRef = db.doc(
      `tenants/${params.tenantId}/paymentProjections/${params.paymentId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:payments:reverse'
      );

      const [idemSnap, paymentSnap, paymentProjSnap, allocSnap] =
        await Promise.all([
          tx.get(idemRef),
          tx.get(paymentRef),
          tx.get(paymentProjRef),
          tx.get(
            db
              .collection(`tenants/${params.tenantId}/paymentAllocations`)
              .where('paymentId', '==', params.paymentId)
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
        const stored = idemData.responseBody as { payment: PaymentRecord };
        return { payment: stored.payment, replayed: true };
      }

      if (!paymentSnap.exists || !paymentProjSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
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

      const paymentData = paymentSnap.data() as Record<string, unknown>;
      const projData = paymentProjSnap.data() as Record<string, unknown>;
      const branchId = String(paymentData.branchId ?? '');
      const customerId = String(paymentData.customerId ?? '');
      const currency = String(paymentData.currency ?? 'USD');
      const branchTimeZone = String(paymentData.branchTimeZone ?? 'UTC');

      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Payment is outside caller branch scope',
        });
      }

      if (projData.status === 'reversed') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Payment is already reversed',
        });
      }
      if (paymentData.gatewayConfirmed === true) {
        throw new ConflictException({
          code: 'REQUIRES_REFUND',
          message:
            'Confirmed external/gateway collections cannot be clerically reversed; use the credit note and refund workflow',
        });
      }
      const refundedMinor = Number(projData.refundedMinor ?? 0);
      if (refundedMinor > 0) {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Payments with existing refunds cannot be reversed',
        });
      }

      const postedAt = paymentData.postedAt;
      const postedAtMs =
        postedAt instanceof Timestamp
          ? postedAt.toMillis()
          : new Date(String(postedAt ?? 0)).getTime();
      const windowCheck = evaluateClericalReversalWindow({
        postedAtMs,
        nowMs: now.toMillis(),
      });
      if (!windowCheck.allowed) {
        throw new ConflictException({
          code: 'REVERSAL_WINDOW_EXCEEDED',
          message: `Clerical payment reversal is limited to ${windowCheck.maxWindowHours} hours after posting; use credit note/refund instead`,
        });
      }

      const accountKey = buildCustomerBillingAccountKey(
        customerId,
        branchId,
        currency
      );
      const accountRef = db.doc(
        `tenants/${params.tenantId}/customerBillingAccounts/${accountKey}`
      );
      const activeAllocations = allocSnap.docs
        .map((doc) => doc.data() as Record<string, unknown>)
        .filter((a) => a.kind === 'payment' && Number(a.amountMinor ?? 0) > 0);

      const extTxId =
        typeof paymentData.externalTransactionId === 'string' &&
        paymentData.externalTransactionId.trim()
          ? paymentData.externalTransactionId.trim()
          : null;
      const providerScope =
        typeof paymentData.providerScope === 'string' &&
        paymentData.providerScope.trim()
          ? paymentData.providerScope.trim()
          : null;
      const extRefDoc =
        extTxId && providerScope
          ? db.doc(
              `tenants/${params.tenantId}/billingExternalRefIndex/${buildExternalReferenceKey(providerScope, extTxId)}`
            )
          : null;

      const invoiceProjRefs = activeAllocations.map((a) => ({
        invoiceId: String(a.invoiceId ?? ''),
        amountMinor: Number(a.amountMinor ?? 0),
        projRef: db.doc(
          `tenants/${params.tenantId}/invoiceProjections/${String(a.invoiceId ?? '')}`
        ),
      }));

      const [accountSnap, extRefSnap, ...invoiceProjSnaps] = await Promise.all([
        tx.get(accountRef),
        extRefDoc ? tx.get(extRefDoc) : Promise.resolve(null),
        ...invoiceProjRefs.map((entry) => tx.get(entry.projRef)),
      ]);

      const prevAccount = accountSnap.exists
        ? (accountSnap.data() as Record<string, unknown>)
        : {};
      const unallocatedCreditMinor = Number(
        projData.unallocatedCreditMinor ?? 0
      );
      const paymentRemainingCreditMinor =
        typeof projData.remainingCreditMinor === 'number'
          ? projData.remainingCreditMinor
          : unallocatedCreditMinor;
      const currentCreditBalance = Number(prevAccount.creditBalanceMinor ?? 0);
      if (
        paymentRemainingCreditMinor < unallocatedCreditMinor ||
        unallocatedCreditMinor > currentCreditBalance
      ) {
        throw new ConflictException({
          code: 'CREDIT_ALREADY_CONSUMED',
          message:
            'Unallocated credit created by this payment has already been consumed or refunded',
        });
      }

      const amountMinor = Number(paymentData.amountMinor ?? 0);
      const totalAllocatedMinor = activeAllocations.reduce(
        (acc, a) => safeAddMinor(acc, Number(a.amountMinor ?? 0)),
        0
      );
      const effectiveDate = evaluateEffectiveDatePolicy({
        branchTimeZone,
        now: now.toDate(),
      }).effectiveDate;
      const nextLedgerSequence =
        (typeof prevAccount.ledgerSequence === 'number'
          ? prevAccount.ledgerSequence
          : 0) + 1;
      const nextPaymentVersion = Number(projData.version ?? 1) + 1;

      for (let i = 0; i < invoiceProjRefs.length; i += 1) {
        const meta = invoiceProjRefs[i]!;
        const invProjSnap = invoiceProjSnaps[i];
        if (!invProjSnap?.exists) {
          continue;
        }
        const prevAlloc = Number(invProjSnap.get('allocatedMinor') ?? 0);
        const prevBalance = Number(invProjSnap.get('balanceDueMinor') ?? 0);
        const nextAlloc = safeSubMinor(prevAlloc, meta.amountMinor);
        const nextBalance = safeAddMinor(prevBalance, meta.amountMinor);
        const nextStatus: InvoiceStatus =
          nextAlloc === 0 && Number(invProjSnap.get('creditedMinor') ?? 0) === 0
            ? 'issued'
            : nextBalance === 0
              ? 'paid'
              : 'partially_paid';

        tx.update(meta.projRef, {
          allocatedMinor: nextAlloc,
          balanceDueMinor: nextBalance,
          status: nextStatus,
          version: Number(invProjSnap.get('version') ?? 1) + 1,
          updatedAt: now,
        });

        const revAllocId = randomUUID();
        tx.create(
          db.doc(`tenants/${params.tenantId}/paymentAllocations/${revAllocId}`),
          {
            allocationId: revAllocId,
            tenantId: params.tenantId,
            branchId,
            customerId,
            accountKey,
            currency,
            kind: 'reversal' as const,
            invoiceId: meta.invoiceId,
            paymentId: params.paymentId,
            amountMinor: -meta.amountMinor,
            effectiveDate,
            postedAt: now,
            actorUid: params.actorUid,
          }
        );
      }

      if (extRefDoc && extRefSnap?.exists) {
        tx.update(extRefDoc, {
          status: 'reversed' as const,
          reversedAt: now,
          reversedByUid: params.actorUid,
          reverseReason: params.reason,
          updatedAt: now,
        });
      }

      tx.update(paymentProjRef, {
        status: 'reversed' as const,
        allocatedMinor: 0,
        unallocatedCreditMinor: 0,
        remainingCreditMinor: 0,
        version: nextPaymentVersion,
        reversedAt: now,
        reversedByUid: params.actorUid,
        reverseReason: params.reason,
        updatedAt: now,
      });

      tx.set(accountRef, {
        ...prevAccount,
        accountKey,
        tenantId: params.tenantId,
        customerId,
        branchId,
        currency,
        receivableMinor: safeAddMinor(
          Number(prevAccount.receivableMinor ?? 0),
          totalAllocatedMinor
        ),
        creditBalanceMinor: safeSubMinor(
          currentCreditBalance,
          unallocatedCreditMinor
        ),
        cashCollectedMinor: safeSubMinor(
          Number(prevAccount.cashCollectedMinor ?? 0),
          amountMinor
        ),
        ledgerSequence: nextLedgerSequence,
        version: Number(prevAccount.version ?? 0) + 1,
        updatedAt: now,
      });

      const entryId = randomUUID();
      const journalLines = buildPaymentReversedJournalLines({
        paymentId: params.paymentId,
        amountMinor,
        allocations: invoiceProjRefs.map((entry) => ({
          invoiceId: entry.invoiceId,
          amountMinor: entry.amountMinor,
        })),
        unallocatedCreditMinor,
      });
      tx.create(db.doc(`tenants/${params.tenantId}/ledgerEntries/${entryId}`), {
        entryId,
        tenantId: params.tenantId,
        branchId,
        customerId,
        accountKey,
        currency,
        sequence: nextLedgerSequence,
        sourceType: 'payment_reversed' as const,
        sourceId: params.paymentId,
        effectiveDate,
        postedAt: now,
        actorUid: params.actorUid,
        requestId: params.requestId,
        description: `Clerical reversal of payment ${params.paymentId}`,
        lines: journalLines,
      });

      const paymentRecord = mapPaymentWithProjection(
        params.tenantId,
        params.paymentId,
        paymentData,
        {
          paymentId: params.paymentId,
          status: 'reversed',
          allocatedMinor: 0,
          refundedMinor: 0,
          unallocatedCreditMinor: 0,
          version: nextPaymentVersion,
          reversedAt: now.toDate().toISOString(),
          reversedByUid: params.actorUid,
          reverseReason: params.reason,
          updatedAt: now.toDate().toISOString(),
        }
      );

      const auditId = randomUUID();
      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 200,
        responseBody: { payment: paymentRecord },
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'billing.payment_reversed',
        targetType: 'payment',
        targetId: params.paymentId,
        requestId: params.requestId,
        metadata: {
          actorRole: actor.role.roleId,
          branchId,
          customerId,
          currency,
          amountMinor,
          originalExternalTransactionId: extTxId,
          providerScope,
          allocatedInvoiceIds: invoiceProjRefs.map((e) => e.invoiceId),
          reopenedReceivableMinor: totalAllocatedMinor,
          reversedCreditMinor: unallocatedCreditMinor,
          effectiveDate,
          hasReason: true,
        },
        createdAt: now,
      });

      return { payment: paymentRecord, replayed: false };
    });
  }

  async issueCreditNote(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    input: {
      invoiceId: string;
      amountMinor: number;
      effectiveDate?: string;
      backdateReason?: string;
      reason: string;
    };
  }): Promise<{
    creditNote: CreditNoteRecord;
    invoiceBalanceDueMinor: number;
    customerCreditBalanceMinor: number;
    replayed: boolean;
  }> {
    const db = this.firebase.firestore;
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey: 'POST /v1/tenants/:tenantId/billing/credit-notes',
      scopeId: params.tenantId,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash(params.input);
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);
    const invoiceRef = db.doc(
      `tenants/${params.tenantId}/invoices/${params.input.invoiceId}`
    );
    const projRef = db.doc(
      `tenants/${params.tenantId}/invoiceProjections/${params.input.invoiceId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:credit_notes:issue'
      );

      const [idemSnap, invoiceSnap, projSnap] = await Promise.all([
        tx.get(idemRef),
        tx.get(invoiceRef),
        tx.get(projRef),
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
          creditNote: CreditNoteRecord;
          invoiceBalanceDueMinor: number;
          customerCreditBalanceMinor: number;
        };
        return { ...stored, replayed: true };
      }

      if (!invoiceSnap.exists || !projSnap.exists) {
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

      const invoiceData = invoiceSnap.data() as Record<string, unknown>;
      const projData = projSnap.data() as Record<string, unknown>;
      const branchId = String(invoiceData.branchId ?? '');
      const customerId = String(invoiceData.customerId ?? '');
      const currency = String(invoiceData.currency ?? 'USD');
      const branchTimeZone = String(invoiceData.branchTimeZone ?? 'UTC');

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
      if (projData.status === 'void') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Cannot issue a credit note for a void invoice',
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
              'Backdating credit notes requires tenant:billing_backdate:record permission',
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

      const invoiceTotalMinor = Number(invoiceData.totalMinor ?? 0);
      const invoiceTaxableTotalMinor = Number(
        invoiceData.taxableTotalMinor ?? 0
      );
      const invoiceTaxSummary = Array.isArray(invoiceData.taxSummary)
        ? (invoiceData.taxSummary as TaxComponentSnapshot[])
        : [];
      const priorCreditedMinor = Number(projData.creditedMinor ?? 0);
      const priorCreditedTaxableMinor = Number(
        projData.creditedTaxableMinor ?? 0
      );
      const priorCreditedTaxByCode = (projData.creditedTaxByCode ??
        {}) as Record<string, number>;

      let taxReversal: ReturnType<
        typeof calculateProportionalCreditTaxReversal
      >;
      try {
        taxReversal = calculateProportionalCreditTaxReversal({
          invoiceTotalMinor,
          invoiceTaxableTotalMinor,
          invoiceTaxSummary,
          priorCreditedTotalMinor: priorCreditedMinor,
          priorCreditedTaxableMinor,
          priorCreditedTaxByCode,
          creditTotalMinor: params.input.amountMinor,
        });
      } catch (error) {
        throw new ConflictException({
          code: 'OVER_CREDIT',
          message:
            error instanceof Error
              ? error.message
              : 'Credit note exceeds remaining creditable amount',
        });
      }

      const yearMonth = datePolicy.effectiveDate.slice(0, 7).replace('-', '');
      const seqKey = `CN_${branchId}_${yearMonth}`;
      const seqRef = db.doc(
        `tenants/${params.tenantId}/billingSequences/${seqKey}`
      );
      const accountKey = buildCustomerBillingAccountKey(
        customerId,
        branchId,
        currency
      );
      const accountRef = db.doc(
        `tenants/${params.tenantId}/customerBillingAccounts/${accountKey}`
      );
      const [seqSnap, accountSnap] = await Promise.all([
        tx.get(seqRef),
        tx.get(accountRef),
      ]);

      const nextSeq =
        (seqSnap.exists && typeof seqSnap.get('lastSequence') === 'number'
          ? (seqSnap.get('lastSequence') as number)
          : 0) + 1;
      const issuerRaw = (invoiceData.issuerSnapshot ?? {}) as Record<
        string,
        unknown
      >;
      const creditNoteNumber = formatSequentialInvoiceNumber({
        prefix: 'CN',
        branchCode: String(issuerRaw.branchCode ?? branchId.slice(0, 6)),
        effectiveDate: datePolicy.effectiveDate,
        sequence: nextSeq,
      });

      const balanceDueMinor = Number(projData.balanceDueMinor ?? 0);
      const unpaidReductionMinor = Math.min(
        params.input.amountMinor,
        balanceDueMinor
      );
      const creditCreatedMinor = safeSubMinor(
        params.input.amountMinor,
        unpaidReductionMinor
      );
      const nextBalanceDueMinor = safeSubMinor(
        balanceDueMinor,
        unpaidReductionMinor
      );
      const nextCreditedMinor = safeAddMinor(
        priorCreditedMinor,
        params.input.amountMinor
      );
      const nextCreditedTaxableMinor = safeAddMinor(
        priorCreditedTaxableMinor,
        taxReversal.netMinor
      );
      const nextCreditedTaxByCode: Record<string, number> = {
        ...priorCreditedTaxByCode,
      };
      for (const component of taxReversal.taxComponents) {
        nextCreditedTaxByCode[component.code] = safeAddMinor(
          nextCreditedTaxByCode[component.code] ?? 0,
          component.taxMinor
        );
      }

      const nextInvoiceStatus: InvoiceStatus =
        nextBalanceDueMinor === 0 ? 'paid' : 'partially_paid';

      const prevAccount = accountSnap.exists
        ? (accountSnap.data() as Record<string, unknown>)
        : {};
      const nextCustomerCreditMinor = safeAddMinor(
        Number(prevAccount.creditBalanceMinor ?? 0),
        creditCreatedMinor
      );
      const nextLedgerSequence =
        (typeof prevAccount.ledgerSequence === 'number'
          ? prevAccount.ledgerSequence
          : 0) + 1;

      const creditNoteId = randomUUID();
      const entryId = randomUUID();
      const auditId = randomUUID();
      const creditNoteDoc = {
        creditNoteId,
        creditNoteNumber,
        tenantId: params.tenantId,
        branchId,
        branchTimeZone,
        customerId,
        accountKey,
        currency,
        originalInvoiceId: params.input.invoiceId,
        originalInvoiceNumber: String(invoiceData.invoiceNumber ?? ''),
        effectiveDate: datePolicy.effectiveDate,
        netMinor: taxReversal.netMinor,
        taxMinor: taxReversal.taxMinor,
        taxComponents: taxReversal.taxComponents,
        totalMinor: params.input.amountMinor,
        unpaidReductionMinor,
        creditCreatedMinor,
        reason: params.input.reason,
        issuedByUid: params.actorUid,
        issuedAt: now,
      };
      const creditNoteRecord = mapCreditNote(
        params.tenantId,
        creditNoteId,
        creditNoteDoc
      );

      tx.set(seqRef, {
        sequenceKey: seqKey,
        tenantId: params.tenantId,
        branchId,
        yearMonth,
        lastSequence: nextSeq,
        updatedAt: now,
      });
      tx.create(
        db.doc(`tenants/${params.tenantId}/creditNotes/${creditNoteId}`),
        creditNoteDoc
      );
      tx.create(
        db.doc(
          `tenants/${params.tenantId}/creditNoteProjections/${creditNoteId}`
        ),
        {
          creditNoteId,
          tenantId: params.tenantId,
          branchId,
          customerId,
          accountKey,
          currency,
          originalInvoiceId: params.input.invoiceId,
          creditCreatedMinor,
          remainingCreditMinor: creditCreatedMinor,
          consumedMinor: 0,
          refundedMinor: 0,
          issuedAt: now,
          version: 1,
          updatedAt: now,
        }
      );
      tx.update(projRef, {
        creditedMinor: nextCreditedMinor,
        creditedTaxableMinor: nextCreditedTaxableMinor,
        creditedTaxByCode: nextCreditedTaxByCode,
        balanceDueMinor: nextBalanceDueMinor,
        status: nextInvoiceStatus,
        version: Number(projData.version ?? 1) + 1,
        updatedAt: now,
      });
      tx.set(accountRef, {
        ...prevAccount,
        accountKey,
        tenantId: params.tenantId,
        customerId,
        branchId,
        currency,
        receivableMinor: safeSubMinor(
          Number(prevAccount.receivableMinor ?? 0),
          unpaidReductionMinor
        ),
        creditBalanceMinor: nextCustomerCreditMinor,
        deferredRevenueMinor: safeSubMinor(
          Number(prevAccount.deferredRevenueMinor ?? 0),
          taxReversal.netMinor
        ),
        taxLiabilityMinor: safeSubMinor(
          Number(prevAccount.taxLiabilityMinor ?? 0),
          taxReversal.taxMinor
        ),
        totalCreditedMinor: safeAddMinor(
          Number(prevAccount.totalCreditedMinor ?? 0),
          params.input.amountMinor
        ),
        ledgerSequence: nextLedgerSequence,
        version: Number(prevAccount.version ?? 0) + 1,
        updatedAt: now,
      });

      const journalLines = buildCreditNoteJournalLines({
        creditNoteId,
        invoiceId: params.input.invoiceId,
        netMinor: taxReversal.netMinor,
        taxComponents: taxReversal.taxComponents,
        unpaidReductionMinor,
        creditCreatedMinor,
      });
      tx.create(db.doc(`tenants/${params.tenantId}/ledgerEntries/${entryId}`), {
        entryId,
        tenantId: params.tenantId,
        branchId,
        customerId,
        accountKey,
        currency,
        sequence: nextLedgerSequence,
        sourceType: 'credit_note_issued' as const,
        sourceId: creditNoteId,
        effectiveDate: datePolicy.effectiveDate,
        postedAt: now,
        actorUid: params.actorUid,
        requestId: params.requestId,
        description: `Credit note ${creditNoteNumber} against invoice ${String(invoiceData.invoiceNumber ?? params.input.invoiceId)}`,
        lines: journalLines,
      });

      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 201,
        responseBody: {
          creditNote: creditNoteRecord,
          invoiceBalanceDueMinor: nextBalanceDueMinor,
          customerCreditBalanceMinor: nextCustomerCreditMinor,
        },
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'billing.credit_note_issued',
        targetType: 'creditNote',
        targetId: creditNoteId,
        requestId: params.requestId,
        metadata: {
          actorRole: actor.role.roleId,
          branchId,
          customerId,
          originalInvoiceId: params.input.invoiceId,
          originalInvoiceNumber: String(invoiceData.invoiceNumber ?? ''),
          creditNoteNumber,
          currency,
          totalMinor: params.input.amountMinor,
          netMinor: taxReversal.netMinor,
          taxMinor: taxReversal.taxMinor,
          unpaidReductionMinor,
          creditCreatedMinor,
          effectiveDate: datePolicy.effectiveDate,
          backdated: datePolicy.backdated,
          hasReason: true,
        },
        createdAt: now,
      });

      return {
        creditNote: creditNoteRecord,
        invoiceBalanceDueMinor: nextBalanceDueMinor,
        customerCreditBalanceMinor: nextCustomerCreditMinor,
        replayed: false,
      };
    });
  }

  async issueRefund(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    input: {
      paymentId: string;
      creditNoteId?: string | null;
      amountMinor: number;
      method: PaymentMethod;
      providerScope?: string;
      externalRefundRef?: string | null;
      effectiveDate?: string;
      backdateReason?: string;
      reason: string;
    };
  }): Promise<{
    refund: RefundRecord;
    paymentRefundedMinor: number;
    remainingCreditMinor: number;
    replayed: boolean;
  }> {
    const db = this.firebase.firestore;
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey: 'POST /v1/tenants/:tenantId/billing/refunds',
      scopeId: params.tenantId,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash(params.input);
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);
    const paymentRef = db.doc(
      `tenants/${params.tenantId}/payments/${params.input.paymentId}`
    );
    const paymentProjRef = db.doc(
      `tenants/${params.tenantId}/paymentProjections/${params.input.paymentId}`
    );
    const creditNoteRef = params.input.creditNoteId
      ? db.doc(
          `tenants/${params.tenantId}/creditNotes/${params.input.creditNoteId}`
        )
      : null;

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:refunds:issue'
      );

      const [idemSnap, paymentSnap, paymentProjSnap, creditNoteSnap] =
        await Promise.all([
          tx.get(idemRef),
          tx.get(paymentRef),
          tx.get(paymentProjRef),
          creditNoteRef ? tx.get(creditNoteRef) : Promise.resolve(null),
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
          refund: RefundRecord;
          paymentRefundedMinor: number;
          remainingCreditMinor: number;
        };
        return { ...stored, replayed: true };
      }

      if (!paymentSnap.exists || !paymentProjSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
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

      const paymentData = paymentSnap.data() as Record<string, unknown>;
      const projData = paymentProjSnap.data() as Record<string, unknown>;
      const branchId = String(paymentData.branchId ?? '');
      const customerId = String(paymentData.customerId ?? '');
      const currency = String(paymentData.currency ?? 'USD');
      const branchTimeZone = String(paymentData.branchTimeZone ?? 'UTC');

      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Payment is outside caller branch scope',
        });
      }
      if (projData.status !== 'posted') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Cannot refund a reversed payment',
        });
      }

      if (creditNoteRef) {
        if (!creditNoteSnap?.exists) {
          throw new NotFoundException({
            code: 'NOT_FOUND',
            message: 'Referenced credit note not found',
          });
        }
        if (
          creditNoteSnap.get('customerId') !== customerId ||
          creditNoteSnap.get('branchId') !== branchId ||
          creditNoteSnap.get('currency') !== currency
        ) {
          throw new ConflictException({
            code: 'CONFLICT',
            message:
              'Referenced credit note does not match payment customer, branch, or currency',
          });
        }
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
              'Backdating refunds requires tenant:billing_backdate:record permission',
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

      const paymentAmountMinor = Number(paymentData.amountMinor ?? 0);
      const prevRefundedMinor = Number(projData.refundedMinor ?? 0);
      const maxRefundableOnPayment = safeSubMinor(
        paymentAmountMinor,
        prevRefundedMinor
      );
      if (params.input.amountMinor > maxRefundableOnPayment) {
        throw new ConflictException({
          code: 'OVER_REFUND',
          message: `Refund (${params.input.amountMinor}) exceeds remaining refundable payment amount (${maxRefundableOnPayment})`,
        });
      }

      const externalRefundRef =
        typeof params.input.externalRefundRef === 'string' &&
        params.input.externalRefundRef.trim()
          ? params.input.externalRefundRef.trim()
          : null;
      const providerScope = externalRefundRef
        ? `refund:${params.input.providerScope?.trim() || `${branchId}:${params.input.method}`}`
        : null;
      const extRefKey =
        externalRefundRef && providerScope
          ? buildExternalReferenceKey(providerScope, externalRefundRef)
          : null;
      const extRefDoc = extRefKey
        ? db.doc(
            `tenants/${params.tenantId}/billingExternalRefIndex/${extRefKey}`
          )
        : null;

      const accountKey = buildCustomerBillingAccountKey(
        customerId,
        branchId,
        currency
      );
      const accountRef = db.doc(
        `tenants/${params.tenantId}/customerBillingAccounts/${accountKey}`
      );
      const paymentRefundsQuery = db
        .collection(`tenants/${params.tenantId}/refunds`)
        .where('paymentId', '==', params.input.paymentId);
      const paymentAllocationsQuery = creditNoteRef
        ? db
            .collection(`tenants/${params.tenantId}/paymentAllocations`)
            .where('paymentId', '==', params.input.paymentId)
        : null;
      const creditNoteProjRef = creditNoteRef
        ? db.doc(
            `tenants/${params.tenantId}/creditNoteProjections/${params.input.creditNoteId}`
          )
        : null;
      const creditNoteRefundsQuery = creditNoteRef
        ? db
            .collection(`tenants/${params.tenantId}/refunds`)
            .where('creditNoteId', '==', params.input.creditNoteId)
        : null;

      const [
        accountSnap,
        extRefSnap,
        paymentRefundsSnap,
        paymentAllocationsSnap,
        creditNoteRefundsSnap,
        creditNoteProjSnap,
      ] = await Promise.all([
        tx.get(accountRef),
        extRefDoc ? tx.get(extRefDoc) : Promise.resolve(null),
        tx.get(paymentRefundsQuery),
        paymentAllocationsQuery
          ? tx.get(paymentAllocationsQuery)
          : Promise.resolve(null),
        creditNoteRefundsQuery
          ? tx.get(creditNoteRefundsQuery)
          : Promise.resolve(null),
        creditNoteProjRef ? tx.get(creditNoteProjRef) : Promise.resolve(null),
      ]);

      if (extRefSnap?.exists) {
        throw new ConflictException({
          code: 'DUPLICATE_EXTERNAL_REFERENCE',
          message:
            'External refund reference has already been recorded for this provider scope',
        });
      }

      let nextCreditNoteRemainingMinor: number | null = null;
      let nextCreditNoteRefundedMinor: number | null = null;
      let nextPaymentRemainingCreditMinor: number | null = null;

      if (creditNoteRef && creditNoteSnap) {
        const creditCreatedMinor = Number(
          creditNoteSnap.get('creditCreatedMinor') ?? 0
        );
        if (creditCreatedMinor <= 0) {
          throw new ConflictException({
            code: 'INSUFFICIENT_REFUNDABLE_CREDIT',
            message:
              'Referenced credit note reduced unpaid balance and created no refundable customer credit',
          });
        }
        const creditedInvoiceId = String(
          creditNoteSnap.get('originalInvoiceId') ?? ''
        );
        const netAllocatedToCreditedInvoice = (
          paymentAllocationsSnap?.docs ?? []
        ).reduce((sum, doc) => {
          if (doc.get('invoiceId') !== creditedInvoiceId) {
            return sum;
          }
          const kind = String(doc.get('kind') ?? '');
          if (kind === 'payment' || kind === 'reversal') {
            return sum + Number(doc.get('amountMinor') ?? 0);
          }
          return sum;
        }, 0);
        if (netAllocatedToCreditedInvoice <= 0) {
          throw new ConflictException({
            code: 'REFUND_SOURCE_MISMATCH',
            message:
              'Referenced payment was not allocated to the invoice associated with this credit note',
          });
        }
        const refundedAgainstCreditNote = (
          creditNoteRefundsSnap?.docs ?? []
        ).reduce(
          (sum, doc) => safeAddMinor(sum, Number(doc.get('amountMinor') ?? 0)),
          0
        );
        const remainingCreditNoteRefundable = safeSubMinor(
          creditCreatedMinor,
          refundedAgainstCreditNote
        );
        if (params.input.amountMinor > remainingCreditNoteRefundable) {
          throw new ConflictException({
            code: 'OVER_REFUND',
            message: `Refund (${params.input.amountMinor}) exceeds remaining refundable credit on credit note (${remainingCreditNoteRefundable})`,
          });
        }
        const unconsumedCreditNoteMinor =
          creditNoteProjSnap?.exists &&
          typeof creditNoteProjSnap.get('remainingCreditMinor') === 'number'
            ? Number(creditNoteProjSnap.get('remainingCreditMinor'))
            : remainingCreditNoteRefundable;
        if (params.input.amountMinor > unconsumedCreditNoteMinor) {
          throw new ConflictException({
            code: 'INSUFFICIENT_REFUNDABLE_CREDIT',
            message: `Refund (${params.input.amountMinor}) exceeds remaining unconsumed credit on credit note (${unconsumedCreditNoteMinor}); previously consumed credit cannot be refunded`,
          });
        }
        if (params.input.amountMinor > netAllocatedToCreditedInvoice) {
          throw new ConflictException({
            code: 'OVER_REFUND',
            message: `Refund (${params.input.amountMinor}) exceeds payment allocation to credited invoice (${netAllocatedToCreditedInvoice})`,
          });
        }
        nextCreditNoteRemainingMinor = safeSubMinor(
          unconsumedCreditNoteMinor,
          params.input.amountMinor
        );
        nextCreditNoteRefundedMinor = safeAddMinor(
          creditNoteProjSnap?.exists
            ? Number(creditNoteProjSnap.get('refundedMinor') ?? 0)
            : refundedAgainstCreditNote,
          params.input.amountMinor
        );
      } else {
        const paymentUnallocatedCredit = Number(
          projData.unallocatedCreditMinor ?? 0
        );
        const priorDirectRefunds = paymentRefundsSnap.docs.reduce(
          (sum, doc) => {
            if (doc.get('creditNoteId')) {
              return sum;
            }
            return safeAddMinor(sum, Number(doc.get('amountMinor') ?? 0));
          },
          0
        );
        const remainingDirectRefundable = safeSubMinor(
          paymentUnallocatedCredit,
          priorDirectRefunds
        );
        const unconsumedPaymentCreditMinor =
          typeof projData.remainingCreditMinor === 'number'
            ? Number(projData.remainingCreditMinor)
            : remainingDirectRefundable;
        const effectiveDirectRefundable = Math.min(
          remainingDirectRefundable,
          unconsumedPaymentCreditMinor
        );
        if (params.input.amountMinor > effectiveDirectRefundable) {
          throw new ConflictException({
            code: 'INSUFFICIENT_REFUNDABLE_CREDIT',
            message: `Direct refund (${params.input.amountMinor}) exceeds remaining unconsumed overpayment credit on this payment (${effectiveDirectRefundable}); previously consumed credit cannot be refunded`,
          });
        }
        nextPaymentRemainingCreditMinor = safeSubMinor(
          unconsumedPaymentCreditMinor,
          params.input.amountMinor
        );
      }

      const prevAccount = accountSnap.exists
        ? (accountSnap.data() as Record<string, unknown>)
        : {};
      const availableCreditMinor = Number(prevAccount.creditBalanceMinor ?? 0);
      if (params.input.amountMinor > availableCreditMinor) {
        throw new ConflictException({
          code: 'INSUFFICIENT_REFUNDABLE_CREDIT',
          message: `Refund (${params.input.amountMinor}) exceeds available refundable customer credit (${availableCreditMinor}); issue a credit note first if refunding a paid invoice`,
        });
      }

      const nextPaymentRefundedMinor = safeAddMinor(
        prevRefundedMinor,
        params.input.amountMinor
      );
      const nextRemainingCreditMinor = safeSubMinor(
        availableCreditMinor,
        params.input.amountMinor
      );
      const nextLedgerSequence =
        (typeof prevAccount.ledgerSequence === 'number'
          ? prevAccount.ledgerSequence
          : 0) + 1;

      const refundId = randomUUID();
      const entryId = randomUUID();
      const auditId = randomUUID();
      const origExtTx =
        typeof paymentData.externalTransactionId === 'string' &&
        paymentData.externalTransactionId.trim()
          ? paymentData.externalTransactionId
          : null;

      const refundDoc = {
        refundId,
        tenantId: params.tenantId,
        branchId,
        branchTimeZone,
        customerId,
        accountKey,
        currency,
        paymentId: params.input.paymentId,
        originalExternalTransactionId: origExtTx,
        creditNoteId: params.input.creditNoteId ?? null,
        amountMinor: params.input.amountMinor,
        method: params.input.method,
        providerScope,
        externalRefundRef,
        effectiveDate: datePolicy.effectiveDate,
        backdated: datePolicy.backdated,
        backdateReason,
        reason: params.input.reason,
        issuedByUid: params.actorUid,
        postedAt: now,
      };
      const refundRecord = mapRefund(params.tenantId, refundId, refundDoc);

      if (extRefDoc && externalRefundRef && providerScope) {
        tx.create(extRefDoc, {
          key: extRefKey,
          providerScope,
          externalTransactionId: externalRefundRef,
          refundId,
          branchId,
          status: 'active' as const,
          createdAt: now,
        });
      }

      tx.create(
        db.doc(`tenants/${params.tenantId}/refunds/${refundId}`),
        refundDoc
      );
      if (
        creditNoteProjRef &&
        creditNoteProjSnap?.exists &&
        nextCreditNoteRemainingMinor !== null &&
        nextCreditNoteRefundedMinor !== null
      ) {
        tx.update(creditNoteProjRef, {
          remainingCreditMinor: nextCreditNoteRemainingMinor,
          refundedMinor: nextCreditNoteRefundedMinor,
          version: Number(creditNoteProjSnap.get('version') ?? 1) + 1,
          updatedAt: now,
        });
      }
      const paymentProjUpdates: Record<string, unknown> = {
        refundedMinor: nextPaymentRefundedMinor,
        version: Number(projData.version ?? 1) + 1,
        updatedAt: now,
      };
      if (nextPaymentRemainingCreditMinor !== null) {
        paymentProjUpdates.remainingCreditMinor =
          nextPaymentRemainingCreditMinor;
      }
      tx.update(paymentProjRef, paymentProjUpdates);
      tx.set(accountRef, {
        ...prevAccount,
        accountKey,
        tenantId: params.tenantId,
        customerId,
        branchId,
        currency,
        creditBalanceMinor: nextRemainingCreditMinor,
        cashRefundedMinor: safeAddMinor(
          Number(prevAccount.cashRefundedMinor ?? 0),
          params.input.amountMinor
        ),
        ledgerSequence: nextLedgerSequence,
        version: Number(prevAccount.version ?? 0) + 1,
        updatedAt: now,
      });

      const journalLines = buildRefundJournalLines({
        refundId,
        paymentId: params.input.paymentId,
        creditNoteId: params.input.creditNoteId ?? null,
        amountMinor: params.input.amountMinor,
      });
      tx.create(db.doc(`tenants/${params.tenantId}/ledgerEntries/${entryId}`), {
        entryId,
        tenantId: params.tenantId,
        branchId,
        customerId,
        accountKey,
        currency,
        sequence: nextLedgerSequence,
        sourceType: 'refund_issued' as const,
        sourceId: refundId,
        effectiveDate: datePolicy.effectiveDate,
        postedAt: now,
        actorUid: params.actorUid,
        requestId: params.requestId,
        description: `Refund (${params.input.method}) against payment ${params.input.paymentId}`,
        lines: journalLines,
      });

      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 201,
        responseBody: {
          refund: refundRecord,
          paymentRefundedMinor: nextPaymentRefundedMinor,
          remainingCreditMinor: nextRemainingCreditMinor,
        },
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'billing.refund_issued',
        targetType: 'refund',
        targetId: refundId,
        requestId: params.requestId,
        metadata: {
          actorRole: actor.role.roleId,
          branchId,
          customerId,
          paymentId: params.input.paymentId,
          originalExternalTransactionId: origExtTx,
          creditNoteId: params.input.creditNoteId ?? null,
          externalRefundRef,
          currency,
          amountMinor: params.input.amountMinor,
          method: params.input.method,
          effectiveDate: datePolicy.effectiveDate,
          backdated: datePolicy.backdated,
          hasReason: true,
        },
        createdAt: now,
      });

      return {
        refund: refundRecord,
        paymentRefundedMinor: nextPaymentRefundedMinor,
        remainingCreditMinor: nextRemainingCreditMinor,
        replayed: false,
      };
    });
  }

  async listCreditNotes(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    customerId?: string;
    invoiceId?: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: CreditNoteRecord[]; nextCursor: string | null }> {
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
    const collectionPath = `tenants/${params.tenantId}/creditNotes`;
    let query: FirebaseFirestore.Query = db.collection(collectionPath);

    if (params.branchId) {
      query = query.where('branchId', '==', params.branchId);
    }
    if (params.customerId) {
      query = query.where('customerId', '==', params.customerId);
    }
    if (params.invoiceId) {
      query = query.where('originalInvoiceId', '==', params.invoiceId);
    }
    query = query.orderBy('issuedAt', 'desc');

    const paged = await paginateFilteredFirestoreQuery({
      firestore: db,
      baseQuery: query,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => mapCreditNote(params.tenantId, id, data),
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
        if (params.invoiceId && item.originalInvoiceId !== params.invoiceId) {
          return false;
        }
        return true;
      },
      getItemId: (item) => item.creditNoteId,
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

    return {
      items: paged.items.map((item) => ({
        ...item,
        customerName: customers.get(item.customerId)?.fullName ?? null,
        customerPhone: customers.get(item.customerId)?.phone ?? null,
        branchName: branches.get(item.branchId)?.name ?? null,
      })),
      nextCursor: paged.nextCursor,
    };
  }

  async listRefunds(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    customerId?: string;
    paymentId?: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: RefundRecord[]; nextCursor: string | null }> {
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
    const collectionPath = `tenants/${params.tenantId}/refunds`;
    let query: FirebaseFirestore.Query = db.collection(collectionPath);

    if (params.branchId) {
      query = query.where('branchId', '==', params.branchId);
    }
    if (params.customerId) {
      query = query.where('customerId', '==', params.customerId);
    }
    if (params.paymentId) {
      query = query.where('paymentId', '==', params.paymentId);
    }
    query = query.orderBy('postedAt', 'desc');

    const paged = await paginateFilteredFirestoreQuery({
      firestore: db,
      baseQuery: query,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => mapRefund(params.tenantId, id, data),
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
        if (params.paymentId && item.paymentId !== params.paymentId) {
          return false;
        }
        return true;
      },
      getItemId: (item) => item.refundId,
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

    return {
      items: paged.items.map((item) => ({
        ...item,
        customerName: customers.get(item.customerId)?.fullName ?? null,
        customerPhone: customers.get(item.customerId)?.phone ?? null,
        branchName: branches.get(item.branchId)?.name ?? null,
      })),
      nextCursor: paged.nextCursor,
    };
  }
}
