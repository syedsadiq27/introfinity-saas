import { resolveDomainTopology } from '@saas/ui/domain-config';
import { getClientRuntimeConfig } from '@saas/ui/runtime-config';

export function getPortalConfig() {
  const runtime = getClientRuntimeConfig();
  const domains = resolveDomainTopology({
    baseDomain: runtime.platformBaseDomain,
    parentDomain: runtime.platformParentDomain,
    tenantSubdomainBase: runtime.platformTenantSubdomainBase,
    protocol: runtime.platformProtocol,
    marketingOrigin: runtime.websiteUrl,
    adminOrigin: runtime.adminUrl,
    portalOrigin: runtime.portalUrl,
    apiOrigin: runtime.apiBaseUrl,
    extraReservedSubdomains: runtime.extraReservedSubdomains,
  });

  const projectId = runtime.firebaseProjectId || 'demo-fast-and-fit';

  return {
    domains,
    apiBaseUrl: domains.apiOrigin,
    websiteBaseUrl: domains.marketingOrigin,
    portalBaseUrl: domains.portalOrigin,
    firebase: {
      apiKey: runtime.firebaseApiKey || 'demo-local-api-key',
      authDomain: runtime.firebaseAuthDomain || `${projectId}.firebaseapp.com`,
      projectId,
    },
    firebaseAuthEmulatorHost:
      runtime.firebaseAuthEmulatorHost || '127.0.0.1:9099',
    isLocalEmulator:
      Boolean(runtime.firebaseAuthEmulatorHost) || !runtime.firebaseApiKey,
  };
}

export const portalConfig = {
  get domains() {
    return getPortalConfig().domains;
  },
  get apiBaseUrl() {
    return getPortalConfig().apiBaseUrl;
  },
  get websiteBaseUrl() {
    return getPortalConfig().websiteBaseUrl;
  },
  get portalBaseUrl() {
    return getPortalConfig().portalBaseUrl;
  },
  get firebase() {
    return getPortalConfig().firebase;
  },
  get firebaseAuthEmulatorHost() {
    return getPortalConfig().firebaseAuthEmulatorHost;
  },
  get isLocalEmulator() {
    return getPortalConfig().isLocalEmulator;
  },
};
