'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Layers } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@saas/ui';

export default function TenantSectionUnavailablePage() {
  const params = useParams<{ tenantId: string; slug: string[] }>();
  const tenantId = String(params.tenantId ?? '');
  const segments = params.slug ?? [];
  const section = segments.join(' / ');
  const isDataMovementRoute =
    segments[0] === 'imports' || segments[0] === 'exports';

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <div className="flex items-center gap-2 text-[var(--brand-primary)]">
          <Layers className="h-4 w-4" />
          <CardTitle className="capitalize">
            {isDataMovementRoute
              ? 'Restricted Capability'
              : section || 'Page Not Found'}
          </CardTitle>
        </div>
        <CardDescription>
          {isDataMovementRoute
            ? 'Bulk data imports and exports are performed exclusively by authorized platform administrators. Contact support for administrator-assisted onboarding or data portability requests.'
            : 'This workspace route is not available in the tenant portal.'}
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
