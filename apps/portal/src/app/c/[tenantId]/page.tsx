'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Dumbbell, FileText, LogOut, User } from 'lucide-react';
import { tenantQueryKeys, unwrapApiResponse } from '@saas/api-client';
import { sanitizeRedirectPath } from '@saas/ui/domain-config';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Skeleton,
  formatCalendarDate,
  formatMinorCurrency,
} from '@saas/ui';
import { PdfDownloadButton } from '@/components/pdf-download-button';
import { useAuth } from '@/providers/auth-provider';
import { TenantWorkspaceProvider } from '@/providers/tenant-workspace-provider';

function CustomerPortalContent({ tenantId }: { tenantId: string }) {
  const { apiClient, signOut } = useAuth();
  const router = useRouter();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const profileQuery = useQuery({
    queryKey: keys.selfProfile(),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/customers/me', {
          params: { path: { tenantId } },
        })
      ),
  });

  const membershipsQuery = useQuery({
    queryKey: keys.selfMemberships(),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET(
          '/v1/tenants/{tenantId}/gym/customers/me/memberships',
          {
            params: { path: { tenantId }, query: { limit: 20 } },
          }
        )
      ),
  });

  const invoicesQuery = useQuery({
    queryKey: keys.selfInvoices(),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/customers/me/invoices', {
          params: { path: { tenantId }, query: { limit: 20 } },
        })
      ),
  });

  const customer = profileQuery.data?.customer;
  const memberships = membershipsQuery.data?.data ?? [];
  const invoices = invoicesQuery.data?.data ?? [];

  return (
    <div className="min-h-screen bg-[var(--surface-canvas)]">
      <header className="sticky top-0 z-20 border-b border-[var(--border-hairline)] bg-[var(--surface-card)]">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--brand-primary)] text-white">
              <Dumbbell className="h-4 w-4" />
            </span>
            <span className="text-sm font-semibold text-[var(--ink-primary)]">
              Member Portal
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button asChild variant="ghost" size="sm">
              <Link href="/workspaces">Workspaces</Link>
            </Button>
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
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-6 px-4 py-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <User className="h-4 w-4 text-[var(--brand-primary)]" />
              {profileQuery.isLoading ? (
                <Skeleton className="h-5 w-40" />
              ) : (
                (customer?.fullName ?? 'Member Profile')
              )}
            </CardTitle>
            <CardDescription>
              {customer?.phone ?? customer?.email ?? tenantId}
            </CardDescription>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>My Memberships</CardTitle>
            <CardDescription>Active and historical gym plans</CardDescription>
          </CardHeader>
          <CardContent>
            {membershipsQuery.isLoading ? (
              <Skeleton className="h-16 w-full" />
            ) : memberships.length === 0 ? (
              <EmptyState
                icon={<Dumbbell className="h-5 w-5" />}
                title="No memberships found"
                description="Your active gym memberships will appear here."
              />
            ) : (
              <ul className="divide-y divide-[var(--border-hairline)]">
                {memberships.map((m) => (
                  <li
                    key={m.membershipId}
                    className="flex flex-wrap items-center justify-between gap-2 py-3"
                  >
                    <div>
                      <p className="text-sm font-medium text-[var(--ink-primary)]">
                        {m.planSnapshot.name}
                      </p>
                      <p className="text-xs text-[var(--ink-muted)]">
                        {formatCalendarDate(m.startDate)} –{' '}
                        {formatCalendarDate(m.endDate)}
                      </p>
                    </div>
                    <Badge
                      tone={
                        m.effectiveStatus === 'active' ? 'success' : 'neutral'
                      }
                    >
                      {m.effectiveStatus}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>My Invoices</CardTitle>
            <CardDescription>Billing history and open balances</CardDescription>
          </CardHeader>
          <CardContent>
            {invoicesQuery.isLoading ? (
              <Skeleton className="h-16 w-full" />
            ) : invoices.length === 0 ? (
              <EmptyState
                icon={<FileText className="h-5 w-5" />}
                title="No invoices yet"
                description="Invoices issued for your memberships will appear here."
              />
            ) : (
              <ul className="divide-y divide-[var(--border-hairline)]">
                {invoices.map((inv) => (
                  <li
                    key={inv.invoiceId}
                    className="flex items-center justify-between gap-2 py-3"
                  >
                    <div>
                      <p className="font-mono text-xs font-medium text-[var(--ink-primary)]">
                        {inv.invoiceNumber}
                      </p>
                      <p className="text-xs text-[var(--ink-muted)]">
                        {formatCalendarDate(inv.effectiveDate)}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 tabular-nums">
                      <span className="text-sm font-medium">
                        {formatMinorCurrency(inv.totalMinor, inv.currency)}
                      </span>
                      <Badge
                        tone={inv.status === 'paid' ? 'success' : 'warning'}
                      >
                        {inv.status}
                      </Badge>
                      <PdfDownloadButton
                        tenantId={tenantId}
                        target={{
                          kind: 'self_invoice',
                          invoiceId: inv.invoiceId,
                        }}
                        label="PDF"
                        mode="download"
                        variant="secondary"
                        size="sm"
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

export default function CustomerPortalPage() {
  const params = useParams<{ tenantId: string }>();
  const pathname = usePathname();
  const tenantId = String(params.tenantId ?? '');
  const { user, loading } = useAuth();
  const router = useRouter();

  React.useEffect(() => {
    if (!loading && !user) {
      const safeNext = sanitizeRedirectPath(pathname, '/workspaces');
      router.replace(`/sign-in?next=${encodeURIComponent(safeNext)}`);
    }
  }, [loading, user, router, pathname]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <Skeleton className="h-24 w-80" />
      </div>
    );
  }

  return (
    <TenantWorkspaceProvider tenantId={tenantId} actorUid={user.uid}>
      <CustomerPortalContent tenantId={tenantId} />
    </TenantWorkspaceProvider>
  );
}
