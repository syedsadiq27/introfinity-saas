import { resolve } from 'node:path';

export type CloneConfig = {
  sourceProjectId: string;
  sourceDatabaseId: string;
  snapshotDir: string;
  sanitizeSecret: string;
  emulatorPassword: string;
  targetProjectId: string;
  financialFields: string[];
};

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

export function loadSourceConfig(): Pick<
  CloneConfig,
  'sourceProjectId' | 'sourceDatabaseId' | 'snapshotDir' | 'sanitizeSecret'
> {
  return {
    sourceProjectId: required('SOURCE_FIREBASE_PROJECT_ID'),
    sourceDatabaseId: process.env.SOURCE_FIRESTORE_DATABASE_ID?.trim() || '(default)',
    snapshotDir: resolve(process.env.CLONE_SNAPSHOT_DIR?.trim() || '.local/clone'),
    sanitizeSecret: required('LOCAL_SANITIZE_SECRET'),
  };
}

export function loadTargetConfig(): Pick<
  CloneConfig,
  'snapshotDir' | 'emulatorPassword' | 'targetProjectId' | 'financialFields'
> {
  return {
    snapshotDir: resolve(process.env.CLONE_SNAPSHOT_DIR?.trim() || '.local/clone'),
    emulatorPassword: required('LOCAL_EMULATOR_PASSWORD'),
    targetProjectId: process.env.FIREBASE_PROJECT_ID?.trim() || 'demo-fast-and-fit',
    financialFields: (process.env.CLONE_FINANCIAL_FIELDS || 'amount,total,paid,balance')
      .split(',')
      .map((field) => field.trim())
      .filter(Boolean),
  };
}
