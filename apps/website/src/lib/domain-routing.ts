import { resolveCustomDomainSlug } from './public-api';

const PLATFORM_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  'website',
]);

export function normalizeRequestHost(hostHeader: string | null): string | null {
  if (!hostHeader) {
    return null;
  }
  const clean = hostHeader.trim().toLowerCase().replace(/:\d+$/, '');
  if (!clean || PLATFORM_HOSTS.has(clean)) {
    return null;
  }
  const configuredRoot = process.env.PLATFORM_PRIMARY_HOST?.trim().toLowerCase();
  if (configuredRoot && clean === configuredRoot) {
    return null;
  }
  return clean;
}

export async function resolveTenantSlugForHost(
  hostHeader: string | null
): Promise<string | null> {
  const normalized = normalizeRequestHost(hostHeader);
  if (!normalized) {
    return null;
  }
  return resolveCustomDomainSlug(normalized);
}
