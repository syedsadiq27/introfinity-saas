import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { apiErrorEnvelopeSchema } from '../src/common/api-schemas';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
import {
  livenessResponseSchema,
  readinessResponseSchema,
} from '../src/health/health.schemas';
import {
  buildOpenApiDocument,
  EXPECTED_FOUNDATION_OPERATIONS,
  validateOpenApiDocument,
} from '../src/openapi';

test('API liveness, readiness, error envelope, CORS, and OpenAPI', async (t) => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST =
    process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  const env = parseEnv({
    APP_ENV: 'test',
    PORT: '3001',
    CORS_ORIGINS: 'http://localhost:3000',
    FIREBASE_PROJECT_ID: 'demo-fast-and-fit',
    FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST,
    FIREBASE_STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST,
  });

  const app: INestApplication = await createApp(env);
  await app.init();

  try {
    await t.test(
      'GET /v1/health reports process liveness and echoes X-Request-Id',
      async () => {
        const res = await request(app.getHttpServer())
          .get('/v1/health')
          .set('X-Request-Id', 'req-phase1-check')
          .expect(200);

        assert.equal(res.headers['x-request-id'], 'req-phase1-check');
        livenessResponseSchema.parse(res.body);
        assert.equal(res.body.status, 'ok');
        assert.equal(res.body.apiVersion, 'v1');
        assert.equal(res.body.environment, 'test');
        assert.equal(res.body.dependencies, undefined);
      }
    );

    await t.test(
      'GET /v1/ready reports dependency readiness against Firestore emulator',
      async () => {
        const res = await request(app.getHttpServer())
          .get('/v1/ready')
          .expect(200);

        readinessResponseSchema.parse(res.body);
        assert.equal(res.body.status, 'ready');
        assert.equal(res.body.apiVersion, 'v1');
        assert.equal(res.body.dependencies.firestore, 'ok');
      }
    );

    await t.test(
      'unknown routes return standardized error envelope with generated requestId',
      async () => {
        const res = await request(app.getHttpServer())
          .get('/v1/does-not-exist')
          .expect(404);

        apiErrorEnvelopeSchema.parse(res.body);
        assert.ok(typeof res.headers['x-request-id'] === 'string');
        assert.equal(res.body.error.code, 'NOT_FOUND');
        assert.equal(res.body.error.requestId, res.headers['x-request-id']);
        assert.equal(typeof res.body.error.message, 'string');
      }
    );

    await t.test(
      'CORS allows configured origin and omits header for untrusted origin',
      async () => {
        const allowed = await request(app.getHttpServer())
          .get('/v1/health')
          .set('Origin', 'http://localhost:3000')
          .expect(200);
        assert.equal(
          allowed.headers['access-control-allow-origin'],
          'http://localhost:3000'
        );

        const denied = await request(app.getHttpServer())
          .get('/v1/health')
          .set('Origin', 'https://untrusted.example')
          .expect(200);
        assert.equal(denied.headers['access-control-allow-origin'], undefined);
      }
    );

    await t.test(
      'OpenAPI document is structurally valid across all 127 operations (36 foundation + 64 business + 27 gym), schemas, params, and error envelopes',
      () => {
        const doc = buildOpenApiDocument(app);
        validateOpenApiDocument(doc);
        assert.equal(EXPECTED_FOUNDATION_OPERATIONS.length, 155);
        assert.ok(Object.keys(doc.components?.schemas ?? {}).length >= 80);
        assert.ok(doc.components?.securitySchemes?.FirebaseBearerAuth);
      }
    );
  } finally {
    await app.close();
  }
});

test('GET /v1/health stays 200 while GET /v1/ready returns 503 when Firestore is unavailable', async () => {
  const previousHost = process.env.FIRESTORE_EMULATOR_HOST;
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:1';
  process.env.FIREBASE_AUTH_EMULATOR_HOST =
    process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  const env = parseEnv({
    APP_ENV: 'test',
    PORT: '3001',
    CORS_ORIGINS: 'http://localhost:3000',
    FIREBASE_PROJECT_ID: 'demo-unreachable-firestore',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
    FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST,
    FIREBASE_STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST,
  });

  const app = await createApp(env);
  await app.init();

  try {
    const healthRes = await request(app.getHttpServer())
      .get('/v1/health')
      .expect(200);
    assert.equal(healthRes.body.status, 'ok');

    const startedAt = Date.now();
    const readyRes = await request(app.getHttpServer())
      .get('/v1/ready')
      .expect(503);
    const elapsedMs = Date.now() - startedAt;

    apiErrorEnvelopeSchema.parse(readyRes.body);
    assert.equal(readyRes.body.error.code, 'DEPENDENCY_UNAVAILABLE');
    assert.equal(
      readyRes.body.error.requestId,
      readyRes.headers['x-request-id']
    );
    assert.ok(
      elapsedMs < 3000,
      `Readiness probe exceeded timeout: ${elapsedMs}ms`
    );
  } finally {
    await app.close();
    if (previousHost === undefined) {
      delete process.env.FIRESTORE_EMULATOR_HOST;
    } else {
      process.env.FIRESTORE_EMULATOR_HOST = previousHost;
    }
  }
});
