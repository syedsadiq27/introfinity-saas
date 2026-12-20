import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import {
  buildExportZipBuffer,
  buildSanitizedCsv,
  buildSanitizedXlsxBuffer,
  computeExportBufferFingerprint,
  formatMinorAmountForExport,
  matchesExportDateRange,
  mergeFinancialControlTotals,
} from '../../business/exports/export-policy';
import type {
  CoreExportDatasetKey,
  ExportDatasetDescriptor,
  ExportDatasetExtractResult,
  ExportDatasetFilter,
  ExportDatasetTable,
  ExportFinancialControlTotal,
  ExportFormat,
  PlatformExportArtifactMetadata,
  PlatformExportPreviewResult,
} from '../../business/exports/export.types';
import { PlatformExportRegistry } from '../../business/exports/platform-export-registry.service';
import type { ImportFinancialControlTotal } from '../../business/imports/import.types';
import { FirebaseService } from './firebase.service';
import { revalidatePlatformActorInTransaction } from './firestore-helpers';

const EXPORT_ARTIFACT_TTL_MS = 5 * 60 * 1000;
const MAX_CACHED_EXPORTS = 64;

const CORE_EXPORT_DESCRIPTORS: ExportDatasetDescriptor[] = [
  {
    key: 'branches_and_settings',
    label: 'Branches & Business Settings',
    description:
      'Safe tenant business profile, localization defaults, and branch records (excluding credentials and secrets).',
    productKey: null,
    tableNames: ['business_settings', 'branches'],
  },
  {
    key: 'customers',
    label: 'Customers',
    description:
      'Customer directory with contact info, branch scope, tags, notes, and lifecycle status.',
    productKey: null,
    tableNames: ['customers'],
  },
  {
    key: 'invoices_and_allocations',
    label: 'Invoices & Payment Allocations',
    description:
      'Issued/open/paid/void invoices with line amounts, taxes, outstanding balances, and payment allocation links.',
    productKey: null,
    tableNames: ['invoices', 'payment_allocations'],
  },
  {
    key: 'payments_and_historical_receipts',
    label: 'Payments & Historical Receipts',
    description:
      'Operational payment records and imported historical payment receipts with original dates and methods.',
    productKey: null,
    tableNames: ['payments', 'historical_receipts'],
  },
  {
    key: 'credit_notes_refunds_opening_balances',
    label: 'Credit Notes, Refunds & Opening Balances',
    description:
      'Credit notes, refund records, and imported opening receivables/customer credits with remaining balances.',
    productKey: null,
    tableNames: ['credit_notes', 'refunds', 'opening_balances'],
  },
  {
    key: 'customer_account_balances',
    label: 'Customer Account Balances',
    description:
      'Per-customer, per-branch, per-currency financial account summaries (receivables, credits, deferred/earned revenue, cash collected).',
    productKey: null,
    tableNames: ['customer_account_balances'],
  },
];

interface CachedExportArtifact {
  exportId: string;
  tenantId: string;
  actorUid: string;
  fileName: string;
  contentType: string;
  buffer: Buffer;
  expiresAtMs: number;
  metadata: PlatformExportArtifactMetadata;
}

function tsToIso(value: unknown): string {
  if (!value) {
    return '';
  }
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') {
    return value;
  }
  return '';
}

function toStr(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return '';
}

function toInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.trunc(value)
    : 0;
}

function addMetric(
  map: Map<string, ExportFinancialControlTotal>,
  currency: string,
  metric: string,
  amountMinor: number
): void {
  const cur = currency || 'USD';
  const key = `${cur}::${metric}`;
  const prev = map.get(key);
  if (prev) {
    prev.recordCount += 1;
    prev.totalMinor += amountMinor;
  } else {
    map.set(key, {
      currency: cur,
      metric,
      recordCount: 1,
      totalMinor: amountMinor,
    });
  }
}

