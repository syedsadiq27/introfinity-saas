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
  {
    key: 'gym:plans:read',
    scope: 'tenant',
    delegable: true,
    description: 'Read gym membership plans within authorized branch scope',
  },
  {
    key: 'gym:plans:write',
    scope: 'tenant',
    delegable: true,
    description:
      'Create, update, archive, or reactivate gym membership plans within authorized scope',
  },
  {
    key: 'gym:memberships:read',
    scope: 'tenant',
    delegable: true,
    description:
      'Read gym customer memberships and membership history within authorized branch scope',
  },
  {
    key: 'gym:memberships:write',
    scope: 'tenant',
    delegable: true,
    description:
      'Enroll, renew, and cancel gym customer memberships within authorized branch scope',
  },
  {
    key: 'gym:memberships:override_restart',
    scope: 'tenant',
    delegable: true,
    description:
      'Restart an unexpired gym membership from today when remaining membership days would be forfeited',
  },
  {
    key: 'gym:memberships:activate_unpaid',
    scope: 'tenant',
    delegable: true,
    description:
      'Activate a gym membership with zero initial payment (requires mandatory reason and audit trail)',
  },
  {
    key: 'gym:memberships:grant_complimentary',
    scope: 'tenant',
    delegable: true,
    description:
      'Grant a complimentary (100% waived) gym membership (requires mandatory reason and audit trail)',
  },
];

export function registerGymPermissions(): void {
  registerProductPermissions(GYM_PRODUCT_KEY, GYM_PERMISSION_ENTRIES);
}
