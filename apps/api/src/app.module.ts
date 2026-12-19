import { type DynamicModule, Module } from '@nestjs/common';
import { BusinessModule } from './business/business.module';
import type { AppEnv } from './config/env';
import { AccessControlModule } from './foundation/access-control/access-control.module';
import {
  freezePermissionCatalog,
  isPermissionCatalogFrozen,
} from './foundation/access-control/access-policy';
import { IdentityModule } from './foundation/identity/identity.module';
import { TenantsModule } from './foundation/tenants/tenants.module';
import { HealthModule } from './health/health.module';
import { FirebaseModule } from './infrastructure/firebase/firebase.module';
import { GymModule } from './products/gym/gym.module';

@Module({})
export class AppModule {
  static forRoot(env: AppEnv): DynamicModule {
    if (!isPermissionCatalogFrozen()) {
      BusinessModule.registerPermissions();
      GymModule.registerPermissions();
      freezePermissionCatalog();
    }

    return {
      module: AppModule,
      imports: [
        FirebaseModule.forRoot(env),
        HealthModule,
        IdentityModule,
        TenantsModule,
        AccessControlModule,
        BusinessModule,
        GymModule,
      ],
    };
  }
}
