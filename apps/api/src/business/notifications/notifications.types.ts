export const NOTIFICATION_TEMPLATE_KEYS = [
  'membership_renewal_reminder',
  'membership_enrolled',
  'membership_renewed',
  'payment_receipt',
  'invoice_summary',
] as const;

export type NotificationTemplateKey =
  (typeof NOTIFICATION_TEMPLATE_KEYS)[number];

export const NOTIFICATION_DELIVERY_MODES = [
  'manual_whatsapp',
  'automated_local',
] as const;

export type NotificationDeliveryMode =
  (typeof NOTIFICATION_DELIVERY_MODES)[number];

export const NOTIFICATION_DELIVERY_STATUSES = [
  'whatsapp_opened',
  'manually_confirmed',
  'queued',
  'delivered',
  'retrying',
  'failed',
  'suppressed_opted_out',
  'suppressed_provider_disabled',
] as const;

export type NotificationDeliveryStatus =
  (typeof NOTIFICATION_DELIVERY_STATUSES)[number];

export const NOTIFICATION_CONTEXT_KINDS = [
  'membership',
  'invoice',
  'payment',
  'historical_receipt',
  'customer',
] as const;

export type NotificationContextKind =
  (typeof NOTIFICATION_CONTEXT_KINDS)[number];

export const SHARED_DOCUMENT_KINDS = [
  'invoice',
  'payment',
  'historical_receipt',
] as const;

export type SharedDocumentKind = (typeof SHARED_DOCUMENT_KINDS)[number];

export type TenantNotificationSettingsRecord = {
  settingId: 'default';
  tenantId: string;
  whatsappManualEnabled: boolean;
  whatsappAutomatedEnabled: boolean;
  externalProviderStatus: 'disabled_pending_approval';
  defaultSenderName: string | null;
  receiptShareLinkTtlMinutes: number;
  maxAutomatedRetries: number;
  updatedByUid: string | null;
  updatedAt: string | null;
};

export type NotificationTemplateDefinition = {
  key: NotificationTemplateKey;
  version: number;
  label: string;
  description: string;
  requiredVariables: readonly string[];
  optionalVariables: readonly string[];
};

export type DocumentShareTokenSummary = {
  shareId: string;
  tenantId: string;
  branchId: string;
  customerId: string | null;
  documentKind: SharedDocumentKind;
  documentId: string;
  sharePath: string;
  expiresAt: string;
  maxDownloads: number;
  downloadCount: number;
  revokedAt: string | null;
  createdByUid: string;
  createdAt: string;
};

export type NotificationDeliveryRecord = {
  deliveryId: string;
  tenantId: string;
  branchId: string;
  customerId: string;
  customerFullName: string | null;
  recipientPhone: string;
  mode: NotificationDeliveryMode;
  status: NotificationDeliveryStatus;
  templateKey: NotificationTemplateKey;
  templateVersion: number;
  contextKind: NotificationContextKind;
  contextId: string | null;
  documentShareId: string | null;
  messageBody: string;
  dedupeKey: string | null;
  attemptCount: number;
  maxAttempts: number;
  retryable: boolean;
  provider: string;
  providerMessageId: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  openedAt: string | null;
  confirmedAt: string | null;
  deliveredAt: string | null;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
};

export type NotificationPreviewResponse = {
  templateKey: NotificationTemplateKey;
  templateVersion: number;
  customerId: string;
  customerFullName: string;
  recipientPhone: string;
  whatsappOptIn: boolean;
  canSend: boolean;
  blockedReason: string | null;
  renderedMessage: string;
  whatsappUrl: string | null;
  documentShare: DocumentShareTokenSummary | null;
  variables: Record<string, string>;
};
