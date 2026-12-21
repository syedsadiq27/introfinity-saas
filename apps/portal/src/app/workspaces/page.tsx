'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Building2,
  Dumbbell,
  LogOut,
  UserCheck,
} from 'lucide-react';
import {
  ApiClientError,
  unwrapApiResponse,
  type components,
} from '@saas/api-client';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorAlert,
  Skeleton,
} from '@saas/ui';
import { useAuth } from '@/providers/auth-provider';

type MeResponse = components['schemas']['MeResponse'];

export default function WorkspacesPage() {
  const { user, loading, apiClient, signOut } = useAuth();
  const router = useRouter();
  const [me, setMe] = React.useState<MeResponse | null>(null);
  const [error, setError] = React.useState<ApiClientError | null>(null);
  const [fetching, setFetching] = React.useState(true);

  React.useEffect(() => {
    if (loading) {
      return;
    }
    if (!user) {
      router.replace('/sign-in');
      return;
    }
    let cancelled = false;
    setFetching(true);
    setError(null);
    void apiClient
      .GET('/v1/me')
      .then((res) => unwrapApiResponse(res))
      .then((data) => {
        if (!cancelled) {
          setMe(data);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof ApiClientError
              ? err
              : new ApiClientError({
                  status: 500,
                  code: 'NETWORK_ERROR',
                  message:
                    err instanceof Error
                      ? err.message
                      : 'Failed to load workspaces',
                })
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setFetching(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [loading, user, apiClient, router]);

  const staffTenants = (me?.tenants ?? []).filter(
    (entry) => entry.staff && entry.staff.status === 'active'
  );
  const customerTenants = (me?.tenants ?? []).filter(
    (entry) => entry.customer && entry.customer.status === 'active'
  );

  return (
    <div className="min-h-screen bg-[var(--surface-canvas)] px-4 py-10 lg:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--brand-primary)] text-white">
              <Dumbbell className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-[var(--ink-primary)]">
                Select Workspace
              </h1>
              <p className="text-xs text-[var(--ink-muted)]">
                Signed in as {me?.profile.email ?? user?.email ?? '—'}
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void signOut().then(() => router.replace('/sign-in'));
            }}
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </Button>
        </header>

        {error ? (
          <ErrorAlert
            title="Could not load your workspaces"
            message={error.message}
            code={error.code}
            requestId={error.requestId}
          />
        ) : null}

        {fetching ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Skeleton className="h-36 w-full" />
            <Skeleton className="h-36 w-full" />
          </div>
        ) : staffTenants.length === 0 && customerTenants.length === 0 ? (
          <EmptyState
            icon={<Building2 className="h-5 w-5" />}
            title="No active workspaces found"
            description="Your account is not linked to any active tenant staff role or customer portal yet. If you received an invitation email, open the link provided."
          />
        ) : (
          <div className="space-y-8">
            {staffTenants.length > 0 ? (
              <section className="space-y-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  Staff & Owner Workspaces
                </h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  {staffTenants.map((entry) => (
                    <Card
                      key={`staff-${entry.tenantId}`}
                      className="transition-colors hover:border-[var(--brand-soft-border)]"
                    >
                      <CardHeader>
                        <div className="flex items-center justify-between gap-2">
                          <CardTitle className="text-sm">
                            {entry.tenantName ?? entry.tenantId}
                          </CardTitle>
                          <Badge tone="brand">{entry.staff?.roleId}</Badge>
                        </div>
                        <CardDescription>
                          {entry.tenantSlug
                            ? `${entry.tenantSlug} · Tenant staff operations & billing workspace`
                            : 'Tenant staff operations & billing workspace'}
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="flex justify-end">
                        <Button asChild size="sm">
                          <Link href={`/t/${entry.tenantId}`}>
                            Open workspace
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </section>
            ) : null}

            {customerTenants.length > 0 ? (
              <section className="space-y-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  Member Self-Service Portals
                </h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  {customerTenants.map((entry) => (
                    <Card
                      key={`customer-${entry.tenantId}`}
                      className="transition-colors hover:border-[var(--brand-soft-border)]"
                    >
                      <CardHeader>
                        <div className="flex items-center justify-between gap-2">
                          <CardTitle className="text-sm">
                            {entry.tenantName ?? entry.tenantId}
                          </CardTitle>
                          <Badge tone="info">
                            <UserCheck className="h-3 w-3" />
                            Member
                          </Badge>
                        </div>
                        <CardDescription>
                          {entry.tenantSlug
                            ? `${entry.tenantSlug} · View your memberships, invoices, and profile`
                            : 'View your memberships, invoices, and profile'}
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="flex justify-end">
                        <Button asChild variant="secondary" size="sm">
                          <Link href={`/c/${entry.tenantId}`}>
                            Open member portal
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
