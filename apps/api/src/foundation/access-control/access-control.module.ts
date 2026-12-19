import { Module } from '@nestjs/common';
import { TenantContextGuard } from '../tenants/tenant-context.guard';
import { MembershipsController } from './memberships.controller';
import { RolesController } from './roles.controller';

@Module({
  controllers: [RolesController, MembershipsController],
  providers: [TenantContextGuard],
})
export class AccessControlModule {}
