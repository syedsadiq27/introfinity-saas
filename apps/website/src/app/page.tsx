import Link from 'next/link';
import { ArrowRight, Building2, Dumbbell, Globe, ShieldCheck } from 'lucide-react';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@saas/ui';

export default function MarketingHomePage() {
  const portalUrl =
    process.env.NEXT_PUBLIC_PORTAL_URL || 'http://localhost:3002';

  return (
    <div className="min-h-screen bg-[var(--surface-canvas)]">
      <header className="border-b border-[var(--border-hairline)] bg-[var(--surface-card)]">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 lg:px-8">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--brand-primary)] text-white">
              <Dumbbell className="h-4 w-4" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-[var(--ink-primary)]">
              Athletic Ops
            </span>
          </div>
          <div className="flex items-center gap-3">
            <Button asChild variant="ghost" size="sm">
              <Link href="/sites/alpha-athletics">Tenant site preview</Link>
            </Button>
            <Button asChild size="sm">
              <a href={portalUrl}>
                Sign in to Portal
                <ArrowRight className="h-3.5 w-3.5" />
              </a>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-12 px-4 py-16 lg:px-8">
        <section className="max-w-2xl space-y-4">
          <Badge tone="brand">SaaS Marketing Boundary · apps/website</Badge>
          <h1 className="text-3xl font-semibold tracking-tight text-[var(--ink-primary)] sm:text-4xl">
            Multi-branch gym operations, memberships, and ledger-backed billing.
          </h1>
          <p className="text-base text-[var(--ink-secondary)]">
            Built for fitness operators running one flagship studio or twenty
            branches across currencies and timezones — with strict tenant
            isolation and verifiable financial integrity.
          </p>
        </section>

        <section className="grid gap-4 md:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-[var(--brand-primary)]" />
                Multi-Branch Isolation
              </CardTitle>
              <CardDescription>
                Branch-scoped staff RBAC, currencies, and local timezones.
              </CardDescription>
            </CardHeader>
            <CardContent className="text-xs text-[var(--ink-muted)]">
              Every customer, plan, membership, and invoice is scoped cleanly to
              its operating branch.
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[var(--brand-primary)]" />
                Auditable Billing Ledger
              </CardTitle>
              <CardDescription>
                Immutable invoices, credit provenance, and reconciliation.
              </CardDescription>
            </CardHeader>
            <CardContent className="text-xs text-[var(--ink-muted)]">
              Zero silent balance edits — every receivable, payment, credit
              note, and refund reconciles to the ledger.
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-[var(--brand-primary)]" />
                Tenant Public Sites Ready
              </CardTitle>
              <CardDescription>
                Distinct route boundary for branded gym websites.
              </CardDescription>
            </CardHeader>
            <CardContent className="text-xs text-[var(--ink-muted)]">
              Structured under <code className="font-mono">/sites/[tenantSlug]</code>{' '}
              for future custom-domain resolution and native public inquiry APIs.
            </CardContent>
          </Card>
        </section>
      </main>
    </div>
  );
}
