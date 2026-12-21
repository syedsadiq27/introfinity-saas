'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Dumbbell,
  FileText,
  LogOut,
  MapPin,
  Phone,
  User,
} from 'lucide-react';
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
  formatStatusLabel,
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
  const tenantName = profileQuery.data?.tenantName;
  const branch = profileQuery.data?.branch;
  const memberships = membershipsQuery.data?.data ?? [];
  const invoices = invoicesQuery.data?.data ?? [];

  const totalOpenBalanceByCurrency = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const inv of invoices) {
      if (inv.balanceDueMinor > 0 && inv.status !== 'void') {
        map.set(inv.currency, (map.get(inv.currency) ?? 0) + inv.balanceDueMinor);
      }
    }
    return Array.from(map.entries());
  }, [invoices]);

  return (
    <div className="min-h-screen bg-[var(--surface-canvas)]">
      <header className="sticky top-0 z-20 border-b border-[var(--border-hairline)] bg-[var(--surface-card)]">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-2 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--brand-primary)] text-white">
              <Dumbbell className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[var(--ink-primary)]">
                {tenantName || 'Member Portal'}
              </p>
              {tenantName ? (
                <p className="truncate text-[11px] text-[var(--ink-muted)]">
                  Member Portal
                </p>
              ) : null}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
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
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight text-[var(--ink-primary)]">
                <User className="h-4 w-4 shrink-0 text-[var(--brand-primary)]" />
                {profileQuery.isLoading ? (
                  <Skeleton className="h-6 w-44" />
                ) : (
                  <span className="truncate">
                    {customer?.fullName ?? 'Member Profile'}
                  </span>
                )}
              </h1>
              <CardDescription className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                {customer?.phone ? (
                  <span className="font-mono">{customer.phone}</span>
                ) : null}
                {customer?.email ? <span>{customer.email}</span> : null}
              </CardDescription>
            </div>

            {totalOpenBalanceByCurrency.length > 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2 text-right">
                <p className="text-[11px] font-medium text-amber-800">
                  Balance Due
                </p>
                <div className="text-base font-semibold tabular-nums text-amber-950">
                  {totalOpenBalanceByCurrency.map(([currency, amount]) => (
                    <div key={currency}>
                      {formatMinorCurrency(amount, currency)}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </CardHeader>

          {branch ? (
            <CardContent className="border-t border-[var(--border-hairline)] pt-4">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[var(--ink-secondary)]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-primary)]">
                  <MapPin className="h-3.5 w-3.5 text-[var(--brand-primary)]" />
                  {branch.name}
                  {branch.location ? ` · ${branch.location}` : ''}
                </span>
                {branch.phone ? (
                  <a
                    href={`tel:${branch.phone}`}
                    className="inline-flex items-center gap-1.5 font-mono text-[var(--brand-primary)] hover:underline"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    {branch.phone}
                  </a>
                ) : null}
              </div>
            </CardContent>
          ) : null}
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
                {memberships.map((m) => {
                  const isExpiringSoon =
                    m.effectiveStatus === 'active' &&
                    m.daysRemaining >= 0 &&
                    m.daysRemaining <= 7;
                  return (
                    <li
                      key={m.membershipId}
                      className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[var(--ink-primary)]">
                          {m.planSnapshot.name}
                        </p>
                        <p className="text-xs text-[var(--ink-muted)]">
                          {formatCalendarDate(m.startDate)} –{' '}
                          {formatCalendarDate(m.endDate)}
                        </p>
                        {isExpiringSoon ? (
                          <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-amber-700">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            {m.daysRemaining === 0
                              ? 'Expires today — contact your branch to renew'
                              : `Expires in ${m.daysRemaining} ${m.daysRemaining === 1 ? 'day' : 'days'}`}
                          </p>
                        ) : m.effectiveStatus === 'active' ? (
                          <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                            {m.daysRemaining} days remaining
                          </p>
                        ) : null}
                      </div>
                      <Badge
                        className="whitespace-nowrap"
                        tone={
                          isExpiringSoon
                            ? 'warning'
                            : m.effectiveStatus === 'active'
                              ? 'success'
                              : 'neutral'
                        }
                      >
                        {m.effectiveStatus === 'active' && m.daysRemaining === 0
                          ? 'Expires Today'
                          : formatStatusLabel(m.effectiveStatus)}
                      </Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>My Invoices</CardTitle>
            <CardDescription>
              Billing history, paid totals, and open balances
            </CardDescription>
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
                {invoices.map((inv) => {
                  const paidMinor = Math.max(
                    0,
                    inv.totalMinor - inv.balanceDueMinor
                  );
                  return (
                    <li
                      key={inv.invoiceId}
                      className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-medium text-[var(--ink-primary)]">
                          {inv.invoiceNumber}
                        </p>
                        <p className="text-xs text-[var(--ink-muted)]">
                          Issued {formatCalendarDate(inv.effectiveDate)} · Due{' '}
                          {formatCalendarDate(inv.dueDate)}
                        </p>
                        <p className="mt-1 text-xs tabular-nums text-[var(--ink-secondary)]">
                          Paid {formatMinorCurrency(paidMinor, inv.currency)}
                          {inv.balanceDueMinor > 0 ? (
                            <span className="ml-2 font-medium text-amber-700">
                              · Balance due{' '}
                              {formatMinorCurrency(
                                inv.balanceDueMinor,
                                inv.currency
                              )}
                            </span>
                          ) : null}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 tabular-nums">
                        <span className="text-sm font-medium">
                          {formatMinorCurrency(inv.totalMinor, inv.currency)}
                        </span>
                        <Badge
                          className="whitespace-nowrap"
                          tone={
                            inv.status === 'paid'
                              ? 'success'
                              : inv.status === 'void'
                                ? 'neutral'
                                : 'warning'
                          }
                        >
                          {formatStatusLabel(inv.status)}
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
                  );
                })}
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
