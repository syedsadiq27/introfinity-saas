import { Module } from '@nestjs/common';
import { registerGymPermissions } from './gym.permissions';
import { GymSettingsController } from './gym-settings.controller';

@Module({
  controllers: [GymSettingsController],
})
export class GymModule {
  static registerPermissions(): void {
    registerGymPermissions();
  }
}
