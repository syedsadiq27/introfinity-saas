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
  TotpMultiFactorGenerator,
  getMultiFactorResolver,
  multiFactor,
  onAuthStateChanged,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  type MultiFactorError,
  type MultiFactorResolver,
  type TotpSecret,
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

export type AdminSignInOutcome =
  { status: 'signed_in' } | { status: 'mfa_required'; hintLabel: string };

export type AdminReauthOutcome =
  { status: 'verified' } | { status: 'mfa_required'; hintLabel: string };

export type PendingTotpEnrollment = {
  secretKey: string;
  otpauthUri: string;
};

type AdminAuthContextValue = {
  user: User | null;
  authLoading: boolean;
  apiClient: SaasApiClient;
  signIn: (email: string, password: string) => Promise<AdminSignInOutcome>;
  completeMfaSignIn: (verificationCode: string) => Promise<void>;
  cancelPendingMfaSignIn: () => void;
  hasPendingMfaSignIn: boolean;
  reauthenticate: (password: string) => Promise<AdminReauthOutcome>;
  completeMfaReauthenticate: (verificationCode: string) => Promise<void>;
  cancelPendingMfaReauth: () => void;
  signOut: () => Promise<void>;
  startTotpEnrollment: () => Promise<PendingTotpEnrollment>;
  completeTotpEnrollment: (
    verificationCode: string,
    displayName?: string
  ) => Promise<void>;
  mfaEnrollOpen: boolean;
  openMfaEnrollModal: () => void;
  closeMfaEnrollModal: () => void;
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

function isMultiFactorAuthRequiredError(
  error: unknown
): error is MultiFactorError {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === 'auth/multi-factor-auth-required'
  );
}

