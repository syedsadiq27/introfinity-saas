import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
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
import { resolveExternalProviderTemplateMapping } from './external-template-map';

export type LocalRecordedMessage = NotificationDeliveryRequest & {
  externalTemplateName: string | null;
  result: NotificationProviderDeliveryResult;
};

type FaultMode = {
  code: string;
  message: string;
  retryable: boolean;
  remainingFailures: number;
};

@Injectable()
export class LocalNotificationAdapter implements NotificationPort {
  private readonly sentInvitations: InvitationNotification[] = [];
  private readonly deliveredMessages: LocalRecordedMessage[] = [];
  private readonly faultRulesByPhone = new Map<string, FaultMode>();

  constructor(@Inject(APP_ENV_TOKEN) private readonly env: AppEnv) {}

  async sendInvitation(message: InvitationNotification): Promise<void> {
    if (this.env.appEnv === 'staging' || this.env.appEnv === 'production') {
      throw new ServiceUnavailableException({
        code: 'NOTIFICATION_PROVIDER_UNCONFIGURED',
        message: 'Transactional notification provider is not configured',
      });
    }
    this.sentInvitations.push(message);
  }

  async deliverMessage(
    request: NotificationDeliveryRequest
  ): Promise<NotificationProviderDeliveryResult> {
    const processedAt = new Date().toISOString();
    const mapping = resolveExternalProviderTemplateMapping(
      request.templateKey,
      request.templateVersion
    );

    if (this.env.appEnv === 'staging' || this.env.appEnv === 'production') {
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

    const phone = request.recipientPhone?.trim() ?? '';
    const fault = phone ? this.faultRulesByPhone.get(phone) : undefined;
    if (fault && fault.remainingFailures > 0) {
      fault.remainingFailures -= 1;
      if (fault.remainingFailures === 0) {
        this.faultRulesByPhone.delete(phone);
      }
      const failedResult: NotificationProviderDeliveryResult = {
        accepted: false,
        status: 'failed',
        provider: 'local_deterministic_adapter',
        providerMessageId: null,
        retryable: fault.retryable,
        errorCode: fault.code,
        errorMessage: fault.message,
        processedAt,
      };
      this.deliveredMessages.push({
        ...request,
        externalTemplateName: mapping?.externalTemplateName ?? null,
        result: failedResult,
      });
      return failedResult;
    }

    if (phone.endsWith('0000') && request.attemptNumber <= 1) {
      const transientResult: NotificationProviderDeliveryResult = {
        accepted: false,
        status: 'failed',
        provider: 'local_deterministic_adapter',
        providerMessageId: null,
        retryable: true,
        errorCode: 'SIMULATED_TRANSIENT_FAILURE',
        errorMessage:
          'Simulated transient delivery error on first attempt (retryable)',
        processedAt,
      };
      this.deliveredMessages.push({
        ...request,
        externalTemplateName: mapping?.externalTemplateName ?? null,
        result: transientResult,
      });
      return transientResult;
    }

    if (phone.endsWith('9999')) {
      const permanentResult: NotificationProviderDeliveryResult = {
        accepted: false,
        status: 'failed',
        provider: 'local_deterministic_adapter',
        providerMessageId: null,
        retryable: false,
        errorCode: 'SIMULATED_INVALID_RECIPIENT',
        errorMessage: 'Simulated permanent recipient delivery failure',
        processedAt,
      };
      this.deliveredMessages.push({
        ...request,
        externalTemplateName: mapping?.externalTemplateName ?? null,
        result: permanentResult,
      });
      return permanentResult;
    }

    const digest = createHash('sha256')
      .update(
        `${request.tenantId}:${request.deliveryId}:${request.attemptNumber}`
      )
      .digest('hex')
      .slice(0, 16);

    const deliveredResult: NotificationProviderDeliveryResult = {
      accepted: true,
      status: 'delivered',
      provider: 'local_deterministic_adapter',
      providerMessageId: `local_msg_${digest}`,
      retryable: false,
      errorCode: null,
      errorMessage: null,
      processedAt,
    };

    this.deliveredMessages.push({
      ...request,
      externalTemplateName: mapping?.externalTemplateName ?? null,
      result: deliveredResult,
    });

    return deliveredResult;
  }

  injectFaultForPhone(
    phone: string,
    rule: {
      code: string;
      message: string;
      retryable: boolean;
      failures: number;
    }
  ): void {
    this.faultRulesByPhone.set(phone, {
      code: rule.code,
      message: rule.message,
      retryable: rule.retryable,
      remainingFailures: rule.failures,
    });
  }

  getSentInvitations(): readonly InvitationNotification[] {
    return this.sentInvitations;
  }

  getDeliveredMessages(): readonly LocalRecordedMessage[] {
    return this.deliveredMessages;
  }

  clear(): void {
    this.sentInvitations.length = 0;
    this.deliveredMessages.length = 0;
    this.faultRulesByPhone.clear();
  }
}
