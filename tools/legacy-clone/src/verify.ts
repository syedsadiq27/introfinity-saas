import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { loadTargetConfig } from './config.js';
import { listAllUsers } from './auth-clone.js';
import { encodeValue, type EncodedValue } from './codec.js';
import { readSnapshot } from './snapshot-io.js';
import { walkFirestore } from './walk.js';

function collectFinancialSums(
  value: EncodedValue,
  fields: Set<string>,
  sums: Record<string, number>
): void {
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectFinancialSums(entry, fields, sums);
    }
    return;
  }
  if (!value || typeof value !== 'object' || '__type' in value) {
    return;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (fields.has(key) && typeof entry === 'number') {
      sums[key] = (sums[key] ?? 0) + entry;
    } else {
      collectFinancialSums(entry, fields, sums);
    }
  }
}

export async function verifyClone(
  config: ReturnType<typeof loadTargetConfig>
): Promise<void> {
  const snapshot = await readSnapshot(config.snapshotDir);
  const app =
    getApps().find((candidate) => candidate.name === 'target') ??
    initializeApp({ projectId: config.targetProjectId }, 'target');
  const db = getFirestore(app);
  const auth = getAuth(app);
  const walked = await walkFirestore(db, null);
  const users = await listAllUsers(auth);

  const snapshotIds = snapshot.documents.map((document) => document.path).sort();
  const emulatorIds = walked.documents.map((document) => document.path).sort();
  const snapshotUsers = snapshot.users.map((user) => user.uid).sort();
  const emulatorUsers = users.map((user) => user.uid).sort();

  const fields = new Set(config.financialFields);
  const snapshotSums: Record<string, number> = {};
  const emulatorSums: Record<string, number> = {};
  for (const document of snapshot.documents) {
    if (document.data) {
      collectFinancialSums(document.data, fields, snapshotSums);
    }
  }
  for (const document of walked.documents) {
    if (document.data) {
      collectFinancialSums(document.data, fields, emulatorSums);
    }
  }

  const result = {
    documentPathsMatch: JSON.stringify(snapshotIds) === JSON.stringify(emulatorIds),
    authUidsMatch: JSON.stringify(snapshotUsers) === JSON.stringify(emulatorUsers),
    snapshotDocumentCount: snapshotIds.length,
    emulatorDocumentCount: emulatorIds.length,
    snapshotUserCount: snapshotUsers.length,
    emulatorUserCount: emulatorUsers.length,
    snapshotSums,
    emulatorSums,
    financialSumsMatch:
      JSON.stringify(snapshotSums) === JSON.stringify(emulatorSums),
  };

  console.log(JSON.stringify(result, null, 2));
  if (
    !result.documentPathsMatch ||
    !result.authUidsMatch ||
    !result.financialSumsMatch
  ) {
    throw new Error('Clone verification failed.');
  }
}
