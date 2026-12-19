import {
  type PermissionCatalogEntry,
  registerTenantPermissions,
} from '../foundation/access-control/access-policy';

export const BUSINESS_PERMISSION_ENTRIES: readonly PermissionCatalogEntry[] = [
  {
    key: 'tenant:branches:read',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description: 'View business branches within authorized scope',
  },
  {
    key: 'tenant:branches:write',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Create, update, archive, or reactivate business branches within authorized scope',
  },
];

export function registerBusinessPermissions(): void {
  registerTenantPermissions(BUSINESS_PERMISSION_ENTRIES);
}
