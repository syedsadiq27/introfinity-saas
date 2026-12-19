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
  {
    key: 'gym:customers:read',
    scope: 'tenant',
    delegable: true,
    description:
      'Read gym-specific customer profile attributes within authorized branch scope',
  },
  {
    key: 'gym:customers:write',
    scope: 'tenant',
    delegable: true,
    description:
      'Update gym-specific customer profile attributes within authorized branch scope',
  },
  {
    key: 'gym:health_notes:read',
    scope: 'tenant',
    delegable: true,
    description:
      'Read sensitive gym customer health notes within authorized branch scope',
  },
  {
    key: 'gym:health_notes:write',
    scope: 'tenant',
    delegable: true,
    description:
      'Update sensitive gym customer health notes within authorized branch scope',
  },
];

export function registerGymPermissions(): void {
  registerProductPermissions(GYM_PRODUCT_KEY, GYM_PERMISSION_ENTRIES);
}
