import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiStandardErrors, ApiZodResponse } from '../common/openapi-schemas';
import type { AppEnv } from '../config/env';
import { Public } from '../foundation/identity/auth.decorators';
import {
  APP_ENV_TOKEN,
  FirebaseService,
} from '../infrastructure/firebase/firebase.service';

type LivenessResponse = {
  status: 'ok';
  environment: AppEnv['appEnv'];
  apiVersion: 'v1';
  timestamp: string;
};

type ReadinessResponse = {
  status: 'ready';
  environment: AppEnv['appEnv'];
  apiVersion: 'v1';
  timestamp: string;
  dependencies: {
    firestore: 'ok';
  };
};

@ApiTags('health')
@Public()
@Controller()
export class HealthController {
  constructor(
    @Inject(APP_ENV_TOKEN) private readonly env: AppEnv,
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  @Get('health')
  @ApiOperation({
    summary: 'Process liveness check without external dependencies',
  })
  @ApiZodResponse(200, 'LivenessResponse', 'API process is alive')
  @ApiStandardErrors([500])
  getHealth(): LivenessResponse {
    return {
      status: 'ok',
      environment: this.env.appEnv,
      apiVersion: 'v1',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Dependency readiness check with bounded timeout' })
  @ApiZodResponse(
    200,
    'ReadinessResponse',
    'API and Firestore dependency are ready'
  )
  @ApiStandardErrors([503])
  async getReady(): Promise<ReadinessResponse> {
    const firestoreOk = await this.firebase.isFirestoreReachable();
    if (!firestoreOk) {
      throw new ServiceUnavailableException({
        code: 'DEPENDENCY_UNAVAILABLE',
        message: 'Firestore dependency is unavailable',
      });
    }

    return {
      status: 'ready',
      environment: this.env.appEnv,
      apiVersion: 'v1',
      timestamp: new Date().toISOString(),
      dependencies: {
        firestore: 'ok',
      },
    };
  }
}
