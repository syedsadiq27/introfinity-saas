import { randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import {
  buildDefaultTenantNotificationSettings,
  buildWhatsAppShareUrl,
  computeNotificationDedupeHash,
  DEFAULT_SHARE_LINK_MAX_DOWNLOADS,
  getNotificationTemplateDefinition,
  hashDocumentShareToken,
  renderNotificationTemplate,
} from '../../business/notifications/notification-policy';
import type {
  DocumentShareTokenSummary,
  NotificationContextKind,
  NotificationDeliveryMode,
  NotificationDeliveryRecord,
  NotificationDeliveryStatus,
  NotificationPreviewResponse,
  NotificationTemplateKey,
  SharedDocumentKind,
  TenantNotificationSettingsRecord,
} from '../../business/notifications/notifications.types';
import { getCurrencyMinorUnitDigits } from '../../common/localization';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import {
  NOTIFICATION_PORT,
  type NotificationPort,
} from '../../foundation/notifications/notification.port';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import { BillingPdfService } from '../pdf/billing-pdf.service';
import { BillingReportingRepository } from './billing-reporting.repository';
import { FirebaseService } from './firebase.service';
import {
  paginateFilteredFirestoreQuery,
  revalidateTenantActorInTransaction,
  toIsoString,
} from './firestore-helpers';

const SHARED_DOC_RATE_LIMIT_WINDOW_MS = 60_000;
const SHARED_DOC_RATE_LIMIT_MAX_ATTEMPTS = 30;
const RATE_LIMIT_TTL_MS = 5 * 60_000;

function formatMoneyForMessage(minor: number, currency: string): string {
  const code = (currency || 'USD').toUpperCase();
  const digits = getCurrencyMinorUnitDigits(code);
  const divisor = Math.pow(10, digits);
  const locale = code === 'INR' ? 'en-IN' : 'en-US';
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(minor / divisor);
  return `${code} ${formatted}`;
}

function mapSettings(
  tenantId: string,
  data: Record<string, unknown> | undefined
): TenantNotificationSettingsRecord {
  const defaults = buildDefaultTenantNotificationSettings(tenantId);
  if (!data) {
    return defaults;
  }
  return {
    settingId: 'default',
    tenantId,
    whatsappManualEnabled:
      typeof data.whatsappManualEnabled === 'boolean'
        ? data.whatsappManualEnabled
        : defaults.whatsappManualEnabled,
    whatsappAutomatedEnabled:
      typeof data.whatsappAutomatedEnabled === 'boolean'
        ? data.whatsappAutomatedEnabled
        : defaults.whatsappAutomatedEnabled,
    externalProviderStatus: 'disabled_pending_approval',
    defaultSenderName:
      typeof data.defaultSenderName === 'string' &&
      data.defaultSenderName.trim()
        ? data.defaultSenderName.trim()
        : null,
    receiptShareLinkTtlMinutes:
      typeof data.receiptShareLinkTtlMinutes === 'number' &&
      Number.isInteger(data.receiptShareLinkTtlMinutes)
        ? data.receiptShareLinkTtlMinutes
        : defaults.receiptShareLinkTtlMinutes,
    maxAutomatedRetries:
      typeof data.maxAutomatedRetries === 'number' &&
      Number.isInteger(data.maxAutomatedRetries)
        ? data.maxAutomatedRetries
        : defaults.maxAutomatedRetries,
    updatedByUid:
      typeof data.updatedByUid === 'string' ? data.updatedByUid : null,
    updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : null,
  };
}

function mapDelivery(
  tenantId: string,
  deliveryId: string,
  data: Record<string, unknown>
): NotificationDeliveryRecord {
  const mode: NotificationDeliveryMode =
    data.mode === 'automated_local' ? 'automated_local' : 'manual_whatsapp';
  const rawStatus = String(data.status ?? 'whatsapp_opened');
  const status = rawStatus as NotificationDeliveryStatus;
  const templateKey = String(
    data.templateKey ?? 'membership_renewal_reminder'
  ) as NotificationTemplateKey;
  const contextKind = String(
    data.contextKind ?? 'customer'
  ) as NotificationContextKind;

  return {
    deliveryId,
    tenantId,
    branchId: String(data.branchId ?? ''),
    customerId: String(data.customerId ?? ''),
    customerFullName:
      typeof data.customerFullName === 'string' && data.customerFullName.trim()
        ? data.customerFullName
        : null,
    recipientPhone: String(data.recipientPhone ?? ''),
    mode,
    status,
    templateKey,
    templateVersion:
      typeof data.templateVersion === 'number' ? data.templateVersion : 1,
    contextKind,
    contextId:
      typeof data.contextId === 'string' && data.contextId.trim()
        ? data.contextId
        : null,
    documentShareId:
      typeof data.documentShareId === 'string' && data.documentShareId.trim()
        ? data.documentShareId
        : null,
    messageBody: String(data.messageBody ?? ''),
    dedupeKey:
      typeof data.dedupeKey === 'string' && data.dedupeKey.trim()
        ? data.dedupeKey
        : null,
    attemptCount: typeof data.attemptCount === 'number' ? data.attemptCount : 1,
    maxAttempts: typeof data.maxAttempts === 'number' ? data.maxAttempts : 1,
    retryable: data.retryable === true,
    provider: String(data.provider ?? 'manual_whatsapp_share'),
    providerMessageId:
      typeof data.providerMessageId === 'string' &&
      data.providerMessageId.trim()
        ? data.providerMessageId
        : null,
    lastErrorCode:
      typeof data.lastErrorCode === 'string' && data.lastErrorCode.trim()
        ? data.lastErrorCode
        : null,
    lastErrorMessage:
      typeof data.lastErrorMessage === 'string' && data.lastErrorMessage.trim()
        ? data.lastErrorMessage
        : null,
    openedAt: data.openedAt ? toIsoString(data.openedAt) : null,
    confirmedAt: data.confirmedAt ? toIsoString(data.confirmedAt) : null,
    deliveredAt: data.deliveredAt ? toIsoString(data.deliveredAt) : null,
    createdByUid: String(data.createdByUid ?? 'system'),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function isCustomerWhatsappOptedIn(data: Record<string, unknown>): boolean {
  const prefs = data.communicationPreferences;
  if (!prefs || typeof prefs !== 'object') {
    return true;
  }
  return (prefs as Record<string, unknown>).whatsappOptIn !== false;
}

@Injectable()
export class NotificationRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService,
    @Inject(BillingReportingRepository)
    private readonly billingReporting: BillingReportingRepository,
    @Inject(BillingPdfService)
    private readonly billingPdf: BillingPdfService,
    @Inject(NOTIFICATION_PORT)
    private readonly notificationPort: NotificationPort
  ) {}

  async getSettings(
    tenantId: string
  ): Promise<TenantNotificationSettingsRecord> {
    const snap = await this.firebase.firestore
      .doc(`tenants/${tenantId}/notificationSettings/default`)
      .get();
    return mapSettings(
      tenantId,
      snap.exists ? (snap.data() as Record<string, unknown>) : undefined
    );
  }

  async updateSettings(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    patch: {
      whatsappManualEnabled?: boolean;
      whatsappAutomatedEnabled?: boolean;
      defaultSenderName?: string | null;
      receiptShareLinkTtlMinutes?: number;
      maxAutomatedRetries?: number;
    };
  }): Promise<TenantNotificationSettingsRecord> {
    const db = this.firebase.firestore;
    const settingsRef = db.doc(
      `tenants/${params.tenantId}/notificationSettings/default`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:settings:write'
      );
      if (actor.membership.scope.type !== 'tenant') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message:
            'Tenant-wide scope is required to update notification settings',
        });
      }

      const snap = await tx.get(settingsRef);
      const current = mapSettings(
        params.tenantId,
        snap.exists ? (snap.data() as Record<string, unknown>) : undefined
      );
      const now = Timestamp.now();

      const nextDoc = {
        settingId: 'default' as const,
        tenantId: params.tenantId,
        whatsappManualEnabled:
          params.patch.whatsappManualEnabled ?? current.whatsappManualEnabled,
        whatsappAutomatedEnabled:
          params.patch.whatsappAutomatedEnabled ??
          current.whatsappAutomatedEnabled,
        externalProviderStatus: 'disabled_pending_approval' as const,
        defaultSenderName:
          params.patch.defaultSenderName !== undefined
            ? params.patch.defaultSenderName
            : current.defaultSenderName,
        receiptShareLinkTtlMinutes:
          params.patch.receiptShareLinkTtlMinutes ??
          current.receiptShareLinkTtlMinutes,
        maxAutomatedRetries:
          params.patch.maxAutomatedRetries ?? current.maxAutomatedRetries,
        updatedByUid: params.actorUid,
        updatedAt: now,
      };

      const auditId = randomUUID();
      tx.set(settingsRef, nextDoc);
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'notification.settings_updated',
        targetType: 'notification_settings',
        targetId: 'default',
        requestId: params.requestId,
        metadata: {
          whatsappManualEnabled: nextDoc.whatsappManualEnabled,
          whatsappAutomatedEnabled: nextDoc.whatsappAutomatedEnabled,
          receiptShareLinkTtlMinutes: nextDoc.receiptShareLinkTtlMinutes,
          maxAutomatedRetries: nextDoc.maxAutomatedRetries,
        },
        createdAt: now,
      });

      return mapSettings(params.tenantId, nextDoc);
    });
  }

  async createDocumentShareToken(params: {
    tenantId: string;
    actorUid: string;
    actorScope: TenantScope;
    requestId: string;
    documentKind: SharedDocumentKind;
    documentId: string;
    expiresInMinutes?: number;
  }): Promise<DocumentShareTokenSummary> {
    let branchId = '';
    let customerId: string | null = null;

    if (params.documentKind === 'invoice') {
      const ctx = await this.billingReporting.loadInvoicePdfContext({
        tenantId: params.tenantId,
        invoiceId: params.documentId,
        actorScope: params.actorScope,
      });
      branchId = ctx.invoice.branchId;
      customerId = ctx.invoice.customerId;
    } else if (params.documentKind === 'payment') {
      const ctx = await this.billingReporting.loadPaymentPdfContext({
        tenantId: params.tenantId,
        paymentId: params.documentId,
        actorScope: params.actorScope,
      });
      branchId = ctx.payment.branchId;
      customerId = ctx.payment.customerId;
    } else {
      const ctx = await this.billingReporting.loadHistoricalReceiptPdfContext({
        tenantId: params.tenantId,
        receiptId: params.documentId,
        actorScope: params.actorScope,
      });
      branchId = ctx.receipt.branchId;
      customerId = ctx.receipt.customerId;
    }

    const settings = await this.getSettings(params.tenantId);
    const ttlMinutes =
      params.expiresInMinutes ?? settings.receiptShareLinkTtlMinutes;
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = hashDocumentShareToken(rawToken);
    const shareId = randomUUID();
    const db = this.firebase.firestore;

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:notifications:send'
      );
      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Target document branch is outside caller scope',
        });
      }

      const now = Timestamp.now();
      const expiresAt = Timestamp.fromMillis(
        now.toMillis() + ttlMinutes * 60_000
      );
      const auditId = randomUUID();

      tx.set(
        db.doc(`tenants/${params.tenantId}/documentShareTokens/${shareId}`),
        {
          shareId,
          tenantId: params.tenantId,
          branchId,
          customerId,
          documentKind: params.documentKind,
          documentId: params.documentId,
          tokenHash,
          expiresAt,
          maxDownloads: DEFAULT_SHARE_LINK_MAX_DOWNLOADS,
          downloadCount: 0,
          revokedAt: null,
          createdByUid: params.actorUid,
          createdAt: now,
          updatedAt: now,
        }
      );

      tx.set(db.doc(`documentShareTokenIndex/${tokenHash}`), {
        tokenHash,
        shareId,
        tenantId: params.tenantId,
        branchId,
        customerId,
        documentKind: params.documentKind,
        documentId: params.documentId,
        expiresAt,
        maxDownloads: DEFAULT_SHARE_LINK_MAX_DOWNLOADS,
        downloadCount: 0,
        revokedAt: null,
        updatedAt: now,
      });

      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'notification.document_share_created',
        targetType: 'document_share',
        targetId: shareId,
        requestId: params.requestId,
        metadata: {
          branchId,
          documentKind: params.documentKind,
          documentId: params.documentId,
          ttlMinutes,
        },
        createdAt: now,
      });

      return {
        shareId,
        tenantId: params.tenantId,
        branchId,
        customerId,
        documentKind: params.documentKind,
        documentId: params.documentId,
        sharePath: `/v1/shared-documents/${rawToken}`,
        expiresAt: expiresAt.toDate().toISOString(),
        maxDownloads: DEFAULT_SHARE_LINK_MAX_DOWNLOADS,
        downloadCount: 0,
        revokedAt: null,
        createdByUid: params.actorUid,
        createdAt: now.toDate().toISOString(),
      };
    });
  }

  async revokeDocumentShareToken(params: {
    tenantId: string;
    shareId: string;
    actorUid: string;
    requestId: string;
  }): Promise<DocumentShareTokenSummary> {
    const db = this.firebase.firestore;
    const shareRef = db.doc(
      `tenants/${params.tenantId}/documentShareTokens/${params.shareId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:notifications:send'
      );
      const snap = await tx.get(shareRef);
      if (!snap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Document share token not found',
        });
      }
      const data = snap.data() as Record<string, unknown>;
      const branchId = String(data.branchId ?? '');
      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Document share token is outside caller branch scope',
        });
      }

      const now = Timestamp.now();
      const tokenHash = String(data.tokenHash ?? '');
      tx.update(shareRef, { revokedAt: now, updatedAt: now });
      if (tokenHash) {
        tx.update(db.doc(`documentShareTokenIndex/${tokenHash}`), {
          revokedAt: now,
          updatedAt: now,
        });
      }
      const auditId = randomUUID();
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'notification.document_share_revoked',
        targetType: 'document_share',
        targetId: params.shareId,
        requestId: params.requestId,
        metadata: {
          branchId,
          documentKind: String(data.documentKind ?? ''),
        },
        createdAt: now,
      });

      return {
        shareId: params.shareId,
        tenantId: params.tenantId,
        branchId,
        customerId:
          typeof data.customerId === 'string' ? data.customerId : null,
        documentKind: String(
          data.documentKind ?? 'invoice'
        ) as SharedDocumentKind,
        documentId: String(data.documentId ?? ''),
        sharePath: '/v1/shared-documents/revoked',
        expiresAt: toIsoString(data.expiresAt),
        maxDownloads:
          typeof data.maxDownloads === 'number'
            ? data.maxDownloads
            : DEFAULT_SHARE_LINK_MAX_DOWNLOADS,
        downloadCount:
          typeof data.downloadCount === 'number' ? data.downloadCount : 0,
        revokedAt: now.toDate().toISOString(),
        createdByUid: String(data.createdByUid ?? 'system'),
        createdAt: toIsoString(data.createdAt),
      };
    });
  }

  async resolveSharedDocumentPdf(params: {
    rawToken: string;
    callerFingerprint: string;
  }): Promise<{ buffer: Buffer; filename: string }> {
    const db = this.firebase.firestore;
    const rateLimitKey = `shared_doc:${hashDocumentShareToken(params.callerFingerprint).slice(0, 24)}`;
    const rateLimitRef = db.doc(`rateLimits/${rateLimitKey}`);

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(rateLimitRef);
      const nowMs = Date.now();
      const now = Timestamp.fromMillis(nowMs);
      const cutoff = nowMs - SHARED_DOC_RATE_LIMIT_WINDOW_MS;
      const rawTimestamps = snap.exists ? snap.get('timestamps') : [];
      const recent = Array.isArray(rawTimestamps)
        ? rawTimestamps.filter(
            (entry): entry is number =>
              typeof entry === 'number' && entry > cutoff
          )
        : [];
      if (recent.length >= SHARED_DOC_RATE_LIMIT_MAX_ATTEMPTS) {
        throw new HttpException(
          {
            code: 'RATE_LIMITED',
            message: 'Too many shared document download attempts; retry later',
          },
          HttpStatus.TOO_MANY_REQUESTS
        );
      }
      recent.push(nowMs);
      tx.set(rateLimitRef, {
        key: rateLimitKey,
        timestamps: recent.slice(-SHARED_DOC_RATE_LIMIT_MAX_ATTEMPTS),
        updatedAt: now,
        expiresAt: Timestamp.fromMillis(nowMs + RATE_LIMIT_TTL_MS),
      });
    });

    const tokenHash = hashDocumentShareToken(params.rawToken);
    const indexRef = db.doc(`documentShareTokenIndex/${tokenHash}`);

    const resolved = await db.runTransaction(async (tx) => {
      const indexSnap = await tx.get(indexRef);
      if (!indexSnap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Shared document link is invalid or expired',
        });
      }
      const data = indexSnap.data() as Record<string, unknown>;
      const now = Timestamp.now();
      const expiresAt = data.expiresAt;
      const isExpired =
        !(expiresAt instanceof Timestamp) ||
        expiresAt.toMillis() <= now.toMillis();
      const isRevoked = Boolean(data.revokedAt);
      const downloadCount =
        typeof data.downloadCount === 'number' ? data.downloadCount : 0;
      const maxDownloads =
        typeof data.maxDownloads === 'number'
          ? data.maxDownloads
          : DEFAULT_SHARE_LINK_MAX_DOWNLOADS;

      if (isExpired || isRevoked || downloadCount >= maxDownloads) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Shared document link is invalid, revoked, or expired',
        });
      }

      const tenantId = String(data.tenantId ?? '');
      const shareId = String(data.shareId ?? '');
      const tenantSnap = await tx.get(db.doc(`tenants/${tenantId}`));
      if (!tenantSnap.exists || tenantSnap.get('status') !== 'active') {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Shared document link is unavailable',
        });
      }

      const nextCount = downloadCount + 1;
      tx.update(indexRef, { downloadCount: nextCount, updatedAt: now });
      if (shareId) {
        tx.update(
          db.doc(`tenants/${tenantId}/documentShareTokens/${shareId}`),
          { downloadCount: nextCount, updatedAt: now }
        );
      }

      return {
        tenantId,
        documentKind: String(
          data.documentKind ?? 'invoice'
        ) as SharedDocumentKind,
        documentId: String(data.documentId ?? ''),
      };
    });

    if (resolved.documentKind === 'invoice') {
      const ctx = await this.billingReporting.loadInvoicePdfContext({
        tenantId: resolved.tenantId,
        invoiceId: resolved.documentId,
        actorScope: { type: 'tenant' },
      });
      const buffer = await this.billingPdf.renderInvoicePdf(ctx);
      return {
        buffer,
        filename: `${ctx.invoice.invoiceNumber}.pdf`,
      };
    }

    if (resolved.documentKind === 'payment') {
      const ctx = await this.billingReporting.loadPaymentPdfContext({
        tenantId: resolved.tenantId,
        paymentId: resolved.documentId,
        actorScope: { type: 'tenant' },
      });
      const buffer = await this.billingPdf.renderPaymentReceiptPdf(ctx);
      return {
        buffer,
        filename: `payment-receipt-${ctx.payment.effectiveDate}.pdf`,
      };
    }

    const ctx = await this.billingReporting.loadHistoricalReceiptPdfContext({
      tenantId: resolved.tenantId,
      receiptId: resolved.documentId,
      actorScope: { type: 'tenant' },
    });
    const buffer = await this.billingPdf.renderHistoricalReceiptPdf(ctx);
    return {
      buffer,
      filename: `historical-receipt-${ctx.receipt.effectiveDate ?? 'archive'}.pdf`,
    };
  }

  async previewNotification(params: {
    tenantId: string;
    actorUid: string;
    actorScope: TenantScope;
    requestId: string;
    customerId: string;
    templateKey: NotificationTemplateKey;
    contextKind: NotificationContextKind;
    contextId?: string;
    variables?: Record<string, string>;
    includeDocumentShare?: boolean;
    documentKind?: SharedDocumentKind;
    documentId?: string;
    publicApiBaseUrl?: string;
  }): Promise<NotificationPreviewResponse> {
    const db = this.firebase.firestore;
    const [tenantSnap, bizSnap, settings, customerSnap] = await Promise.all([
      db.doc(`tenants/${params.tenantId}`).get(),
      db.doc(`tenants/${params.tenantId}/businessSettings/default`).get(),
      this.getSettings(params.tenantId),
      db.doc(`tenants/${params.tenantId}/customers/${params.customerId}`).get(),
    ]);

    if (!customerSnap.exists) {
      if (params.actorScope.type !== 'tenant') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Customer is outside caller branch scope',
        });
      }
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Customer not found',
      });
    }

    const customerData = customerSnap.data() as Record<string, unknown>;
    const branchId = String(customerData.branchId ?? '');
    if (
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Customer is outside caller branch scope',
      });
    }

    const branchSnap = await db
      .doc(`tenants/${params.tenantId}/branches/${branchId}`)
      .get();
    const branchData = branchSnap.exists
      ? (branchSnap.data() as Record<string, unknown>)
      : {};
    const tenantData = tenantSnap.exists
      ? (tenantSnap.data() as Record<string, unknown>)
      : {};
    const bizData = bizSnap.exists
      ? (bizSnap.data() as Record<string, unknown>)
      : {};

    const tenantName =
      settings.defaultSenderName ??
      (typeof tenantData.name === 'string' && tenantData.name.trim()
        ? tenantData.name
        : params.tenantId);
    const branchName =
      typeof branchData.name === 'string' && branchData.name.trim()
        ? branchData.name
        : branchId;
    const supportPhone =
      (typeof branchData.contactPhone === 'string' &&
      branchData.contactPhone.trim()
        ? branchData.contactPhone.trim()
        : null) ??
      (typeof bizData.supportPhone === 'string' && bizData.supportPhone.trim()
        ? bizData.supportPhone.trim()
        : null);

    const customerFullName = String(customerData.fullName ?? 'Member');
    const recipientPhone = String(customerData.phone ?? '');
    const whatsappOptIn = isCustomerWhatsappOptedIn(customerData);
    const customerArchived = customerData.status === 'archived';

    const mergedVars: Record<string, string | undefined> = {
      customerName: customerFullName,
      tenantName,
      branchName,
      ...(supportPhone ? { supportPhone } : {}),
    };

    let documentShare: DocumentShareTokenSummary | null = null;
    const resolvedDocKind: SharedDocumentKind | undefined =
      params.documentKind ??
      (params.contextKind === 'invoice' ||
      params.contextKind === 'payment' ||
      params.contextKind === 'historical_receipt'
        ? params.contextKind
        : undefined);
    const resolvedDocId = params.documentId ?? params.contextId;

    if (resolvedDocKind === 'invoice' && resolvedDocId) {
      const ctx = await this.billingReporting.loadInvoicePdfContext({
        tenantId: params.tenantId,
        invoiceId: resolvedDocId,
        actorScope: params.actorScope,
      });
      mergedVars.invoiceNumber = ctx.invoice.invoiceNumber;
      mergedVars.totalAmount = formatMoneyForMessage(
        ctx.invoice.totalMinor,
        ctx.invoice.currency
      );
      mergedVars.balanceDue = formatMoneyForMessage(
        ctx.invoice.balanceDueMinor,
        ctx.invoice.currency
      );
      if (ctx.invoice.dueDate) {
        mergedVars.dueDate = ctx.invoice.dueDate;
      }
    } else if (resolvedDocKind === 'payment' && resolvedDocId) {
      const ctx = await this.billingReporting.loadPaymentPdfContext({
        tenantId: params.tenantId,
        paymentId: resolvedDocId,
        actorScope: params.actorScope,
      });
      mergedVars.amountPaid = formatMoneyForMessage(
        ctx.payment.amountMinor,
        ctx.payment.currency
      );
      mergedVars.paymentDate = ctx.payment.effectiveDate;
      mergedVars.paymentMethod = ctx.payment.method
        .replace(/_/g, ' ')
        .toUpperCase();
      if (ctx.allocatedInvoices.length === 1) {
        const inv = ctx.allocatedInvoices[0]!;
        mergedVars.invoiceNumber = inv.invoiceNumber;
        mergedVars.balanceDue = formatMoneyForMessage(
          inv.remainingBalanceMinor,
          ctx.payment.currency
        );
      }
    } else if (resolvedDocKind === 'historical_receipt' && resolvedDocId) {
      const ctx = await this.billingReporting.loadHistoricalReceiptPdfContext({
        tenantId: params.tenantId,
        receiptId: resolvedDocId,
        actorScope: params.actorScope,
      });
      mergedVars.amountPaid = formatMoneyForMessage(
        ctx.receipt.amountPaidMinor,
        ctx.receipt.currency
      );
      mergedVars.paymentDate = ctx.receipt.effectiveDate ?? 'Historical record';
      mergedVars.paymentMethod = ctx.receipt.method
        .replace(/_/g, ' ')
        .toUpperCase();
    }

    if (params.includeDocumentShare && resolvedDocKind && resolvedDocId) {
      documentShare = await this.createDocumentShareToken({
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        actorScope: params.actorScope,
        requestId: params.requestId,
        documentKind: resolvedDocKind,
        documentId: resolvedDocId,
      });
      const base = (params.publicApiBaseUrl ?? '').replace(/\/+$/, '');
      mergedVars.documentUrl = base
        ? `${base}${documentShare.sharePath}`
        : documentShare.sharePath;
      mergedVars.expiresAtLabel = `${settings.receiptShareLinkTtlMinutes} min`;
    }

    if (params.variables) {
      for (const [k, v] of Object.entries(params.variables)) {
        if (v.trim().length > 0) {
          mergedVars[k] = v.trim();
        }
      }
    }

    let rendered;
    try {
      rendered = renderNotificationTemplate({
        templateKey: params.templateKey,
        variables: mergedVars,
      });
    } catch (err) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message:
          err instanceof Error
            ? err.message
            : 'Invalid notification template variables',
      });
    }

    let blockedReason: string | null = null;
    if (!settings.whatsappManualEnabled) {
      blockedReason = 'Manual WhatsApp sharing is disabled in tenant settings';
    } else if (customerArchived) {
      blockedReason = 'Archived customers cannot receive reminders';
    } else if (!whatsappOptIn) {
      blockedReason = 'Customer has opted out of WhatsApp communications';
    } else if (!recipientPhone.trim()) {
      blockedReason = 'Customer does not have a valid phone number';
    }

    let whatsappUrl: string | null = null;
    if (!blockedReason) {
      try {
        whatsappUrl = buildWhatsAppShareUrl(
          recipientPhone,
          rendered.renderedBody
        );
      } catch (err) {
        blockedReason =
          err instanceof Error ? err.message : 'Invalid phone number';
      }
    }

    return {
      templateKey: rendered.templateKey,
      templateVersion: rendered.templateVersion,
      customerId: params.customerId,
      customerFullName,
      recipientPhone,
      whatsappOptIn,
      canSend: blockedReason === null,
      blockedReason,
      renderedMessage: rendered.renderedBody,
      whatsappUrl,
      documentShare,
      variables: rendered.sanitizedVariables,
    };
  }

  async recordManualWhatsAppShare(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    customerId: string;
    templateKey: NotificationTemplateKey;
    contextKind: NotificationContextKind;
    contextId?: string;
    messageBody: string;
    documentShareId?: string;
    dedupeKey?: string;
  }): Promise<{
    delivery: NotificationDeliveryRecord;
    whatsappUrl: string;
  }> {
    const db = this.firebase.firestore;
    const settings = await this.getSettings(params.tenantId);
    if (!settings.whatsappManualEnabled) {
      throw new ConflictException({
        code: 'CONFLICT',
        message: 'Manual WhatsApp sharing is disabled for this tenant',
      });
    }

    const templateDef = getNotificationTemplateDefinition(params.templateKey);
    const customerRef = db.doc(
      `tenants/${params.tenantId}/customers/${params.customerId}`
    );
    const dedupeHash = params.dedupeKey
      ? computeNotificationDedupeHash(params.tenantId, params.dedupeKey)
      : null;
    const dedupeRef = dedupeHash
      ? db.doc(`tenants/${params.tenantId}/notificationDedupe/${dedupeHash}`)
      : null;

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:notifications:send'
      );

      const [customerSnap, dedupeSnap] = await Promise.all([
        tx.get(customerRef),
        dedupeRef ? tx.get(dedupeRef) : Promise.resolve(null),
      ]);

      if (!customerSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Customer is outside caller branch scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Customer not found',
        });
      }

      const customerData = customerSnap.data() as Record<string, unknown>;
      const branchId = String(customerData.branchId ?? '');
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

      if (customerData.status === 'archived') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Cannot share WhatsApp messages to an archived customer',
        });
      }

      if (!isCustomerWhatsappOptedIn(customerData)) {
        throw new ConflictException({
          code: 'CUSTOMER_OPTED_OUT',
          message: 'Customer has opted out of WhatsApp communications',
        });
      }

      const recipientPhone = String(customerData.phone ?? '');
      let whatsappUrl: string;
      try {
        whatsappUrl = buildWhatsAppShareUrl(recipientPhone, params.messageBody);
      } catch (err) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message:
            err instanceof Error ? err.message : 'Invalid recipient phone',
        });
      }

      if (dedupeSnap?.exists) {
        throw new ConflictException({
          code: 'DUPLICATE_NOTIFICATION',
          message:
            'A notification for this cycle and interval has already been recorded',
        });
      }

      const now = Timestamp.now();
      const deliveryId = randomUUID();
      const auditId = randomUUID();
      const deliveryDoc = {
        deliveryId,
        tenantId: params.tenantId,
        branchId,
        customerId: params.customerId,
        customerFullName: String(customerData.fullName ?? ''),
        recipientPhone,
        mode: 'manual_whatsapp' as const,
        status: 'whatsapp_opened' as const,
        templateKey: templateDef.key,
        templateVersion: templateDef.version,
        contextKind: params.contextKind,
        contextId: params.contextId ?? null,
        documentShareId: params.documentShareId ?? null,
        messageBody: params.messageBody.trim(),
        dedupeKey: params.dedupeKey ?? null,
        attemptCount: 1,
        maxAttempts: 1,
        retryable: false,
        provider: 'manual_whatsapp_share',
        providerMessageId: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        openedAt: now,
        confirmedAt: null,
        deliveredAt: null,
        createdByUid: params.actorUid,
        createdAt: now,
        updatedAt: now,
      };

      tx.set(
        db.doc(
          `tenants/${params.tenantId}/notificationDeliveries/${deliveryId}`
        ),
        deliveryDoc
      );

      if (dedupeRef && params.dedupeKey) {
        tx.set(dedupeRef, {
          dedupeHash,
          dedupeKey: params.dedupeKey,
          deliveryId,
          mode: 'manual_whatsapp',
          createdAt: now,
        });
      }

      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'notification.manual_whatsapp_opened',
        targetType: 'notification_delivery',
        targetId: deliveryId,
        requestId: params.requestId,
        metadata: {
          branchId,
          customerId: params.customerId,
          templateKey: templateDef.key,
          contextKind: params.contextKind,
          hasDocumentShare: Boolean(params.documentShareId),
        },
        createdAt: now,
      });

      return {
        delivery: mapDelivery(params.tenantId, deliveryId, deliveryDoc),
        whatsappUrl,
      };
    });
  }

  async confirmManualWhatsAppDelivery(params: {
    tenantId: string;
    deliveryId: string;
    actorUid: string;
    requestId: string;
  }): Promise<NotificationDeliveryRecord> {
    const db = this.firebase.firestore;
    const deliveryRef = db.doc(
      `tenants/${params.tenantId}/notificationDeliveries/${params.deliveryId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:notifications:send'
      );

      const snap = await tx.get(deliveryRef);
      if (!snap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Notification delivery record not found',
        });
      }
      const data = snap.data() as Record<string, unknown>;
      const branchId = String(data.branchId ?? '');
      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Notification delivery is outside caller branch scope',
        });
      }
      if (data.mode !== 'manual_whatsapp') {
        throw new ConflictException({
          code: 'CONFLICT',
          message:
            'Only manual WhatsApp records can be marked as manually confirmed',
        });
      }

      const now = Timestamp.now();
      const updates = {
        status: 'manually_confirmed' as const,
        confirmedAt: now,
        updatedAt: now,
      };
      const auditId = randomUUID();
      tx.update(deliveryRef, updates);
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'notification.manual_whatsapp_confirmed',
        targetType: 'notification_delivery',
        targetId: params.deliveryId,
        requestId: params.requestId,
        metadata: {
          branchId,
          customerId: String(data.customerId ?? ''),
        },
        createdAt: now,
      });

      return mapDelivery(params.tenantId, params.deliveryId, {
        ...data,
        ...updates,
      });
    });
  }

  async sendAutomatedNotification(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    customerId: string;
    templateKey: NotificationTemplateKey;
    contextKind: NotificationContextKind;
    contextId?: string;
    variables: Record<string, string>;
    dedupeKey?: string;
  }): Promise<{
    delivery: NotificationDeliveryRecord;
    deduplicated: boolean;
  }> {
    const db = this.firebase.firestore;
    const [tenantSnap, bizSnap, settings] = await Promise.all([
      db.doc(`tenants/${params.tenantId}`).get(),
      db.doc(`tenants/${params.tenantId}/businessSettings/default`).get(),
      this.getSettings(params.tenantId),
    ]);

    const customerRef = db.doc(
      `tenants/${params.tenantId}/customers/${params.customerId}`
    );
    const dedupeHash = params.dedupeKey
      ? computeNotificationDedupeHash(params.tenantId, params.dedupeKey)
      : null;
    const dedupeRef = dedupeHash
      ? db.doc(`tenants/${params.tenantId}/notificationDedupe/${dedupeHash}`)
      : null;

    const prepared = await db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:notifications:send'
      );

      const [customerSnap, dedupeSnap] = await Promise.all([
        tx.get(customerRef),
        dedupeRef ? tx.get(dedupeRef) : Promise.resolve(null),
      ]);

      if (!customerSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Customer is outside caller branch scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Customer not found',
        });
      }

      const customerData = customerSnap.data() as Record<string, unknown>;
      const branchId = String(customerData.branchId ?? '');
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

      if (dedupeSnap?.exists) {
        const existingId = String(dedupeSnap.get('deliveryId') ?? '');
        if (existingId) {
          const existingDeliverySnap = await tx.get(
            db.doc(
              `tenants/${params.tenantId}/notificationDeliveries/${existingId}`
            )
          );
          if (existingDeliverySnap.exists) {
            return {
              deduplicated: true as const,
              delivery: mapDelivery(
                params.tenantId,
                existingId,
                existingDeliverySnap.data() as Record<string, unknown>
              ),
            };
          }
        }
      }

      const branchSnap = await tx.get(
        db.doc(`tenants/${params.tenantId}/branches/${branchId}`)
      );
      const branchData = branchSnap.exists
        ? (branchSnap.data() as Record<string, unknown>)
        : {};
      const tenantData = tenantSnap.exists
        ? (tenantSnap.data() as Record<string, unknown>)
        : {};
      const bizData = bizSnap.exists
        ? (bizSnap.data() as Record<string, unknown>)
        : {};

      const tenantName =
        settings.defaultSenderName ??
        (typeof tenantData.name === 'string' && tenantData.name.trim()
          ? tenantData.name
          : params.tenantId);
      const branchName =
        typeof branchData.name === 'string' && branchData.name.trim()
          ? branchData.name
          : branchId;
      const supportPhone =
        (typeof branchData.contactPhone === 'string' &&
        branchData.contactPhone.trim()
          ? branchData.contactPhone.trim()
          : null) ??
        (typeof bizData.supportPhone === 'string' && bizData.supportPhone.trim()
          ? bizData.supportPhone.trim()
          : null);

      const customerFullName = String(customerData.fullName ?? 'Member');
      const recipientPhone = String(customerData.phone ?? '');
      const whatsappOptIn = isCustomerWhatsappOptedIn(customerData);
      const customerArchived = customerData.status === 'archived';

      let rendered;
      try {
        rendered = renderNotificationTemplate({
          templateKey: params.templateKey,
          variables: {
            customerName: customerFullName,
            tenantName,
            branchName,
            ...(supportPhone ? { supportPhone } : {}),
            ...params.variables,
          },
        });
      } catch (err) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message:
            err instanceof Error
              ? err.message
              : 'Invalid notification template variables',
        });
      }

      const now = Timestamp.now();
      const deliveryId = randomUUID();
      const deliveryRef = db.doc(
        `tenants/${params.tenantId}/notificationDeliveries/${deliveryId}`
      );

      let initialStatus: NotificationDeliveryStatus = 'queued';
      let errorCode: string | null = null;
      let errorMessage: string | null = null;

      if (customerArchived || !whatsappOptIn) {
        initialStatus = 'suppressed_opted_out';
        errorCode = customerArchived
          ? 'CUSTOMER_ARCHIVED'
          : 'CUSTOMER_OPTED_OUT';
        errorMessage = customerArchived
          ? 'Suppressed: customer is archived'
          : 'Suppressed: customer opted out of WhatsApp communications';
      } else if (!settings.whatsappAutomatedEnabled) {
        initialStatus = 'suppressed_provider_disabled';
        errorCode = 'AUTOMATED_DELIVERY_DISABLED';
        errorMessage =
          'Automated local delivery is disabled in tenant notification settings';
      }

      const baseDoc = {
        deliveryId,
        tenantId: params.tenantId,
        branchId,
        customerId: params.customerId,
        customerFullName,
        recipientPhone,
        mode: 'automated_local' as const,
        status: initialStatus,
        templateKey: rendered.templateKey,
        templateVersion: rendered.templateVersion,
        contextKind: params.contextKind,
        contextId: params.contextId ?? null,
        documentShareId: null,
        messageBody: rendered.renderedBody,
        dedupeKey: params.dedupeKey ?? null,
        attemptCount: initialStatus === 'queued' ? 1 : 0,
        maxAttempts: settings.maxAutomatedRetries,
        retryable: false,
        provider:
          initialStatus === 'queued'
            ? 'local_deterministic_adapter'
            : 'policy_suppression',
        providerMessageId: null,
        lastErrorCode: errorCode,
        lastErrorMessage: errorMessage,
        openedAt: null,
        confirmedAt: null,
        deliveredAt: null,
        createdByUid: params.actorUid,
        createdAt: now,
        updatedAt: now,
      };

      tx.set(deliveryRef, baseDoc);
      if (dedupeRef && params.dedupeKey && initialStatus === 'queued') {
        tx.set(dedupeRef, {
          dedupeHash,
          dedupeKey: params.dedupeKey,
          deliveryId,
          mode: 'automated_local',
          createdAt: now,
        });
      }

      return {
        deduplicated: false as const,
        shouldDispatch: initialStatus === 'queued',
        deliveryId,
        branchId,
        recipientPhone,
        rendered,
        baseDoc,
      };
    });

    if (prepared.deduplicated) {
      return { delivery: prepared.delivery, deduplicated: true };
    }

    if (!prepared.shouldDispatch) {
      const auditId = randomUUID();
      await db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`).set({
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'notification.automated_suppressed',
        targetType: 'notification_delivery',
        targetId: prepared.deliveryId,
        requestId: params.requestId,
        metadata: {
          branchId: prepared.branchId,
          customerId: params.customerId,
          status: prepared.baseDoc.status,
          errorCode: prepared.baseDoc.lastErrorCode,
        },
        createdAt: Timestamp.now(),
      });
      return {
        delivery: mapDelivery(
          params.tenantId,
          prepared.deliveryId,
          prepared.baseDoc
        ),
        deduplicated: false,
      };
    }

    const result = await this.notificationPort.deliverMessage({
      deliveryId: prepared.deliveryId,
      tenantId: params.tenantId,
      branchId: prepared.branchId,
      channel: 'whatsapp_automated',
      recipientPhone: prepared.recipientPhone,
      templateKey: prepared.rendered.templateKey,
      templateVersion: prepared.rendered.templateVersion,
      variables: prepared.rendered.sanitizedVariables,
      renderedBody: prepared.rendered.renderedBody,
      dedupeKey: params.dedupeKey ?? null,
      attemptNumber: 1,
    });

    const now = Timestamp.now();
    const finalStatus: NotificationDeliveryStatus =
      result.status === 'delivered'
        ? 'delivered'
        : result.status === 'suppressed_provider_disabled'
          ? 'suppressed_provider_disabled'
          : result.retryable && settings.maxAutomatedRetries > 1
            ? 'retrying'
            : 'failed';

    const updates = {
      status: finalStatus,
      retryable: result.retryable && settings.maxAutomatedRetries > 1,
      provider: result.provider,
      providerMessageId: result.providerMessageId,
      lastErrorCode: result.errorCode,
      lastErrorMessage: result.errorMessage,
      deliveredAt: finalStatus === 'delivered' ? now : null,
      updatedAt: now,
    };

    const deliveryRef = db.doc(
      `tenants/${params.tenantId}/notificationDeliveries/${prepared.deliveryId}`
    );
    const auditId = randomUUID();
    await Promise.all([
      deliveryRef.update(updates),
      db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`).set({
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: `notification.automated_${finalStatus}`,
        targetType: 'notification_delivery',
        targetId: prepared.deliveryId,
        requestId: params.requestId,
        metadata: {
          branchId: prepared.branchId,
          customerId: params.customerId,
          templateKey: prepared.rendered.templateKey,
          provider: result.provider,
          attemptCount: 1,
        },
        createdAt: now,
      }),
    ]);

    return {
      delivery: mapDelivery(params.tenantId, prepared.deliveryId, {
        ...prepared.baseDoc,
        ...updates,
      }),
      deduplicated: false,
    };
  }

  async retryAutomatedDelivery(params: {
    tenantId: string;
    deliveryId: string;
    actorUid: string;
    requestId: string;
  }): Promise<NotificationDeliveryRecord> {
    const db = this.firebase.firestore;
    const deliveryRef = db.doc(
      `tenants/${params.tenantId}/notificationDeliveries/${params.deliveryId}`
    );

    const locked = await db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:notifications:send'
      );

      const snap = await tx.get(deliveryRef);
      if (!snap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Notification delivery record not found',
        });
      }

      const data = snap.data() as Record<string, unknown>;
      const branchId = String(data.branchId ?? '');
      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Notification delivery is outside caller branch scope',
        });
      }

      if (data.mode !== 'automated_local') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Manual WhatsApp entries cannot be retried automatically',
        });
      }

      if (data.status !== 'failed' && data.status !== 'retrying') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: `Cannot retry notification in status '${String(data.status)}'`,
        });
      }

      const attemptCount =
        typeof data.attemptCount === 'number' ? data.attemptCount : 1;
      const maxAttempts =
        typeof data.maxAttempts === 'number' ? data.maxAttempts : 3;
      if (attemptCount >= maxAttempts) {
        throw new ConflictException({
          code: 'RETRY_LIMIT_EXCEEDED',
          message: `Maximum retry attempts (${maxAttempts}) reached for this delivery`,
        });
      }

      const customerId = String(data.customerId ?? '');
      const customerSnap = await tx.get(
        db.doc(`tenants/${params.tenantId}/customers/${customerId}`)
      );
      if (
        !customerSnap.exists ||
        customerSnap.get('status') === 'archived' ||
        !isCustomerWhatsappOptedIn(
          customerSnap.data() as Record<string, unknown>
        )
      ) {
        const now = Timestamp.now();
        const suppressedUpdates = {
          status: 'suppressed_opted_out' as const,
          retryable: false,
          lastErrorCode: 'CUSTOMER_OPTED_OUT',
          lastErrorMessage:
            'Suppressed on retry: customer opted out or archived',
          updatedAt: now,
        };
        tx.update(deliveryRef, suppressedUpdates);
        return {
          suppressed: true as const,
          delivery: mapDelivery(params.tenantId, params.deliveryId, {
            ...data,
            ...suppressedUpdates,
          }),
        };
      }

      const nextAttempt = attemptCount + 1;
      const now = Timestamp.now();
      tx.update(deliveryRef, {
        attemptCount: nextAttempt,
        status: 'queued',
        updatedAt: now,
      });

      return {
        suppressed: false as const,
        nextAttempt,
        maxAttempts,
        branchId,
        customerId,
        data: { ...data, attemptCount: nextAttempt } as Record<string, unknown>,
      };
    });

    if (locked.suppressed) {
      return locked.delivery;
    }

    const result = await this.notificationPort.deliverMessage({
      deliveryId: params.deliveryId,
      tenantId: params.tenantId,
      branchId: locked.branchId,
      channel: 'whatsapp_automated',
      recipientPhone: String(locked.data.recipientPhone ?? ''),
      templateKey: String(locked.data.templateKey ?? ''),
      templateVersion:
        typeof locked.data.templateVersion === 'number'
          ? locked.data.templateVersion
          : 1,
      variables: {},
      renderedBody: String(locked.data.messageBody ?? ''),
      dedupeKey:
        typeof locked.data.dedupeKey === 'string'
          ? locked.data.dedupeKey
          : null,
      attemptNumber: locked.nextAttempt,
    });

    const now = Timestamp.now();
    const canRetryAgain =
      result.retryable && locked.nextAttempt < locked.maxAttempts;
    const finalStatus: NotificationDeliveryStatus =
      result.status === 'delivered'
        ? 'delivered'
        : result.status === 'suppressed_provider_disabled'
          ? 'suppressed_provider_disabled'
          : canRetryAgain
            ? 'retrying'
            : 'failed';

    const updates = {
      status: finalStatus,
      retryable: canRetryAgain,
      provider: result.provider,
      providerMessageId: result.providerMessageId,
      lastErrorCode: result.errorCode,
      lastErrorMessage: result.errorMessage,
      deliveredAt: finalStatus === 'delivered' ? now : null,
      updatedAt: now,
    };

    const auditId = randomUUID();
    await Promise.all([
      deliveryRef.update(updates),
      db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`).set({
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: `notification.retry_${finalStatus}`,
        targetType: 'notification_delivery',
        targetId: params.deliveryId,
        requestId: params.requestId,
        metadata: {
          branchId: locked.branchId,
          customerId: locked.customerId,
          attemptCount: locked.nextAttempt,
          status: finalStatus,
        },
        createdAt: now,
      }),
    ]);

    return mapDelivery(params.tenantId, params.deliveryId, {
      ...locked.data,
      ...updates,
    });
  }

  async listDeliveries(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    customerId?: string;
    mode?: NotificationDeliveryMode;
    status?: NotificationDeliveryStatus;
    templateKey?: NotificationTemplateKey;
    limit: number;
    cursor?: string;
  }): Promise<{
    items: NotificationDeliveryRecord[];
    nextCursor: string | null;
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
        message: 'Requested branch is outside caller scope',
      });
    }

    const collectionPath = `tenants/${params.tenantId}/notificationDeliveries`;
    let baseQuery: FirebaseFirestore.Query =
      this.firebase.firestore.collection(collectionPath);
    if (params.branchId) {
      baseQuery = baseQuery.where('branchId', '==', params.branchId);
    }
    if (params.customerId) {
      baseQuery = baseQuery.where('customerId', '==', params.customerId);
    } else if (params.status) {
      baseQuery = baseQuery.where('status', '==', params.status);
    }
    baseQuery = baseQuery.orderBy('createdAt', 'desc');

    return paginateFilteredFirestoreQuery({
      firestore: this.firebase.firestore,
      collectionPath,
      baseQuery,
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => mapDelivery(params.tenantId, id, data),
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
        if (params.mode && item.mode !== params.mode) {
          return false;
        }
        if (params.status && item.status !== params.status) {
          return false;
        }
        if (params.templateKey && item.templateKey !== params.templateKey) {
          return false;
        }
        return true;
      },
      getItemId: (item) => item.deliveryId,
    });
  }

  async getRecordedDedupeKeys(
    tenantId: string,
    dedupeKeys: string[]
  ): Promise<Set<string>> {
    const result = new Set<string>();
    const unique = [...new Set(dedupeKeys.filter((k) => k.trim().length > 0))];
    if (unique.length === 0) {
      return result;
    }

    const db = this.firebase.firestore;
    const keyByHash = new Map<string, string>();
    const refs: FirebaseFirestore.DocumentReference[] = [];
    for (const key of unique) {
      const hash = computeNotificationDedupeHash(tenantId, key);
      keyByHash.set(hash, key);
      refs.push(db.doc(`tenants/${tenantId}/notificationDedupe/${hash}`));
    }

    const chunkSize = 200;
    for (let i = 0; i < refs.length; i += chunkSize) {
      const snaps = await db.getAll(...refs.slice(i, i + chunkSize));
      for (const snap of snaps) {
        if (snap.exists) {
          const original = keyByHash.get(snap.id);
          if (original) {
            result.add(original);
          }
        }
      }
    }

    return result;
  }
}
