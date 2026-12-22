'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  type User,
} from 'firebase/auth';
import { Lock, MailCheck, UserPlus } from 'lucide-react';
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
  const { user, signIn, signOut, apiClient } = useAuth();
  const [mode, setMode] = React.useState<FormMode>('create');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const idempotencyKey = React.useMemo(() => createIdempotencyKey(), []);

  const verificationUrl = React.useMemo(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    return `${window.location.origin}/invite?token=${encodeURIComponent(token)}`;
  }, [token]);

  const acceptInvitation = async () => {
    const result = unwrapApiResponse(
      await apiClient.POST('/v1/invitations/accept', {
        params: { header: { 'Idempotency-Key': idempotencyKey } },
        body: { token },
      })
    );
    router.replace(`/t/${encodeURIComponent(result.tenantId)}`);
  };

  const sendVerification = async (target: User) => {
    await sendEmailVerification(
      target,
      verificationUrl ? { url: verificationUrl } : undefined
    );
    setNotice(`Verification email sent to ${target.email ?? 'your inbox'}.`);
  };

  const handleResendVerification = async () => {
    const current = getPortalAuth().currentUser;
    if (!current) {
      setError('Sign in again to resend the verification email.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await sendVerification(current);
    } catch (err) {
      setError(
        readErrorMessage(
          err,
          'Unable to send the verification email. Wait a minute and try again.'
        )
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckVerified = async () => {
    const current = getPortalAuth().currentUser;
    if (!current) {
      setError('Sign in again to continue.');
      return;
    }
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      await current.reload();
      await current.getIdToken(true);
      if (!current.emailVerified) {
        setError(
          'Your email is not verified yet. Open the link in the verification email, then press this button again.'
        );
        setSubmitting(false);
        return;
      }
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
    setNotice(null);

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
        const credential = await createUserWithEmailAndPassword(
          getPortalAuth(),
          trimmedEmail,
          password
        );
        await sendVerification(credential.user);
        setSubmitting(false);
        return;
      }

      await signIn(trimmedEmail, password);
      const current = getPortalAuth().currentUser;
      if (current && !current.emailVerified) {
        await sendVerification(current);
        setSubmitting(false);
        return;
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

  if (user && !user.emailVerified) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Verify your email</CardTitle>
          <CardDescription>
            Invitations can only be accepted with a verified email. We sent a
            verification link to {user.email ?? 'your inbox'}. Open it, then
            come back here and press the button below.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {notice ? (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-[var(--ink-primary)]">
              {notice}
            </div>
          ) : null}
          {error ? (
            <ErrorAlert title="Not verified yet" message={error} />
          ) : null}
          <Button
            className="w-full"
            onClick={handleCheckVerified}
            disabled={submitting}
          >
            <MailCheck className="h-4 w-4" />
            {submitting ? 'Checking…' : "I've verified my email"}
          </Button>
          <Button
            variant="secondary"
            className="w-full"
            onClick={handleResendVerification}
            disabled={submitting}
          >
            Resend verification email
          </Button>
          <button
            type="button"
            className="w-full text-center text-xs text-[var(--ink-muted)] underline-offset-2 hover:underline"
            onClick={() => void signOut()}
          >
            Use a different account
          </button>
        </CardContent>
      </Card>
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
                ? 'Create account & send verification'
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
