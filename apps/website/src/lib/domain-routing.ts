import {
  DOMAIN_UNAVAILABLE_PATH,
  type DomainTopology,
  parseRequestHostHeader,
  resolveWebsiteHostRouteAction,
  type WebsiteRouteAction,
} from '@saas/ui/domain-config';
import { getWebsiteDomainTopology } from './config';
import { resolveCustomDomainSlug } from './public-api';

export { DOMAIN_UNAVAILABLE_PATH, type WebsiteRouteAction };

export function normalizeRequestHost(hostHeader: string | null): string | null {
  return parseRequestHostHeader(hostHeader);
}

export async function resolveWebsiteRouteAction(params: {
  hostHeader: string | null;
  pathname: string;
  search?: string;
  topology?: DomainTopology;
  allowLocalhostSubdomains?: boolean;
  resolveCustomDomain?: (host: string) => Promise<string | null>;
}): Promise<WebsiteRouteAction> {
  return resolveWebsiteHostRouteAction({
    hostHeader: params.hostHeader,
    pathname: params.pathname,
    search: params.search,
    topology: params.topology ?? getWebsiteDomainTopology(),
    allowLocalhostSubdomains:
      params.allowLocalhostSubdomains ?? process.env.NODE_ENV !== 'production',
    resolveCustomDomain: params.resolveCustomDomain ?? resolveCustomDomainSlug,
  });
}
