import 'reflect-metadata';
import { writeStructuredLog } from './common/logger';
import { parseEnv } from './config/env';
import { createApp } from './create-app';

async function bootstrap(): Promise<void> {
  const env = parseEnv();
  const app = await createApp(env);
  await app.listen(env.port);
  writeStructuredLog('info', 'api_started', {
    environment: env.appEnv,
    port: env.port,
    projectId: env.firebaseProjectId,
  });
}

bootstrap().catch((error: unknown) => {
  writeStructuredLog('error', 'api_bootstrap_failed', {
    errorMessage: error instanceof Error ? error.message : String(error),
  });
  process.exitCode = 1;
});
