import { createHash } from 'node:crypto';
import type {
  NotificationTemplateDefinition,
  NotificationTemplateKey,
  TenantNotificationSettingsRecord,
} from './notifications.types';

export const MIN_SHARE_LINK_TTL_MINUTES = 15;
export const MAX_SHARE_LINK_TTL_MINUTES = 1440;
export const DEFAULT_SHARE_LINK_TTL_MINUTES = 60;
export const DEFAULT_SHARE_LINK_MAX_DOWNLOADS = 10;
export const MIN_AUTOMATED_RETRIES = 1;
export const MAX_AUTOMATED_RETRIES = 5;
export const DEFAULT_MAX_AUTOMATED_RETRIES = 3;

export function buildDefaultTenantNotificationSettings(
  tenantId: string
): TenantNotificationSettingsRecord {
  return {
    settingId: 'default',
    tenantId,
    whatsappManualEnabled: true,
    whatsappAutomatedEnabled: false,
    externalProviderStatus: 'disabled_pending_approval',
    defaultSenderName: null,
    receiptShareLinkTtlMinutes: DEFAULT_SHARE_LINK_TTL_MINUTES,
    maxAutomatedRetries: DEFAULT_MAX_AUTOMATED_RETRIES,
    updatedByUid: null,
    updatedAt: null,
  };
}

export const NOTIFICATION_TEMPLATE_CATALOG: readonly NotificationTemplateDefinition[] =
  Object.freeze([
    {
      key: 'membership_renewal_reminder',
      version: 1,
      label: 'Membership Renewal Reminder',
      description:
        'Reminds a member about an upcoming or recently expired membership renewal date.',
      requiredVariables: [
        'customerName',
        'tenantName',
        'branchName',
        'planName',
        'endDate',
        'timingPhrase',
      ],
      optionalVariables: ['supportPhone'],
    },
    {
      key: 'membership_enrolled',
      version: 1,
      label: 'Enrollment Confirmation',
      description:
        'Confirms a newly activated membership with plan name and validity period.',
      requiredVariables: [
        'customerName',
        'tenantName',
        'branchName',
        'planName',
        'startDate',
        'endDate',
      ],
      optionalVariables: ['amountPaid', 'supportPhone'],
    },
    {
      key: 'membership_renewed',
      version: 1,
      label: 'Renewal Confirmation',
      description:
        'Confirms a renewed membership period with updated validity dates.',
      requiredVariables: [
        'customerName',
        'tenantName',
        'branchName',
        'planName',
        'startDate',
        'endDate',
      ],
      optionalVariables: ['amountPaid', 'supportPhone'],
    },
    {
      key: 'payment_receipt',
      version: 1,
      label: 'Payment Receipt Share',
      description:
        'Shares payment confirmation and an optional short-lived secure PDF receipt link.',
      requiredVariables: [
        'customerName',
        'tenantName',
        'branchName',
        'amountPaid',
        'paymentDate',
        'paymentMethod',
      ],
      optionalVariables: [
        'invoiceNumber',
        'balanceDue',
        'documentUrl',
        'expiresAtLabel',
        'supportPhone',
      ],
    },
    {
      key: 'invoice_summary',
      version: 1,
      label: 'Invoice Summary Share',
      description:
        'Shares invoice totals, remaining balance, and an optional short-lived secure PDF link.',
      requiredVariables: [
        'customerName',
        'tenantName',
        'branchName',
        'invoiceNumber',
        'totalAmount',
        'balanceDue',
      ],
      optionalVariables: [
        'dueDate',
        'documentUrl',
        'expiresAtLabel',
        'supportPhone',
      ],
    },
  ]);

const TEMPLATE_BY_KEY = new Map<
  NotificationTemplateKey,
  NotificationTemplateDefinition
>(NOTIFICATION_TEMPLATE_CATALOG.map((entry) => [entry.key, entry]));

export function getNotificationTemplateDefinition(
  key: NotificationTemplateKey
): NotificationTemplateDefinition {
  const found = TEMPLATE_BY_KEY.get(key);
  if (!found) {
    throw new Error(`Unknown notification template: ${key}`);
  }
  return found;
}

