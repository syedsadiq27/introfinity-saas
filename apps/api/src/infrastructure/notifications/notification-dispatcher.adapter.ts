import { Inject, Injectable } from '@nestjs/common';
import type { AppEnv } from '../../config/env';
import type {
  InvitationNotification,
  NotificationDeliveryRequest,
  NotificationPort,
  NotificationProviderDeliveryResult,
} from '../../foundation/notifications/notification.port';
import { APP_ENV_TOKEN } from '../firebase/firebase.service';
import { LocalNotificationAdapter } from './notification.adapter';
import { TransactionalEmailAdapter } from './transactional-email.adapter';

@Injectable()
export class NotificationDispatcherAdapter implements NotificationPort {
  constructor(
    @Inject(APP_ENV_TOKEN) private readonly env: AppEnv,
    @Inject(LocalNotificationAdapter)
    private readonly localAdapter: LocalNotificationAdapter,
    @Inject(TransactionalEmailAdapter)
    private readonly emailAdapter: TransactionalEmailAdapter
  ) {}

  async sendInvitation(message: InvitationNotification): Promise<void> {
    if (this.env.transactionalEmail.provider === 'local') {
      return this.localAdapter.sendInvitation(message);
    }
    return this.emailAdapter.sendInvitation(message);
  }

  async deliverMessage(
    request: NotificationDeliveryRequest
  ): Promise<NotificationProviderDeliveryResult> {
    if (this.env.transactionalEmail.provider === 'local') {
      return this.localAdapter.deliverMessage(request);
    }
    if (request.channel === 'email') {
      return this.emailAdapter.deliverMessage(request);
    }
    return this.localAdapter.deliverMessage(request);
  }
}
