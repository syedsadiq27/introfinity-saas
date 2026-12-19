import { Module } from '@nestjs/common';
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
  providers: [TenantContextGuard],
})
export class TenantsModule {}