@Injectable()
export class ExportRepository {
  private readonly artifactCache = new Map<string, CachedExportArtifact>();

  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService,
    @Inject(PlatformExportRegistry)
    private readonly registry: PlatformExportRegistry
  ) {}

  private pruneExpiredArtifacts(): void {
    const now = Date.now();
    for (const [id, item] of this.artifactCache.entries()) {
      if (item.expiresAtMs <= now) {
        this.artifactCache.delete(id);
      }
    }
    while (this.artifactCache.size > MAX_CACHED_EXPORTS) {
      const oldestKey = this.artifactCache.keys().next().value;
      if (!oldestKey) {
        break;
      }
      this.artifactCache.delete(oldestKey);
    }
  }

  private async getTenantContext(tenantId: string): Promise<{
    tenantData: Record<string, unknown>;
    enabledProducts: string[];
  }> {
    const [tenantSnap, subSnap] = await Promise.all([
      this.firebase.firestore.doc(`tenants/${tenantId}`).get(),
      this.firebase.firestore
        .doc(`tenants/${tenantId}/subscriptions/current`)
        .get(),
    ]);
    if (!tenantSnap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Tenant not found.',
      });
    }
    const tenantData = (tenantSnap.data() ?? {}) as Record<string, unknown>;
    const subData = (subSnap.exists ? subSnap.data() : {}) as Record<
      string,
      unknown
    >;
    const rawProducts = Array.isArray(subData.enabledProducts)
      ? subData.enabledProducts
      : Array.isArray(tenantData.enabledProducts)
        ? tenantData.enabledProducts
        : [];
    const enabledProducts = rawProducts.filter(
      (p): p is string => typeof p === 'string'
    );
    return { tenantData, enabledProducts };
  }

  async listAvailableDatasets(tenantId: string): Promise<{
    tenantId: string;
    enabledProducts: string[];
    datasets: ExportDatasetDescriptor[];
  }> {
    const { enabledProducts } = await this.getTenantContext(tenantId);
    const productDescriptors =
      this.registry.getDescriptorsForProducts(enabledProducts);
    return {
      tenantId,
      enabledProducts,
      datasets: [...CORE_EXPORT_DESCRIPTORS, ...productDescriptors],
    };
  }

  private async loadTenantLookupMaps(tenantId: string): Promise<{
    branchesById: Map<
      string,
      {
        name: string;
        code: string;
        currency: string;
        data: Record<string, unknown>;
      }
    >;
    customersById: Map<
      string,
      { fullName: string; phone: string; email: string }
    >;
  }> {
    const db = this.firebase.firestore;
    const [branchesSnap, customersSnap] = await Promise.all([
      db.collection(`tenants/${tenantId}/branches`).get(),
      db.collection(`tenants/${tenantId}/customers`).get(),
    ]);

    const branchesById = new Map<
      string,
      {
        name: string;
        code: string;
        currency: string;
        data: Record<string, unknown>;
      }
    >();
    for (const doc of branchesSnap.docs) {
      const d = doc.data() as Record<string, unknown>;
      branchesById.set(doc.id, {
        name: toStr(d.name),
        code: toStr(d.code),
        currency: toStr(d.currency),
        data: d,
      });
    }

    const customersById = new Map<
      string,
      { fullName: string; phone: string; email: string }
    >();
    for (const doc of customersSnap.docs) {
      const d = doc.data() as Record<string, unknown>;
      customersById.set(doc.id, {
        fullName: toStr(d.fullName),
        phone: toStr(d.phone),
        email: toStr(d.email),
      });
    }

    return { branchesById, customersById };
  }

  private async extractCoreDataset(
    datasetKey: CoreExportDatasetKey,
    filter: ExportDatasetFilter,
    tenantData: Record<string, unknown>,
    enabledProducts: string[],
    lookups: {
      branchesById: Map<
        string,
        {
          name: string;
          code: string;
          currency: string;
          data: Record<string, unknown>;
        }
      >;
      customersById: Map<
        string,
        { fullName: string; phone: string; email: string }
      >;
    }
  ): Promise<ExportDatasetExtractResult> {
    const db = this.firebase.firestore;
    const { tenantId, branchId, dateFrom, dateTo } = filter;
    const totals = new Map<string, ExportFinancialControlTotal>();

    if (datasetKey === 'branches_and_settings') {
      const [generalSnap, businessSnap] = await Promise.all([
        db.doc(`tenants/${tenantId}/settings/general`).get(),
        db.doc(`tenants/${tenantId}/businessSettings/default`).get(),
      ]);
      const g = (generalSnap.exists ? generalSnap.data() : {}) as Record<
        string,
        unknown
      >;
      const b = (businessSnap.exists ? businessSnap.data() : {}) as Record<
        string,
        unknown
      >;

      const settingsTable: ExportDatasetTable = {
        tableName: 'business_settings',
        sheetName: 'Business Settings',
        headers: [
          'tenantId',
          'tenantName',
          'slug',
          'status',
          'enabledProducts',
          'defaultCurrency',
          'defaultTimezone',
          'countryCode',
          'brandTagline',
          'supportPhone',
          'supportWebsite',
          'createdAt',
        ],
        rows: [
          [
            tenantId,
            toStr(tenantData.name),
            toStr(tenantData.slug),
            toStr(tenantData.status),
            enabledProducts.join(';'),
            toStr(g.defaultCurrency || tenantData.defaultCurrency),
            toStr(
              g.timeZone || g.defaultTimezone || tenantData.defaultTimezone
            ),
            toStr(g.countryCode),
            toStr(b.brandTagline),
            toStr(b.supportPhone),
            toStr(b.supportWebsite),
            tsToIso(tenantData.createdAt),
          ],
        ],
      };

      const branchRows: string[][] = [];
      for (const [id, entry] of lookups.branchesById.entries()) {
        if (branchId && id !== branchId) {
          continue;
        }
        const d = entry.data;
        const createdIso = tsToIso(d.createdAt);
        if (!matchesExportDateRange(createdIso, dateFrom, dateTo)) {
          continue;
        }
        branchRows.push([
          id,
          toStr(d.name),
          toStr(d.code),
          toStr(d.currency),
          toStr(d.timeZone || d.timezone),
          toStr(d.locale),
          toStr(d.address || d.location),
          toStr(d.phone),
          toStr(d.email),
          toStr(d.status || 'active'),
          createdIso,
          tsToIso(d.updatedAt),
        ]);
      }

      const branchesTable: ExportDatasetTable = {
        tableName: 'branches',
        sheetName: 'Branches',
        headers: [
          'branchId',
          'name',
          'code',
          'currency',
          'timeZone',
          'locale',
          'address',
          'phone',
          'email',
          'status',
          'createdAt',
          'updatedAt',
        ],
        rows: branchRows,
      };

      return {
        key: datasetKey,
        label: 'Branches & Business Settings',
        recordCount: settingsTable.rows.length + branchRows.length,
        financialControlTotals: [],
        tables: [settingsTable, branchesTable],
      };
    }

    if (datasetKey === 'customers') {
      const snap = await db.collection(`tenants/${tenantId}/customers`).get();
      const rows: string[][] = [];
      for (const doc of snap.docs) {
        const d = doc.data() as Record<string, unknown>;
        const recBranchId = toStr(d.branchId || d.primaryBranchId);
        if (branchId && recBranchId !== branchId) {
          continue;
        }
        const createdIso = tsToIso(d.createdAt);
        if (!matchesExportDateRange(createdIso, dateFrom, dateTo)) {
          continue;
        }
        const branchName = lookups.branchesById.get(recBranchId)?.name ?? '';
        const tags = Array.isArray(d.tags) ? d.tags.join(';') : '';
        rows.push([
          doc.id,
          toStr(d.fullName),
          toStr(d.phone),
          toStr(d.email),
          toStr(d.status || 'active'),
          recBranchId,
          branchName,
          tags,
          toStr(d.notes),
          createdIso,
          tsToIso(d.updatedAt),
        ]);
      }

      return {
        key: datasetKey,
        label: 'Customers',
        recordCount: rows.length,
        financialControlTotals: [],
        tables: [
          {
            tableName: 'customers',
            sheetName: 'Customers',
            headers: [
              'customerId',
              'fullName',
              'phone',
              'email',
              'status',
              'branchId',
              'branchName',
              'tags',
              'notes',
              'createdAt',
              'updatedAt',
            ],
            rows,
          },
        ],
      };
    }

    if (datasetKey === 'invoices_and_allocations') {
      const [invoicesSnap, projectionsSnap, allocsSnap] = await Promise.all([
        db.collection(`tenants/${tenantId}/invoices`).get(),
        db.collection(`tenants/${tenantId}/invoiceProjections`).get(),
        db.collection(`tenants/${tenantId}/paymentAllocations`).get(),
      ]);

      const projById = new Map<string, Record<string, unknown>>();
      for (const doc of projectionsSnap.docs) {
        projById.set(doc.id, doc.data() as Record<string, unknown>);
      }

      const includedInvoiceIds = new Set<string>();
      const invoiceRows: string[][] = [];

      for (const doc of invoicesSnap.docs) {
        const d = doc.data() as Record<string, unknown>;
        const p = projById.get(doc.id) ?? {};
        const recBranchId = toStr(d.branchId || p.branchId);
        if (branchId && recBranchId !== branchId) {
          continue;
        }
        const issueDate =
          toStr(d.issueDate) ||
          tsToIso(d.issuedAt || p.issuedAt || d.createdAt);
        if (!matchesExportDateRange(issueDate, dateFrom, dateTo)) {
          continue;
        }
        includedInvoiceIds.add(doc.id);
        const currency = toStr(d.currency || p.currency);
        const subtotalMinor = toInt(d.subtotalMinor);
        const discountMinor = toInt(d.discountMinor);
        const taxMinor = toInt(d.taxMinor);
        const totalMinor = toInt(d.totalMinor ?? p.totalMinor);
        const paidMinor = toInt(p.paidMinor ?? d.paidMinor);
        const creditedMinor = toInt(p.creditedMinor ?? d.creditedMinor);
        const balanceDueMinor = toInt(
          p.balanceDueMinor ??
            d.balanceDueMinor ??
            totalMinor - paidMinor - creditedMinor
        );
        const customerId = toStr(d.customerId || p.customerId);
        const cust = lookups.customersById.get(customerId);
        const status = toStr(p.status || d.status);

        if (status !== 'void') {
          addMetric(totals, currency, 'invoiced_total', totalMinor);
          addMetric(totals, currency, 'invoice_balance_due', balanceDueMinor);
        }

        invoiceRows.push([
          doc.id,
          toStr(d.invoiceNumber || p.invoiceNumber),
          recBranchId,
          lookups.branchesById.get(recBranchId)?.name ?? '',
          customerId,
          cust?.fullName ?? '',
          cust?.phone ?? '',
          currency,
          status,
          toStr(d.issueDate) || issueDate.slice(0, 10),
          toStr(d.dueDate || p.dueDate),
          formatMinorAmountForExport(subtotalMinor, currency),
          formatMinorAmountForExport(discountMinor, currency),
          formatMinorAmountForExport(taxMinor, currency),
          formatMinorAmountForExport(totalMinor, currency),
          String(totalMinor),
          formatMinorAmountForExport(paidMinor, currency),
          formatMinorAmountForExport(creditedMinor, currency),
          formatMinorAmountForExport(balanceDueMinor, currency),
          String(balanceDueMinor),
          toStr(d.notes),
          tsToIso(d.issuedAt || d.createdAt),
        ]);
      }

      const allocationRows: string[][] = [];
      for (const doc of allocsSnap.docs) {
        const d = doc.data() as Record<string, unknown>;
        const recBranchId = toStr(d.branchId);
        const invoiceId = toStr(d.invoiceId);
        if (branchId && recBranchId !== branchId) {
          continue;
        }
        const allocDate = tsToIso(d.postedAt || d.allocatedAt || d.createdAt);
        if (
          (dateFrom || dateTo) &&
          !includedInvoiceIds.has(invoiceId) &&
          !matchesExportDateRange(allocDate, dateFrom, dateTo)
        ) {
          continue;
        }
        const currency = toStr(d.currency);
        const amountMinor = toInt(d.amountMinor);
        allocationRows.push([
          doc.id,
          toStr(d.paymentId),
          invoiceId,
          toStr(d.openingBalanceId),
          recBranchId,
          toStr(d.customerId),
          currency,
          formatMinorAmountForExport(amountMinor, currency),
          String(amountMinor),
          toStr(d.allocationType || d.status || 'active'),
          allocDate,
        ]);
      }

      return {
        key: datasetKey,
        label: 'Invoices & Payment Allocations',
        recordCount: invoiceRows.length + allocationRows.length,
        financialControlTotals: [...totals.values()],
        tables: [
          {
            tableName: 'invoices',
            sheetName: 'Invoices',
            headers: [
              'invoiceId',
              'invoiceNumber',
              'branchId',
              'branchName',
              'customerId',
              'customerName',
              'customerPhone',
              'currency',
              'status',
              'issueDate',
              'dueDate',
              'subtotal',
              'discount',
              'tax',
              'total',
              'totalMinor',
              'paid',
              'credited',
              'balanceDue',
              'balanceDueMinor',
              'notes',
              'issuedAt',
            ],
            rows: invoiceRows,
          },
          {
            tableName: 'payment_allocations',
            sheetName: 'Payment Allocations',
            headers: [
              'allocationId',
              'paymentId',
              'invoiceId',
              'openingBalanceId',
              'branchId',
              'customerId',
              'currency',
              'amount',
              'amountMinor',
              'allocationType',
              'postedAt',
            ],
            rows: allocationRows,
          },
        ],
      };
    }

    if (datasetKey === 'payments_and_historical_receipts') {
      const [paymentsSnap, payProjSnap, historicalSnap] = await Promise.all([
        db.collection(`tenants/${tenantId}/payments`).get(),
        db.collection(`tenants/${tenantId}/paymentProjections`).get(),
        db.collection(`tenants/${tenantId}/historicalReceipts`).get(),
      ]);

      const projById = new Map<string, Record<string, unknown>>();
      for (const doc of payProjSnap.docs) {
        projById.set(doc.id, doc.data() as Record<string, unknown>);
      }

      const paymentRows: string[][] = [];
      for (const doc of paymentsSnap.docs) {
        const d = doc.data() as Record<string, unknown>;
        const p = projById.get(doc.id) ?? {};
        const recBranchId = toStr(d.branchId || p.branchId);
        if (branchId && recBranchId !== branchId) {
          continue;
        }
        const paidAt =
          toStr(d.effectiveDate) ||
          tsToIso(d.postedAt || p.postedAt || d.createdAt);
        if (!matchesExportDateRange(paidAt, dateFrom, dateTo)) {
          continue;
        }
        const currency = toStr(d.currency || p.currency);
        const amountMinor = toInt(d.amountMinor ?? p.amountMinor);
        const allocatedMinor = toInt(p.allocatedMinor ?? d.allocatedMinor);
        const unallocatedMinor = toInt(
          p.unallocatedMinor ??
            d.unallocatedMinor ??
            amountMinor - allocatedMinor
        );
        const status = toStr(p.status || d.status || 'posted');
        const customerId = toStr(d.customerId || p.customerId);
        const cust = lookups.customersById.get(customerId);

        if (status !== 'reversed' && status !== 'void') {
          addMetric(totals, currency, 'payments_total', amountMinor);
        }

        paymentRows.push([
          doc.id,
          toStr(d.receiptNumber || p.receiptNumber),
          recBranchId,
          lookups.branchesById.get(recBranchId)?.name ?? '',
          customerId,
          cust?.fullName ?? '',
          cust?.phone ?? '',
          currency,
          formatMinorAmountForExport(amountMinor, currency),
          String(amountMinor),
          formatMinorAmountForExport(allocatedMinor, currency),
          formatMinorAmountForExport(unallocatedMinor, currency),
          toStr(d.method || p.method),
          status,
          paidAt,
          toStr(d.reference),
          toStr(d.notes),
          tsToIso(d.postedAt || d.createdAt),
        ]);
      }

      const historicalRows: string[][] = [];
      for (const doc of historicalSnap.docs) {
        const d = doc.data() as Record<string, unknown>;
        const recBranchId = toStr(d.branchId);
        if (branchId && recBranchId !== branchId) {
          continue;
        }
        const paidDate =
          toStr(d.effectiveDate) ||
          tsToIso(d.paidAt).slice(0, 10) ||
          tsToIso(d.importedAt || d.createdAt).slice(0, 10);
        if (!matchesExportDateRange(paidDate, dateFrom, dateTo)) {
          continue;
        }
        const currency = toStr(d.currency);
        const amountMinor = toInt(d.amountPaidMinor ?? d.amountMinor);
        const customerId = toStr(d.customerId);
        const cust = lookups.customersById.get(customerId);

        addMetric(totals, currency, 'historical_receipts_total', amountMinor);

        historicalRows.push([
          doc.id,
          recBranchId,
          lookups.branchesById.get(recBranchId)?.name ?? '',
          customerId,
          cust?.fullName ?? '',
          cust?.phone ?? '',
          cust?.email ?? '',
          currency,
          formatMinorAmountForExport(amountMinor, currency),
          String(amountMinor),
          toStr(d.method),
          paidDate,
          toStr(d.legacyPaymentId || d.legacyTransactionId),
          toStr(d.periodStart),
          toStr(d.periodEnd),
          toStr(d.notes),
          toStr(d.importJobId),
          tsToIso(d.importedAt || d.createdAt),
        ]);
      }

      return {
        key: datasetKey,
        label: 'Payments & Historical Receipts',
        recordCount: paymentRows.length + historicalRows.length,
        financialControlTotals: [...totals.values()],
        tables: [
          {
            tableName: 'payments',
            sheetName: 'Payments',
            headers: [
              'paymentId',
              'receiptNumber',
              'branchId',
              'branchName',
              'customerId',
              'customerName',
              'customerPhone',
              'currency',
              'amount',
              'amountMinor',
              'allocated',
              'unallocated',
              'method',
              'status',
              'paidDate',
              'reference',
              'notes',
              'postedAt',
            ],
            rows: paymentRows,
          },
          {
            tableName: 'historical_receipts',
            sheetName: 'Historical Receipts',
            headers: [
              'receiptId',
              'branchId',
              'branchName',
              'customerId',
              'customerName',
              'customerPhone',
              'customerEmail',
              'currency',
              'amount',
              'amountMinor',
              'method',
              'paidDate',
              'externalReference',
              'periodStart',
              'periodEnd',
              'notes',
              'importJobId',
              'importedAt',
            ],
            rows: historicalRows,
          },
        ],
      };
    }

    if (datasetKey === 'credit_notes_refunds_opening_balances') {
      const [creditNotesSnap, cnProjSnap, refundsSnap, openingSnap] =
        await Promise.all([
          db.collection(`tenants/${tenantId}/creditNotes`).get(),
          db.collection(`tenants/${tenantId}/creditNoteProjections`).get(),
          db.collection(`tenants/${tenantId}/refunds`).get(),
          db.collection(`tenants/${tenantId}/openingBalances`).get(),
        ]);

      const cnProjById = new Map<string, Record<string, unknown>>();
      for (const doc of cnProjSnap.docs) {
        cnProjById.set(doc.id, doc.data() as Record<string, unknown>);
      }

      const creditNoteRows: string[][] = [];
      for (const doc of creditNotesSnap.docs) {
        const d = doc.data() as Record<string, unknown>;
        const p = cnProjById.get(doc.id) ?? {};
        const recBranchId = toStr(d.branchId || p.branchId);
        if (branchId && recBranchId !== branchId) {
          continue;
        }
        const issueDate =
          toStr(d.effectiveDate) || tsToIso(d.issuedAt || d.createdAt);
        if (!matchesExportDateRange(issueDate, dateFrom, dateTo)) {
          continue;
        }
        const currency = toStr(d.currency || p.currency);
        const amountMinor = toInt(d.amountMinor ?? p.amountMinor);
        const remainingMinor = toInt(
          p.remainingCreditMinor ?? d.remainingCreditMinor
        );
        const customerId = toStr(d.customerId || p.customerId);
        const cust = lookups.customersById.get(customerId);

        addMetric(totals, currency, 'credit_notes_total', amountMinor);

        creditNoteRows.push([
          doc.id,
          toStr(d.creditNoteNumber || p.creditNoteNumber),
          toStr(d.originalInvoiceId || d.invoiceId),
          recBranchId,
          lookups.branchesById.get(recBranchId)?.name ?? '',
          customerId,
          cust?.fullName ?? '',
          cust?.phone ?? '',
          currency,
          formatMinorAmountForExport(amountMinor, currency),
          String(amountMinor),
          formatMinorAmountForExport(remainingMinor, currency),
          toStr(p.status || d.status || 'issued'),
          issueDate,
          toStr(d.reason),
          tsToIso(d.issuedAt || d.createdAt),
        ]);
      }

      const refundRows: string[][] = [];
      for (const doc of refundsSnap.docs) {
        const d = doc.data() as Record<string, unknown>;
        const recBranchId = toStr(d.branchId);
        if (branchId && recBranchId !== branchId) {
          continue;
        }
        const refundedAt =
          toStr(d.effectiveDate) || tsToIso(d.postedAt || d.createdAt);
        if (!matchesExportDateRange(refundedAt, dateFrom, dateTo)) {
          continue;
        }
        const currency = toStr(d.currency);
        const amountMinor = toInt(d.amountMinor);
        const customerId = toStr(d.customerId);
        const cust = lookups.customersById.get(customerId);

        addMetric(totals, currency, 'refunds_total', amountMinor);

        refundRows.push([
          doc.id,
          toStr(d.refundNumber),
          toStr(d.paymentId),
          recBranchId,
          lookups.branchesById.get(recBranchId)?.name ?? '',
          customerId,
          cust?.fullName ?? '',
          cust?.phone ?? '',
          currency,
          formatMinorAmountForExport(amountMinor, currency),
          String(amountMinor),
          toStr(d.method),
          toStr(d.status || 'posted'),
          refundedAt,
          toStr(d.reason),
          tsToIso(d.postedAt || d.createdAt),
        ]);
      }

      const openingRows: string[][] = [];
      for (const doc of openingSnap.docs) {
        const d = doc.data() as Record<string, unknown>;
        const recBranchId = toStr(d.branchId);
        if (branchId && recBranchId !== branchId) {
          continue;
        }
        const asOfDate = toStr(d.asOfDate) || tsToIso(d.createdAt).slice(0, 10);
        if (!matchesExportDateRange(asOfDate, dateFrom, dateTo)) {
          continue;
        }
        const currency = toStr(d.currency);
        const amountMinor = toInt(d.amountMinor);
        const balanceType = toStr(d.balanceType);
        const remainingDueMinor = toInt(d.remainingDueMinor);
        const settledMinor = toInt(d.settledMinor);
        const remainingCreditMinor = toInt(d.remainingCreditMinor);
        const consumedMinor = toInt(d.consumedMinor);
        const customerId = toStr(d.customerId);
        const cust = lookups.customersById.get(customerId);

        addMetric(
          totals,
          currency,
          balanceType === 'customer_credit'
            ? 'opening_customer_credit'
            : 'opening_receivable',
          amountMinor
        );

        openingRows.push([
          doc.id,
          recBranchId,
          lookups.branchesById.get(recBranchId)?.name ?? '',
          customerId,
          cust?.fullName ?? '',
          cust?.phone ?? '',
          cust?.email ?? '',
          balanceType,
          currency,
          formatMinorAmountForExport(amountMinor, currency),
          String(amountMinor),
          formatMinorAmountForExport(remainingDueMinor, currency),
          formatMinorAmountForExport(settledMinor, currency),
          formatMinorAmountForExport(remainingCreditMinor, currency),
          formatMinorAmountForExport(consumedMinor, currency),
          asOfDate,
          toStr(d.reference),
          toStr(d.notes),
          toStr(d.importJobId),
          tsToIso(d.createdAt),
        ]);
      }

      return {
        key: datasetKey,
        label: 'Credit Notes, Refunds & Opening Balances',
        recordCount:
          creditNoteRows.length + refundRows.length + openingRows.length,
        financialControlTotals: [...totals.values()],
        tables: [
          {
            tableName: 'credit_notes',
            sheetName: 'Credit Notes',
            headers: [
              'creditNoteId',
              'creditNoteNumber',
              'originalInvoiceId',
              'branchId',
              'branchName',
              'customerId',
              'customerName',
              'customerPhone',
              'currency',
              'amount',
              'amountMinor',
              'remainingCredit',
              'status',
              'issueDate',
              'reason',
              'issuedAt',
            ],
            rows: creditNoteRows,
          },
          {
            tableName: 'refunds',
            sheetName: 'Refunds',
            headers: [
              'refundId',
              'refundNumber',
              'paymentId',
              'branchId',
              'branchName',
              'customerId',
              'customerName',
              'customerPhone',
              'currency',
              'amount',
              'amountMinor',
              'method',
              'status',
              'refundDate',
              'reason',
              'postedAt',
            ],
            rows: refundRows,
          },
          {
            tableName: 'opening_balances',
            sheetName: 'Opening Balances',
            headers: [
              'openingBalanceId',
              'branchId',
              'branchName',
              'customerId',
              'customerName',
              'customerPhone',
              'customerEmail',
              'balanceType',
              'currency',
              'amount',
              'amountMinor',
              'remainingDue',
              'settled',
              'remainingCredit',
              'consumed',
              'asOfDate',
              'reference',
              'notes',
              'importJobId',
              'createdAt',
            ],
            rows: openingRows,
          },
        ],
      };
    }

    const accountsSnap = await db
      .collection(`tenants/${tenantId}/customerBillingAccounts`)
      .get();
    const accountRows: string[][] = [];

    for (const doc of accountsSnap.docs) {
      const d = doc.data() as Record<string, unknown>;
      const recBranchId = toStr(d.branchId);
      if (branchId && recBranchId !== branchId) {
        continue;
      }
      const updatedIso = tsToIso(d.updatedAt);
      if (!matchesExportDateRange(updatedIso, dateFrom, dateTo)) {
        continue;
      }
      const currency = toStr(d.currency);
      const receivableMinor = toInt(d.receivableMinor);
      const creditBalanceMinor = toInt(d.creditBalanceMinor);
      const deferredRevenueMinor = toInt(d.deferredRevenueMinor);
      const earnedRevenueMinor = toInt(d.earnedRevenueMinor);
      const taxLiabilityMinor = toInt(d.taxLiabilityMinor);
      const cashCollectedMinor = toInt(d.cashCollectedMinor);
      const cashRefundedMinor = toInt(d.cashRefundedMinor);
      const totalInvoicedMinor = toInt(d.totalInvoicedMinor);
      const totalCreditedMinor = toInt(d.totalCreditedMinor);
      const customerId = toStr(d.customerId);
      const cust = lookups.customersById.get(customerId);

      addMetric(
        totals,
        currency,
        'account_receivable_balance',
        receivableMinor
      );
      addMetric(totals, currency, 'account_credit_balance', creditBalanceMinor);

      accountRows.push([
        doc.id,
        recBranchId,
        lookups.branchesById.get(recBranchId)?.name ?? '',
        customerId,
        cust?.fullName ?? '',
        cust?.phone ?? '',
        cust?.email ?? '',
        currency,
        formatMinorAmountForExport(receivableMinor, currency),
        String(receivableMinor),
        formatMinorAmountForExport(creditBalanceMinor, currency),
        String(creditBalanceMinor),
        formatMinorAmountForExport(deferredRevenueMinor, currency),
        formatMinorAmountForExport(earnedRevenueMinor, currency),
        formatMinorAmountForExport(taxLiabilityMinor, currency),
        formatMinorAmountForExport(cashCollectedMinor, currency),
        formatMinorAmountForExport(cashRefundedMinor, currency),
        formatMinorAmountForExport(totalInvoicedMinor, currency),
        formatMinorAmountForExport(totalCreditedMinor, currency),
        String(toInt(d.openInvoiceCount)),
        String(toInt(d.ledgerSequence ?? d.lastLedgerSequence)),
        updatedIso,
      ]);
    }

    return {
      key: 'customer_account_balances',
      label: 'Customer Account Balances',
      recordCount: accountRows.length,
      financialControlTotals: [...totals.values()],
      tables: [
        {
          tableName: 'customer_account_balances',
          sheetName: 'Account Balances',
          headers: [
            'accountKey',
            'branchId',
            'branchName',
            'customerId',
            'customerName',
            'customerPhone',
            'customerEmail',
            'currency',
            'receivable',
            'receivableMinor',
            'creditBalance',
            'creditBalanceMinor',
            'deferredRevenue',
            'earnedRevenue',
            'taxLiability',
            'cashCollected',
            'cashRefunded',
            'totalInvoiced',
            'totalCredited',
            'openInvoiceCount',
            'ledgerSequence',
            'updatedAt',
          ],
          rows: accountRows,
        },
      ],
    };
  }

  private async extractRequestedDatasets(params: {
    tenantId: string;
    datasets: string[];
    branchId?: string | null;
    dateFrom?: string | null;
    dateTo?: string | null;
  }): Promise<{
    tenantData: Record<string, unknown>;
    enabledProducts: string[];
    extracted: ExportDatasetExtractResult[];
  }> {
    const { tenantData, enabledProducts } = await this.getTenantContext(
      params.tenantId
    );
    const uniqueDatasets = [...new Set(params.datasets)];
    const coreKeySet = new Set<string>(
      CORE_EXPORT_DESCRIPTORS.map((d) => d.key)
    );
    const lookups = await this.loadTenantLookupMaps(params.tenantId);

    const filter: ExportDatasetFilter = {
      tenantId: params.tenantId,
      branchId: params.branchId ?? null,
      dateFrom: params.dateFrom ?? null,
      dateTo: params.dateTo ?? null,
    };

    const extracted: ExportDatasetExtractResult[] = [];
    for (const key of uniqueDatasets) {
      if (coreKeySet.has(key)) {
        extracted.push(
          await this.extractCoreDataset(
            key as CoreExportDatasetKey,
            filter,
            tenantData,
            enabledProducts,
            lookups
          )
        );
        continue;
      }

      const provider = this.registry.findProviderForDataset(key);
      if (!provider) {
        throw new BadRequestException({
          code: 'INVALID_DATASET',
          message: `Unknown export dataset "${key}".`,
        });
      }
      if (!enabledProducts.includes(provider.productKey)) {
        throw new BadRequestException({
          code: 'PRODUCT_NOT_ENABLED',
          message: `Dataset "${key}" requires product "${provider.productKey}", which is not enabled for this tenant.`,
        });
      }
      extracted.push(await provider.extractDataset(key, filter));
    }

    return { tenantData, enabledProducts, extracted };
  }

  async previewExport(params: {
    tenantId: string;
    datasets: string[];
    branchId?: string | null;
    dateFrom?: string | null;
    dateTo?: string | null;
  }): Promise<PlatformExportPreviewResult> {
    const { extracted } = await this.extractRequestedDatasets(params);
    const totalRecords = extracted.reduce((sum, d) => sum + d.recordCount, 0);
    const financialControlTotals = mergeFinancialControlTotals(
      extracted.map((d) => d.financialControlTotals)
    );

    return {
      tenantId: params.tenantId,
      branchId: params.branchId ?? null,
      dateFrom: params.dateFrom ?? null,
      dateTo: params.dateTo ?? null,
      datasets: extracted.map((d) => ({
        key: d.key,
        label: d.label,
        recordCount: d.recordCount,
        tableNames: d.tables.map((t) => t.tableName),
        financialControlTotals: d.financialControlTotals,
      })),
      totalRecords,
      financialControlTotals,
    };
  }

  async createExport(params: {
    tenantId: string;
    actorUid: string;
    actorEmail: string | null;
    datasets: string[];
    format: ExportFormat;
    tableName?: string | null;
    branchId?: string | null;
    dateFrom?: string | null;
    dateTo?: string | null;
    reason: string;
    requestId: string;
  }): Promise<PlatformExportArtifactMetadata> {
    this.pruneExpiredArtifacts();

    const { tenantData, extracted } = await this.extractRequestedDatasets({
      tenantId: params.tenantId,
      datasets: params.datasets,
      branchId: params.branchId,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
    });

    const allTables = extracted.flatMap((d) => d.tables);
    const tables = params.tableName
      ? allTables.filter((t) => t.tableName === params.tableName)
      : allTables;
    if (params.tableName && tables.length === 0) {
      throw new BadRequestException({
        code: 'INVALID_EXPORT_TABLE',
        message: `Table "${params.tableName}" does not exist in the selected datasets.`,
      });
    }
    const totalRecords = params.tableName
      ? tables.reduce((sum, t) => sum + t.rows.length, 0)
      : extracted.reduce((sum, d) => sum + d.recordCount, 0);
    const financialControlTotals = mergeFinancialControlTotals(
      extracted.map((d) => d.financialControlTotals)
    );

    if (params.format === 'csv' && tables.length !== 1) {
      throw new BadRequestException({
        code: 'INVALID_EXPORT_FORMAT',
        message:
          'Single-file CSV export supports one table at a time (specify tableName for multi-table datasets, or use XLSX or ZIP).',
      });
    }

    const exportId = randomUUID();
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + EXPORT_ARTIFACT_TTL_MS);
    const dateStamp = createdAt.toISOString().slice(0, 10);
    const slug = toStr(tenantData.slug || params.tenantId).replace(
      /[^a-zA-Z0-9_-]/g,
      '-'
    );

    let buffer: Buffer;
    let contentType: string;
    let fileName: string;

    if (params.format === 'csv') {
      const onlyTable = tables[0]!;
      buffer = Buffer.from(
        buildSanitizedCsv(onlyTable.headers, onlyTable.rows),
        'utf8'
      );
      contentType = 'text/csv; charset=utf-8';
      fileName = `${slug}-${onlyTable.tableName}-${dateStamp}.csv`;
    } else if (params.format === 'xlsx') {
      buffer = await buildSanitizedXlsxBuffer(tables);
      contentType =
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      const suffix =
        extracted.length === 1 && extracted[0]
          ? extracted[0].key
          : 'data-export';
      fileName = `${slug}-${suffix}-${dateStamp}.xlsx`;
    } else {
      buffer = buildExportZipBuffer({
        tables,
        manifest: {
          exportId,
          tenantId: params.tenantId,
          tenantName: toStr(tenantData.name),
          exportedAt: createdAt.toISOString(),
          actorUid: params.actorUid,
          reason: params.reason,
          scope: {
            branchId: params.branchId ?? null,
            dateFrom: params.dateFrom ?? null,
            dateTo: params.dateTo ?? null,
          },
          datasets: extracted.map((d) => ({
            key: d.key,
            label: d.label,
            recordCount: d.recordCount,
            financialControlTotals: d.financialControlTotals,
          })),
          totalRecords,
          financialControlTotals,
        },
      });
      contentType = 'application/zip';
      fileName = `${slug}-export-all-${dateStamp}.zip`;
    }

    const fileFingerprint = computeExportBufferFingerprint(buffer);
    const downloadPath = `/v1/platform/tenants/${params.tenantId}/data/exports/${exportId}/download`;

    const metadata: PlatformExportArtifactMetadata = {
      exportId,
      tenantId: params.tenantId,
      format: params.format,
      fileName,
      contentType,
      byteLength: buffer.byteLength,
      fileFingerprint,
      datasets: extracted.map((d) => d.key),
      branchId: params.branchId ?? null,
      dateFrom: params.dateFrom ?? null,
      dateTo: params.dateTo ?? null,
      reason: params.reason,
      totalRecords,
      financialControlTotals,
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      downloadPath,
    };

    const db = this.firebase.firestore;
    const nowTs = Timestamp.fromDate(createdAt);
    const platformAuditId = randomUUID();
    const activityId = randomUUID();

    const activityTotalsByCurrency = new Map<
      string,
      ImportFinancialControlTotal
    >();
    for (const t of financialControlTotals) {
      const existing = activityTotalsByCurrency.get(t.currency) ?? {
        currency: t.currency,
        rowCount: 0,
        totalAmountMinor: 0,
        receivableMinor: 0,
        customerCreditMinor: 0,
      };
      existing.rowCount += t.recordCount;
      existing.totalAmountMinor += t.totalMinor;
      if (
        t.metric === 'opening_receivable' ||
        t.metric === 'account_receivable_balance' ||
        t.metric === 'invoice_balance_due'
      ) {
        existing.receivableMinor += t.totalMinor;
      }
      if (
        t.metric === 'opening_customer_credit' ||
        t.metric === 'account_credit_balance'
      ) {
        existing.customerCreditMinor += t.totalMinor;
      }
      activityTotalsByCurrency.set(t.currency, existing);
    }

    await db.runTransaction(async (tx) => {
      await revalidatePlatformActorInTransaction(
        db,
        tx,
        params.actorUid,
        'platform:data:export'
      );

      tx.create(db.doc(`platformAuditLogs/${platformAuditId}`), {
        auditId: platformAuditId,
        actorUid: params.actorUid,
        action: 'platform.data.export_generated',
        targetType: 'data_export',
        targetId: exportId,
        tenantId: params.tenantId,
        reason: params.reason,
        requestId: params.requestId,
        metadata: {
          format: params.format,
          datasets: metadata.datasets,
          branchId: metadata.branchId,
          dateFrom: metadata.dateFrom,
          dateTo: metadata.dateTo,
          fileName,
          byteLength: metadata.byteLength,
          fileFingerprint,
          totalRecords,
          financialControlTotals,
        },
        createdAt: nowTs,
      });

      tx.create(
        db.doc(`tenants/${params.tenantId}/dataMovementLogs/${activityId}`),
        {
          eventId: activityId,
          tenantId: params.tenantId,
          action: 'export',
          actorUid: params.actorUid,
          actorEmail: params.actorEmail,
          datasets: metadata.datasets,
          format: params.format,
          scope: {
            branchId: metadata.branchId,
            dateFrom: metadata.dateFrom,
            dateTo: metadata.dateTo,
          },
          reason: params.reason,
          fileName,
          fileFingerprint,
          recordCounts: {
            total: totalRecords,
            imported: 0,
            alreadyImported: 0,
            failed: 0,
            exported: totalRecords,
          },
          financialControlTotals: [...activityTotalsByCurrency.values()],
          outcome: 'completed',
          referenceId: exportId,
          requestId: params.requestId,
          createdAt: nowTs,
        }
      );
    });

    this.artifactCache.set(exportId, {
      exportId,
      tenantId: params.tenantId,
      actorUid: params.actorUid,
      fileName,
      contentType,
      buffer,
      expiresAtMs: expiresAt.getTime(),
      metadata,
    });

    return metadata;
  }

  getAuthenticatedExportDownload(params: {
    tenantId: string;
    exportId: string;
    actorUid: string;
  }): {
    fileName: string;
    contentType: string;
    buffer: Buffer;
    fileFingerprint: string;
  } {
    this.pruneExpiredArtifacts();
    const item = this.artifactCache.get(params.exportId);
    if (!item || item.tenantId !== params.tenantId) {
      throw new NotFoundException({
        code: 'EXPORT_NOT_FOUND_OR_EXPIRED',
        message:
          'Export file was not found or its short-lived download link has expired. Generate a fresh export.',
      });
    }
    if (item.actorUid !== params.actorUid) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message:
          'Only the authorized platform administrator who generated this export can download it.',
      });
    }
    return {
      fileName: item.fileName,
      contentType: item.contentType,
      buffer: item.buffer,
      fileFingerprint: item.metadata.fileFingerprint,
    };
  }
}
