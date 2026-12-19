import { Module } from '@nestjs/common';
import { BranchesController } from './branches/branches.controller';
import { registerBusinessPermissions } from './business.permissions';
import { BusinessSettingsController } from './settings/business-settings.controller';

@Module({
  controllers: [BranchesController, BusinessSettingsController],
})
export class BusinessModule {
  static registerPermissions(): void {
    registerBusinessPermissions();
  }
}
