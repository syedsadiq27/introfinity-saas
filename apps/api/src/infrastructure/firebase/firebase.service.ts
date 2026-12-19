import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import {
  type App,
  applicationDefault,
  deleteApp,
  getApps,
  initializeApp,
} from 'firebase-admin/app';
import { type Auth, getAuth } from 'firebase-admin/auth';
import { type Firestore, getFirestore } from 'firebase-admin/firestore';
import { type Storage, getStorage } from 'firebase-admin/storage';
import type { AppEnv } from '../../config/env';

export const APP_ENV_TOKEN = Symbol('APP_ENV_TOKEN');

const DEFAULT_READINESS_TIMEOUT_MS = 1500;

@Injectable()
export class FirebaseService implements OnApplicationShutdown {
  private readonly app: App;
  readonly firestore: Firestore;
  readonly auth: Auth;
  readonly storage: Storage;

  constructor(@Inject(APP_ENV_TOKEN) private readonly env: AppEnv) {
    const appName = `api-${env.appEnv}-${env.firebaseProjectId}`;
    const existing = getApps().find((candidate) => candidate.name === appName);
    if (existing) {
      this.app = existing;
    } else if (env.appEnv === 'local' || env.appEnv === 'test') {
      this.app = initializeApp(
        {
          projectId: env.firebaseProjectId,
          storageBucket: `${env.firebaseProjectId}.appspot.com`,
        },
        appName
      );
    } else {
      this.app = initializeApp(
        {
          credential: applicationDefault(),
          projectId: env.firebaseProjectId,
          storageBucket: `${env.firebaseProjectId}.appspot.com`,
        },
        appName
      );
    }

    this.firestore = getFirestore(this.app);
    this.auth = getAuth(this.app);
    this.storage = getStorage(this.app);
  }

  async isFirestoreReachable(
    timeoutMs: number = DEFAULT_READINESS_TIMEOUT_MS
  ): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      // Bound readiness probe time so unresponsive dependencies fail fast with 503.
      const timeout = new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      });
      const probe = this.firestore
        .doc('_health/ping')
        .get()
        .then(() => true)
        .catch(() => false);
      return await Promise.race([probe, timeout]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await deleteApp(this.app).catch(() => undefined);
  }
}
