import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { FirebaseAuthGuard } from './firebase-auth.guard';
import { MeController } from './me.controller';
import { PlatformAuthGuard } from './platform-auth.guard';
import {
  PlatformAdminsController,
  PlatformSessionController,
} from './platform-admins.controller';

@Module({
  controllers: [
    MeController,
    PlatformSessionController,
    PlatformAdminsController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: FirebaseAuthGuard },
    { provide: APP_GUARD, useClass: PlatformAuthGuard },
  ],
})
export class IdentityModule {}
