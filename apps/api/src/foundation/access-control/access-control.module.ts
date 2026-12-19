import { Module } from '@nestjs/common';
import { MembershipsController } from './memberships.controller';
import { RolesController } from './roles.controller';

@Module({
  controllers: [RolesController, MembershipsController],
})
export class AccessControlModule {}
