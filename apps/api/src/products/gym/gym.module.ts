import { Module } from '@nestjs/common';
import { registerGymPermissions } from './gym.permissions';
import { GymCustomerSelfMembershipsController } from './gym-customer-self-memberships.controller';
import { GymCustomersController } from './gym-customers.controller';
import { GymMembershipsController } from './gym-memberships.controller';
import { GymPlansController } from './gym-plans.controller';
import { GymSettingsController } from './gym-settings.controller';

@Module({
  controllers: [
    GymSettingsController,
    GymCustomerSelfMembershipsController,
    GymCustomersController,
    GymPlansController,
    GymMembershipsController,
  ],
})
export class GymModule {
  static registerPermissions(): void {
    registerGymPermissions();
  }
}
