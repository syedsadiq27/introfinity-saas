import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import {
  reconstructBalancesFromLedger,
  safeAddMinor,
} from '../../business/billing/billing-policy';
import type {
  BillingReconciliationReport,
  LedgerEntryLine,
  LedgerEntryRecord,
  LedgerSourceType,
  ReconciliationIssue,
} from '../../business/billing/billing.types';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import { FirebaseService } from './firebase.service';
import { toIsoString } from './firestore-helpers';

function mapLedgerEntryForReconciliation(
  tenantId: string,
  entryId: string,
  data: Record<string, unknown>
): LedgerEntryRecord {
  return {
    entryId,
    tenantId,
    branchId: typeof data.branchId === 'string' ? data.branchId : '',
    customerId: typeof data.customerId === 'string' ? data.customerId : '',
    accountKey: typeof data.accountKey === 'string' ? data.accountKey : '',
    currency: typeof data.currency === 'string' ? data.currency : 'USD',
    sequence: typeof data.sequence === 'number' ? data.sequence : 0,
    sourceType:
      typeof data.sourceType === 'string'
        ? (data.sourceType as LedgerSourceType)
        : 'invoice_issued',
    sourceId: typeof data.sourceId === 'string' ? data.sourceId : '',
    effectiveDate:
      typeof data.effectiveDate === 'string' ? data.effectiveDate : '',
    postedAt: toIsoString(data.postedAt),
    actorUid: typeof data.actorUid === 'string' ? data.actorUid : 'unknown',
    requestId: typeof data.requestId === 'string' ? data.requestId : 'unknown',
    description: typeof data.description === 'string' ? data.description : '',
    lines: Array.isArray(data.lines) ? (data.lines as LedgerEntryLine[]) : [],
  };
}

function isWithinScope(actorScope: TenantScope, branchId: string): boolean {
  if (!branchId) {
    return actorScope.type === 'tenant';
  }
  return scopeCovers(actorScope, { type: 'branches', branchIds: [branchId] });
}

