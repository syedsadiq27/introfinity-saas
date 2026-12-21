import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  addCalendarDays,
  aggregateFinancialReport,
  resolveReportDateRange,
  type ReportBranchMeta,
  type ReportCreditNoteInput,
  type ReportHistoricalReceiptInput,
  type ReportInvoiceInput,
  type ReportOpenInvoiceInput,
  type ReportPaymentInput,
  type ReportRefundInput,
} from '../../business/billing/billing-reporting-policy';
import type {
  FinancialReportResponse,
  ReportPeriod,
} from '../../business/billing/billing-reporting.types';
import type {
  HistoricalReceiptRecord,
  HistoricalReceiptResolutionStatus,
  InvoiceLineItemSnapshot,
  InvoiceRecord,
  PaymentAllocationRecord,
  PaymentMethod,
  PaymentRecord,
} from '../../business/billing/billing.types';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import type {
  PdfBrandContext,
  PdfCustomerContact,
  PdfInvoiceAllocationLine,
  PdfPaymentAllocatedInvoice,
} from '../pdf/billing-pdf.service';
import {
  BillingInvoiceRepository,
  mapInvoiceProjection,
  mapInvoiceWithProjection,
} from './billing-invoice.repository';
import { BillingPaymentRepository } from './billing-payment.repository';
import { FirebaseService } from './firebase.service';
import { toIsoString } from './firestore-helpers';
import { PrivateStorageService } from './private-storage.service';

function isWithinScope(actorScope: TenantScope, branchId: string): boolean {
  if (!branchId) {
    return actorScope.type === 'tenant';
  }
  return scopeCovers(actorScope, { type: 'branches', branchIds: [branchId] });
}

function normalizePaymentMethod(raw: unknown): PaymentMethod {
  if (
    raw === 'cash' ||
    raw === 'upi' ||
    raw === 'card' ||
    raw === 'bank_transfer'
  ) {
    return raw;
  }
  return 'other';
}

