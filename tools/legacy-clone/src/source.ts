import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { CloneConfig } from './config.js';

export function getSourceServices(
  config: Pick<CloneConfig, 'sourceProjectId' | 'sourceDatabaseId'>
) {
  const app =
    getApps().find((candidate) => candidate.name === 'source') ??
    initializeApp(
      {
        credential: applicationDefault(),
        projectId: config.sourceProjectId,
      },
      'source'
    );

  return {
    db: getFirestore(app, config.sourceDatabaseId),
    auth: getAuth(app),
  };
}
