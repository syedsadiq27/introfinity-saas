'use client';

import * as React from 'react';
import { Lock } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  ErrorAlert,
  Input,
  Label,
} from '@saas/ui';
import { useAdminAuth } from '@/providers/admin-auth-provider';

export function ReauthDialog() {
  const { user, reauthOpen, closeReauthModal, reauthenticate } = useAdminAuth();
  const [password, setPassword] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!reauthOpen) {
      setPassword('');
      setError(null);
      setSubmitting(false);
    }
  }, [reauthOpen]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password) {
      setError('Enter your password to verify your identity.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await reauthenticate(password);
    } catch {
      setError(
        'Password verification failed. Check your password and try again.'
      );
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={reauthOpen}
      onOpenChange={(open) => !open && closeReauthModal()}
    >
      <DialogContent
        title="Verify recent sign-in"
        description="Sensitive platform actions require a password confirmation within the last 5 minutes."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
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
      </DialogContent>
    </Dialog>
  );
}