@Injectable()
export class BillingReportingRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService,
    @Inject(PrivateStorageService)
    private readonly storage: PrivateStorageService,
    @Inject(BillingInvoiceRepository)
    private readonly billingInvoices: BillingInvoiceRepository,
    @Inject(BillingPaymentRepository)
    private readonly billingPayments: BillingPaymentRepository
  ) {}

  private async batchGetDocs(
    collectionPath: string,
    ids: string[]
  ): Promise<Map<string, Record<string, unknown>>> {
    const map = new Map<string, Record<string, unknown>>();
    const uniqueIds = Array.from(new Set(ids.filter((id) => id.length > 0)));
    if (uniqueIds.length === 0) {
      return map;
    }
    const db = this.firebase.firestore;
    const chunkSize = 100;
    for (let i = 0; i < uniqueIds.length; i += chunkSize) {
      const refs = uniqueIds
        .slice(i, i + chunkSize)
        .map((id) => db.doc(`${collectionPath}/${id}`));
      const snaps = await db.getAll(...refs);
      for (const snap of snaps) {
        if (snap.exists) {
          map.set(snap.id, (snap.data() as Record<string, unknown>) ?? {});
        }
      }
    }
    return map;
  }

  async getFinancialReport(params: {
    tenantId: string;
    actorScope: TenantScope;
    period: ReportPeriod;
    from?: string;
    to?: string;
    branchId?: string;
    includeHistorical: boolean;
  }): Promise<FinancialReportResponse> {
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
    const [tenantSnap, branchesSnap] = await Promise.all([
      db.doc(`tenants/${params.tenantId}`).get(),
      db.collection(`tenants/${params.tenantId}/branches`).get(),
    ]);

    const tenantData = (tenantSnap.data() as Record<string, unknown>) ?? {};
    const tenantDefaultTz =
      typeof tenantData.defaultTimezone === 'string' &&
      tenantData.defaultTimezone.trim()
        ? tenantData.defaultTimezone
        : 'UTC';

    const authorizedBranches: ReportBranchMeta[] = [];
    for (const doc of branchesSnap.docs) {
      const data = doc.data() as Record<string, unknown>;
      if (!isWithinScope(params.actorScope, doc.id)) {
        continue;
      }
      if (params.branchId && doc.id !== params.branchId) {
        continue;
      }
      authorizedBranches.push({
        branchId: doc.id,
        name: typeof data.name === 'string' ? data.name : doc.id,
        code:
          typeof data.code === 'string' && data.code.trim() ? data.code : null,
        currency: typeof data.currency === 'string' ? data.currency : 'USD',
        timezone:
          typeof data.timezone === 'string' && data.timezone.trim()
            ? data.timezone
            : tenantDefaultTz,
      });
    }

    const selectedTimeZone =
      (params.branchId
        ? authorizedBranches.find((b) => b.branchId === params.branchId)
            ?.timezone
        : authorizedBranches.length === 1
          ? authorizedBranches[0]?.timezone
          : tenantDefaultTz) ?? tenantDefaultTz;

    let window;
    try {
      window = resolveReportDateRange({
        period: params.period,
        from: params.from,
        to: params.to,
        timeZone: selectedTimeZone,
      });
    } catch (err) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message:
          err instanceof Error ? err.message : 'Invalid report date range',
      });
    }

    const invoiceLookbackFrom = addCalendarDays(window.previousFrom, -366);
    const matchesBranch = (branchId: string): boolean => {
      if (!isWithinScope(params.actorScope, branchId)) {
        return false;
      }
      if (params.branchId && branchId !== params.branchId) {
        return false;
      }
      return true;
    };

    const [
      invoicesSnap,
      openProjsSnap,
      paymentsSnap,
      refundsSnap,
      creditNotesSnap,
      historicalSnap,
    ] = await Promise.all([
      db
        .collection(`tenants/${params.tenantId}/invoices`)
        .where('effectiveDate', '>=', invoiceLookbackFrom)
        .where('effectiveDate', '<=', window.to)
        .get(),
      db
        .collection(`tenants/${params.tenantId}/invoiceProjections`)
        .where('balanceDueMinor', '>', 0)
        .get(),
      db
        .collection(`tenants/${params.tenantId}/payments`)
        .where('effectiveDate', '>=', window.previousFrom)
        .where('effectiveDate', '<=', window.to)
        .get(),
      db
        .collection(`tenants/${params.tenantId}/refunds`)
        .where('effectiveDate', '>=', window.previousFrom)
        .where('effectiveDate', '<=', window.to)
        .get(),
      db
        .collection(`tenants/${params.tenantId}/creditNotes`)
        .where('effectiveDate', '>=', invoiceLookbackFrom)
        .where('effectiveDate', '<=', window.to)
        .get(),
      params.includeHistorical
        ? db
            .collection(`tenants/${params.tenantId}/historicalReceipts`)
            .where('effectiveDate', '>=', window.previousFrom)
            .where('effectiveDate', '<=', window.to)
            .get()
        : Promise.resolve(null),
    ]);

    const scopedInvoiceDocs = invoicesSnap.docs.filter((doc) =>
      matchesBranch(String(doc.get('branchId') ?? ''))
    );
    const scopedPaymentDocs = paymentsSnap.docs.filter((doc) =>
      matchesBranch(String(doc.get('branchId') ?? ''))
    );

    const invProjMap = new Map<string, Record<string, unknown>>();
    for (const doc of openProjsSnap.docs) {
      invProjMap.set(doc.id, (doc.data() as Record<string, unknown>) ?? {});
    }
    const missingInvProjIds = scopedInvoiceDocs
      .map((doc) => doc.id)
      .filter((id) => !invProjMap.has(id));

    const [fetchedInvProjMap, payProjMap] = await Promise.all([
      this.batchGetDocs(
        `tenants/${params.tenantId}/invoiceProjections`,
        missingInvProjIds
      ),
      this.batchGetDocs(
        `tenants/${params.tenantId}/paymentProjections`,
        scopedPaymentDocs.map((doc) => doc.id)
      ),
    ]);
    for (const [id, data] of fetchedInvProjMap.entries()) {
      invProjMap.set(id, data);
    }

    const creditedNetByInvoice = new Map<string, number>();
    const creditNotes: ReportCreditNoteInput[] = [];
    for (const doc of creditNotesSnap.docs) {
      const data = doc.data() as Record<string, unknown>;
      const branchId = String(data.branchId ?? '');
      if (!matchesBranch(branchId)) {
        continue;
      }
      const originalInvoiceId = String(data.originalInvoiceId ?? '');
      const netMinor = Number(data.netMinor ?? 0);
      const totalMinor = Number(data.totalMinor ?? 0);
      const effectiveDate = String(data.effectiveDate ?? '');
      if (originalInvoiceId && netMinor > 0) {
        creditedNetByInvoice.set(
          originalInvoiceId,
          (creditedNetByInvoice.get(originalInvoiceId) ?? 0) + netMinor
        );
      }
      if (effectiveDate >= window.previousFrom && effectiveDate <= window.to) {
        creditNotes.push({
          creditNoteId: doc.id,
          originalInvoiceId,
          branchId,
          currency: String(data.currency ?? 'USD'),
          effectiveDate,
          netMinor,
          totalMinor,
        });
      }
    }

    const invoices: ReportInvoiceInput[] = scopedInvoiceDocs.map((doc) => {
      const data = doc.data() as Record<string, unknown>;
      const proj = invProjMap.get(doc.id);
      const status = typeof proj?.status === 'string' ? proj.status : 'issued';
      return {
        invoiceId: doc.id,
        branchId: String(data.branchId ?? ''),
        currency: String(data.currency ?? 'USD'),
        effectiveDate: String(data.effectiveDate ?? ''),
        status,
        subtotalMinor: Number(data.subtotalMinor ?? 0),
        discountTotalMinor: Number(data.discountTotalMinor ?? 0),
        taxableTotalMinor: Number(data.taxableTotalMinor ?? 0),
        taxTotalMinor: Number(data.taxTotalMinor ?? 0),
        totalMinor: Number(data.totalMinor ?? 0),
        creditedNetMinor: creditedNetByInvoice.get(doc.id) ?? 0,
        sourceRef:
          data.sourceRef && typeof data.sourceRef === 'object'
            ? (data.sourceRef as InvoiceRecord['sourceRef'])
            : null,
        lineItems: Array.isArray(data.lineItems)
          ? (data.lineItems as InvoiceLineItemSnapshot[])
          : [],
      };
    });

    const openInvoices: ReportOpenInvoiceInput[] = [];
    for (const doc of openProjsSnap.docs) {
      const data = doc.data() as Record<string, unknown>;
      const branchId = String(data.branchId ?? '');
      if (!matchesBranch(branchId)) {
        continue;
      }
      openInvoices.push({
        invoiceId: doc.id,
        branchId,
        currency: String(data.currency ?? 'USD'),
        status: String(data.status ?? 'issued'),
        balanceDueMinor: Number(data.balanceDueMinor ?? 0),
      });
    }

    const payments: ReportPaymentInput[] = scopedPaymentDocs.map((doc) => {
      const data = doc.data() as Record<string, unknown>;
      const proj = payProjMap.get(doc.id);
      const status = typeof proj?.status === 'string' ? proj.status : 'posted';
      return {
        paymentId: doc.id,
        branchId: String(data.branchId ?? ''),
        currency: String(data.currency ?? 'USD'),
        effectiveDate: String(data.effectiveDate ?? ''),
        method: normalizePaymentMethod(data.method),
        amountMinor: Number(data.amountMinor ?? 0),
        status,
      };
    });

    const refunds: ReportRefundInput[] = [];
    for (const doc of refundsSnap.docs) {
      const data = doc.data() as Record<string, unknown>;
      const branchId = String(data.branchId ?? '');
      if (!matchesBranch(branchId)) {
        continue;
      }
      refunds.push({
        refundId: doc.id,
        branchId,
        currency: String(data.currency ?? 'USD'),
        effectiveDate: String(data.effectiveDate ?? ''),
        amountMinor: Number(data.amountMinor ?? 0),
      });
    }

    const historicalReceipts: ReportHistoricalReceiptInput[] = [];
    if (historicalSnap) {
      for (const doc of historicalSnap.docs) {
        const data = doc.data() as Record<string, unknown>;
        const branchId = String(data.branchId ?? '');
        if (!matchesBranch(branchId)) {
          continue;
        }
        historicalReceipts.push({
          receiptId: doc.id,
          branchId,
          currency: String(data.currency ?? 'USD'),
          effectiveDate:
            typeof data.effectiveDate === 'string' ? data.effectiveDate : null,
          method: normalizePaymentMethod(data.method),
          amountPaidMinor: Number(data.amountPaidMinor ?? 0),
        });
      }
    }

    return aggregateFinancialReport({
      window,
      branchId: params.branchId ?? null,
      includeHistorical: params.includeHistorical,
      branches: authorizedBranches,
      invoices,
      openInvoices,
      payments,
      refunds,
      creditNotes,
      historicalReceipts,
      generatedAt: new Date().toISOString(),
    });
  }

  private async loadBrandContext(
    tenantId: string,
    branchId: string,
    fallbackIssuer?: {
      tenantName?: string;
      branchName?: string;
      branchCode?: string | null;
      branchLocation?: string | null;
    }
  ): Promise<PdfBrandContext> {
    const db = this.firebase.firestore;
    const [tenantSnap, branchSnap, bizSettingsSnap, gymSettingsSnap] =
      await Promise.all([
        db.doc(`tenants/${tenantId}`).get(),
        db.doc(`tenants/${tenantId}/branches/${branchId}`).get(),
        db.doc(`tenants/${tenantId}/businessSettings/default`).get(),
        db.doc(`tenants/${tenantId}/gymSettings/default`).get(),
      ]);

    const tenantData = (tenantSnap.data() as Record<string, unknown>) ?? {};
    const branchData = (branchSnap.data() as Record<string, unknown>) ?? {};
    const bizData = (bizSettingsSnap.data() as Record<string, unknown>) ?? {};
    const gymData = (gymSettingsSnap.data() as Record<string, unknown>) ?? {};
    const gymReceipt =
      gymData.receipt && typeof gymData.receipt === 'object'
        ? (gymData.receipt as Record<string, unknown>)
        : null;

    let logoBuffer: Buffer | null = null;
    let logoMimeType: string | null = null;
    const logoAssetPath =
      typeof branchData.logoAssetPath === 'string' &&
      branchData.logoAssetPath.trim()
        ? branchData.logoAssetPath.trim()
        : null;
    if (logoAssetPath) {
      try {
        const asset = await this.storage.getPrivateObject({
          tenantId,
          objectPath: logoAssetPath,
        });
        logoBuffer = asset.buffer;
        logoMimeType = asset.contentType;
      } catch {
        logoBuffer = null;
        logoMimeType = null;
      }
    }

    return {
      tenantName:
        fallbackIssuer?.tenantName ??
        (typeof tenantData.name === 'string' && tenantData.name.trim()
          ? tenantData.name
          : tenantId),
      brandTagline:
        typeof bizData.brandTagline === 'string' && bizData.brandTagline.trim()
          ? bizData.brandTagline
          : null,
      branchName:
        fallbackIssuer?.branchName ??
        (typeof branchData.name === 'string' && branchData.name.trim()
          ? branchData.name
          : branchId),
      branchCode:
        fallbackIssuer?.branchCode !== undefined
          ? fallbackIssuer.branchCode
          : typeof branchData.code === 'string' && branchData.code.trim()
            ? branchData.code
            : null,
      branchLocation:
        fallbackIssuer?.branchLocation !== undefined
          ? fallbackIssuer.branchLocation
          : typeof branchData.location === 'string' &&
              branchData.location.trim()
            ? branchData.location
            : null,
      branchPhone:
        typeof branchData.phone === 'string' && branchData.phone.trim()
          ? branchData.phone
          : null,
      supportPhone:
        typeof bizData.supportPhone === 'string' && bizData.supportPhone.trim()
          ? bizData.supportPhone
          : null,
      supportWebsite:
        typeof bizData.supportWebsite === 'string' &&
        bizData.supportWebsite.trim()
          ? bizData.supportWebsite
          : null,
      receiptFooterNote:
        typeof gymReceipt?.footerNote === 'string' &&
        gymReceipt.footerNote.trim()
          ? gymReceipt.footerNote
          : null,
      logoBuffer,
      logoMimeType,
    };
  }

  private async loadCustomerContact(
    tenantId: string,
    customerId: string | null,
    fallbackFullName?: string
  ): Promise<PdfCustomerContact | null> {
    if (!customerId) {
      return fallbackFullName
        ? { fullName: fallbackFullName, phone: null, email: null }
        : null;
    }
    const snap = await this.firebase.firestore
      .doc(`tenants/${tenantId}/customers/${customerId}`)
      .get();
    if (!snap.exists) {
      return {
        fullName: fallbackFullName ?? customerId,
        phone: null,
        email: null,
      };
    }
    const data = snap.data() as Record<string, unknown>;
    return {
      fullName:
        fallbackFullName ??
        (typeof data.fullName === 'string' && data.fullName.trim()
          ? data.fullName
          : customerId),
      phone:
        typeof data.phone === 'string' && data.phone.trim() ? data.phone : null,
      email:
        typeof data.email === 'string' && data.email.trim() ? data.email : null,
    };
  }

  async loadInvoicePdfContext(params: {
    tenantId: string;
    invoiceId: string;
    actorScope: TenantScope;
  }): Promise<{
    brand: PdfBrandContext;
    invoice: InvoiceRecord;
    customer: PdfCustomerContact;
    allocations: PdfInvoiceAllocationLine[];
  }> {
    const invoice = await this.billingInvoices.getInvoice({
      tenantId: params.tenantId,
      invoiceId: params.invoiceId,
      actorScope: params.actorScope,
    });
    return this.buildInvoicePdfContext(params.tenantId, invoice);
  }

  async loadInvoicePdfContextForSelf(params: {
    tenantId: string;
    invoiceId: string;
    customerId: string;
  }): Promise<{
    brand: PdfBrandContext;
    invoice: InvoiceRecord;
    customer: PdfCustomerContact;
    allocations: PdfInvoiceAllocationLine[];
  }> {
    const db = this.firebase.firestore;
    const [invSnap, projSnap] = await Promise.all([
      db.doc(`tenants/${params.tenantId}/invoices/${params.invoiceId}`).get(),
      db
        .doc(
          `tenants/${params.tenantId}/invoiceProjections/${params.invoiceId}`
        )
        .get(),
    ]);
    if (!invSnap.exists || !projSnap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Invoice not found',
      });
    }
    const invData = invSnap.data() as Record<string, unknown>;
    if (String(invData.customerId ?? '') !== params.customerId) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Invoice does not belong to authenticated customer',
      });
    }
    const projection = mapInvoiceProjection(
      params.invoiceId,
      (projSnap.data() as Record<string, unknown>) ?? {}
    );
    const invoice = mapInvoiceWithProjection(
      params.tenantId,
      params.invoiceId,
      invData,
      projection
    );
    return this.buildInvoicePdfContext(params.tenantId, invoice);
  }

  private async buildInvoicePdfContext(
    tenantId: string,
    invoice: InvoiceRecord
  ): Promise<{
    brand: PdfBrandContext;
    invoice: InvoiceRecord;
    customer: PdfCustomerContact;
    allocations: PdfInvoiceAllocationLine[];
  }> {
    const db = this.firebase.firestore;
    const [brand, customer, allocSnap] = await Promise.all([
      this.loadBrandContext(tenantId, invoice.branchId, {
        tenantName: invoice.issuerSnapshot.tenantName,
        branchName: invoice.issuerSnapshot.branchName,
        branchCode: invoice.issuerSnapshot.branchCode,
        branchLocation: invoice.issuerSnapshot.branchLocation,
      }),
      this.loadCustomerContact(
        tenantId,
        invoice.customerId,
        invoice.customerSnapshot.fullName
      ),
      db
        .collection(`tenants/${tenantId}/paymentAllocations`)
        .where('invoiceId', '==', invoice.invoiceId)
        .get(),
    ]);

    const rawAllocations: PaymentAllocationRecord[] = allocSnap.docs
      .map((doc) => {
        const d = doc.data() as Record<string, unknown>;
        return {
          allocationId: doc.id,
          tenantId,
          branchId: String(d.branchId ?? ''),
          customerId: String(d.customerId ?? ''),
          accountKey: String(d.accountKey ?? ''),
          currency: String(d.currency ?? invoice.currency),
          kind:
            d.kind === 'credit_application' || d.kind === 'reversal'
              ? d.kind
              : 'payment',
          invoiceId: String(d.invoiceId ?? invoice.invoiceId),
          paymentId:
            typeof d.paymentId === 'string' && d.paymentId.trim()
              ? d.paymentId
              : null,
          amountMinor: Number(d.amountMinor ?? 0),
          effectiveDate: String(d.effectiveDate ?? ''),
          postedAt: toIsoString(d.postedAt),
          actorUid: String(d.actorUid ?? ''),
        } as PaymentAllocationRecord;
      })
      .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));

    const paymentIds = rawAllocations
      .map((a) => a.paymentId)
      .filter((id): id is string => Boolean(id));
    const paymentMap = await this.batchGetDocs(
      `tenants/${tenantId}/payments`,
      paymentIds
    );

    const allocations: PdfInvoiceAllocationLine[] = rawAllocations.map(
      (allocation) => {
        const pData = allocation.paymentId
          ? paymentMap.get(allocation.paymentId)
          : undefined;
        return {
          allocation,
          paymentMethod:
            typeof pData?.method === 'string' ? pData.method : null,
          paymentReference:
            typeof pData?.externalTransactionId === 'string' &&
            pData.externalTransactionId.trim()
              ? pData.externalTransactionId
              : null,
        };
      }
    );

    return {
      brand,
      invoice,
      customer: customer ?? {
        fullName: invoice.customerSnapshot.fullName,
        phone: null,
        email: null,
      },
      allocations,
    };
  }

  async loadPaymentPdfContext(params: {
    tenantId: string;
    paymentId: string;
    actorScope: TenantScope;
  }): Promise<{
    brand: PdfBrandContext;
    payment: PaymentRecord;
    customer: PdfCustomerContact;
    allocatedInvoices: PdfPaymentAllocatedInvoice[];
  }> {
    const { payment, allocations } = await this.billingPayments.getPayment({
      tenantId: params.tenantId,
      paymentId: params.paymentId,
      actorScope: params.actorScope,
    });

    const invoiceIds = allocations
      .filter((item) => item.kind !== 'reversal')
      .map((item) => item.invoiceId)
      .filter((id) => id.length > 0);
    const [brand, customer, invMap, invProjMap] = await Promise.all([
      this.loadBrandContext(params.tenantId, payment.branchId),
      this.loadCustomerContact(params.tenantId, payment.customerId),
      this.batchGetDocs(`tenants/${params.tenantId}/invoices`, invoiceIds),
      this.batchGetDocs(
        `tenants/${params.tenantId}/invoiceProjections`,
        invoiceIds
      ),
    ]);

    const allocatedByInvoice = new Map<string, number>();
    for (const item of allocations) {
      if (item.kind === 'reversal' || !item.invoiceId) {
        continue;
      }
      allocatedByInvoice.set(
        item.invoiceId,
        (allocatedByInvoice.get(item.invoiceId) ?? 0) + item.amountMinor
      );
    }

    const allocatedInvoices: PdfPaymentAllocatedInvoice[] = Array.from(
      allocatedByInvoice.entries()
    ).map(([invoiceId, allocatedMinor]) => {
      const inv = invMap.get(invoiceId);
      const proj = invProjMap.get(invoiceId);
      const sourceRef =
        inv?.sourceRef && typeof inv.sourceRef === 'object'
          ? (inv.sourceRef as Record<string, unknown>)
          : null;
      const membershipValidity =
        typeof sourceRef?.periodStart === 'string' &&
        typeof sourceRef?.periodEnd === 'string'
          ? `${sourceRef.periodStart} to ${sourceRef.periodEnd}`
          : null;
      return {
        invoiceNumber:
          typeof inv?.invoiceNumber === 'string'
            ? inv.invoiceNumber
            : invoiceId,
        invoiceDate:
          typeof inv?.effectiveDate === 'string' ? inv.effectiveDate : '',
        invoiceTotalMinor: Number(inv?.totalMinor ?? 0),
        allocatedMinor,
        remainingBalanceMinor: Number(proj?.balanceDueMinor ?? 0),
        invoiceStatus: String(proj?.status ?? 'issued'),
        membershipValidity,
      };
    });

    return {
      brand,
      payment,
      customer: customer ?? {
        fullName: payment.customerId,
        phone: null,
        email: null,
      },
      allocatedInvoices,
    };
  }

  async loadHistoricalReceiptPdfContext(params: {
    tenantId: string;
    receiptId: string;
    actorScope: TenantScope;
  }): Promise<{
    brand: PdfBrandContext;
    receipt: HistoricalReceiptRecord;
    customer: PdfCustomerContact | null;
  }> {
    const db = this.firebase.firestore;
    const snap = await db
      .doc(`tenants/${params.tenantId}/historicalReceipts/${params.receiptId}`)
      .get();
    if (!snap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Historical receipt not found',
      });
    }
    const data = snap.data() as Record<string, unknown>;
    const branchId = String(data.branchId ?? '');
    if (!isWithinScope(params.actorScope, branchId)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Historical receipt branch is outside caller scope',
      });
    }

    const rawRes = data.resolutionStatus;
    const resolutionStatus: HistoricalReceiptResolutionStatus =
      rawRes === 'unresolved_orphan_customer' ||
      rawRes === 'unresolved_quarantined_customer'
        ? rawRes
        : 'linked';
    const rawSnap =
      data.legacyMembershipSnapshot &&
      typeof data.legacyMembershipSnapshot === 'object' &&
      !Array.isArray(data.legacyMembershipSnapshot)
        ? (data.legacyMembershipSnapshot as Record<string, unknown>)
        : null;

    const receipt: HistoricalReceiptRecord = {
      receiptId: snap.id,
      tenantId: params.tenantId,
      branchId,
      currency: typeof data.currency === 'string' ? data.currency : 'USD',
      sourceSystem:
        typeof data.sourceSystem === 'string' ? data.sourceSystem : 'legacy',
      legacyPaymentId:
        typeof data.legacyPaymentId === 'string'
          ? data.legacyPaymentId
          : snap.id,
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
        typeof data.legacyCustomerId === 'string' ? data.legacyCustomerId : '',
      resolutionStatus,
      planId:
        typeof data.planId === 'string' && data.planId.trim()
          ? data.planId
          : null,
      legacyPlanId:
        typeof data.legacyPlanId === 'string' ? data.legacyPlanId : '',
      legacyMembershipSnapshot: rawSnap
        ? {
            planId: typeof rawSnap.planId === 'string' ? rawSnap.planId : null,
            planName:
              typeof rawSnap.planName === 'string' ? rawSnap.planName : null,
            durationMonths:
              typeof rawSnap.durationMonths === 'number'
                ? rawSnap.durationMonths
                : null,
          }
        : null,
      amountMinor: Number(data.amountMinor ?? 0),
      amountPaidMinor: Number(data.amountPaidMinor ?? 0),
      method: normalizePaymentMethod(data.method),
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
        typeof data.notes === 'string' && data.notes.trim() ? data.notes : null,
      readOnly: true,
      importedAt: toIsoString(data.importedAt),
    };

    const [brand, customer] = await Promise.all([
      this.loadBrandContext(params.tenantId, receipt.branchId),
      this.loadCustomerContact(params.tenantId, receipt.customerId),
    ]);

    return { brand, receipt, customer };
  }
}
