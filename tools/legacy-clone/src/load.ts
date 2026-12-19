import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { loadTargetConfig } from './config.js';
import { writeEmulatorUsers } from './auth-clone.js';
import { decodeValue } from './codec.js';
import { readSnapshot } from './snapshot-io.js';

async function clearEmulator(projectId: string): Promise<void> {
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const firestoreResponse = await fetch(
    `http://${firestoreHost}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  if (!firestoreResponse.ok) {
    throw new Error('Failed to clear the Firestore emulator.');
  }
  const authResponse = await fetch(
    `http://${authHost}/emulator/v1/projects/${projectId}/accounts`,
    { method: 'DELETE' }
  );
  if (!authResponse.ok) {
    throw new Error('Failed to clear the Auth emulator.');
  }
}

export async function loadSnapshot(
  config: ReturnType<typeof loadTargetConfig>
): Promise<void> {
  const snapshot = await readSnapshot(config.snapshotDir);
  await clearEmulator(config.targetProjectId);
  const app =
    getApps().find((candidate) => candidate.name === 'target') ??
    initializeApp({ projectId: config.targetProjectId }, 'target');
  const db = getFirestore(app);
  const auth = getAuth(app);

  for (const document of snapshot.documents) {
    if (!document.exists || document.data === null) {
      continue;
    }
    const decoded = decodeValue(document.data, (path) => db.doc(path));
    await db.doc(document.path).set(decoded as Record<string, unknown>);
  }

  await writeEmulatorUsers(auth, snapshot.users, config.emulatorPassword);
  console.log(
    JSON.stringify(
      {
        loadedDocuments: snapshot.documents.filter((document) => document.exists)
          .length,
        loadedUsers: snapshot.users.length,
      },
      null,
      2
    )
  );
}
