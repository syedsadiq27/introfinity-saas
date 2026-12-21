import { resolveDomainTopology } from '@saas/ui/domain-config';
import { getClientRuntimeConfig } from '@saas/ui/runtime-config';

export function getAdminConfig() {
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
    adminBaseUrl: domains.adminOrigin,
    portalBaseUrl: domains.portalOrigin,
    websiteBaseUrl: domains.marketingOrigin,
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

export const adminConfig = {
  get domains() {
    return getAdminConfig().domains;
  },
  get apiBaseUrl() {
    return getAdminConfig().apiBaseUrl;
  },
  get adminBaseUrl() {
    return getAdminConfig().adminBaseUrl;
  },
  get portalBaseUrl() {
    return getAdminConfig().portalBaseUrl;
  },
  get websiteBaseUrl() {
    return getAdminConfig().websiteBaseUrl;
  },
  get firebase() {
    return getAdminConfig().firebase;
  },
  get firebaseAuthEmulatorHost() {
    return getAdminConfig().firebaseAuthEmulatorHost;
  },
  get isLocalEmulator() {
    return getAdminConfig().isLocalEmulator;
  },
};
