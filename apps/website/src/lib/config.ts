import {
  buildTenantPortalEntryUrl,
  type DomainTopology,
  resolveDomainTopology,
} from '@saas/ui/domain-config';
import { getClientRuntimeConfig } from '@saas/ui/runtime-config';

export function getWebsiteDomainTopology(): DomainTopology {
  const runtime = getClientRuntimeConfig();
  return resolveDomainTopology({
    baseDomain:
      runtime.platformBaseDomain ||
      process.env.PLATFORM_PRIMARY_HOST ||
      undefined,
    parentDomain: runtime.platformParentDomain,
    tenantSubdomainBase: runtime.platformTenantSubdomainBase,
    protocol: runtime.platformProtocol,
    marketingOrigin: runtime.websiteUrl,
    adminOrigin: runtime.adminUrl,
    portalOrigin: runtime.portalUrl,
    apiOrigin: runtime.apiBaseUrl,
    extraReservedSubdomains: runtime.extraReservedSubdomains,
  });
}

export function getServerApiBaseUrl(): string {
  if (process.env.INTERNAL_API_BASE_URL?.trim()) {
    return process.env.INTERNAL_API_BASE_URL.trim().replace(/\/+$/, '');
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
