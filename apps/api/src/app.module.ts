import { type DynamicModule, Module } from '@nestjs/common';
import type { AppEnv } from './config/env';
import { AccessControlModule } from './foundation/access-control/access-control.module';
import { IdentityModule } from './foundation/identity/identity.module';
import { TenantsModule } from './foundation/tenants/tenants.module';
import { HealthModule } from './health/health.module';
import { FirebaseModule } from './infrastructure/firebase/firebase.module';

@Module({})
export class AppModule {
  static forRoot(env: AppEnv): DynamicModule {
    return {
      module: AppModule,
      imports: [
        FirebaseModule.forRoot(env),
        HealthModule,
        IdentityModule,
        TenantsModule,
        AccessControlModule,
      ],
    };
  }
}
