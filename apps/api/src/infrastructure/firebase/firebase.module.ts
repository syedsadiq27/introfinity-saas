import { type DynamicModule, Global, Module } from '@nestjs/common';
import type { AppEnv } from '../../config/env';
import { NOTIFICATION_PORT } from '../../foundation/notifications/notification.port';
import { LocalNotificationAdapter } from '../notifications/notification.adapter';
import { AccessControlRepository } from './access-control.repository';
import { BranchRepository } from './branch.repository';
import { BusinessSettingsRepository } from './business-settings.repository';
import { APP_ENV_TOKEN, FirebaseService } from './firebase.service';
import { GymRepository } from './gym.repository';
import { IdentityRepository } from './identity.repository';
import { InvitationRepository } from './invitation.repository';
import { TenantRepository } from './tenant.repository';

@Global()
@Module({})
export class FirebaseModule {
  static forRoot(env: AppEnv): DynamicModule {
    return {
      module: FirebaseModule,
      providers: [
        { provide: APP_ENV_TOKEN, useValue: env },
        FirebaseService,
        IdentityRepository,
        TenantRepository,
        AccessControlRepository,
        InvitationRepository,
        BranchRepository,
        BusinessSettingsRepository,
        GymRepository,
        LocalNotificationAdapter,
        {
          provide: NOTIFICATION_PORT,
          useExisting: LocalNotificationAdapter,
        },
      ],
      exports: [
        APP_ENV_TOKEN,
        FirebaseService,
        IdentityRepository,
        TenantRepository,
        AccessControlRepository,
        InvitationRepository,
        BranchRepository,
        BusinessSettingsRepository,
        GymRepository,
        LocalNotificationAdapter,
        NOTIFICATION_PORT,
      ],
    };
  }
}
