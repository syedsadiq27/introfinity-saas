'use client';

import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import { adminConfig } from './config';

let authInstance: Auth | null = null;
let emulatorConnected = false;

export function getAdminFirebaseApp(): FirebaseApp {
  if (getApps().length > 0) {
    return getApp();
  }
  return initializeApp(adminConfig.firebase);
}

export function getAdminAuth(): Auth {
  if (authInstance) {
    return authInstance;
  }
  const app = getAdminFirebaseApp();
  const auth = getAuth(app);
  if (adminConfig.isLocalEmulator && !emulatorConnected) {
    const rawHost = adminConfig.firebaseAuthEmulatorHost;
    const url = rawHost.startsWith('http') ? rawHost : `http://${rawHost}`;
    connectAuthEmulator(auth, url, { disableWarnings: true });
    emulatorConnected = true;
  }
  authInstance = auth;
  return auth;
}
