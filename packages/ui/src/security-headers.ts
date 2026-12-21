import { type DomainTopology, resolveDomainTopology } from './domain-config';

export function resolveDomainTopologyFromNextEnv(
  env: Record<string, string | undefined>
): DomainTopology {
  const protocolRaw =
    env.PLATFORM_PROTOCOL || env.NEXT_PUBLIC_PLATFORM_PROTOCOL;
  const protocol =
    protocolRaw === 'http' || protocolRaw === 'https' ? protocolRaw : undefined;

  return resolveDomainTopology({
    baseDomain:
      env.PLATFORM_BASE_DOMAIN || env.NEXT_PUBLIC_PLATFORM_BASE_DOMAIN,
    parentDomain:
      env.PLATFORM_PARENT_DOMAIN || env.NEXT_PUBLIC_PLATFORM_PARENT_DOMAIN,
    tenantSubdomainBase:
      env.PLATFORM_TENANT_SUBDOMAIN_BASE ||
      env.NEXT_PUBLIC_PLATFORM_TENANT_SUBDOMAIN_BASE,
    protocol,
    marketingOrigin:
      env.PLATFORM_MARKETING_ORIGIN || env.NEXT_PUBLIC_WEBSITE_URL,
    adminOrigin: env.PLATFORM_ADMIN_ORIGIN || env.NEXT_PUBLIC_ADMIN_URL,
    portalOrigin: env.PLATFORM_PORTAL_ORIGIN || env.NEXT_PUBLIC_PORTAL_URL,
    apiOrigin: env.PLATFORM_API_ORIGIN || env.NEXT_PUBLIC_API_BASE_URL,
  });
}

export type WebAppSurface = 'website' | 'portal' | 'admin';

export type NextSecurityHeader = {
  key: string;
  value: string;
};

const FIREBASE_AUTH_CONNECT_ORIGINS = [
  'https://identitytoolkit.googleapis.com',
  'https://securetoken.googleapis.com',
  'https://www.googleapis.com',
];

function uniqueTokens(tokens: readonly string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokens) {
    const clean = token.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out.join(' ');
}

export function buildContentSecurityPolicy(params: {
  app: WebAppSurface;
  topology: DomainTopology;
  isProduction: boolean;
}): string {
  const { app, topology, isProduction } = params;
  const isHttpsProd = isProduction && topology.protocol === 'https';

  const scriptSrc = isProduction
    ? ["'self'", "'unsafe-inline'"]
    : ["'self'", "'unsafe-inline'", "'unsafe-eval'"];

  const connectSrc = ["'self'", topology.apiOrigin];
  if (app === 'portal' || app === 'admin') {
    connectSrc.push(...FIREBASE_AUTH_CONNECT_ORIGINS);
  }
  if (!isHttpsProd) {
    connectSrc.push(
      'http://127.0.0.1:9099',
      'http://localhost:9099',
      'http://127.0.0.1:3001',
      'http://localhost:3001',
      'http://127.0.0.1:*',
      'http://localhost:*',
      'ws://localhost:*',
      'ws://127.0.0.1:*'
    );
  }

  const imgSrc = ["'self'", 'data:', 'blob:', topology.apiOrigin];
  if (!isHttpsProd) {
    imgSrc.push(
      'http://localhost:3001',
      'http://127.0.0.1:3001',
      'http://localhost:*',
      'http://127.0.0.1:*'
    );
  }

  const directives = [
    "default-src 'self'",
    `script-src ${uniqueTokens(scriptSrc)}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${uniqueTokens(imgSrc)}`,
    "font-src 'self' data:",
    `connect-src ${uniqueTokens(connectSrc)}`,
    "frame-ancestors 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];

  if (isHttpsProd) {
    directives.push('upgrade-insecure-requests');
  }

  return directives.join('; ');
}

export function buildWebAppSecurityHeaders(params: {
  app: WebAppSurface;
  topology: DomainTopology;
  isProduction: boolean;
}): NextSecurityHeader[] {
  const { app, topology, isProduction } = params;
  const enableHsts = isProduction && topology.protocol === 'https';

  const headers: NextSecurityHeader[] = [
    {
      key: 'Content-Security-Policy',
      value: buildContentSecurityPolicy({ app, topology, isProduction }),
    },
    {
      key: 'X-Frame-Options',
      value: 'DENY',
    },
    {
      key: 'X-Content-Type-Options',
      value: 'nosniff',
    },
    {
      key: 'Referrer-Policy',
      value:
        app === 'admin' ? 'no-referrer' : 'strict-origin-when-cross-origin',
    },
    {
      key: 'Permissions-Policy',
      value:
        'camera=(), microphone=(), geolocation=(), payment=(), interest-cohort=()',
    },
    {
      key: 'Cross-Origin-Opener-Policy',
      value: 'same-origin',
    },
  ];

  if (enableHsts) {
    headers.push({
      key: 'Strict-Transport-Security',
      value: 'max-age=31536000; includeSubDomains',
    });
  }

  return headers;
}
