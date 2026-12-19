import {
  type PermissionCatalogEntry,
  registerProductPermissions,
} from '../../foundation/access-control/access-policy';

export const GYM_PRODUCT_KEY = 'gym';

export const GYM_PERMISSION_ENTRIES: readonly Omit<
  PermissionCatalogEntry,
  'productKey'
>[] = [
  {
    key: 'gym:settings:read',
    scope: 'tenant',
    delegable: true,
    description: 'Read gym product receipt configuration settings',
  },
  {
    key: 'gym:settings:write',
    scope: 'tenant',
    delegable: true,
    description:
      'Update gym product receipt configuration settings (tenant-wide)',
  },
];

export function registerGymPermissions(): void {
  registerProductPermissions(GYM_PRODUCT_KEY, GYM_PERMISSION_ENTRIES);
}
