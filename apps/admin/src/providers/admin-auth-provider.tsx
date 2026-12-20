'use client';

import * as React from 'react';
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  ApiClientError,
  createApiClient,
  platformQueryKeys,
  unwrapApiResponse,
  type components,
  type SaasApiClient,
} from '@saas/api-client';
import { adminConfig } from '@/lib/config';
import { getAdminAuth } from '@/lib/firebase-auth';

export type PlatformMeData = components['schemas']['PlatformMeResponse'];
export type PlatformPermissionKey =
  PlatformMeData['operator']['permissions'][number];

type AdminAuthContextValue = {
  user: User | null;
  authLoading: boolean;
  apiClient: SaasApiClient;
  signIn: (email: string, password: string) => Promise<void>;
  reauthenticate: (password: string) => Promise<void>;
  signOut: () => Promise<void>;
  platformMe: PlatformMeData | null;
  platformMeLoading: boolean;
  platformMeError: ApiClientError | null;
  refetchPlatformMe: () => Promise<void>;
  hasPermission: (permission: PlatformPermissionKey) => boolean;
  hasAnyPermission: (permissions: readonly PlatformPermissionKey[]) => boolean;
  reauthOpen: boolean;
  openReauthModal: (onVerified?: () => void) => void;
  closeReauthModal: () => void;
  handleSensitiveError: (err: unknown, retry?: () => void) => boolean;
};

const AdminAuthContext = React.createContext<AdminAuthContextValue | null>(
  null
);

function AdminSessionBridge({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = React.useState<User | null>(null);
  const [authLoading, setAuthLoading] = React.useState(true);
  const userRef = React.useRef<User | null>(null);
  const [reauthOpen, setReauthOpen] = React.useState(false);
  const pendingRetryRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    const auth = getAdminAuth();
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      userRef.current = nextUser;
      setUser(nextUser);
      setAuthLoading(false);
      if (!nextUser) {
        queryClient.clear();
      }
    });
    return unsub;
  }, [queryClient]);

  const getAccessToken = React.useCallback(async (forceRefresh = false) => {
    const current = userRef.current ?? getAdminAuth().currentUser;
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
    queryClient.clear();
    await firebaseSignOut(getAdminAuth());
  }, [queryClient]);

  const apiClient = React.useMemo(
    () =>
      createApiClient({
        baseUrl: adminConfig.apiBaseUrl,
        getAccessToken,
        onUnauthorized: () => {
          queryClient.clear();
          void firebaseSignOut(getAdminAuth());
        },
      }),
    [getAccessToken, queryClient]
  );

  const platformMeQuery = useQuery<PlatformMeData, ApiClientError>({
    queryKey: platformQueryKeys.me(),
    enabled: !authLoading && Boolean(user),
    retry: false,
    staleTime: 30_000,
    queryFn: async () =>
      unwrapApiResponse(await apiClient.GET('/v1/platform/me')),
  });

  const signIn = React.useCallback(async (email: string, password: string) => {
    await signInWithEmailAndPassword(getAdminAuth(), email, password);
  }, []);

  const openReauthModal = React.useCallback((onVerified?: () => void) => {
    pendingRetryRef.current = onVerified ?? null;
    setReauthOpen(true);
  }, []);

  const closeReauthModal = React.useCallback(() => {
    pendingRetryRef.current = null;
    setReauthOpen(false);
  }, []);

  const reauthenticate = React.useCallback(
    async (password: string) => {
      const current = userRef.current ?? getAdminAuth().currentUser;
      if (!current || !current.email) {
        throw new Error('Your session has ended. Please sign in again.');
      }
      const credential = EmailAuthProvider.credential(current.email, password);
      await reauthenticateWithCredential(current, credential);
      await current.getIdToken(true);
      await queryClient.invalidateQueries({ queryKey: platformQueryKeys.me() });
      const retry = pendingRetryRef.current;
      pendingRetryRef.current = null;
      setReauthOpen(false);
      if (retry) {
        retry();
      }
    },
    [queryClient]
  );

  const handleSensitiveError = React.useCallback(
    (err: unknown, retry?: () => void) => {
      if (err instanceof ApiClientError && err.code === 'FRESH_AUTH_REQUIRED') {
        openReauthModal(retry);
        return true;
      }
      return false;
    },
    [openReauthModal]
  );

  const platformMe = platformMeQuery.data ?? null;

  const hasPermission = React.useCallback(
    (permission: PlatformPermissionKey) =>
      Boolean(platformMe?.operator.permissions.includes(permission)),
    [platformMe]
  );

  const hasAnyPermission = React.useCallback(
    (permissions: readonly PlatformPermissionKey[]) =>
      permissions.some((permission) =>
        platformMe?.operator.permissions.includes(permission)
      ),
    [platformMe]
  );

  const refetchPlatformMe = React.useCallback(async () => {
    await platformMeQuery.refetch();
  }, [platformMeQuery]);

  const value = React.useMemo<AdminAuthContextValue>(
    () => ({
      user,
      authLoading,
      apiClient,
      signIn,
      reauthenticate,
      signOut,
      platformMe,
      platformMeLoading: platformMeQuery.isLoading,
      platformMeError: platformMeQuery.error ?? null,
      refetchPlatformMe,
      hasPermission,
      hasAnyPermission,
      reauthOpen,
      openReauthModal,
      closeReauthModal,
      handleSensitiveError,
    }),
    [
      user,
      authLoading,
      apiClient,
      signIn,
      reauthenticate,
      signOut,
      platformMe,
      platformMeQuery.isLoading,
      platformMeQuery.error,
      refetchPlatformMe,
      hasPermission,
      hasAnyPermission,
      reauthOpen,
      openReauthModal,
      closeReauthModal,
      handleSensitiveError,
    ]
  );

  return (
    <AdminAuthContext.Provider value={value}>
      {children}
    </AdminAuthContext.Provider>
  );
}

export function AdminAuthProvider({ children }: { children: React.ReactNode }) {
  const [queryClient] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  return (
    <QueryClientProvider client={queryClient}>
      <AdminSessionBridge>{children}</AdminSessionBridge>
    </QueryClientProvider>
  );
}

export function useAdminAuth(): AdminAuthContextValue {
  const ctx = React.useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error('useAdminAuth must be used within AdminAuthProvider');
  }
  return ctx;
}
