'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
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
} from '@saas/ui';
import { useAdminAuth } from '@/providers/admin-auth-provider';

export default function AdminSignInPage() {
  const router = useRouter();
  const { user, authLoading, signIn } = useAdminAuth();
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!authLoading && user) {
      router.replace('/');
    }
  }, [authLoading, user, router]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError('Enter your operator email address and password.');
      return;
    }
    setSubmitting(true);
    try {
      await signIn(email.trim(), password);
      router.replace('/');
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
