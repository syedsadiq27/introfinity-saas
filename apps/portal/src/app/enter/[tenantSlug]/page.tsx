'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowRight,
  Building2,
  Dumbbell,
  LogOut,
  ShieldAlert,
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
  ErrorAlert,
  Skeleton,
} from '@saas/ui';
import { isValidTenantSlug } from '@saas/ui/domain-config';
import { portalConfig } from '@/lib/config';
import { useAuth } from '@/providers/auth-provider';

type MeResponse = components['schemas']['MeResponse'];
type TenantEntry = MeResponse['tenants'][number];

export default function TenantPortalEntryPage() {
  const params = useParams<{ tenantSlug: string }>();
  const rawSlug = String(params.tenantSlug ?? '')
    .trim()
    .toLowerCase();
  const slugValid = isValidTenantSlug(
    rawSlug,
    portalConfig.domains.reservedSubdomains
  );
  const { user, loading, apiClient, signOut } = useAuth();
  const router = useRouter();
  const [fetching, setFetching] = React.useState(true);
  const [error, setError] = React.useState<ApiClientError | null>(null);
  const [matchedTenant, setMatchedTenant] = React.useState<TenantEntry | null>(
    null
  );

  React.useEffect(() => {
    if (!slugValid || loading) {
      return;
    }
    if (!user) {
      const nextPath = `/enter/${encodeURIComponent(rawSlug)}`;
      router.replace(
        `/sign-in?tenant=${encodeURIComponent(rawSlug)}&next=${encodeURIComponent(nextPath)}`
      );
      return;
    }

    let cancelled = false;
    setFetching(true);
    setError(null);
    void apiClient
      .GET('/v1/me')
      .then((res) => unwrapApiResponse(res))
      .then((data) => {
        if (cancelled) {
          return;
        }
        const match =
          data.tenants.find(
            (entry) =>
              entry.tenantSlug?.toLowerCase() === rawSlug ||
              entry.tenantId.toLowerCase() === rawSlug
          ) ?? null;

        if (!match) {
          setMatchedTenant(null);
          return;
        }

        const hasActiveStaff = match.staff?.status === 'active';
        const hasActiveCustomer = match.customer?.status === 'active';

        if (hasActiveStaff && !hasActiveCustomer) {
          router.replace(`/t/${encodeURIComponent(match.tenantId)}`);
          return;
        }
        if (hasActiveCustomer && !hasActiveStaff) {
          router.replace(`/c/${encodeURIComponent(match.tenantId)}`);
          return;
        }
        setMatchedTenant(hasActiveStaff || hasActiveCustomer ? match : null);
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
                      : 'Failed to verify workspace access',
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
  }, [slugValid, loading, user, apiClient, rawSlug, router]);

  if (!slugValid) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--surface-canvas)] px-4 py-12">
        <Card className="w-full max-w-md">
          <CardHeader>
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <CardTitle>Invalid workspace link</CardTitle>
            <CardDescription>
              This portal entry address is not valid or uses a reserved path.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex justify-end">
            <Button asChild size="sm">
              <Link href={user ? '/workspaces' : '/sign-in'}>
                {user ? 'Go to Workspaces' : 'Go to Sign In'}
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (loading || !user || fetching) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--surface-canvas)] px-4 py-12">
        <div className="w-full max-w-md space-y-4">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-36 w-full" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--surface-canvas)] px-4 py-12">
        <div className="w-full max-w-md space-y-4">
          <ErrorAlert
            title="Could not verify workspace access"
            message={error.message}
            code={error.code}
            requestId={error.requestId}
          />
          <Button asChild variant="secondary" size="sm">
            <Link href="/workspaces">Back to Workspaces</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (!matchedTenant) {
    const switchAccountUrl = `/sign-in?tenant=${encodeURIComponent(rawSlug)}&next=${encodeURIComponent(`/enter/${rawSlug}`)}`;
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--surface-canvas)] px-4 py-12">
        <Card className="w-full max-w-md">
          <CardHeader>
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
              <Building2 className="h-5 w-5" />
            </div>
            <CardTitle>No active access for this workspace</CardTitle>
            <CardDescription>
              Your signed-in account ({user.email ?? 'current user'}) does not
              have an active staff or member role for{' '}
              <code className="font-mono text-xs">{rawSlug}</code>. Access is
              verified exclusively by server membership records.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-2">
            <Button asChild size="sm">
              <Link href="/workspaces">
                View my workspaces
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                void signOut().then(() => router.replace(switchAccountUrl));
              }}
            >
              <LogOut className="h-3.5 w-3.5" />
              Switch account
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--surface-canvas)] px-4 py-12">
      <div className="w-full max-w-xl space-y-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--brand-primary)] text-white">
            <Dumbbell className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-[var(--ink-primary)]">
              {matchedTenant.tenantName ?? matchedTenant.tenantId}
            </h1>
            <p className="text-xs text-[var(--ink-muted)]">
              Choose how you would like to enter this workspace
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">Staff Workspace</CardTitle>
                <Badge tone="brand">{matchedTenant.staff?.roleId}</Badge>
              </div>
              <CardDescription>
                Operations, members, billing, and branch management
              </CardDescription>
            </CardHeader>
            <CardContent className="flex justify-end">
              <Button asChild size="sm">
                <Link href={`/t/${encodeURIComponent(matchedTenant.tenantId)}`}>
                  Open workspace
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">Member Portal</CardTitle>
                <Badge tone="info">
                  <UserCheck className="h-3 w-3" />
                  Member
                </Badge>
              </div>
              <CardDescription>
                View your memberships, invoices, and profile
              </CardDescription>
            </CardHeader>
            <CardContent className="flex justify-end">
              <Button asChild variant="secondary" size="sm">
                <Link href={`/c/${encodeURIComponent(matchedTenant.tenantId)}`}>
                  Open member portal
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            </CardContent>
          </Card>
        </div>

        <div className="text-center">
          <Button asChild variant="ghost" size="sm">
            <Link href="/workspaces">Switch to another workspace</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
