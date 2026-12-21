'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { tenantQueryKeys, unwrapApiResponse } from '@saas/api-client';
import { REFERENCE_STALE_TIME_MS } from '@/lib/query-defaults';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

export function useTenantPermissions() {
  const { apiClient, user } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const contextQuery = useQuery({
    queryKey: keys.context(),
    enabled: Boolean(user),
    staleTime: REFERENCE_STALE_TIME_MS,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/context', {
          params: { path: { tenantId } },
        })
      ),
  });

  const effectivePermissionSet = React.useMemo(() => {
    const list = contextQuery.data?.membership.effectivePermissions;
    return list ? new Set(list) : null;
  }, [contextQuery.data]);

  const can = React.useCallback(
    (permission: string): boolean => {
      if (!effectivePermissionSet) {
        return false;
      }
      return effectivePermissionSet.has(permission);
    },
    [effectivePermissionSet]
  );

  const canAny = React.useCallback(
    (permissions: string[]): boolean => permissions.some((p) => can(p)),
    [can]
  );

  const getDefaultCallingCode = React.useCallback(
    (branchId?: string | null): string => {
      if (branchId) {
        const branch = contextQuery.data?.authorizedBranches.find(
          (b) => b.branchId === branchId
        );
        if (branch?.defaultCountryCallingCode) {
          return branch.defaultCountryCallingCode;
        }
      }
      return contextQuery.data?.tenant.defaultCountryCallingCode ?? '';
    },
    [contextQuery.data]
  );

  return {
    contextQuery,
    tenant: contextQuery.data?.tenant ?? null,
    enabledProducts: contextQuery.data?.enabledProducts ?? [],
    authorizedBranches: contextQuery.data?.authorizedBranches ?? [],
    subscriptionWarning: contextQuery.data?.subscriptionWarning ?? false,
    roleId: contextQuery.data?.membership.roleId ?? null,
    isOwner: contextQuery.data?.membership.isOwner ?? false,
    scope: contextQuery.data?.membership.scope ?? null,
    isResolved: Boolean(contextQuery.data),
    getDefaultCallingCode,
    can,
    canAny,
  };
}
