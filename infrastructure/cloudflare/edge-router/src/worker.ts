export type EdgeRouterEnv = {
  BASE_DOMAIN: string;
  PARENT_DOMAIN: string;
  MARKETING_HOST: string;
  ADMIN_HOST: string;
  PORTAL_HOST: string;
  API_HOST: string;
  WEBSITE_ORIGIN: string;
  ADMIN_ORIGIN: string;
  PORTAL_ORIGIN: string;
  API_ORIGIN: string;
  EDGE_ORIGIN_VERIFY_SECRET: string;
  ENABLE_WORKER_EDGE_CACHE?: string;
};

export type EdgeRouteDecision =
  | {
      kind: 'proxy';
      surface: 'api' | 'admin' | 'portal' | 'website';
      targetOrigin: string;
      cacheablePublic: boolean;
    }
  | { kind: 'reserved_corporate'; status: 404 }
  | { kind: 'invalid_host'; status: 400 };

const HOST_VALID_RE =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function normalizeIncomingEdgeHost(
  rawHost: string | null
): string | null {
  if (!rawHost) {
    return null;
  }
  const clean = rawHost
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '')
    .replace(/\.$/, '');
  if (!clean || !HOST_VALID_RE.test(clean)) {
    return null;
  }
  return clean;
}

export function resolveEdgeOrigin(
  rawHost: string | null,
  env: EdgeRouterEnv,
  pathname: string = '/'
): EdgeRouteDecision {
  const host = normalizeIncomingEdgeHost(rawHost);
  if (!host) {
    return { kind: 'invalid_host', status: 400 };
  }

  const parentDomain = env.PARENT_DOMAIN.trim().toLowerCase();
  const marketingHost = env.MARKETING_HOST.trim().toLowerCase();
  const adminHost = env.ADMIN_HOST.trim().toLowerCase();
  const portalHost = env.PORTAL_HOST.trim().toLowerCase();
  const apiHost = env.API_HOST.trim().toLowerCase();

  if (
    parentDomain &&
    parentDomain !== marketingHost &&
    (host === parentDomain || host === `www.${parentDomain}`)
  ) {
    return { kind: 'reserved_corporate', status: 404 };
  }

  if (host === apiHost) {
    const isPublicApiReadPath = pathname.startsWith('/v1/public/sites/');
    return {
      kind: 'proxy',
      surface: 'api',
      targetOrigin: env.API_ORIGIN,
      cacheablePublic: isPublicApiReadPath,
    };
  }

  if (host === adminHost) {
    return {
      kind: 'proxy',
      surface: 'admin',
      targetOrigin: env.ADMIN_ORIGIN,
      cacheablePublic: false,
    };
  }

  if (host === portalHost) {
    return {
      kind: 'proxy',
      surface: 'portal',
      targetOrigin: env.PORTAL_ORIGIN,
      cacheablePublic: false,
    };
  }

  if (host === marketingHost) {
    return {
      kind: 'proxy',
      surface: 'website',
      targetOrigin: env.WEBSITE_ORIGIN,
      cacheablePublic: true,
    };
  }

  return {
    kind: 'proxy',
    surface: 'website',
    targetOrigin: env.WEBSITE_ORIGIN,
    cacheablePublic: true,
  };
}

export function buildEdgeCacheKey(params: {
  originalHost: string;
  pathname: string;
  search: string;
  method: string;
  decision: EdgeRouteDecision;
}): string | null {
  if (params.decision.kind !== 'proxy' || !params.decision.cacheablePublic) {
    return null;
  }
  const upperMethod = params.method.toUpperCase();
  if (upperMethod !== 'GET' && upperMethod !== 'HEAD') {
    return null;
  }
  const normalizedHost = normalizeIncomingEdgeHost(params.originalHost);
  if (!normalizedHost) {
    return null;
  }
  const normalizedPath = params.pathname.startsWith('/')
    ? params.pathname
    : `/${params.pathname}`;
  return `https://${normalizedHost}${normalizedPath}${params.search}`;
}

export function isResponseEligibleForHostCache(
  status: number,
  cacheControlHeader: string | null
): boolean {
  if (status !== 200) {
    return false;
  }
  const cc = (cacheControlHeader ?? '').toLowerCase();
  if (!cc.includes('public')) {
    return false;
  }
  if (
    cc.includes('private') ||
    cc.includes('no-store') ||
    cc.includes('no-cache')
  ) {
    return false;
  }
  return cc.includes('s-maxage=') || cc.includes('max-age=');
}

