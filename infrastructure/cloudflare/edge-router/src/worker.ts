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
};

export type EdgeRouteDecision =
  | { kind: 'proxy'; targetOrigin: string; cacheablePublic: boolean }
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
  env: EdgeRouterEnv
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
    return {
      kind: 'proxy',
      targetOrigin: env.API_ORIGIN,
      cacheablePublic: false,
    };
  }

  if (host === adminHost) {
    return {
      kind: 'proxy',
      targetOrigin: env.ADMIN_ORIGIN,
      cacheablePublic: false,
    };
  }

  if (host === portalHost) {
    return {
      kind: 'proxy',
      targetOrigin: env.PORTAL_ORIGIN,
      cacheablePublic: false,
    };
  }

  if (host === marketingHost) {
    return {
      kind: 'proxy',
      targetOrigin: env.WEBSITE_ORIGIN,
      cacheablePublic: true,
    };
  }

  return {
    kind: 'proxy',
    targetOrigin: env.WEBSITE_ORIGIN,
    cacheablePublic: true,
  };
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

const worker = {
  async fetch(request: Request, env: EdgeRouterEnv): Promise<Response> {
    const incomingUrl = new URL(request.url);
    const decision = resolveEdgeOrigin(incomingUrl.hostname, env);

    if (decision.kind === 'invalid_host') {
      return new Response('Bad Request', { status: decision.status });
    }

    if (decision.kind === 'reserved_corporate') {
      return new Response('Not Found', {
        status: decision.status,
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }

    const upstreamBase = new URL(decision.targetOrigin);
    const upstreamUrl = new URL(
      `${incomingUrl.pathname}${incomingUrl.search}`,
      upstreamBase.origin
    );
    const headers = buildUpstreamRequestHeaders(
      request.headers,
      incomingUrl.hostname.toLowerCase(),
      env.EDGE_ORIGIN_VERIFY_SECRET
    );
    headers.set('host', upstreamBase.host);

    const isBodyless = request.method === 'GET' || request.method === 'HEAD';
    const upstreamResponse = await fetch(upstreamUrl.toString(), {
      method: request.method,
      headers,
      body: isBodyless ? undefined : request.body,
      redirect: 'manual',
    });

    return upstreamResponse;
  },
};

export default worker;
