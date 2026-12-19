'use client';

import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  type Auth,
} from 'firebase/auth';
import { portalConfig } from './config';

let authInstance: Auth | null = null;
let emulatorConnected = false;

export function getPortalFirebaseApp(): FirebaseApp {
  if (getApps().length > 0) {
    return getApp();
  }
  return initializeApp(portalConfig.firebase);
}

export function getPortalAuth(): Auth {
  if (authInstance) {
    return authInstance;
  }
  const app = getPortalFirebaseApp();
  const auth = getAuth(app);
  if (portalConfig.isLocalEmulator && !emulatorConnected) {
    const rawHost = portalConfig.firebaseAuthEmulatorHost;
    const url = rawHost.startsWith('http') ? rawHost : `http://${rawHost}`;
    connectAuthEmulator(auth, url, { disableWarnings: true });
    emulatorConnected = true;
  }
  authInstance = auth;
  return auth;
}