@Injectable()
export class BillingReconciliationRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  async runReconciliation(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    customerId?: string;
  }): Promise<BillingReconciliationReport> {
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
    const matchesFilter = (branchId: string, customerId: string): boolean => {
      if (!isWithinScope(params.actorScope, branchId)) {
        return false;
      }
      if (params.branchId && branchId !== params.branchId) {
        return false;
      }
      if (params.customerId && customerId !== params.customerId) {
        return false;
      }
      return true;
    };

    const scopedQuery = (collectionName: string): FirebaseFirestore.Query => {
      let query: FirebaseFirestore.Query = db.collection(
        `tenants/${params.tenantId}/${collectionName}`
      );
      if (params.branchId) {
        query = query.where('branchId', '==', params.branchId);
      }
      if (params.customerId) {
        query = query.where('customerId', '==', params.customerId);
      }
      return query;
    };

    const [
      ledgerSnap,
      invoicesSnap,
      invoiceProjsSnap,
      paymentsSnap,
      paymentProjsSnap,
      creditNoteProjsSnap,
      openingBalancesSnap,
      accountsSnap,
    ] = await Promise.all([
      scopedQuery('ledgerEntries').get(),
      scopedQuery('invoices').get(),
      scopedQuery('invoiceProjections').get(),
      scopedQuery('payments').get(),
      scopedQuery('paymentProjections').get(),
      scopedQuery('creditNoteProjections').get(),
      scopedQuery('openingBalances').get(),
      scopedQuery('customerBillingAccounts').get(),
    ]);

    const issues: ReconciliationIssue[] = [];

    const ledgerByAccount = new Map<string, LedgerEntryRecord[]>();
    let ledgerEntriesChecked = 0;

    for (const doc of ledgerSnap.docs) {
      const data = doc.data() as Record<string, unknown>;
      const branchId = String(data.branchId ?? '');
      const customerId = String(data.customerId ?? '');
      if (!matchesFilter(branchId, customerId)) {
        continue;
      }
      ledgerEntriesChecked += 1;
      const entry = mapLedgerEntryForReconciliation(
        params.tenantId,
        doc.id,
        data
      );

      let debitTotal = 0;
      let creditTotal = 0;
      for (const line of entry.lines) {
        if (line.direction === 'debit') {
          debitTotal = safeAddMinor(debitTotal, line.amountMinor);
        } else if (line.direction === 'credit') {
          creditTotal = safeAddMinor(creditTotal, line.amountMinor);
        }
      }
      if (entry.lines.length < 2 || debitTotal !== creditTotal) {
        issues.push({
          severity: 'error',
          category: 'unbalanced_ledger',
          resourceId: entry.entryId,
          message: `Ledger entry ${entry.entryId} is unbalanced (debit=${debitTotal}, credit=${creditTotal})`,
          details: {
            accountKey: entry.accountKey,
            debitTotal,
            creditTotal,
            lineCount: entry.lines.length,
          },
        });
      }

      const list = ledgerByAccount.get(entry.accountKey) ?? [];
      list.push(entry);
      ledgerByAccount.set(entry.accountKey, list);
    }

    const invProjMap = new Map<string, Record<string, unknown>>();
    for (const doc of invoiceProjsSnap.docs) {
      invProjMap.set(doc.id, doc.data() as Record<string, unknown>);
    }

    let invoicesChecked = 0;
    for (const doc of invoicesSnap.docs) {
      const inv = doc.data() as Record<string, unknown>;
      const branchId = String(inv.branchId ?? '');
      const customerId = String(inv.customerId ?? '');
      if (!matchesFilter(branchId, customerId)) {
        continue;
      }
      invoicesChecked += 1;
      const proj = invProjMap.get(doc.id);
      if (!proj) {
        issues.push({
          severity: 'error',
          category: 'invoice_projection_mismatch',
          resourceId: doc.id,
          message: `Invoice ${doc.id} is missing its projection document`,
          details: { invoiceId: doc.id },
        });
        continue;
      }

      const totalMinor = Number(inv.totalMinor ?? 0);
      const status = String(proj.status ?? '');
      const allocatedMinor = Number(proj.allocatedMinor ?? 0);
      const creditedMinor = Number(proj.creditedMinor ?? 0);
      const balanceDueMinor = Number(proj.balanceDueMinor ?? 0);

      if (status === 'void') {
        if (
          allocatedMinor !== 0 ||
          creditedMinor !== 0 ||
          balanceDueMinor !== 0
        ) {
          issues.push({
            severity: 'error',
            category: 'invoice_projection_mismatch',
            resourceId: doc.id,
            message: `Void invoice ${doc.id} has non-zero projection amounts`,
            details: { allocatedMinor, creditedMinor, balanceDueMinor },
          });
        }
      } else {
        const expectedBalance = Math.max(
          0,
          totalMinor - allocatedMinor - creditedMinor
        );
        if (
          allocatedMinor < 0 ||
          allocatedMinor > totalMinor ||
          creditedMinor < 0 ||
          creditedMinor > totalMinor ||
          balanceDueMinor < 0 ||
          balanceDueMinor !== expectedBalance
        ) {
          issues.push({
            severity: 'error',
            category: 'invoice_projection_mismatch',
            resourceId: doc.id,
            message: `Invoice ${doc.id} balanceDueMinor (${balanceDueMinor}) violates projection invariant (expected ${expectedBalance})`,
            details: {
              totalMinor,
              allocatedMinor,
              creditedMinor,
              balanceDueMinor,
              expectedBalance,
            },
          });
        }
      }
    }

    const payProjMap = new Map<string, Record<string, unknown>>();
    for (const doc of paymentProjsSnap.docs) {
      payProjMap.set(doc.id, doc.data() as Record<string, unknown>);
    }

    let paymentsChecked = 0;
    for (const doc of paymentsSnap.docs) {
      const pay = doc.data() as Record<string, unknown>;
      const branchId = String(pay.branchId ?? '');
      const customerId = String(pay.customerId ?? '');
      if (!matchesFilter(branchId, customerId)) {
        continue;
      }
      paymentsChecked += 1;
      const proj = payProjMap.get(doc.id);
      if (!proj) {
        issues.push({
          severity: 'error',
          category: 'payment_projection_mismatch',
          resourceId: doc.id,
          message: `Payment ${doc.id} is missing its projection document`,
          details: { paymentId: doc.id },
        });
        continue;
      }

      const amountMinor = Number(pay.amountMinor ?? 0);
      const status = String(proj.status ?? '');
      const allocatedMinor = Number(proj.allocatedMinor ?? 0);
      const unallocatedCreditMinor = Number(proj.unallocatedCreditMinor ?? 0);
      const remainingCreditMinor =
        typeof proj.remainingCreditMinor === 'number'
          ? proj.remainingCreditMinor
          : unallocatedCreditMinor;
      const refundedMinor = Number(proj.refundedMinor ?? 0);

      if (status === 'reversed') {
        if (
          allocatedMinor !== 0 ||
          unallocatedCreditMinor !== 0 ||
          remainingCreditMinor !== 0 ||
          refundedMinor !== 0
        ) {
          issues.push({
            severity: 'error',
            category: 'payment_projection_mismatch',
            resourceId: doc.id,
            message: `Reversed payment ${doc.id} has non-zero projection amounts`,
            details: {
              allocatedMinor,
              unallocatedCreditMinor,
              remainingCreditMinor,
              refundedMinor,
            },
          });
        }
      } else {
        const allocatedPlusCredit = safeAddMinor(
          allocatedMinor,
          unallocatedCreditMinor
        );
        if (
          allocatedPlusCredit !== amountMinor ||
          remainingCreditMinor < 0 ||
          remainingCreditMinor > unallocatedCreditMinor ||
          refundedMinor < 0 ||
          refundedMinor > amountMinor
        ) {
          issues.push({
            severity: 'error',
            category: 'payment_projection_mismatch',
            resourceId: doc.id,
            message: `Payment ${doc.id} projection invariants violated`,
            details: {
              amountMinor,
              allocatedMinor,
              unallocatedCreditMinor,
              remainingCreditMinor,
              refundedMinor,
            },
          });
        }
      }
    }

    const traceableRemainingCreditByAccount = new Map<string, number>();
    for (const doc of paymentProjsSnap.docs) {
      const proj = doc.data() as Record<string, unknown>;
      const branchId = String(proj.branchId ?? '');
      const customerId = String(proj.customerId ?? '');
      if (!matchesFilter(branchId, customerId) || proj.status !== 'posted') {
        continue;
      }
      const accountKey = String(proj.accountKey ?? '');
      if (!accountKey) {
        continue;
      }
      const rem =
        typeof proj.remainingCreditMinor === 'number'
          ? proj.remainingCreditMinor
          : Number(proj.unallocatedCreditMinor ?? 0);
      traceableRemainingCreditByAccount.set(
        accountKey,
        safeAddMinor(
          traceableRemainingCreditByAccount.get(accountKey) ?? 0,
          rem
        )
      );
    }
    for (const doc of creditNoteProjsSnap.docs) {
      const proj = doc.data() as Record<string, unknown>;
      const branchId = String(proj.branchId ?? '');
      const customerId = String(proj.customerId ?? '');
      if (!matchesFilter(branchId, customerId)) {
        continue;
      }
      const created = Number(proj.creditCreatedMinor ?? 0);
      const rem = Number(proj.remainingCreditMinor ?? 0);
      const consumed = Number(proj.consumedMinor ?? 0);
      const refunded = Number(proj.refundedMinor ?? 0);
      if (
        rem < 0 ||
        consumed < 0 ||
        refunded < 0 ||
        safeAddMinor(safeAddMinor(rem, consumed), refunded) !== created
      ) {
        issues.push({
          severity: 'error',
          category: 'account_projection_mismatch',
          resourceId: doc.id,
          message: `Credit note projection ${doc.id} violates credit conservation invariant`,
          details: {
            creditCreatedMinor: created,
            remainingCreditMinor: rem,
            consumedMinor: consumed,
            refundedMinor: refunded,
          },
        });
      }
      const accountKey = String(proj.accountKey ?? '');
      if (accountKey) {
        traceableRemainingCreditByAccount.set(
          accountKey,
          safeAddMinor(
            traceableRemainingCreditByAccount.get(accountKey) ?? 0,
            rem
          )
        );
      }
    }

    for (const doc of openingBalancesSnap.docs) {
      const ob = doc.data() as Record<string, unknown>;
      const branchId = String(ob.branchId ?? '');
      const customerId = String(ob.customerId ?? '');
      if (!matchesFilter(branchId, customerId)) {
        continue;
      }
      const amountMinor = Number(ob.amountMinor ?? 0);
      if (ob.balanceType === 'receivable') {
        const remDue =
          typeof ob.remainingDueMinor === 'number'
            ? ob.remainingDueMinor
            : amountMinor;
        const settled = Number(ob.settledMinor ?? 0);
        if (
          remDue < 0 ||
          settled < 0 ||
          safeAddMinor(remDue, settled) !== amountMinor
        ) {
          issues.push({
            severity: 'error',
            category: 'account_projection_mismatch',
            resourceId: doc.id,
            message: `Opening balance receivable ${doc.id} violates due conservation invariant`,
            details: {
              amountMinor,
              remainingDueMinor: remDue,
              settledMinor: settled,
            },
          });
        }
        continue;
      }
      if (ob.balanceType !== 'customer_credit') {
        continue;
      }
      const rem = Number(ob.remainingCreditMinor ?? 0);
      const consumed = Number(ob.consumedMinor ?? 0);
      const refunded = Number(ob.refundedMinor ?? 0);
      if (
        rem < 0 ||
        consumed < 0 ||
        refunded < 0 ||
        safeAddMinor(safeAddMinor(rem, consumed), refunded) !== amountMinor
      ) {
        issues.push({
          severity: 'error',
          category: 'account_projection_mismatch',
          resourceId: doc.id,
          message: `Opening balance credit ${doc.id} violates credit conservation invariant`,
          details: {
            amountMinor,
            remainingCreditMinor: rem,
            consumedMinor: consumed,
            refundedMinor: refunded,
          },
        });
      }
      const accountKey = String(ob.accountKey ?? '');
      if (accountKey) {
        traceableRemainingCreditByAccount.set(
          accountKey,
          safeAddMinor(
            traceableRemainingCreditByAccount.get(accountKey) ?? 0,
            rem
          )
        );
      }
    }

    const seenAccountKeys = new Set<string>();
    let accountsChecked = 0;

    for (const doc of accountsSnap.docs) {
      const acc = doc.data() as Record<string, unknown>;
      const branchId = String(acc.branchId ?? '');
      const customerId = String(acc.customerId ?? '');
      if (!matchesFilter(branchId, customerId)) {
        continue;
      }
      accountsChecked += 1;
      const accountKey = doc.id;
      seenAccountKeys.add(accountKey);
      const currency = String(acc.currency ?? 'USD');
      const entries = ledgerByAccount.get(accountKey) ?? [];
      const reconstructed = reconstructBalancesFromLedger({
        accountKey,
        customerId,
        branchId,
        currency,
        entries,
      });

      const projReceivable = Number(acc.receivableMinor ?? 0);
      const projCredit = Number(acc.creditBalanceMinor ?? 0);
      const projDeferred = Number(acc.deferredRevenueMinor ?? 0);
      const projTax = Number(acc.taxLiabilityMinor ?? 0);
      const projNetCash =
        Number(acc.cashCollectedMinor ?? 0) -
        Number(acc.cashRefundedMinor ?? 0);
      const traceableCredit =
        traceableRemainingCreditByAccount.get(accountKey) ?? 0;

      if (
        projReceivable !== reconstructed.receivableMinor ||
        projCredit !== reconstructed.creditBalanceMinor ||
        projCredit !== traceableCredit ||
        projDeferred !== reconstructed.deferredRevenueMinor ||
        projTax !== reconstructed.taxLiabilityMinor ||
        projNetCash !== reconstructed.netCashMinor
      ) {
        issues.push({
          severity: 'error',
          category: 'account_projection_mismatch',
          resourceId: accountKey,
          message: `Account projection ${accountKey} diverges from immutable ledger reconstruction`,
          details: {
            projection: {
              receivableMinor: projReceivable,
              creditBalanceMinor: projCredit,
              traceableCreditMinor: traceableCredit,
              deferredRevenueMinor: projDeferred,
              taxLiabilityMinor: projTax,
              netCashMinor: projNetCash,
            },
            reconstructed: {
              receivableMinor: reconstructed.receivableMinor,
              creditBalanceMinor: reconstructed.creditBalanceMinor,
              deferredRevenueMinor: reconstructed.deferredRevenueMinor,
              taxLiabilityMinor: reconstructed.taxLiabilityMinor,
              netCashMinor: reconstructed.netCashMinor,
            },
          },
        });
      }
    }

    for (const [accountKey, entries] of ledgerByAccount.entries()) {
      if (!seenAccountKeys.has(accountKey) && entries.length > 0) {
        issues.push({
          severity: 'error',
          category: 'account_projection_mismatch',
          resourceId: accountKey,
          message: `Ledger entries exist for ${accountKey} without a customerBillingAccounts projection`,
          details: { entryCount: entries.length },
        });
      }
    }

    return {
      checkedAt: new Date().toISOString(),
      branchId: params.branchId ?? null,
      customerId: params.customerId ?? null,
      healthy: issues.length === 0,
      summary: {
        accountsChecked,
        invoicesChecked,
        paymentsChecked,
        ledgerEntriesChecked,
        issueCount: issues.length,
      },
      issues,
    };
  }
}
