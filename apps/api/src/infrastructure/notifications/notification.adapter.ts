import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { AppEnv } from '../../config/env';
import type {
  InvitationNotification,
  NotificationPort,
} from '../../foundation/notifications/notification.port';
import { APP_ENV_TOKEN } from '../firebase/firebase.service';

@Injectable()
export class LocalNotificationAdapter implements NotificationPort {
  private readonly sentInvitations: InvitationNotification[] = [];

  constructor(@Inject(APP_ENV_TOKEN) private readonly env: AppEnv) {}

  async sendInvitation(message: InvitationNotification): Promise<void> {
    // Never fall back to returning or logging raw invitation tokens in staging/production.
    if (this.env.appEnv === 'staging' || this.env.appEnv === 'production') {
      throw new ServiceUnavailableException({
        code: 'NOTIFICATION_PROVIDER_UNCONFIGURED',
        message: 'Transactional notification provider is not configured',
      });
    }
    this.sentInvitations.push(message);
  }

  getSentInvitations(): readonly InvitationNotification[] {
    return this.sentInvitations;
  }

  clear(): void {
    this.sentInvitations.length = 0;
  }
}
