'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Dumbbell, Lock } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  Badge,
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
import {
  isValidTenantSlug,
  sanitizeRedirectPath,
} from '@saas/ui/domain-config';
import { portalConfig } from '@/lib/config';
import { useAuth } from '@/providers/auth-provider';

const signInSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

type SignInFormValues = z.infer<typeof signInSchema>;

function SignInFormContent() {
  const { user, loading, signIn } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  const rawNext = searchParams.get('next');
  const rawTenant = searchParams.get('tenant')?.trim().toLowerCase() ?? '';
  const validTenantHint = isValidTenantSlug(
    rawTenant,
    portalConfig.domains.reservedSubdomains
  )
    ? rawTenant
    : null;
  const defaultTarget = validTenantHint
    ? `/enter/${encodeURIComponent(validTenantHint)}`
    : '/workspaces';
  const sanitizedNext = sanitizeRedirectPath(rawNext, defaultTarget);
  const safeRedirectTarget = sanitizedNext.startsWith('/sign-in')
    ? defaultTarget
    : sanitizedNext;

  const form = useForm<SignInFormValues>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: '', password: '' },
  });

  React.useEffect(() => {
    if (!loading && user) {
      router.replace(safeRedirectTarget);
    }
  }, [loading, user, router, safeRedirectTarget]);

  const onSubmit = async (values: SignInFormValues) => {
    setSubmitError(null);
    try {
      await signIn(values.email, values.password);
      router.replace(safeRedirectTarget);
    } catch (error) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : 'Unable to sign in. Check your credentials and try again.'
      );
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--brand-primary)] text-white shadow-xs">
            <Dumbbell className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Sign in to Workspace Portal
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Access your gym operations workspace or member portal.
          </p>
          {validTenantHint ? (
            <div className="mt-3">
              <Badge tone="brand">Workspace entry: {validTenantHint}</Badge>
            </div>
          ) : null}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Account credentials</CardTitle>
            <CardDescription>
              Authenticated via Firebase Identity. Workspace access is verified
              against server authority.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              {submitError ? (
                <ErrorAlert title="Sign-in failed" message={submitError} />
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="email">Email address</Label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder="owner-a@synthetic.example"
                  {...form.register('email')}
                />
                {form.formState.errors.email ? (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.email.message}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="••••••••••••"
                  {...form.register('password')}
                />
                {form.formState.errors.password ? (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.password.message}
                  </p>
                ) : null}
              </div>

              <Button
                type="submit"
                className="w-full"
                disabled={form.formState.isSubmitting}
              >
                <Lock className="h-4 w-4" />
                {form.formState.isSubmitting ? 'Signing in…' : 'Sign in'}
              </Button>
            </form>

            {portalConfig.isLocalEmulator ? (
              <div className="mt-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3 text-xs text-[var(--ink-secondary)]">
                <p className="font-medium text-[var(--ink-primary)]">
                  Local Firebase Emulator Mode
                </p>
                <p className="mt-1">
                  Seeded owner:{' '}
                  <code className="font-mono">owner-a@synthetic.example</code>
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function SignInPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center p-6">
          <Skeleton className="h-64 w-full max-w-md" />
        </div>
      }
    >
      <SignInFormContent />
    </React.Suspense>
  );
}
