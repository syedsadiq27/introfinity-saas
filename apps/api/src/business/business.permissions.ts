import {
  type PermissionCatalogEntry,
  registerTenantPermissions,
} from '../foundation/access-control/access-policy';
import { BILLING_PERMISSION_ENTRIES } from './billing/billing.permissions';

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
  {
    key: 'tenant:catalog:read',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'View branch product, service, and fee catalog items within authorized branch scope',
  },
  {
    key: 'tenant:catalog:write',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Create, update, activate, or deactivate branch product, service, and fee catalog items within authorized branch scope',
  },
  {
    key: 'tenant:customers:read',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description: 'View business customers within authorized branch scope',
  },
  {
    key: 'tenant:customers:write',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Create, update, archive, restore, manage photos, and manage portal identity links for business customers within authorized branch scope',
  },
  {
    key: 'tenant:notifications:read',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'View tenant notification settings, message templates, and customer communication history within authorized branch scope',
  },
  {
    key: 'tenant:notifications:send',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Preview and initiate manual WhatsApp messages, generate short-lived document share links, and dispatch or retry automated notifications within authorized branch scope',
  },
  {
    key: 'tenant:website:read',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'View public website configuration, visibility controls, and live preview',
  },
  {
    key: 'tenant:website:write',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Edit public website branding, content, media, and publish or unpublish the tenant website',
  },
  {
    key: 'tenant:inquiries:read',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'View website, walk-in, and telephone prospect inquiries within authorized branch scope',
  },
  {
    key: 'tenant:inquiries:write',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Record walk-in or telephone inquiries, update follow-ups, log communications, and convert inquiries within authorized branch scope',
  },
  ...BILLING_PERMISSION_ENTRIES,
];

export function registerBusinessPermissions(): void {
  registerTenantPermissions(BUSINESS_PERMISSION_ENTRIES);
}
