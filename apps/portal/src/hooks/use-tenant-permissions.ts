'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { tenantQueryKeys, unwrapApiResponse } from '@saas/api-client';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

export function useTenantPermissions() {
  const { apiClient, user } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const meQuery = useQuery({
    queryKey: ['me', user?.uid ?? 'anon'],
    enabled: Boolean(user),
    queryFn: async () => unwrapApiResponse(await apiClient.GET('/v1/me')),
  });

  const membership = React.useMemo(
    () => meQuery.data?.tenants.find((t) => t.tenantId === tenantId)?.staff ?? null,
    [meQuery.data, tenantId]
  );

  const roleId = membership?.roleId ?? null;
  const isOwner = roleId === 'owner';

  const rolesQuery = useQuery({
    queryKey: keys.roles(),
    enabled: Boolean(user) && Boolean(roleId) && !isOwner,
    retry: false,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/roles', {
          params: { path: { tenantId }, query: { limit: 100 } },
        })
      ),
  });

  const resolvedPermissions = React.useMemo(() => {
    if (isOwner) {
      return null;
    }
    if (!rolesQuery.data || !roleId) {
      return null;
    }
    const role = rolesQuery.data.data.find((r) => r.roleId === roleId);
    return role ? new Set(role.permissions) : null;
  }, [isOwner, rolesQuery.data, roleId]);

  const can = React.useCallback(
    (permission: string): boolean => {
      if (isOwner) {
        return true;
      }
      if (!resolvedPermissions) {
        return true;
      }
      return resolvedPermissions.has(permission);
    },
    [isOwner, resolvedPermissions]
  );

  const canAny = React.useCallback(
    (permissions: string[]): boolean => permissions.some((p) => can(p)),
    [can]
  );

  return {
    roleId,
    isOwner,
    isResolved: isOwner || resolvedPermissions !== null,
    can,
    canAny,
  };
}
