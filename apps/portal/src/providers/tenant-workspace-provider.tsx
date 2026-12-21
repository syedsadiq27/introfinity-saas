'use client';

import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  DEFAULT_GC_TIME_MS,
  OPERATIONAL_STALE_TIME_MS,
} from '@/lib/query-defaults';

type TenantWorkspaceContextValue = {
  tenantId: string;
  selectedBranchId: string | null;
  setSelectedBranchId: (branchId: string | null) => void;
};

const TenantWorkspaceContext =
  React.createContext<TenantWorkspaceContextValue | null>(null);

export function TenantWorkspaceProvider({
  tenantId,
  actorUid,
  children,
}: {
  tenantId: string;
  actorUid: string;
  children: React.ReactNode;
}) {
  const [selectedBranchId, setSelectedBranchId] = React.useState<string | null>(
    null
  );

  const queryClient = React.useMemo(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: OPERATIONAL_STALE_TIME_MS,
            gcTime: DEFAULT_GC_TIME_MS,
            refetchOnWindowFocus: false,
            refetchOnReconnect: false,
            retry: (failureCount, error) => {
              const status =
                error && typeof error === 'object' && 'status' in error
                  ? Number((error as { status?: unknown }).status)
                  : 0;
              if (status >= 400 && status < 500) {
                return false;
              }
              return failureCount < 1;
            },
          },
        },
      }),
    [tenantId, actorUid]
  );

  React.useEffect(() => {
    setSelectedBranchId(null);
    return () => {
      queryClient.clear();
    };
  }, [queryClient]);

  const value = React.useMemo<TenantWorkspaceContextValue>(
    () => ({
      tenantId,
      selectedBranchId,
      setSelectedBranchId,
    }),
    [tenantId, selectedBranchId]
  );

  return (
    <QueryClientProvider client={queryClient}>
      <TenantWorkspaceContext.Provider value={value}>
        {children}
      </TenantWorkspaceContext.Provider>
    </QueryClientProvider>
  );
}

export function useTenantWorkspace(): TenantWorkspaceContextValue {
  const ctx = React.useContext(TenantWorkspaceContext);
  if (!ctx) {
    throw new Error(
      'useTenantWorkspace must be used within TenantWorkspaceProvider'
    );
  }
  return ctx;
}