function sanitizeVar(value: string | undefined | null): string {
  return (value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

export function renderNotificationTemplate(params: {
  templateKey: NotificationTemplateKey;
  variables: Record<string, string | undefined | null>;
}): {
  templateKey: NotificationTemplateKey;
  templateVersion: number;
  sanitizedVariables: Record<string, string>;
  renderedBody: string;
} {
  const def = getNotificationTemplateDefinition(params.templateKey);
  const allowed = new Set([...def.requiredVariables, ...def.optionalVariables]);
  const sanitized: Record<string, string> = {};

  for (const [key, raw] of Object.entries(params.variables)) {
    if (!allowed.has(key)) {
      continue;
    }
    const clean = sanitizeVar(raw);
    if (clean.length > 0) {
      sanitized[key] = clean;
    }
  }

  for (const req of def.requiredVariables) {
    if (!sanitized[req]) {
      throw new Error(
        `Missing required variable '${req}' for template '${def.key}'`
      );
    }
  }

  const lines: string[] = [];
  const supportLine = sanitized.supportPhone
    ? `Need help? Contact us at ${sanitized.supportPhone}.`
    : null;

  switch (def.key) {
    case 'membership_renewal_reminder':
      lines.push(`Hi ${sanitized.customerName},`);
      lines.push(
        `This is a reminder from ${sanitized.tenantName} (${sanitized.branchName}) that your ${sanitized.planName} membership ${sanitized.timingPhrase} (valid through ${sanitized.endDate}).`
      );
      lines.push(
        'Please visit the front desk or reply to renew without interruption.'
      );
      if (supportLine) {
        lines.push(supportLine);
      }
      break;

    case 'membership_enrolled':
      lines.push(`Hi ${sanitized.customerName},`);
      lines.push(
        `Welcome to ${sanitized.tenantName} (${sanitized.branchName})! Your ${sanitized.planName} membership is active from ${sanitized.startDate} to ${sanitized.endDate}.`
      );
      if (sanitized.amountPaid) {
        lines.push(`Amount received: ${sanitized.amountPaid}.`);
      }
      if (supportLine) {
        lines.push(supportLine);
      }
      break;

    case 'membership_renewed':
      lines.push(`Hi ${sanitized.customerName},`);
      lines.push(
        `Thank you for renewing with ${sanitized.tenantName} (${sanitized.branchName})! Your ${sanitized.planName} membership is now valid from ${sanitized.startDate} to ${sanitized.endDate}.`
      );
      if (sanitized.amountPaid) {
        lines.push(`Amount received: ${sanitized.amountPaid}.`);
      }
      if (supportLine) {
        lines.push(supportLine);
      }
      break;

    case 'payment_receipt':
      lines.push(`Hi ${sanitized.customerName},`);
      lines.push(
        `Thank you for your payment of ${sanitized.amountPaid} via ${sanitized.paymentMethod} on ${sanitized.paymentDate} at ${sanitized.tenantName} (${sanitized.branchName}).`
      );
      if (sanitized.invoiceNumber) {
        lines.push(`Invoice: ${sanitized.invoiceNumber}.`);
      }
      if (sanitized.balanceDue) {
        lines.push(`Remaining balance: ${sanitized.balanceDue}.`);
      }
      if (sanitized.documentUrl) {
        lines.push(
          `Download your secure receipt PDF${sanitized.expiresAtLabel ? ` (temporary link, expires ${sanitized.expiresAtLabel})` : ''}: ${sanitized.documentUrl}`
        );
      }
      if (supportLine) {
        lines.push(supportLine);
      }
      break;

    case 'invoice_summary':
      lines.push(`Hi ${sanitized.customerName},`);
      lines.push(
        `Here is your invoice ${sanitized.invoiceNumber} from ${sanitized.tenantName} (${sanitized.branchName}).`
      );
      lines.push(
        `Invoice total: ${sanitized.totalAmount} | Balance due: ${sanitized.balanceDue}${sanitized.dueDate ? ` (Due: ${sanitized.dueDate})` : ''}.`
      );
      if (sanitized.documentUrl) {
        lines.push(
          `Download your secure invoice PDF${sanitized.expiresAtLabel ? ` (temporary link, expires ${sanitized.expiresAtLabel})` : ''}: ${sanitized.documentUrl}`
        );
      }
      if (supportLine) {
        lines.push(supportLine);
      }
      break;
  }

  return {
    templateKey: def.key,
    templateVersion: def.version,
    sanitizedVariables: sanitized,
    renderedBody: lines.join('\n'),
  };
}

export function buildWhatsAppShareUrl(
  recipientPhoneE164: string,
  messageBody: string
): string {
  const digits = recipientPhoneE164.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) {
    throw new Error('Recipient phone must contain valid international digits');
  }
  return `https://wa.me/${digits}?text=${encodeURIComponent(messageBody.trim())}`;
}

export function computeNotificationDedupeHash(
  tenantId: string,
  dedupeKey: string
): string {
  return createHash('sha256')
    .update(`${tenantId}:${dedupeKey.trim()}`)
    .digest('hex');
}

export function hashDocumentShareToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}
