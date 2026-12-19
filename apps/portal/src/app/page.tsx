'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Skeleton } from '@saas/ui';
import { useAuth } from '@/providers/auth-provider';

export default function PortalHomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  React.useEffect(() => {
    if (loading) {
      return;
    }
    router.replace(user ? '/workspaces' : '/sign-in');
  }, [user, loading, router]);

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm space-y-3">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-24 w-full" />
      </div>
    </div>
  );
}
