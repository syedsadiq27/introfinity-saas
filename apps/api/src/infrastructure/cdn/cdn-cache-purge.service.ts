import { Inject, Injectable, Optional } from '@nestjs/common';
import { writeStructuredLog } from '../../common/logger';
import { buildTenantPublicSiteUrl } from '../../config/domain-policy';
import type { AppEnv } from '../../config/env';
import { APP_ENV_TOKEN } from '../firebase/firebase.service';

export const CDN_HTTP_TRANSPORT_TOKEN = Symbol('CDN_HTTP_TRANSPORT_TOKEN');

export type CdnHttpTransport = (
  url: string,
  init: {
    method: 'POST';
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
  }
) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

const CDN_PURGE_TIMEOUT_MS = 5_000;

export function buildPublicWebsitePurgeUrls(params: {
  slug: string;
  domains?: ReadonlyArray<string | null | undefined>;
  topology: AppEnv['domainConfig'];
}): string[] {
  const cleanSlug = params.slug.trim().toLowerCase();
  if (!cleanSlug) {
    return [];
  }

  const urls = new Set<string>();
  const subdomainUrl = buildTenantPublicSiteUrl(cleanSlug, params.topology);
  urls.add(subdomainUrl.endsWith('/') ? subdomainUrl : `${subdomainUrl}/`);

  const marketingBase = params.topology.marketingOrigin.replace(/\/+$/, '');
  urls.add(`${marketingBase}/sites/${encodeURIComponent(cleanSlug)}`);

  const apiBase = params.topology.apiOrigin.replace(/\/+$/, '');
  urls.add(`${apiBase}/v1/public/sites/${encodeURIComponent(cleanSlug)}`);

  for (const rawDomain of params.domains ?? []) {
    const cleanDomain = rawDomain?.trim().toLowerCase();
    if (!cleanDomain) {
      continue;
    }
    urls.add(`${params.topology.protocol}://${cleanDomain}/`);
    urls.add(
      `${apiBase}/v1/public/sites/resolve?host=${encodeURIComponent(cleanDomain)}`
    );
  }

  return Array.from(urls);
}

@Injectable()
export class CdnCachePurgeService {
  constructor(
    @Inject(APP_ENV_TOKEN) private readonly env: AppEnv,
    @Optional()
    @Inject(CDN_HTTP_TRANSPORT_TOKEN)
    private readonly customTransport?: CdnHttpTransport
  ) {}

  async purgeTenantPublicWebsite(params: {
    slug: string;
    domains?: ReadonlyArray<string | null | undefined>;
  }): Promise<{ attempted: boolean; purgedCount: number }> {
    const config = this.env.cdnPurge;
    if (
      config.provider !== 'cloudflare' ||
      !config.cloudflareZoneId ||
      !config.cloudflareApiToken
    ) {
      return { attempted: false, purgedCount: 0 };
    }

    if (
      (this.env.appEnv === 'local' || this.env.appEnv === 'test') &&
      !this.customTransport
    ) {
      return { attempted: false, purgedCount: 0 };
    }

    const files = buildPublicWebsitePurgeUrls({
      slug: params.slug,
      domains: params.domains,
      topology: this.env.domainConfig,
    });
    if (files.length === 0) {
      return { attempted: false, purgedCount: 0 };
    }

    const transport: CdnHttpTransport =
      this.customTransport ?? ((url, init) => fetch(url, init));
    const endpoint = `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(config.cloudflareZoneId)}/purge_cache`;

    try {
      const response = await transport(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.cloudflareApiToken}`,
        },
        body: JSON.stringify({ files }),
        signal: AbortSignal.timeout(CDN_PURGE_TIMEOUT_MS),
      });
      if (!response.ok) {
        writeStructuredLog('warn', 'cdn_purge_failed', {
          provider: config.provider,
          statusCode: response.status,
          urlCount: files.length,
        });
        return { attempted: true, purgedCount: 0 };
      }
      return { attempted: true, purgedCount: files.length };
    } catch {
      writeStructuredLog('warn', 'cdn_purge_network_error', {
        provider: config.provider,
        urlCount: files.length,
      });
      return { attempted: true, purgedCount: 0 };
    }
  }
}
