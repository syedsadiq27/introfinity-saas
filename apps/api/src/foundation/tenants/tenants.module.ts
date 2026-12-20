import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { PlatformInquiriesController } from '../inquiries/platform-inquiries.controller';
import { PublicPlatformInquiriesController } from '../inquiries/public-platform-inquiries.controller';
import { InvitationsController } from './invitations.controller';
import {
  PlatformAuditController,
  PlatformOverviewController,
  PlatformTenantsController,
} from './platform-tenants.controller';
import { TenantController } from './tenant.controller';
import { TenantContextGuard } from './tenant-context.guard';

@Module({
  controllers: [
    PlatformOverviewController,
    PlatformTenantsController,
    PlatformAuditController,
    PlatformInquiriesController,
    PublicPlatformInquiriesController,
    InvitationsController,
    TenantController,
  ],
  providers: [{ provide: APP_GUARD, useClass: TenantContextGuard }],
})
export class TenantsModule {}
