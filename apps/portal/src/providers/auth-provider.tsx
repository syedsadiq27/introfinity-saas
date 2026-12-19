'use client';

import * as React from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  createApiClient,
  type SaasApiClient,
} from '@saas/api-client';
import { portalConfig } from '@/lib/config';
import { getPortalAuth } from '@/lib/firebase-auth';

type AuthContextValue = {
  user: User | null;
  loading: boolean;
  apiClient: SaasApiClient;
  getAccessToken: (forceRefresh?: boolean) => Promise<string | null>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<User | null>(null);
  const [loading, setLoading] = React.useState(true);
  const userRef = React.useRef<User | null>(null);

  React.useEffect(() => {
    const auth = getPortalAuth();
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      userRef.current = nextUser;
      setUser(nextUser);
      setLoading(false);
    });
    return unsub;
  }, []);

  const getAccessToken = React.useCallback(async (forceRefresh = false) => {
    const current = userRef.current ?? getPortalAuth().currentUser;
    if (!current) {
      return null;
    }
    try {
      return await current.getIdToken(forceRefresh);
    } catch {
      return null;
    }
  }, []);

  const signOut = React.useCallback(async () => {
    await firebaseSignOut(getPortalAuth());
  }, []);

  const apiClient = React.useMemo(
    () =>
      createApiClient({
        baseUrl: portalConfig.apiBaseUrl,
        getAccessToken,
        onUnauthorized: () => {
          void firebaseSignOut(getPortalAuth());
        },
      }),
    [getAccessToken]
  );

  const signIn = React.useCallback(async (email: string, password: string) => {
    await signInWithEmailAndPassword(getPortalAuth(), email, password);
  }, []);

  const value = React.useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      apiClient,
      getAccessToken,
      signIn,
      signOut,
    }),
    [user, loading, apiClient, getAccessToken, signIn, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
