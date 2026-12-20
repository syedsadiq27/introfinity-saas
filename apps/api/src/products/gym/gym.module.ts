import { Module } from '@nestjs/common';
import { registerGymPermissions } from './gym.permissions';
import { GymAnalyticsController } from './gym-analytics.controller';
import { GymBillingController } from './gym-billing.controller';
import { GymCustomerSelfMembershipsController } from './gym-customer-self-memberships.controller';
import { GymCustomersController } from './gym-customers.controller';
import { GymImportsController } from './gym-imports.controller';
import { GymMembershipsController } from './gym-memberships.controller';
import { GymPlansController } from './gym-plans.controller';
import { GymRemindersController } from './gym-reminders.controller';
import { GymSettingsController } from './gym-settings.controller';

@Module({
  controllers: [
    GymSettingsController,
    GymCustomerSelfMembershipsController,
    GymCustomersController,
    GymPlansController,
    GymMembershipsController,
    GymBillingController,
    GymAnalyticsController,
    GymRemindersController,
    GymImportsController,
  ],
})
export class GymModule {
  static registerPermissions(): void {
    registerGymPermissions();
  }
}
