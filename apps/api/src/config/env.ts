import { z } from 'zod';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

function extractHostname(hostPort: string): string {
  const trimmed = hostPort.trim();
  if (trimmed.startsWith('[')) {
    const endBracket = trimmed.indexOf(']');
    return endBracket > 1 ? trimmed.slice(1, endBracket) : '';
  }
  return trimmed.split(':')[0] ?? '';
}

function isLoopbackHostPort(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.includes('://')) {
    return false;
  }
  const hostname = extractHostname(trimmed);
  const parts = trimmed.startsWith('[')
    ? trimmed.slice(trimmed.indexOf(']') + 1).split(':')
    : trimmed.split(':');
  const port = Number(parts[parts.length - 1]);
  return (
    LOOPBACK_HOSTS.has(hostname) &&
    Number.isInteger(port) &&
    port > 0 &&
    port <= 65535
  );
}

const rawEnvSchema = z.object({
  APP_ENV: z.enum(['local', 'test', 'staging', 'production']).default('local'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  FIREBASE_PROJECT_ID: z.string().trim().min(1),
  FIRESTORE_EMULATOR_HOST: z.string().trim().optional(),
  FIREBASE_AUTH_EMULATOR_HOST: z.string().trim().optional(),
  FIREBASE_STORAGE_EMULATOR_HOST: z.string().trim().optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().trim().optional(),
});

export type AppEnv = {
  appEnv: 'local' | 'test' | 'staging' | 'production';
  port: number;
  corsOrigins: string[];
  firebaseProjectId: string;
  firestoreEmulatorHost?: string;
  firebaseAuthEmulatorHost?: string;
  firebaseStorageEmulatorHost?: string;
};

export function parseEnv(
  source: Record<string, string | undefined> = process.env
): AppEnv {
  const parsed = rawEnvSchema.parse({
    APP_ENV: source.APP_ENV || undefined,
    PORT: source.PORT || undefined,
    CORS_ORIGINS: source.CORS_ORIGINS || undefined,
    FIREBASE_PROJECT_ID: source.FIREBASE_PROJECT_ID,
    FIRESTORE_EMULATOR_HOST: source.FIRESTORE_EMULATOR_HOST || undefined,
    FIREBASE_AUTH_EMULATOR_HOST:
      source.FIREBASE_AUTH_EMULATOR_HOST || undefined,
    FIREBASE_STORAGE_EMULATOR_HOST:
      source.FIREBASE_STORAGE_EMULATOR_HOST || undefined,
    GOOGLE_APPLICATION_CREDENTIALS:
      source.GOOGLE_APPLICATION_CREDENTIALS || undefined,
  });

  const isLocalOrTest = parsed.APP_ENV === 'local' || parsed.APP_ENV === 'test';

  if (isLocalOrTest) {
    if (!parsed.FIREBASE_PROJECT_ID.startsWith('demo-')) {
      throw new Error(
        'Local and test environments must use a demo- FIREBASE_PROJECT_ID.'
      );
    }
    if (
      !parsed.FIRESTORE_EMULATOR_HOST ||
      !parsed.FIREBASE_AUTH_EMULATOR_HOST ||
      !parsed.FIREBASE_STORAGE_EMULATOR_HOST
    ) {
      throw new Error(
        'Local and test environments require FIRESTORE_EMULATOR_HOST, FIREBASE_AUTH_EMULATOR_HOST, and FIREBASE_STORAGE_EMULATOR_HOST.'
      );
    }
    if (
      !isLoopbackHostPort(parsed.FIRESTORE_EMULATOR_HOST) ||
      !isLoopbackHostPort(parsed.FIREBASE_AUTH_EMULATOR_HOST) ||
      !isLoopbackHostPort(parsed.FIREBASE_STORAGE_EMULATOR_HOST)
    ) {
      throw new Error(
        'Local and test emulator hosts must point to loopback host:port addresses.'
      );
    }
    if (parsed.GOOGLE_APPLICATION_CREDENTIALS) {
      throw new Error(
        'GOOGLE_APPLICATION_CREDENTIALS must not be set in local or test environments.'
      );
    }
  } else {
    if (parsed.FIREBASE_PROJECT_ID.startsWith('demo-')) {
      throw new Error(
        'Staging and production environments must not use a demo- FIREBASE_PROJECT_ID.'
      );
    }
    if (
      parsed.FIRESTORE_EMULATOR_HOST ||
      parsed.FIREBASE_AUTH_EMULATOR_HOST ||
      parsed.FIREBASE_STORAGE_EMULATOR_HOST
    ) {
      throw new Error(
        'Staging and production environments must not set Firebase emulator host variables.'
      );
    }
  }

  const corsOrigins = parsed.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (corsOrigins.length === 0) {
    throw new Error('CORS_ORIGINS must include at least one allowed origin.');
  }

  return {
    appEnv: parsed.APP_ENV,
    port: parsed.PORT,
    corsOrigins,
    firebaseProjectId: parsed.FIREBASE_PROJECT_ID,
    firestoreEmulatorHost: parsed.FIRESTORE_EMULATOR_HOST,
    firebaseAuthEmulatorHost: parsed.FIREBASE_AUTH_EMULATOR_HOST,
    firebaseStorageEmulatorHost: parsed.FIREBASE_STORAGE_EMULATOR_HOST,
  };
}
