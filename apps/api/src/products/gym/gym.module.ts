import { Module } from '@nestjs/common';
import { registerGymPermissions } from './gym.permissions';
import { GymAnalyticsController } from './gym-analytics.controller';
import { GymBillingController } from './gym-billing.controller';
import { GymCustomerSelfMembershipsController } from './gym-customer-self-memberships.controller';
import { GymCustomersController } from './gym-customers.controller';
import { GymExportDatasetsService } from './gym-export-datasets.service';
import { GymMembershipsController } from './gym-memberships.controller';
import { GymPlansController } from './gym-plans.controller';
import { GymRemindersController } from './gym-reminders.controller';
import { GymSettingsController } from './gym-settings.controller';
import { GymWebsiteContentService } from './gym-website-content.service';
import { PlatformGymImportsController } from './platform-gym-imports.controller';

@Module({
  providers: [GymExportDatasetsService, GymWebsiteContentService],
  controllers: [
    GymSettingsController,
    GymCustomerSelfMembershipsController,
    GymCustomersController,
    GymPlansController,
    GymMembershipsController,
    GymBillingController,
    GymAnalyticsController,
    GymRemindersController,
    PlatformGymImportsController,
  ],
})
export class GymModule {
  static registerPermissions(): void {
    registerGymPermissions();
  }
}
