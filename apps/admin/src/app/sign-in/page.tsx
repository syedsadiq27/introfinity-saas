'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Lock, Shield } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorAlert,
  Input,
  Label,
  Skeleton,
} from '@saas/ui';
import { sanitizeRedirectPath } from '@saas/ui/domain-config';
import { useAdminAuth } from '@/providers/admin-auth-provider';

function AdminSignInContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    user,
    authLoading,
    signIn,
    completeMfaSignIn,
    cancelPendingMfaSignIn,
    hasPendingMfaSignIn,
  } = useAdminAuth();
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [totpCode, setTotpCode] = React.useState('');
  const [mfaHintLabel, setMfaHintLabel] = React.useState('Authenticator app');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const rawNext = searchParams.get('next');
  const sanitizedNext = sanitizeRedirectPath(rawNext, '/');
  const safeRedirectTarget = sanitizedNext.startsWith('/sign-in')
    ? '/'
    : sanitizedNext;

  React.useEffect(() => {
    if (!authLoading && user) {
      router.replace(safeRedirectTarget);
    }
  }, [authLoading, user, router, safeRedirectTarget]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (hasPendingMfaSignIn) {
      if (!/^\d{6}$/.test(totpCode.replace(/\s+/g, ''))) {
        setError('Enter the 6-digit code from your authenticator app.');
        return;
      }
      setSubmitting(true);
      try {
        await completeMfaSignIn(totpCode);
        router.replace(safeRedirectTarget);
      } catch {
        setError('Invalid authenticator code. Please try again.');
        setSubmitting(false);
      }
      return;
    }
    if (!email.trim() || !password) {
      setError('Enter your operator email address and password.');
      return;
    }
    setSubmitting(true);
    try {
      const outcome = await signIn(email.trim(), password);
      if (outcome.status === 'mfa_required') {
        setMfaHintLabel(outcome.hintLabel);
        setTotpCode('');
        setSubmitting(false);
        return;
      }
      router.replace(safeRedirectTarget);
    } catch {
      setError('Sign-in failed. Verify your email address and password.');
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--surface-canvas)] px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-white shadow-md">
            <Shield className="h-6 w-6" />
          </span>
          <h1 className="mt-4 text-xl font-semibold tracking-tight text-slate-900">
            Platform Administration
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Isolated control plane for authorized platform operators
          </p>
        </div>

        <Card className="border-slate-200 shadow-md">
          <CardHeader>
            <CardTitle>Operator Sign In</CardTitle>
            <CardDescription>
              Use your platform operator account. Sensitive operations require
              recent sign-in verification and multi-factor authentication where
              enforced.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              {error ? (
                <ErrorAlert title="Unable to sign in" message={error} />
              ) : null}

              {hasPendingMfaSignIn ? (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="admin-totp">
                      6-digit code ({mfaHintLabel})
                    </Label>
                    <Input
                      id="admin-totp"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      placeholder="123456"
                      value={totpCode}
                      onChange={(event) => setTotpCode(event.target.value)}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        cancelPendingMfaSignIn();
                        setTotpCode('');
                        setError(null);
                      }}
                    >
                      Back
                    </Button>
                    <Button type="submit" disabled={submitting}>
                      <Lock className="h-4 w-4" />
                      {submitting ? 'Verifying…' : 'Verify & Sign In'}
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="admin-email">Email address</Label>
                    <Input
                      id="admin-email"
                      type="email"
                      autoComplete="email"
                      placeholder="operator@company.com"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="admin-password">Password</Label>
                    <Input
                      id="admin-password"
                      type="password"
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                  </div>

                  <Button
                    type="submit"
                    className="w-full"
                    disabled={submitting || authLoading}
                  >
                    <Lock className="h-4 w-4" />
                    {submitting ? 'Signing in…' : 'Sign in to Control Plane'}
                  </Button>
                </>
              )}
            </form>
          </CardContent>
        </Card>

        <p className="text-center text-xs text-slate-500">
          No impersonation or unrestricted tenant browsing. Controlled data
          movement requires explicit permissions, fresh authentication, and
          append-only audit logging.
        </p>
      </div>
    </div>
  );
}

export default function AdminSignInPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center p-6">
          <Skeleton className="h-64 w-full max-w-md" />
        </div>
      }
    >
      <AdminSignInContent />
    </React.Suspense>
  );
}
