import Link from 'next/link';
import { Building2, ScrollText, Shield } from 'lucide-react';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@saas/ui';

export default function AdminHomePage() {
  return (
    <div className="min-h-screen bg-[var(--surface-canvas)] px-4 py-12 lg:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--brand-primary)] text-white">
              <Shield className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-[var(--ink-primary)]">
                Platform Administration Console
              </h1>
              <p className="text-xs text-[var(--ink-muted)]">
                Isolated control plane for tenant provisioning, lifecycle,
                subscriptions, and platform audit logs.
              </p>
            </div>
          </div>
          <Badge tone="neutral">apps/admin</Badge>
        </header>

        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Building2 className="h-4 w-4" />
                Tenants
              </CardTitle>
              <CardDescription>
                Provision tenants, manage lifecycle & manual subscriptions
              </CardDescription>
            </CardHeader>
            <CardContent className="text-xs text-[var(--ink-muted)]">
              Backed by <code className="font-mono">/v1/platform/tenants</code>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Shield className="h-4 w-4" />
                Platform Admins
              </CardTitle>
              <CardDescription>
                Fresh-auth & TOTP MFA protected operator management
              </CardDescription>
            </CardHeader>
            <CardContent className="text-xs text-[var(--ink-muted)]">
              Backed by <code className="font-mono">/v1/platform/admins</code>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ScrollText className="h-4 w-4" />
                Platform Audit
              </CardTitle>
              <CardDescription>
                Immutable operator action trail across tenants
              </CardDescription>
            </CardHeader>
            <CardContent className="text-xs text-[var(--ink-muted)]">
              Backed by <code className="font-mono">/v1/platform/audit</code>
            </CardContent>
          </Card>
        </div>

        <p className="text-xs text-[var(--ink-muted)]">
          Full Platform Admin screens will be implemented in Phase 7B following
          Phase 7A design approval.{' '}
          <Link href="/" className="underline">
            Refresh
          </Link>
        </p>
      </div>
    </div>
  );
}
