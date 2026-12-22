'use client';

import * as React from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  ErrorAlert,
  Input,
  Label,
} from '@saas/ui';
import { useAdminAuth } from '@/providers/admin-auth-provider';

function formatPasswordError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  if (code === 'auth/too-many-requests') {
    return 'Too many attempts. Wait a moment and try again.';
  }
  if (
    code === 'auth/wrong-password' ||
    code === 'auth/invalid-credential' ||
    code === 'auth/invalid-login-credentials'
  ) {
    return 'Password verification failed. Check your password and try again.';
  }
  if (err instanceof Error && err.message && !code.startsWith('auth/')) {
    return err.message;
  }
  return 'Password verification failed. Check your password and try again.';
}

function formatTotpError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  if (code === 'auth/invalid-verification-code') {
    return 'Invalid 6-digit code. Check your authenticator app and try again.';
  }
  if (code === 'auth/code-expired' || code === 'auth/session-expired') {
    return 'Verification session expired. Re-enter your password to start again.';
  }
  if (err instanceof Error && err.message && !code.startsWith('auth/')) {
    return err.message;
  }
  return 'Authenticator code verification failed. Try the current 6-digit code.';
}

export function ReauthDialog() {
  const {
    user,
    reauthOpen,
    closeReauthModal,
    reauthenticate,
    completeMfaReauthenticate,
    cancelPendingMfaReauth,
  } = useAdminAuth();
  const [step, setStep] = React.useState<'password' | 'mfa'>('password');
  const [hintLabel, setHintLabel] = React.useState('Authenticator app (TOTP)');
  const [password, setPassword] = React.useState('');
  const [totpCode, setTotpCode] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!reauthOpen) {
      setStep('password');
      setHintLabel('Authenticator app (TOTP)');
      setPassword('');
      setTotpCode('');
      setError(null);
      setSubmitting(false);
    }
  }, [reauthOpen]);

  const handlePasswordSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password) {
      setError('Enter your password to verify your identity.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const outcome = await reauthenticate(password);
      if (outcome.status === 'mfa_required') {
        setHintLabel(outcome.hintLabel);
        setTotpCode('');
        setStep('mfa');
        setSubmitting(false);
      }
    } catch (err) {
      setError(formatPasswordError(err));
      setSubmitting(false);
    }
  };

  const handleMfaSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const digits = totpCode.replace(/\s+/g, '');
    if (digits.length < 6) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await completeMfaReauthenticate(digits);
    } catch (err) {
      setError(formatTotpError(err));
      setSubmitting(false);
    }
  };

  const handleBackToPassword = () => {
    cancelPendingMfaReauth();
    setStep('password');
    setTotpCode('');
    setError(null);
  };

  return (
    <Dialog
      open={reauthOpen}
      onOpenChange={(open) => !open && closeReauthModal()}
    >
      <DialogContent
        title="Verify recent sign-in"
        description={
          step === 'mfa'
            ? `Enter the 6-digit verification code from ${hintLabel} to complete confirmation.`
            : 'Sensitive platform actions require a recent sign-in confirmation within the last 5 minutes.'
        }
      >
        {step === 'password' ? (
          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            {error ? (
              <ErrorAlert title="Verification failed" message={error} />
            ) : null}

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--ink-secondary)]">
              Signed in as{' '}
              <span className="font-medium text-[var(--ink-primary)]">
                {user?.email ?? 'Platform operator'}
              </span>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reauth-password">Account password</Label>
              <Input
                id="reauth-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Enter your password"
                autoFocus
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={closeReauthModal}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                <Lock className="h-3.5 w-3.5" />
                {submitting ? 'Verifying…' : 'Verify & continue'}
              </Button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleMfaSubmit} className="space-y-4">
            {error ? (
              <ErrorAlert title="Verification failed" message={error} />
            ) : null}

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--ink-secondary)]">
              Second factor required for{' '}
              <span className="font-medium text-[var(--ink-primary)]">
                {user?.email ?? 'Platform operator'}
              </span>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reauth-totp-code">
                6-digit authenticator code
              </Label>
              <Input
                id="reauth-totp-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={8}
                value={totpCode}
                onChange={(event) => setTotpCode(event.target.value)}
                placeholder="123456"
                autoFocus
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={handleBackToPassword}
                disabled={submitting}
              >
                Back
              </Button>
              <Button type="submit" disabled={submitting}>
                <ShieldCheck className="h-3.5 w-3.5" />
                {submitting ? 'Verifying…' : 'Verify & continue'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