function AdminSessionBridge({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = React.useState<User | null>(null);
  const [authLoading, setAuthLoading] = React.useState(true);
  const userRef = React.useRef<User | null>(null);
  const [reauthOpen, setReauthOpen] = React.useState(false);
  const [mfaEnrollOpen, setMfaEnrollOpen] = React.useState(false);
  const [hasPendingMfaSignIn, setHasPendingMfaSignIn] = React.useState(false);
  const pendingRetryRef = React.useRef<(() => void) | null>(null);
  const mfaResolverRef = React.useRef<MultiFactorResolver | null>(null);
  const reauthMfaResolverRef = React.useRef<MultiFactorResolver | null>(null);
  const totpSecretRef = React.useRef<TotpSecret | null>(null);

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
    mfaResolverRef.current = null;
    reauthMfaResolverRef.current = null;
    totpSecretRef.current = null;
    setHasPendingMfaSignIn(false);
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
    staleTime: 60_000,
    queryFn: async () =>
      unwrapApiResponse(await apiClient.GET('/v1/platform/me')),
  });

  const signIn = React.useCallback(
    async (email: string, password: string): Promise<AdminSignInOutcome> => {
      const auth = getAdminAuth();
      try {
        await signInWithEmailAndPassword(auth, email, password);
        mfaResolverRef.current = null;
        setHasPendingMfaSignIn(false);
        return { status: 'signed_in' };
      } catch (err) {
        if (isMultiFactorAuthRequiredError(err)) {
          const resolver = getMultiFactorResolver(auth, err);
          const totpHint = resolver.hints.find(
            (hint) => hint.factorId === TotpMultiFactorGenerator.FACTOR_ID
          );
          if (!totpHint) {
            throw new Error(
              'Account requires an unsupported second factor. Contact a platform administrator for TOTP recovery.',
              { cause: err }
            );
          }
          mfaResolverRef.current = resolver;
          setHasPendingMfaSignIn(true);
          return {
            status: 'mfa_required',
            hintLabel: totpHint.displayName || 'Authenticator app (TOTP)',
          };
        }
        throw err;
      }
    },
    []
  );

  const completeMfaSignIn = React.useCallback(
    async (verificationCode: string) => {
      const resolver = mfaResolverRef.current;
      if (!resolver) {
        throw new Error('No pending multi-factor challenge. Sign in again.');
      }
      const totpHint = resolver.hints.find(
        (hint) => hint.factorId === TotpMultiFactorGenerator.FACTOR_ID
      );
      if (!totpHint) {
        throw new Error(
          'No enrolled TOTP authenticator found on this account.'
        );
      }
      const cleanCode = verificationCode.replace(/\s+/g, '');
      const assertion = TotpMultiFactorGenerator.assertionForSignIn(
        totpHint.uid,
        cleanCode
      );
      await resolver.resolveSignIn(assertion);
      mfaResolverRef.current = null;
      setHasPendingMfaSignIn(false);
    },
    []
  );

  const cancelPendingMfaSignIn = React.useCallback(() => {
    mfaResolverRef.current = null;
    setHasPendingMfaSignIn(false);
  }, []);

  const startTotpEnrollment =
    React.useCallback(async (): Promise<PendingTotpEnrollment> => {
      const current = userRef.current ?? getAdminAuth().currentUser;
      if (!current) {
        throw new Error('Sign in before enrolling TOTP MFA.');
      }
      const session = await multiFactor(current).getSession();
      const secret = await TotpMultiFactorGenerator.generateSecret(session);
      totpSecretRef.current = secret;
      const accountName = current.email ?? current.uid;
      const otpauthUri = secret.generateQrCodeUrl(
        accountName,
        'Platform Admin Control Plane'
      );
      return {
        secretKey: secret.secretKey,
        otpauthUri,
      };
    }, []);

  const completeTotpEnrollment = React.useCallback(
    async (verificationCode: string, displayName = 'Operator TOTP') => {
      const current = userRef.current ?? getAdminAuth().currentUser;
      const secret = totpSecretRef.current;
      if (!current || !secret) {
        throw new Error(
          'Start TOTP enrollment again before verifying the 6-digit code.'
        );
      }
      const cleanCode = verificationCode.replace(/\s+/g, '');
      const assertion = TotpMultiFactorGenerator.assertionForEnrollment(
        secret,
        cleanCode
      );
      await multiFactor(current).enroll(assertion, displayName);
      totpSecretRef.current = null;
      await current.getIdToken(true);
      await queryClient.invalidateQueries({ queryKey: platformQueryKeys.me() });
    },
    [queryClient]
  );

  const openMfaEnrollModal = React.useCallback(() => {
    setMfaEnrollOpen(true);
  }, []);

  const closeMfaEnrollModal = React.useCallback(() => {
    totpSecretRef.current = null;
    setMfaEnrollOpen(false);
  }, []);

  const openReauthModal = React.useCallback((onVerified?: () => void) => {
    reauthMfaResolverRef.current = null;
    pendingRetryRef.current = onVerified ?? null;
    setReauthOpen(true);
  }, []);

  const closeReauthModal = React.useCallback(() => {
    reauthMfaResolverRef.current = null;
    pendingRetryRef.current = null;
    setReauthOpen(false);
  }, []);

  const cancelPendingMfaReauth = React.useCallback(() => {
    reauthMfaResolverRef.current = null;
  }, []);

  const finishReauthentication = React.useCallback(async () => {
    const current = getAdminAuth().currentUser ?? userRef.current;
    if (current) {
      userRef.current = current;
      await current.getIdToken(true);
    }
    await queryClient.invalidateQueries({ queryKey: platformQueryKeys.me() });
    reauthMfaResolverRef.current = null;
    const retry = pendingRetryRef.current;
    pendingRetryRef.current = null;
    setReauthOpen(false);
    if (retry) {
      retry();
    }
  }, [queryClient]);

  const reauthenticate = React.useCallback(
    async (password: string): Promise<AdminReauthOutcome> => {
      const auth = getAdminAuth();
      const current = auth.currentUser ?? userRef.current;
      if (!current || !current.email) {
        throw new Error('Your session has ended. Please sign in again.');
      }
      const credential = EmailAuthProvider.credential(current.email, password);
      try {
        await reauthenticateWithCredential(current, credential);
        await finishReauthentication();
        return { status: 'verified' };
      } catch (err) {
        if (isMultiFactorAuthRequiredError(err)) {
          const resolver = getMultiFactorResolver(auth, err);
          const totpHint = resolver.hints.find(
            (hint) => hint.factorId === TotpMultiFactorGenerator.FACTOR_ID
          );
          if (!totpHint) {
            throw new Error(
              'Account requires an unsupported second factor. Contact a platform administrator for TOTP recovery.',
              { cause: err }
            );
          }
          reauthMfaResolverRef.current = resolver;
          return {
            status: 'mfa_required',
            hintLabel: totpHint.displayName || 'Authenticator app (TOTP)',
          };
        }
        throw err;
      }
    },
    [finishReauthentication]
  );

  const completeMfaReauthenticate = React.useCallback(
    async (verificationCode: string) => {
      const resolver = reauthMfaResolverRef.current;
      if (!resolver) {
        throw new Error(
          'No pending multi-factor challenge. Re-enter your password.'
        );
      }
      const totpHint = resolver.hints.find(
        (hint) => hint.factorId === TotpMultiFactorGenerator.FACTOR_ID
      );
      if (!totpHint) {
        throw new Error(
          'No enrolled TOTP authenticator found on this account.'
        );
      }
      const cleanCode = verificationCode.replace(/\s+/g, '');
      const assertion = TotpMultiFactorGenerator.assertionForSignIn(
        totpHint.uid,
        cleanCode
      );
      await resolver.resolveSignIn(assertion);
      await finishReauthentication();
    },
    [finishReauthentication]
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
      completeMfaSignIn,
      cancelPendingMfaSignIn,
      hasPendingMfaSignIn,
      reauthenticate,
      completeMfaReauthenticate,
      cancelPendingMfaReauth,
      signOut,
      startTotpEnrollment,
      completeTotpEnrollment,
      mfaEnrollOpen,
      openMfaEnrollModal,
      closeMfaEnrollModal,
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
      completeMfaSignIn,
      cancelPendingMfaSignIn,
      hasPendingMfaSignIn,
      reauthenticate,
      completeMfaReauthenticate,
      cancelPendingMfaReauth,
      signOut,
      startTotpEnrollment,
      completeTotpEnrollment,
      mfaEnrollOpen,
      openMfaEnrollModal,
      closeMfaEnrollModal,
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
            staleTime: 60_000,
            gcTime: 10 * 60_000,
            refetchOnWindowFocus: false,
            refetchOnReconnect: false,
            retry: (failureCount, error) => {
              const status =
                error && typeof error === 'object' && 'status' in error
                  ? Number((error as { status?: unknown }).status)
                  : 0;
              if (status >= 400 && status < 500) {
                return false;
              }
              return failureCount < 1;
            },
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
