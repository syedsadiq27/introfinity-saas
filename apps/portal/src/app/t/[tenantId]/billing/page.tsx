'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { ErrorAlert, Skeleton } from '@saas/ui';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { getFirstPermittedBillingHref } from '@/lib/navigation';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

export default function BillingIndexPage() {
  const router = useRouter();
  const { tenantId } = useTenantWorkspace();
  const { isResolved, can, canAny } = useTenantPermissions();

  const targetHref = isResolved
    ? getFirstPermittedBillingHref(tenantId, can, canAny)
    : null;

  React.useEffect(() => {
    if (targetHref) {
      router.replace(targetHref);
    }
  }, [targetHref, router]);

  if (!isResolved || targetHref) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <ErrorAlert
      title="Access restricted"
      message="You do not have permission to view billing records in this workspace."
    />
  );
}
