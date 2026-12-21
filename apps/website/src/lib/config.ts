import {
  buildTenantPortalEntryUrl,
  type DomainTopology,
  resolveDomainTopology,
} from '@saas/ui/domain-config';

export function getWebsiteDomainTopology(): DomainTopology {
  const baseDomain =
    process.env.NEXT_PUBLIC_PLATFORM_BASE_DOMAIN ||
    process.env.PLATFORM_BASE_DOMAIN ||
    process.env.PLATFORM_PRIMARY_HOST ||
    undefined;
  const parentDomain =
    process.env.NEXT_PUBLIC_PLATFORM_PARENT_DOMAIN ||
    process.env.PLATFORM_PARENT_DOMAIN ||
    undefined;
  const tenantSubdomainBase =
    process.env.NEXT_PUBLIC_PLATFORM_TENANT_SUBDOMAIN_BASE ||
    process.env.PLATFORM_TENANT_SUBDOMAIN_BASE ||
    undefined;
  const protocol =
    process.env.NEXT_PUBLIC_PLATFORM_PROTOCOL ||
    process.env.PLATFORM_PROTOCOL ||
    undefined;
  const extraReservedSubdomains =
    process.env.NEXT_PUBLIC_PLATFORM_EXTRA_RESERVED_SUBDOMAINS ||
    process.env.PLATFORM_EXTRA_RESERVED_SUBDOMAINS ||
    undefined;

  return resolveDomainTopology({
    baseDomain,
    parentDomain,
    tenantSubdomainBase,
    protocol,
    marketingOrigin:
      process.env.NEXT_PUBLIC_WEBSITE_URL ||
      process.env.PLATFORM_MARKETING_ORIGIN ||
      undefined,
    adminOrigin:
      process.env.NEXT_PUBLIC_ADMIN_URL ||
      process.env.PLATFORM_ADMIN_ORIGIN ||
      undefined,
    portalOrigin:
      process.env.NEXT_PUBLIC_PORTAL_URL ||
      process.env.PLATFORM_PORTAL_ORIGIN ||
      undefined,
    apiOrigin:
      process.env.NEXT_PUBLIC_API_BASE_URL ||
      process.env.PLATFORM_API_ORIGIN ||
      undefined,
    extraReservedSubdomains,
  });
}

export function getServerApiBaseUrl(): string {
  if (process.env.INTERNAL_API_BASE_URL?.trim()) {
    return process.env.INTERNAL_API_BASE_URL.trim().replace(/\/+$/, '');
  }
  if (process.env.NEXT_PUBLIC_API_BASE_URL?.trim()) {
    return process.env.NEXT_PUBLIC_API_BASE_URL.trim().replace(/\/+$/, '');
  }
  const topology = getWebsiteDomainTopology();
  return topology.baseDomain ? topology.apiOrigin : 'http://127.0.0.1:3001';
}

export function getBrowserApiBaseUrl(): string {
  return getWebsiteDomainTopology().apiOrigin;
}

export function getTenantPortalEntryUrl(tenantSlug: string): string {
  return buildTenantPortalEntryUrl(tenantSlug, getWebsiteDomainTopology());
}
