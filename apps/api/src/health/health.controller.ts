import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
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
  @ApiOkResponse({ description: 'API process is alive' })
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
  @ApiOkResponse({ description: 'API and Firestore dependency are ready' })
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
