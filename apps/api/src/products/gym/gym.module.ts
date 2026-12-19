import { Module } from '@nestjs/common';
import { registerGymPermissions } from './gym.permissions';
import { GymCustomersController } from './gym-customers.controller';
import { GymSettingsController } from './gym-settings.controller';

@Module({
  controllers: [GymSettingsController, GymCustomersController],
})
export class GymModule {
  static registerPermissions(): void {
    registerGymPermissions();
  }
}
