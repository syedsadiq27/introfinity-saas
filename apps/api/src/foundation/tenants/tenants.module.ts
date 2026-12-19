import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { InvitationsController } from './invitations.controller';
import {
  PlatformAuditController,
  PlatformTenantsController,
} from './platform-tenants.controller';
import { TenantController } from './tenant.controller';
import { TenantContextGuard } from './tenant-context.guard';

@Module({
  controllers: [
    PlatformTenantsController,
    PlatformAuditController,
    InvitationsController,
    TenantController,
  ],
  providers: [{ provide: APP_GUARD, useClass: TenantContextGuard }],
})
export class TenantsModule {}
