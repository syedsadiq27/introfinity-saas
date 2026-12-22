'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { createUserWithEmailAndPassword } from 'firebase/auth';
import { Lock, UserPlus } from 'lucide-react';
import { createIdempotencyKey, unwrapApiResponse } from '@saas/api-client';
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
} from '@saas/ui';
import { getPortalAuth } from '@/lib/firebase-auth';
import { useAuth } from '@/providers/auth-provider';

type FormMode = 'create' | 'signin';

function readErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

function readFirebaseCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

export function AcceptInvitationForm({ token }: { token: string }) {
  const router = useRouter();
  const { user, signIn, apiClient } = useAuth();
  const [mode, setMode] = React.useState<FormMode>('create');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const idempotencyKey = React.useMemo(() => createIdempotencyKey(), []);

  const acceptInvitation = async () => {
    const result = unwrapApiResponse(
      await apiClient.POST('/v1/invitations/accept', {
        params: { header: { 'Idempotency-Key': idempotencyKey } },
        body: { token },
      })
    );
    router.replace(`/t/${encodeURIComponent(result.tenantId)}`);
  };

  const handleAcceptAsSignedInUser = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await acceptInvitation();
    } catch (err) {
      setError(
        readErrorMessage(
          err,
          'This invitation could not be accepted. Ask the sender to resend it.'
        )
      );
      setSubmitting(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError('Enter the email address that received the invitation.');
      return;
    }
    if (mode === 'create') {
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (mode === 'create') {
        await createUserWithEmailAndPassword(
          getPortalAuth(),
          trimmedEmail,
          password
        );
      } else {
        await signIn(trimmedEmail, password);
      }
      await acceptInvitation();
    } catch (err) {
      const code = readFirebaseCode(err);
      if (code === 'auth/email-already-in-use') {
        setMode('signin');
        setError(
          'An account already exists for this email. Sign in to accept the invitation.'
        );
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        setError('Email or password is incorrect.');
      } else {
        setError(
          readErrorMessage(
            err,
            'Unable to accept the invitation. Try again or ask the sender to resend it.'
          )
        );
      }
      setSubmitting(false);
    }
  };

  if (!token) {
    return (
      <ErrorAlert
        title="Invitation link incomplete"
        message="This link is missing its invitation token. Open the link from your email again."
      />
    );
  }

  if (user) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accept invitation</CardTitle>
          <CardDescription>
            You are signed in as {user.email ?? 'your account'}. Accept the
            invitation to join the workspace.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error ? (
            <ErrorAlert title="Could not accept" message={error} />
          ) : null}
          <Button
            className="w-full"
            onClick={handleAcceptAsSignedInUser}
            disabled={submitting}
          >
            <UserPlus className="h-4 w-4" />
            {submitting ? 'Accepting…' : 'Accept invitation'}
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {mode === 'create' ? 'Create your account' : 'Sign in to accept'}
        </CardTitle>
        <CardDescription>
          Use the email address that received the invitation.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error ? (
            <ErrorAlert title="Could not accept invitation" message={error} />
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="invite-email">Email address</Label>
            <Input
              id="invite-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="invite-password">Password</Label>
            <Input
              id="invite-password"
              type="password"
              autoComplete={
                mode === 'create' ? 'new-password' : 'current-password'
              }
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>

          {mode === 'create' ? (
            <div className="space-y-1.5">
              <Label htmlFor="invite-confirm-password">Confirm password</Label>
              <Input
                id="invite-confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
              />
            </div>
          ) : null}

          <Button type="submit" className="w-full" disabled={submitting}>
            <Lock className="h-4 w-4" />
            {submitting
              ? 'Working…'
              : mode === 'create'
                ? 'Create account & accept'
                : 'Sign in & accept'}
          </Button>

          <button
            type="button"
            className="w-full text-center text-xs text-[var(--ink-muted)] underline-offset-2 hover:underline"
            onClick={() => {
              setError(null);
              setMode(mode === 'create' ? 'signin' : 'create');
            }}
          >
            {mode === 'create'
              ? 'Already have an account? Sign in instead'
              : 'New here? Create an account instead'}
          </button>
        </form>
      </CardContent>
    </Card>
  );
}
