'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Layers } from 'lucide-react';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@saas/ui';

export default function TenantSectionPlaceholderPage() {
  const params = useParams<{ tenantId: string; slug: string[] }>();
  const tenantId = String(params.tenantId ?? '');
  const section = (params.slug ?? []).join(' / ');

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <div className="flex items-center gap-2 text-[var(--brand-primary)]">
          <Layers className="h-4 w-4" />
          <CardTitle className="capitalize">{section || 'Workspace section'}</CardTitle>
        </div>
        <CardDescription>
          Scheduled for Phase 7B after visual design approval of the Phase 7A
          tenant shell, dashboard, and customer directory.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3">
        <Button asChild size="sm">
          <Link href={`/t/${tenantId}`}>
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to overview
          </Link>
        </Button>
        <Button asChild variant="secondary" size="sm">
          <Link href={`/t/${tenantId}/customers`}>Open customer directory</Link>
        </Button>
      </CardContent>
    </Card>
  );
}
