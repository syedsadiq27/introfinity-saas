import Link from 'next/link';
import { ArrowLeft, Dumbbell, Globe } from 'lucide-react';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@saas/ui';

export default async function TenantPublicSitePage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;

  return (
    <div className="min-h-screen bg-[var(--surface-canvas)] px-4 py-12 lg:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex items-center justify-between gap-4">
          <Badge tone="brand">
            <Globe className="h-3 w-3" />
            Tenant Public Site Boundary
          </Badge>
          <Button asChild variant="ghost" size="sm">
            <Link href="/">
              <ArrowLeft className="h-3.5 w-3.5" />
              SaaS Marketing Home
            </Link>
          </Button>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Dumbbell className="h-5 w-5 text-[var(--brand-primary)]" />
              <span className="font-mono">{tenantSlug}</span>
            </CardTitle>
            <CardDescription>
              Dedicated tenant-facing public website route boundary prepared for
              tenant-specific branding, custom domains, and native backend
              public inquiry endpoints.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-sm text-[var(--ink-secondary)]">
            No temporary <code className="font-mono">mailto:</code> or external
            webhook workarounds are wired here; public catalog and inquiry
            submission will connect directly to dedicated backend endpoints when
            introduced.
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
