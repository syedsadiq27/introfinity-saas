import {
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { AppEnv } from '../../config/env';
import type {
  InvitationNotification,
  NotificationDeliveryRequest,
  NotificationPort,
  NotificationProviderDeliveryResult,
} from '../../foundation/notifications/notification.port';
import { APP_ENV_TOKEN } from '../firebase/firebase.service';
import {
  type ComposedEmail,
  composeInvitationEmail,
  composeNotificationEmail,
} from './transactional-email-templates';

export const EMAIL_HTTP_TRANSPORT_TOKEN = Symbol('EMAIL_HTTP_TRANSPORT_TOKEN');

export type EmailHttpTransport = (
  url: string,
  init: {
    method: 'POST';
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
  }
) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

const DEFAULT_RESEND_ENDPOINT = 'https://api.resend.com/emails';
const DEFAULT_POSTMARK_ENDPOINT = 'https://api.postmarkapp.com/email';
const EMAIL_DELIVERY_TIMEOUT_MS = 10_000;

@Injectable()
export class TransactionalEmailAdapter implements NotificationPort {
  constructor(
    @Inject(APP_ENV_TOKEN) private readonly env: AppEnv,
    @Optional()
    @Inject(EMAIL_HTTP_TRANSPORT_TOKEN)
    private readonly customTransport?: EmailHttpTransport
  ) {}

  async sendInvitation(message: InvitationNotification): Promise<void> {
    const email = composeInvitationEmail(message, {
      portalOrigin: this.env.domainConfig.portalOrigin,
      fromName: this.env.transactionalEmail.fromName,
    });
    const result = await this.dispatchEmail({
      to: message.recipientEmail,
      composed: email,
      idempotencyKey: `invitation:${message.invitationId}`,
    });
    if (!result.accepted) {
      throw new ServiceUnavailableException({
        code: result.errorCode ?? 'NOTIFICATION_DELIVERY_FAILED',
        message: result.errorMessage ?? 'Transactional email delivery failed',
      });
    }
  }

  async deliverMessage(
    request: NotificationDeliveryRequest
  ): Promise<NotificationProviderDeliveryResult> {
    const processedAt = new Date().toISOString();
    if (request.channel !== 'email') {
      return {
        accepted: false,
        status: 'suppressed_provider_disabled',
        provider: 'external_provider_disabled',
        providerMessageId: null,
        retryable: false,
        errorCode: 'EXTERNAL_PROVIDER_DISABLED',
        errorMessage:
          'External WhatsApp/notification provider integration remains disabled pending explicit approval',
        processedAt,
      };
    }

    const recipient = request.recipientEmail?.trim() ?? '';
    if (!recipient) {
      return {
        accepted: false,
        status: 'failed',
        provider: `email:${this.env.transactionalEmail.provider}`,
        providerMessageId: null,
        retryable: false,
        errorCode: 'MISSING_RECIPIENT_EMAIL',
        errorMessage: 'Recipient email address is required for email delivery',
        processedAt,
      };
    }

    const email = composeNotificationEmail(request, {
      fromName: this.env.transactionalEmail.fromName,
    });
    return this.dispatchEmail({
      to: recipient,
      composed: email,
      idempotencyKey:
        request.dedupeKey ?? `${request.tenantId}:${request.deliveryId}`,
    });
  }

  private async dispatchEmail(params: {
    to: string;
    composed: ComposedEmail;
    idempotencyKey: string;
  }): Promise<NotificationProviderDeliveryResult> {
    const processedAt = new Date().toISOString();
    const config = this.env.transactionalEmail;
    const providerLabel = `email:${config.provider}`;

    if (config.provider === 'disabled' || config.provider === 'local') {
      return {
        accepted: false,
        status: 'suppressed_provider_disabled',
        provider: providerLabel,
        providerMessageId: null,
        retryable: false,
        errorCode: 'NOTIFICATION_PROVIDER_UNCONFIGURED',
        errorMessage: 'Transactional email provider is not configured',
        processedAt,
      };
    }

    if (
      (this.env.appEnv === 'local' || this.env.appEnv === 'test') &&
      !this.customTransport
    ) {
      return {
        accepted: false,
        status: 'failed',
        provider: providerLabel,
        providerMessageId: null,
        retryable: false,
        errorCode: 'NOTIFICATION_PROVIDER_FORBIDDEN_IN_LOCAL',
        errorMessage:
          'External transactional email delivery is blocked in local and test environments',
        processedAt,
      };
    }

    if (!config.fromAddress || !config.apiKey) {
      return {
        accepted: false,
        status: 'suppressed_provider_disabled',
        provider: providerLabel,
        providerMessageId: null,
        retryable: false,
        errorCode: 'NOTIFICATION_PROVIDER_UNCONFIGURED',
        errorMessage:
          'Transactional email provider is missing sender address or API key',
        processedAt,
      };
    }

    const transport: EmailHttpTransport =
      this.customTransport ?? ((url, init) => fetch(url, init));

    const { url, headers, body } = this.buildProviderRequest({
      provider: config.provider,
      fromAddress: config.fromAddress,
      fromName: config.fromName,
      replyTo: config.replyTo,
      apiKey: config.apiKey,
      endpoint: config.endpoint,
      to: params.to,
      composed: params.composed,
      idempotencyKey: params.idempotencyKey,
    });

    try {
      const response = await transport(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(EMAIL_DELIVERY_TIMEOUT_MS),
      });
      const rawText = await response.text();
      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500;
        return {
          accepted: false,
          status: 'failed',
          provider: providerLabel,
          providerMessageId: null,
          retryable,
          errorCode: `EMAIL_PROVIDER_HTTP_${response.status}`,
          errorMessage: `Email provider returned HTTP ${response.status}`,
          processedAt,
        };
      }

      const providerMessageId = this.extractMessageId(rawText);
      return {
        accepted: true,
        status: 'delivered',
        provider: providerLabel,
        providerMessageId,
        retryable: false,
        errorCode: null,
        errorMessage: null,
        processedAt,
      };
    } catch {
      return {
        accepted: false,
        status: 'failed',
        provider: providerLabel,
        providerMessageId: null,
        retryable: true,
        errorCode: 'EMAIL_PROVIDER_NETWORK_ERROR',
        errorMessage:
          'Transactional email provider request failed or timed out',
        processedAt,
      };
    }
  }

  private buildProviderRequest(params: {
    provider: 'resend' | 'postmark' | 'webhook';
    fromAddress: string;
    fromName: string;
    replyTo: string | null;
    apiKey: string;
    endpoint: string | null;
    to: string;
    composed: ComposedEmail;
    idempotencyKey: string;
  }): {
    url: string;
    headers: Record<string, string>;
    body: Record<string, unknown>;
  } {
    const formattedFrom = params.fromName
      ? `${params.fromName} <${params.fromAddress}>`
      : params.fromAddress;

    if (params.provider === 'resend') {
      return {
        url: params.endpoint ?? DEFAULT_RESEND_ENDPOINT,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.apiKey}`,
          'Idempotency-Key': params.idempotencyKey,
        },
        body: {
          from: formattedFrom,
          to: [params.to],
          ...(params.replyTo ? { reply_to: params.replyTo } : {}),
          subject: params.composed.subject,
          text: params.composed.text,
          html: params.composed.html,
        },
      };
    }

    if (params.provider === 'postmark') {
      return {
        url: params.endpoint ?? DEFAULT_POSTMARK_ENDPOINT,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Postmark-Server-Token': params.apiKey,
        },
        body: {
          From: formattedFrom,
          To: params.to,
          ...(params.replyTo ? { ReplyTo: params.replyTo } : {}),
          Subject: params.composed.subject,
          TextBody: params.composed.text,
          HtmlBody: params.composed.html,
          MessageStream: 'outbound',
          Tag: params.composed.category,
        },
      };
    }

    return {
      url: params.endpoint!,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
        'Idempotency-Key': params.idempotencyKey,
      },
      body: {
        from: params.fromAddress,
        fromName: params.fromName,
        replyTo: params.replyTo,
        to: params.to,
        subject: params.composed.subject,
        text: params.composed.text,
        html: params.composed.html,
        category: params.composed.category,
      },
    };
  }

  private extractMessageId(rawBody: string): string | null {
    try {
      const parsed = JSON.parse(rawBody) as Record<string, unknown>;
      const candidate =
        parsed.id ?? parsed.MessageID ?? parsed.messageId ?? null;
      return typeof candidate === 'string' && candidate.trim()
        ? candidate.trim()
        : null;
    } catch {
      return null;
    }
  }
}
