export const RUNTIME_CONFIG_SCRIPT_ID = '__saas-runtime-config__';

export type PublicRuntimeConfig = {
  platformBaseDomain?: string;
  platformParentDomain?: string;
  platformTenantSubdomainBase?: string;
  platformProtocol?: string;
  websiteUrl?: string;
  portalUrl?: string;
  adminUrl?: string;
  apiBaseUrl?: string;
  extraReservedSubdomains?: string;
  firebaseProjectId?: string;
  firebaseAuthDomain?: string;
  firebaseApiKey?: string;
  firebaseAuthEmulatorHost?: string;
};

let cachedBrowserConfig: PublicRuntimeConfig | null = null;

function firstNonEmpty(
  ...values: Array<string | undefined | null>
): string | undefined {
  for (const val of values) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return undefined;
}

function readGlobalProcessEnv(): Record<string, string | undefined> {
  const maybeProcess = (
    globalThis as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process;
  return maybeProcess?.env ?? {};
}

export function readPublicRuntimeConfigFromEnv(
  env: Record<string, string | undefined> = readGlobalProcessEnv()
): PublicRuntimeConfig {
  return {
    platformBaseDomain: firstNonEmpty(
      env.PLATFORM_BASE_DOMAIN,
      env.NEXT_PUBLIC_PLATFORM_BASE_DOMAIN
    ),
    platformParentDomain: firstNonEmpty(
      env.PLATFORM_PARENT_DOMAIN,
      env.NEXT_PUBLIC_PLATFORM_PARENT_DOMAIN
    ),
    platformTenantSubdomainBase: firstNonEmpty(
      env.PLATFORM_TENANT_SUBDOMAIN_BASE,
      env.NEXT_PUBLIC_PLATFORM_TENANT_SUBDOMAIN_BASE
    ),
    platformProtocol: firstNonEmpty(
      env.PLATFORM_PROTOCOL,
      env.NEXT_PUBLIC_PLATFORM_PROTOCOL
    ),
    websiteUrl: firstNonEmpty(
      env.PLATFORM_MARKETING_ORIGIN,
      env.NEXT_PUBLIC_WEBSITE_URL
    ),
    portalUrl: firstNonEmpty(
      env.PLATFORM_PORTAL_ORIGIN,
      env.NEXT_PUBLIC_PORTAL_URL
    ),
    adminUrl: firstNonEmpty(
      env.PLATFORM_ADMIN_ORIGIN,
      env.NEXT_PUBLIC_ADMIN_URL
    ),
    apiBaseUrl: firstNonEmpty(
      env.PLATFORM_API_ORIGIN,
      env.NEXT_PUBLIC_API_BASE_URL
    ),
    extraReservedSubdomains: firstNonEmpty(
      env.PLATFORM_EXTRA_RESERVED_SUBDOMAINS,
      env.NEXT_PUBLIC_PLATFORM_EXTRA_RESERVED_SUBDOMAINS
    ),
    firebaseProjectId: firstNonEmpty(
      env.FIREBASE_PROJECT_ID,
      env.NEXT_PUBLIC_FIREBASE_PROJECT_ID
    ),
    firebaseAuthDomain: firstNonEmpty(
      env.FIREBASE_AUTH_DOMAIN,
      env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
    ),
    firebaseApiKey: firstNonEmpty(
      env.FIREBASE_WEB_API_KEY,
      env.NEXT_PUBLIC_FIREBASE_API_KEY
    ),
    firebaseAuthEmulatorHost: firstNonEmpty(
      env.FIREBASE_AUTH_EMULATOR_HOST,
      env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST
    ),
  };
}

export function serializeRuntimeConfigJson(
  config: PublicRuntimeConfig
): string {
  return JSON.stringify(config)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function parseRuntimeConfigJson(raw: string): PublicRuntimeConfig {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object') {
      return parsed as PublicRuntimeConfig;
    }
  } catch {
    return {};
  }
  return {};
}

export function getClientRuntimeConfig(): PublicRuntimeConfig {
  if (typeof document !== 'undefined') {
    if (cachedBrowserConfig) {
      return cachedBrowserConfig;
    }
    const el = document.getElementById(RUNTIME_CONFIG_SCRIPT_ID);
    if (el?.textContent) {
      cachedBrowserConfig = parseRuntimeConfigJson(el.textContent);
      return cachedBrowserConfig;
    }
  }
  return readPublicRuntimeConfigFromEnv(readGlobalProcessEnv());
}

export function resetClientRuntimeConfigCacheForTests(): void {
  cachedBrowserConfig = null;
}