export function buildUpstreamRequestHeaders(
  incomingHeaders: Headers,
  originalHost: string,
  originVerifySecret: string
): Headers {
  const headers = new Headers(incomingHeaders);
  headers.delete('x-edge-origin-secret');
  headers.set('x-forwarded-host', originalHost);
  headers.set('x-forwarded-proto', 'https');
  if (originVerifySecret) {
    headers.set('x-edge-origin-secret', originVerifySecret);
  }
  return headers;
}

export function buildEdgeFetchInit(params: {
  method: string;
  headers: Headers;
  body: BodyInit | null | undefined;
}): RequestInit & { cf?: Record<string, unknown> } {
  const isBodyless =
    params.method.toUpperCase() === 'GET' ||
    params.method.toUpperCase() === 'HEAD';
  return {
    method: params.method,
    headers: params.headers,
    body: isBodyless ? undefined : params.body,
    redirect: 'manual',
    cf: {
      cacheEverything: false,
      cacheTtl: 0,
    },
  };
}

type EdgeCacheStorage = {
  default?: {
    match(req: Request): Promise<Response | undefined>;
    put(req: Request, res: Response): Promise<void>;
  };
};

const worker = {
  async fetch(
    request: Request,
    env: EdgeRouterEnv,
    ctx?: { waitUntil(promise: Promise<unknown>): void }
  ): Promise<Response> {
    const incomingUrl = new URL(request.url);
    const originalHost = incomingUrl.hostname.toLowerCase();
    const decision = resolveEdgeOrigin(originalHost, env, incomingUrl.pathname);

    if (decision.kind === 'invalid_host') {
      return new Response('Bad Request', {
        status: decision.status,
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }

    if (decision.kind === 'reserved_corporate') {
      return new Response('Not Found', {
        status: decision.status,
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }

    const cacheKey = buildEdgeCacheKey({
      originalHost,
      pathname: incomingUrl.pathname,
      search: incomingUrl.search,
      method: request.method,
      decision,
    });
    const edgeCache =
      env.ENABLE_WORKER_EDGE_CACHE === 'true'
        ? (globalThis as unknown as { caches?: EdgeCacheStorage }).caches
            ?.default
        : undefined;
    const cacheRequest = cacheKey
      ? new Request(cacheKey, { method: 'GET' })
      : null;

    if (edgeCache && cacheRequest && request.method.toUpperCase() === 'GET') {
      const cached = await edgeCache.match(cacheRequest);
      if (cached && cached.headers.get('x-edge-cache-host') === originalHost) {
        return cached;
      }
    }

    const upstreamBase = new URL(decision.targetOrigin);
    const upstreamUrl = new URL(
      `${incomingUrl.pathname}${incomingUrl.search}`,
      upstreamBase.origin
    );
    const headers = buildUpstreamRequestHeaders(
      request.headers,
      originalHost,
      env.EDGE_ORIGIN_VERIFY_SECRET
    );
    headers.set('host', upstreamBase.host);

    const upstreamResponse = await fetch(
      upstreamUrl.toString(),
      buildEdgeFetchInit({
        method: request.method,
        headers,
        body: request.body,
      })
    );

    const responseHeaders = new Headers(upstreamResponse.headers);
    if (decision.cacheablePublic) {
      const existingVary = responseHeaders.get('vary');
      if (!existingVary) {
        responseHeaders.set('Vary', 'Host');
      } else if (!existingVary.toLowerCase().includes('host')) {
        responseHeaders.set('Vary', `${existingVary}, Host`);
      }
      responseHeaders.set('x-edge-cache-host', originalHost);
    } else if (!responseHeaders.has('cache-control')) {
      responseHeaders.set('Cache-Control', 'private, no-store');
    }

    const finalResponse = new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });

    if (
      edgeCache &&
      cacheRequest &&
      request.method.toUpperCase() === 'GET' &&
      isResponseEligibleForHostCache(
        finalResponse.status,
        finalResponse.headers.get('cache-control')
      )
    ) {
      const storePromise = edgeCache.put(cacheRequest, finalResponse.clone());
      if (ctx) {
        ctx.waitUntil(storePromise);
      } else {
        await storePromise;
      }
    }

    return finalResponse;
  },
};

export default worker;
