'use client';

import * as React from 'react';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { Skeleton } from '@saas/ui';
import { sanitizeRedirectPath } from '@saas/ui/domain-config';
import { TenantShell } from '@/components/tenant-shell';
import { useAuth } from '@/providers/auth-provider';
import { TenantWorkspaceProvider } from '@/providers/tenant-workspace-provider';

export default function TenantLayout({
  children,
}: {
  children: React.ReactNode;
}) {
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
        <div className="w-full max-w-md space-y-3">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-32 w-full" />
        </div>
      </div>
    );
  }

  return (
    <TenantWorkspaceProvider tenantId={tenantId} actorUid={user.uid}>
      <TenantShell>{children}</TenantShell>
    </TenantWorkspaceProvider>
  );
}
