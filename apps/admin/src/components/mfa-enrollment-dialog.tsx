'use client';

import * as React from 'react';
import { Copy, ExternalLink, KeyRound, ShieldCheck } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Button,
  Dialog,
  DialogContent,
  ErrorAlert,
  Input,
  Label,
} from '@saas/ui';
import {
  useAdminAuth,
  type PendingTotpEnrollment,
} from '@/providers/admin-auth-provider';

export function MfaEnrollmentDialog() {
  const {
    mfaEnrollOpen,
    closeMfaEnrollModal,
    startTotpEnrollment,
    completeTotpEnrollment,
    signOut,
  } = useAdminAuth();

  const [pending, setPending] = React.useState<PendingTotpEnrollment | null>(
    null
  );
  const [code, setCode] = React.useState('');
  const [displayName, setDisplayName] = React.useState(
    'Operator Authenticator'
  );
  const [loading, setLoading] = React.useState(false);
  const [enrolled, setEnrolled] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!mfaEnrollOpen) {
      setPending(null);
      setCode('');
      setError(null);
      setEnrolled(false);
      setCopied(false);
    }
  }, [mfaEnrollOpen]);

  const handleGenerateSecret = async () => {
    setError(null);
    setLoading(true);
    try {
      const next = await startTotpEnrollment();
      setPending(next);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to initialize TOTP enrollment. Verify your email and sign in again if required.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(code.replace(/\s+/g, ''))) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setLoading(true);
    try {
      await completeTotpEnrollment(code, displayName.trim() || 'Operator TOTP');
      setEnrolled(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Verification failed. Confirm your device clock and try the latest 6-digit code.'
      );
    } finally {
      setLoading(false);
    }
  };

  const copyText = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Dialog
      open={mfaEnrollOpen}
      onOpenChange={(open) => !open && closeMfaEnrollModal()}
    >
      <DialogContent
        title="Authenticator MFA Enrollment (TOTP)"
        description="Platform administration in staging and production requires TOTP multi-factor authentication."
      >
        <div className="space-y-4">
          {error ? (
            <ErrorAlert title="MFA enrollment error" message={error} />
          ) : null}

          {enrolled ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-sm text-[var(--ink-primary)]">
                TOTP authenticator enrolled successfully. Sign out and sign back
                in with your 6-digit authenticator code to activate your MFA
                session claim.
              </div>
              <div className="flex items-center justify-end gap-2">
                <Button variant="secondary" onClick={closeMfaEnrollModal}>
                  Close
                </Button>
                <Button
                  onClick={() => {
                    closeMfaEnrollModal();
                    void signOut();
                  }}
                >
                  Sign out & re-sign in with MFA
                </Button>
              </div>
            </div>
          ) : !pending ? (
            <div className="space-y-4">
              <p className="text-sm text-[var(--ink-secondary)]">
                Generate a TOTP secret key to add to Google Authenticator,
                1Password, or any RFC-6238 authenticator app. Keep a secondary
                platform administrator active for emergency recovery if you lose
                your device.
              </p>
              <div className="flex items-center justify-end gap-2">
                <Button variant="secondary" onClick={closeMfaEnrollModal}>
                  Cancel
                </Button>
                <Button onClick={handleGenerateSecret} disabled={loading}>
                  <KeyRound className="h-4 w-4" />
                  {loading ? 'Generating secret…' : 'Generate TOTP secret'}
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleVerify} className="space-y-4">
              <div className="flex flex-col items-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-4 text-center">
                <div className="rounded-xl bg-white p-2 shadow-sm">
                  <QRCodeSVG
                    value={pending.otpauthUri}
                    size={180}
                    level="M"
                    includeMargin
                  />
                </div>
                <p className="text-xs text-[var(--ink-secondary)]">
                  Scan with iPhone Camera (Apple Passwords), Google
                  Authenticator, or 1Password.
                </p>
                <a
                  href={pending.otpauthUri}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] shadow-xs transition hover:bg-[var(--surface-subtle)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open in Apple Passwords / Authenticator
                </a>
              </div>

              <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--ink-primary)]">
                    Manual Setup Key
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void copyText(pending.secretKey)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copied ? 'Copied' : 'Copy key'}
                  </Button>
                </div>
                <p className="break-all font-mono text-[11px] text-[var(--ink-secondary)]">
                  {pending.secretKey}
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="mfa-label">Device label</Label>
                <Input
                  id="mfa-label"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  maxLength={60}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="mfa-code">6-digit authenticator code</Label>
                <Input
                  id="mfa-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={closeMfaEnrollModal}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={loading}>
                  <ShieldCheck className="h-4 w-4" />
                  {loading ? 'Verifying…' : 'Verify & Enroll TOTP'}
                </Button>
              </div>
            </form>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
