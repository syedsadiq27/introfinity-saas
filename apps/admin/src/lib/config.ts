import { resolveDomainTopology } from '@saas/ui/domain-config';

const domains = resolveDomainTopology({
  baseDomain: process.env.NEXT_PUBLIC_PLATFORM_BASE_DOMAIN || undefined,
  parentDomain: process.env.NEXT_PUBLIC_PLATFORM_PARENT_DOMAIN || undefined,
  tenantSubdomainBase:
    process.env.NEXT_PUBLIC_PLATFORM_TENANT_SUBDOMAIN_BASE || undefined,
  protocol: process.env.NEXT_PUBLIC_PLATFORM_PROTOCOL || undefined,
  marketingOrigin: process.env.NEXT_PUBLIC_WEBSITE_URL || undefined,
  adminOrigin: process.env.NEXT_PUBLIC_ADMIN_URL || undefined,
  portalOrigin: process.env.NEXT_PUBLIC_PORTAL_URL || undefined,
  apiOrigin: process.env.NEXT_PUBLIC_API_BASE_URL || undefined,
  extraReservedSubdomains:
    process.env.NEXT_PUBLIC_PLATFORM_EXTRA_RESERVED_SUBDOMAINS || undefined,
});

const projectId =
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'demo-fast-and-fit';

export const adminConfig = {
  domains,
  apiBaseUrl: domains.apiOrigin,
  adminBaseUrl: domains.adminOrigin,
  portalBaseUrl: domains.portalOrigin,
  websiteBaseUrl: domains.marketingOrigin,
  firebase: {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || 'demo-local-api-key',
    authDomain:
      process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||
      `${projectId}.firebaseapp.com`,
    projectId,
  },
  firebaseAuthEmulatorHost:
    process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099',
  isLocalEmulator:
    Boolean(process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST) ||
    !process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
};
