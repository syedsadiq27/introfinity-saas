import assert from 'node:assert/strict';
import test from 'node:test';
import { redactForLog } from '../src/common/logger';
import { parseEnv } from '../src/config/env';

const VALID_LOCAL_ENV = {
  APP_ENV: 'local',
  PORT: '3001',
  CORS_ORIGINS: 'http://localhost:3000,http://localhost:3002',
  FIREBASE_PROJECT_ID: 'demo-fast-and-fit',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199',
};

test('parseEnv accepts valid isolated local and staging configs', () => {
  const local = parseEnv(VALID_LOCAL_ENV);
  assert.equal(local.appEnv, 'local');
  assert.equal(local.firebaseProjectId, 'demo-fast-and-fit');
  assert.deepEqual(local.corsOrigins, [
    'http://localhost:3000',
    'http://localhost:3002',
  ]);

  const staging = parseEnv({
    APP_ENV: 'staging',
    PORT: '8080',
    CORS_ORIGINS: 'https://staging.example.com',
    FIREBASE_PROJECT_ID: 'fast-and-fit-staging',
  });
  assert.equal(staging.appEnv, 'staging');
  assert.equal(staging.firebaseProjectId, 'fast-and-fit-staging');
});

test('parseEnv prevents accidental production targeting and misconfiguration', async (t) => {
  const invalidCases: Array<{
    name: string;
    env: Record<string, string | undefined>;
    expected: RegExp;
  }> = [
    {
      name: 'local rejects real Firebase project ID',
      env: { ...VALID_LOCAL_ENV, FIREBASE_PROJECT_ID: 'fast-and-fit-prod' },
      expected: /demo-/,
    },
    {
      name: 'test rejects missing Firestore emulator host',
      env: {
        ...VALID_LOCAL_ENV,
        APP_ENV: 'test',
        FIRESTORE_EMULATOR_HOST: undefined,
      },
      expected: /FIRESTORE_EMULATOR_HOST/,
    },
    {
      name: 'local rejects non-loopback emulator host',
      env: {
        ...VALID_LOCAL_ENV,
        FIRESTORE_EMULATOR_HOST: '10.0.0.5:8080',
      },
      expected: /loopback/,
    },
    {
      name: 'local rejects protocol prefix in emulator host',
      env: {
        ...VALID_LOCAL_ENV,
        FIREBASE_AUTH_EMULATOR_HOST: 'http://127.0.0.1:9099',
      },
      expected: /loopback/,
    },
    {
      name: 'local rejects GOOGLE_APPLICATION_CREDENTIALS',
      env: {
        ...VALID_LOCAL_ENV,
        GOOGLE_APPLICATION_CREDENTIALS: '/tmp/prod-key.json',
      },
      expected: /GOOGLE_APPLICATION_CREDENTIALS/,
    },
    {
      name: 'production rejects demo project ID',
      env: {
        APP_ENV: 'production',
        FIREBASE_PROJECT_ID: 'demo-fast-and-fit',
      },
      expected: /must not use a demo-/,
    },
    {
      name: 'staging rejects emulator host variables',
      env: {
        APP_ENV: 'staging',
        FIREBASE_PROJECT_ID: 'fast-and-fit-staging',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      },
      expected: /must not set Firebase or Storage emulator/,
    },
    {
      name: 'staging rejects STORAGE_EMULATOR_HOST',
      env: {
        APP_ENV: 'staging',
        FIREBASE_PROJECT_ID: 'fast-and-fit-staging',
        STORAGE_MEDIA_BUCKET: 'introfinity-staging-media',
        STORAGE_BACKUP_BUCKET: 'introfinity-staging-backups',
        STORAGE_EMULATOR_HOST: '127.0.0.1:9199',
      },
      expected: /must not set Firebase or Storage emulator/,
    },
    {
      name: 'rejects identical STORAGE_MEDIA_BUCKET and STORAGE_BACKUP_BUCKET',
      env: {
        APP_ENV: 'local',
        FIREBASE_PROJECT_ID: 'demo-fast-and-fit',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        STORAGE_EMULATOR_HOST: '127.0.0.1:9199',
        STORAGE_MEDIA_BUCKET: 'shared-bucket-name',
        STORAGE_BACKUP_BUCKET: 'shared-bucket-name',
      },
      expected: /must be distinct buckets/,
    },
  ];

  for (const testCase of invalidCases) {
    await t.test(testCase.name, () => {
      assert.throws(() => parseEnv(testCase.env), testCase.expected);
    });
  }
});

test('redactForLog removes secrets, bearer headers, and JWTs', () => {
  const sampleJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiJ1c2VyMSJ9.signaturepart';
  const redacted = redactForLog({
    requestId: 'req-123',
    authorization: `Bearer ${sampleJwt}`,
    nested: {
      password: 'plain-password',
      apiKey: 'secret-key',
      note: `Header Bearer abc.def and token ${sampleJwt}`,
    },
  }) as Record<string, unknown>;

  assert.equal(redacted.requestId, 'req-123');
  assert.equal(redacted.authorization, '[REDACTED]');
  const nested = redacted.nested as Record<string, unknown>;
  assert.equal(nested.password, '[REDACTED]');
  assert.equal(nested.apiKey, '[REDACTED]');
  assert.equal(
    nested.note,
    'Header Bearer [REDACTED] and token [REDACTED_JWT]'
  );
});
