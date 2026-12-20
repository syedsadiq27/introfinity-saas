import { z } from 'zod';
import {
  cursorPaginationQueryShape,
  pageMetadataSchema,
  resourceIdSchema,
} from '../../common/api-schemas';
import {
  MAX_AUTOMATED_RETRIES,
  MAX_SHARE_LINK_TTL_MINUTES,
  MIN_AUTOMATED_RETRIES,
  MIN_SHARE_LINK_TTL_MINUTES,
} from './notification-policy';
import {
  NOTIFICATION_CONTEXT_KINDS,
  NOTIFICATION_DELIVERY_MODES,
  NOTIFICATION_DELIVERY_STATUSES,
  NOTIFICATION_TEMPLATE_KEYS,
  SHARED_DOCUMENT_KINDS,
} from './notifications.types';

export const tenantNotificationSettingsSchema = z.object({
  settingId: z.literal('default'),
  tenantId: z.string(),
  whatsappManualEnabled: z.boolean(),
  whatsappAutomatedEnabled: z.boolean(),
  externalProviderStatus: z.literal('disabled_pending_approval'),
  defaultSenderName: z.string().nullable(),
  receiptShareLinkTtlMinutes: z.number().int(),
  maxAutomatedRetries: z.number().int(),
  updatedByUid: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const tenantNotificationSettingsResponseSchema = z.object({
  settings: tenantNotificationSettingsSchema,
  subscriptionWarning: z.boolean(),
});

export const updateTenantNotificationSettingsBodySchema = z
  .object({
    whatsappManualEnabled: z.boolean().optional(),
    whatsappAutomatedEnabled: z.boolean().optional(),
    defaultSenderName: z.string().trim().min(2).max(80).nullable().optional(),
    receiptShareLinkTtlMinutes: z
      .number()
      .int()
      .min(MIN_SHARE_LINK_TTL_MINUTES)
      .max(MAX_SHARE_LINK_TTL_MINUTES)
      .optional(),
    maxAutomatedRetries: z
      .number()
      .int()
      .min(MIN_AUTOMATED_RETRIES)
      .max(MAX_AUTOMATED_RETRIES)
      .optional(),
  })
  .strict();

export const notificationTemplateDefinitionSchema = z.object({
  key: z.enum(NOTIFICATION_TEMPLATE_KEYS),
  version: z.number().int().min(1),
  label: z.string(),
  description: z.string(),
  requiredVariables: z.array(z.string()),
  optionalVariables: z.array(z.string()),
});

export const notificationTemplatesResponseSchema = z.object({
  templates: z.array(notificationTemplateDefinitionSchema),
  externalProviderStatus: z.literal('disabled_pending_approval'),
  subscriptionWarning: z.boolean(),
});

export const documentShareTokenSummarySchema = z.object({
  shareId: z.string(),
  tenantId: z.string(),
  branchId: z.string(),
  customerId: z.string().nullable(),
  documentKind: z.enum(SHARED_DOCUMENT_KINDS),
  documentId: z.string(),
  sharePath: z.string(),
  expiresAt: z.string(),
  maxDownloads: z.number().int(),
  downloadCount: z.number().int(),
  revokedAt: z.string().nullable(),
  createdByUid: z.string(),
  createdAt: z.string(),
});

export const createDocumentShareBodySchema = z
  .object({
    documentKind: z.enum(SHARED_DOCUMENT_KINDS),
    documentId: resourceIdSchema,
    expiresInMinutes: z
      .number()
      .int()
      .min(MIN_SHARE_LINK_TTL_MINUTES)
      .max(MAX_SHARE_LINK_TTL_MINUTES)
      .optional(),
  })
  .strict();

export const documentShareResponseSchema = z.object({
  share: documentShareTokenSummarySchema,
  subscriptionWarning: z.boolean(),
});

export const previewNotificationBodySchema = z
  .object({
    customerId: resourceIdSchema,
    templateKey: z.enum(NOTIFICATION_TEMPLATE_KEYS),
    contextKind: z.enum(NOTIFICATION_CONTEXT_KINDS),
    contextId: resourceIdSchema.optional(),
    variables: z.record(z.string(), z.string().max(500)).optional(),
    includeDocumentShare: z.boolean().optional(),
    documentKind: z.enum(SHARED_DOCUMENT_KINDS).optional(),
    documentId: resourceIdSchema.optional(),
    publicApiBaseUrl: z.string().trim().url().max(250).optional(),
  })
  .strict();

export const notificationPreviewResponseSchema = z.object({
  preview: z.object({
    templateKey: z.enum(NOTIFICATION_TEMPLATE_KEYS),
    templateVersion: z.number().int().min(1),
    customerId: z.string(),
    customerFullName: z.string(),
    recipientPhone: z.string(),
    whatsappOptIn: z.boolean(),
    canSend: z.boolean(),
    blockedReason: z.string().nullable(),
    renderedMessage: z.string(),
    whatsappUrl: z.string().nullable(),
    documentShare: documentShareTokenSummarySchema.nullable(),
    variables: z.record(z.string(), z.string()),
  }),
  subscriptionWarning: z.boolean(),
});

export const notificationDeliveryRecordSchema = z.object({
  deliveryId: z.string(),
  tenantId: z.string(),
  branchId: z.string(),
  customerId: z.string(),
  customerFullName: z.string().nullable(),
  recipientPhone: z.string(),
  mode: z.enum(NOTIFICATION_DELIVERY_MODES),
  status: z.enum(NOTIFICATION_DELIVERY_STATUSES),
  templateKey: z.enum(NOTIFICATION_TEMPLATE_KEYS),
  templateVersion: z.number().int(),
  contextKind: z.enum(NOTIFICATION_CONTEXT_KINDS),
  contextId: z.string().nullable(),
  documentShareId: z.string().nullable(),
  messageBody: z.string(),
  dedupeKey: z.string().nullable(),
  attemptCount: z.number().int(),
  maxAttempts: z.number().int(),
  retryable: z.boolean(),
  provider: z.string(),
  providerMessageId: z.string().nullable(),
  lastErrorCode: z.string().nullable(),
  lastErrorMessage: z.string().nullable(),
  openedAt: z.string().nullable(),
  confirmedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  createdByUid: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const manualWhatsAppShareBodySchema = z
  .object({
    customerId: resourceIdSchema,
    templateKey: z.enum(NOTIFICATION_TEMPLATE_KEYS),
    contextKind: z.enum(NOTIFICATION_CONTEXT_KINDS),
    contextId: resourceIdSchema.optional(),
    messageBody: z.string().trim().min(5).max(2000),
    documentShareId: resourceIdSchema.optional(),
    dedupeKey: z.string().trim().min(4).max(200).optional(),
  })
  .strict();

export const manualWhatsAppShareResponseSchema = z.object({
  delivery: notificationDeliveryRecordSchema,
  whatsappUrl: z.string(),
  subscriptionWarning: z.boolean(),
});

export const sendAutomatedNotificationBodySchema = z
  .object({
    customerId: resourceIdSchema,
    templateKey: z.enum(NOTIFICATION_TEMPLATE_KEYS),
    contextKind: z.enum(NOTIFICATION_CONTEXT_KINDS),
    contextId: resourceIdSchema.optional(),
    variables: z.record(z.string(), z.string().max(500)).default({}),
    dedupeKey: z.string().trim().min(4).max(200).optional(),
  })
  .strict();

export const notificationDeliveryResponseSchema = z.object({
  delivery: notificationDeliveryRecordSchema,
  deduplicated: z.boolean().optional(),
  subscriptionWarning: z.boolean(),
});

export const listNotificationDeliveriesQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  customerId: resourceIdSchema.optional(),
  mode: z.enum(NOTIFICATION_DELIVERY_MODES).optional(),
  status: z.enum(NOTIFICATION_DELIVERY_STATUSES).optional(),
  templateKey: z.enum(NOTIFICATION_TEMPLATE_KEYS).optional(),
  ...cursorPaginationQueryShape,
});

export const listNotificationDeliveriesResponseSchema = z.object({
  data: z.array(notificationDeliveryRecordSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});
