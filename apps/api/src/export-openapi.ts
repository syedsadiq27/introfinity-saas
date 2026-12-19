import 'reflect-metadata';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseEnv } from './config/env';
import { createApp } from './create-app';
import { buildOpenApiDocument } from './openapi';

async function exportOpenApi(): Promise<void> {
  const env = parseEnv({
    APP_ENV: 'test',
    PORT: '3001',
    CORS_ORIGINS: 'http://localhost:3000',
    FIREBASE_PROJECT_ID: 'demo-fast-and-fit',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199',
  });
  const app = await createApp(env);
  try {
    await app.init();
    const document = buildOpenApiDocument(app);
    if (
      !document.paths['/v1/health'] ||
      !document.paths['/v1/ready'] ||
      !document.paths['/v1/me'] ||
      !document.paths['/v1/platform/admins'] ||
      !document.paths['/v1/platform/tenants'] ||
      !document.paths['/v1/invitations/accept'] ||
      !document.paths['/v1/tenants/{tenantId}'] ||
      !document.paths['/v1/tenants/{tenantId}/permissions'] ||
      !document.paths['/v1/tenants/{tenantId}/roles'] ||
      !document.paths['/v1/tenants/{tenantId}/memberships'] ||
      !document.paths['/v1/tenants/{tenantId}/ownership/transfer'] ||
      !document.paths['/v1/tenants/{tenantId}/invitations']
    ) {
      throw new Error(
        'OpenAPI validation failed: missing expected foundation paths.'
      );
    }
    const outputPath = resolve(__dirname, '../dist/openapi.json');
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(
      outputPath,
      `${JSON.stringify(document, null, 2)}\n`,
      'utf8'
    );
  } finally {
    await app.close();
  }
}

exportOpenApi().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`
  );
  process.exitCode = 1;
});
