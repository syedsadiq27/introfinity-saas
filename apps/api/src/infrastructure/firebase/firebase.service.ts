import { randomUUID } from 'node:crypto';
import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import {
  type App,
  applicationDefault,
  deleteApp,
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
    const appName = `api-${env.appEnv}-${env.firebaseProjectId}-${randomUUID()}`;
    if (env.appEnv === 'local' || env.appEnv === 'test') {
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
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const emulatorHost =
        this.env.firestoreEmulatorHost || process.env.FIRESTORE_EMULATOR_HOST;
      const projectId = encodeURIComponent(this.env.firebaseProjectId);
      let url: string;
      let authorizationHeader: string;

      if (emulatorHost) {
        const baseUrl = /^https?:\/\//i.test(emulatorHost)
          ? emulatorHost.replace(/\/+$/, '')
          : `http://${emulatorHost}`;
        url = `${baseUrl}/v1/projects/${projectId}/databases/(default)/documents/_health/ping`;
        authorizationHeader = 'Bearer owner';
      } else {
        const credential = this.app.options.credential;
        if (!credential) {
          return false;
        }
        const token = await new Promise<{ access_token: string } | null>(
          (resolve) => {
            const onAbort = () => resolve(null);
            controller.signal.addEventListener('abort', onAbort, {
              once: true,
            });
            credential
              .getAccessToken()
              .then((result) => {
                controller.signal.removeEventListener('abort', onAbort);
                resolve(result);
              })
              .catch(() => {
                controller.signal.removeEventListener('abort', onAbort);
                resolve(null);
              });
          }
        );
        if (!token?.access_token || controller.signal.aborted) {
          return false;
        }
        url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/_health/ping`;
        authorizationHeader = `Bearer ${token.access_token}`;
      }

      const response = await fetch(url, {
        method: 'GET',
        headers: { Authorization: authorizationHeader },
        signal: controller.signal,
      });
      return response.status === 200 || response.status === 404;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.firestore.terminate().catch(() => undefined);
    await deleteApp(this.app).catch(() => undefined);
  }
}
