export const BASE_RESERVED_SUBDOMAINS: readonly string[] = [
  'www',
  'admin',
  'portal',
  'api',
  'app',
  'saas',
  'platform',
  'console',
  'dashboard',
  'manage',
  'manager',
  'hq',
  'root',
  'system',
  'internal',
  'core',
  'auth',
  'login',
  'signin',
  'sign-in',
  'logout',
  'signup',
  'sign-up',
  'sso',
  'oauth',
  'oidc',
  'accounts',
  'account',
  'identity',
  'id',
  'verify',
  'mfa',
  'mail',
  'email',
  'smtp',
  'imap',
  'pop',
  'mx',
  'webmail',
  'ns',
  'ns1',
  'ns2',
  'dns',
  'cdn',
  'static',
  'assets',
  'media',
  'files',
  'storage',
  'uploads',
  'images',
  'img',
  'edge',
  'proxy',
  'gateway',
  'lb',
  'vpn',
  'ssh',
  'ftp',
  'sftp',
  'git',
  'dev',
  'development',
  'stage',
  'staging',
  'prod',
  'production',
  'test',
  'testing',
  'qa',
  'uat',
  'sandbox',
  'preview',
  'canary',
  'beta',
  'alpha',
  'local',
  'localhost',
  'demo',
  'docs',
  'doc',
  'help',
  'support',
  'status',
  'health',
  'metrics',
  'monitor',
  'monitoring',
  'logs',
  'billing',
  'pay',
  'payment',
  'payments',
  'checkout',
  'invoices',
  'subscribe',
  'pricing',
  'blog',
  'news',
  'press',
  'about',
  'contact',
  'legal',
  'privacy',
  'terms',
  'security',
  'trust',
  'abuse',
  'postmaster',
  'hostmaster',
  'webmaster',
  'noreply',
  'no-reply',
  'webhook',
  'webhooks',
  'hooks',
  'events',
  'ws',
  'wss',
  'realtime',
  'graphql',
  'rest',
  'v1',
  'v2',
  'parent',
  'company',
  'corporate',
  'brand',
  'home',
  'site',
  'sites',
  'web',
  'public',
  'private',
  'tenants',
  'tenant',
  'workspaces',
  'workspace',
  'members',
  'member',
  'staff',
  'owner',
  'owners',
  'superadmin',
];

const BASE_RESERVED_SET = new Set<string>(BASE_RESERVED_SUBDOMAINS);
const RESERVED_TLDS = new Set<string>([
  'localhost',
  'local',
  'internal',
  'invalid',
  'arpa',
]);
const LOCAL_DEV_HOSTS = new Set<string>([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  'website',
]);
const TENANT_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PUBLIC_HOSTNAME_RE =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const CONTROL_OR_URL_DELIM_RE = /[\r\n\t\0\s@/\\?#]/;

export type DomainTopologyInput = {
  baseDomain?: string | null;
  parentDomain?: string | null;
  tenantSubdomainBase?: string | null;
  protocol?: string | null;
  marketingOrigin?: string | null;
  adminOrigin?: string | null;
  portalOrigin?: string | null;
  apiOrigin?: string | null;
  extraReservedSubdomains?: string | readonly string[] | null;
  defaultLocalOrigins?: {
    marketing?: string;
    admin?: string;
    portal?: string;
    api?: string;
  };
};

export type DomainTopology = {
  baseDomain: string | null;
  parentDomain: string | null;
  tenantSubdomainBase: string | null;
  protocol: 'http' | 'https';
  marketingOrigin: string;
  adminOrigin: string;
  portalOrigin: string;
  apiOrigin: string;
  reservedSubdomains: readonly string[];
};

export type HostClassification =
  | { kind: 'local'; host: string }
  | { kind: 'marketing'; host: string }
  | { kind: 'marketing_www_redirect'; host: string; targetOrigin: string }
  | { kind: 'parent_reserved'; host: string }
  | { kind: 'platform_reserved'; host: string; subdomain: string }
  | { kind: 'tenant_subdomain'; host: string; tenantSlug: string }
  | { kind: 'custom_domain'; host: string }
  | { kind: 'invalid'; host: string | null };

export function normalizePublicHostname(
  value: string | null | undefined
): string | null {
  if (!value) {
    return null;
  }
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || CONTROL_OR_URL_DELIM_RE.test(trimmed)) {
    return null;
  }
  const withoutTrailingDot = trimmed.endsWith('.')
    ? trimmed.slice(0, -1)
    : trimmed;
  if (
    !withoutTrailingDot ||
    withoutTrailingDot.includes(':') ||
    withoutTrailingDot.includes('..') ||
    IPV4_RE.test(withoutTrailingDot) ||
    !PUBLIC_HOSTNAME_RE.test(withoutTrailingDot)
  ) {
    return null;
  }
  const labels = withoutTrailingDot.split('.');
  const tld = labels[labels.length - 1] ?? '';
  if (RESERVED_TLDS.has(tld)) {
    return null;
  }
  return withoutTrailingDot;
}

export function normalizeOrigin(
  value: string | null | undefined
): string | null {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed || /[\r\n\t\0\s]/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      (parsed.pathname && parsed.pathname !== '/')
    ) {
      return null;
    }
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function extractDomainPrefixLabels(
  hostname: string | null | undefined
): string[] {
  const normalized = normalizePublicHostname(hostname);
  if (!normalized) {
    return [];
  }
  const labels = normalized.split('.');
  return labels.slice(0, -1).filter((label) => label.length >= 2);
}

export function buildReservedSubdomainSet(params?: {
  baseDomain?: string | null;
  parentDomain?: string | null;
  tenantSubdomainBase?: string | null;
  extraReservedSubdomains?: string | readonly string[] | null;
}): Set<string> {
  const reserved = new Set<string>(BASE_RESERVED_SET);

  for (const domain of [
    params?.baseDomain,
    params?.parentDomain,
    params?.tenantSubdomainBase,
  ]) {
    for (const label of extractDomainPrefixLabels(domain)) {
      reserved.add(label);
    }
  }

  const rawExtra = params?.extraReservedSubdomains;
  const extraList =
    typeof rawExtra === 'string'
      ? rawExtra.split(',')
      : Array.isArray(rawExtra)
        ? rawExtra
        : [];
  for (const item of extraList) {
    const clean = item.trim().toLowerCase();
    if (clean) {
      reserved.add(clean);
    }
  }

  return reserved;
}

export function isReservedSubdomain(
  slug: string | null | undefined,
  reservedSet: ReadonlySet<string> | readonly string[] = BASE_RESERVED_SET
): boolean {
  if (!slug) {
    return true;
  }
  const normalized = slug.trim().toLowerCase();
  if (!normalized) {
    return true;
  }
  if (reservedSet instanceof Set) {
    return reservedSet.has(normalized);
  }
  return Array.isArray(reservedSet)
    ? reservedSet.includes(normalized)
    : BASE_RESERVED_SET.has(normalized);
}

export function isValidTenantSlug(
  slug: string | null | undefined,
  reservedSet: ReadonlySet<string> | readonly string[] = BASE_RESERVED_SET
): boolean {
  if (!slug) {
    return false;
  }
  const normalized = slug.trim().toLowerCase();
  if (normalized.length < 2 || normalized.length > 63) {
    return false;
  }
  if (!TENANT_SLUG_RE.test(normalized)) {
    return false;
  }
  return !isReservedSubdomain(normalized, reservedSet);
}

export function resolveDomainTopology(
  input: DomainTopologyInput = {}
): DomainTopology {
  const rawBase = input.baseDomain?.trim() || null;
  const baseDomain = rawBase ? normalizePublicHostname(rawBase) : null;
  if (rawBase && !baseDomain) {
    throw new Error(
      `Invalid PLATFORM_BASE_DOMAIN hostname: '${rawBase}'. Expected a valid public domain.`
    );
  }

  const rawParent = input.parentDomain?.trim() || null;
  const parentDomain = rawParent ? normalizePublicHostname(rawParent) : null;
  if (rawParent && !parentDomain) {
    throw new Error(
      `Invalid PLATFORM_PARENT_DOMAIN hostname: '${rawParent}'. Expected a valid public domain.`
    );
  }

  const rawTenantBase = input.tenantSubdomainBase?.trim() || null;
  const tenantSubdomainBase = rawTenantBase
    ? normalizePublicHostname(rawTenantBase)
    : baseDomain;
  if (rawTenantBase && !tenantSubdomainBase) {
    throw new Error(
      `Invalid PLATFORM_TENANT_SUBDOMAIN_BASE hostname: '${rawTenantBase}'. Expected a valid public domain.`
    );
  }

  const rawProto = input.protocol?.trim().toLowerCase();
  const protocol: 'http' | 'https' =
    rawProto === 'http' || rawProto === 'https'
      ? rawProto
      : baseDomain
        ? 'https'
        : 'http';

  const defaults = {
    marketing: input.defaultLocalOrigins?.marketing ?? 'http://localhost:3000',
    admin: input.defaultLocalOrigins?.admin ?? 'http://localhost:3003',
    portal: input.defaultLocalOrigins?.portal ?? 'http://localhost:3002',
    api: input.defaultLocalOrigins?.api ?? 'http://localhost:3001',
  };

  const resolveServiceOrigin = (
    override: string | null | undefined,
    label: string,
    derivedFallback: string
  ): string => {
    const raw = override?.trim();
    if (!raw) {
      return derivedFallback;
    }
    const normalized = normalizeOrigin(raw);
    if (!normalized) {
      throw new Error(`Invalid ${label} origin: '${raw}'`);
    }
    return normalized;
  };

  const marketingOrigin = resolveServiceOrigin(
    input.marketingOrigin,
    'PLATFORM_MARKETING_ORIGIN',
    baseDomain ? `${protocol}://${baseDomain}` : defaults.marketing
  );
  const adminOrigin = resolveServiceOrigin(
    input.adminOrigin,
    'PLATFORM_ADMIN_ORIGIN',
    baseDomain ? `${protocol}://admin.${baseDomain}` : defaults.admin
  );
  const portalOrigin = resolveServiceOrigin(
    input.portalOrigin,
    'PLATFORM_PORTAL_ORIGIN',
    baseDomain ? `${protocol}://portal.${baseDomain}` : defaults.portal
  );
  const apiOrigin = resolveServiceOrigin(
    input.apiOrigin,
    'PLATFORM_API_ORIGIN',
    baseDomain ? `${protocol}://api.${baseDomain}` : defaults.api
  );

  const reservedSubdomains = Array.from(
    buildReservedSubdomainSet({
      baseDomain,
      parentDomain,
      tenantSubdomainBase,
      extraReservedSubdomains: input.extraReservedSubdomains,
    })
  ).sort();

  return {
    baseDomain,
    parentDomain,
    tenantSubdomainBase,
    protocol,
    marketingOrigin,
    adminOrigin,
    portalOrigin,
    apiOrigin,
    reservedSubdomains,
  };
}

export function isDomainEqualOrSubdomain(
  host: string,
  domain: string | null | undefined
): boolean {
  if (!domain) {
    return false;
  }
  const cleanHost = host.trim().toLowerCase();
  const cleanDomain = domain.trim().toLowerCase();
  return cleanHost === cleanDomain || cleanHost.endsWith(`.${cleanDomain}`);
}

export function validateTenantCustomDomain(
  rawValue: string | null | undefined,
  topology: Pick<
    DomainTopology,
    'baseDomain' | 'parentDomain' | 'tenantSubdomainBase'
  >
): { valid: true; domain: string | null } | { valid: false; message: string } {
  if (!rawValue || !rawValue.trim()) {
    return { valid: true, domain: null };
  }
  const cleaned = rawValue
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');

  const normalized = normalizePublicHostname(cleaned);
  if (!normalized) {
    return {
      valid: false,
      message: 'Must be a valid public hostname (e.g. www.yourgym.com)',
    };
  }

  if (
    isDomainEqualOrSubdomain(normalized, topology.baseDomain) ||
    isDomainEqualOrSubdomain(normalized, topology.tenantSubdomainBase) ||
    isDomainEqualOrSubdomain(normalized, topology.parentDomain)
  ) {
    return {
      valid: false,
      message:
        'Platform and parent company domains cannot be registered as tenant custom domains',
    };
  }

  return { valid: true, domain: normalized };
}

export function parseRequestHostHeader(
  rawHostHeader: string | null | undefined
): string | null {
  if (!rawHostHeader) {
    return null;
  }
  if (/[\r\n\t\0@/\\?#]/.test(rawHostHeader)) {
    return null;
  }
  const firstHop = rawHostHeader.split(',')[0]?.trim().toLowerCase() ?? '';
  if (!firstHop || /\s/.test(firstHop)) {
    return null;
  }

  let hostname = firstHop;
  const colonIdx = firstHop.lastIndexOf(':');
  if (colonIdx !== -1) {
    const portPart = firstHop.slice(colonIdx + 1);
    const portNum = Number(portPart);
    if (
      !/^\d{1,5}$/.test(portPart) ||
      !Number.isInteger(portNum) ||
      portNum < 1 ||
      portNum > 65535
    ) {
      return null;
    }
    hostname = firstHop.slice(0, colonIdx);
  }

  if (hostname.endsWith('.')) {
    hostname = hostname.slice(0, -1);
  }
  if (!hostname || hostname.includes(':') || hostname.includes('..')) {
    return null;
  }

  if (LOCAL_DEV_HOSTS.has(hostname)) {
    return hostname;
  }

  if (hostname.endsWith('.localhost')) {
    const prefix = hostname.slice(0, -'.localhost'.length);
    if (!prefix || prefix.includes('.')) {
      return null;
    }
    if (!TENANT_SLUG_RE.test(prefix) || prefix.length > 63) {
      return null;
    }
    return hostname;
  }

  return normalizePublicHostname(hostname);
}

export function classifyIncomingHost(
  rawHostHeader: string | null | undefined,
  topology: DomainTopology,
  options?: { allowLocalhostSubdomains?: boolean }
): HostClassification {
  const host = parseRequestHostHeader(rawHostHeader);
  if (!host) {
    return { kind: 'invalid', host: null };
  }

  const reservedSet = new Set<string>(topology.reservedSubdomains);

  if (LOCAL_DEV_HOSTS.has(host)) {
    return { kind: 'local', host };
  }

  if (host.endsWith('.localhost')) {
    if (options?.allowLocalhostSubdomains === false) {
      return { kind: 'invalid', host };
    }
    const label = host.slice(0, -'.localhost'.length);
    if (isReservedSubdomain(label, reservedSet)) {
      return { kind: 'platform_reserved', host, subdomain: label };
    }
    if (!isValidTenantSlug(label, reservedSet)) {
      return { kind: 'invalid', host };
    }
    return { kind: 'tenant_subdomain', host, tenantSlug: label };
  }

  const marketingHost = (() => {
    try {
      const parsed = new URL(topology.marketingOrigin);
      const candidate = parsed.hostname.toLowerCase();
      return LOCAL_DEV_HOSTS.has(candidate) ? null : candidate;
    } catch {
      return null;
    }
  })();

  if (marketingHost) {
    if (host === marketingHost) {
      return { kind: 'marketing', host };
    }
    if (host === `www.${marketingHost}`) {
      return {
        kind: 'marketing_www_redirect',
        host,
        targetOrigin: topology.marketingOrigin,
      };
    }
  }

  if (
    topology.parentDomain &&
    (host === topology.parentDomain || host === `www.${topology.parentDomain}`)
  ) {
    return { kind: 'parent_reserved', host };
  }

  if (topology.baseDomain && !marketingHost) {
    if (host === topology.baseDomain) {
      return { kind: 'marketing', host };
    }
    if (host === `www.${topology.baseDomain}`) {
      return {
        kind: 'marketing_www_redirect',
        host,
        targetOrigin: topology.marketingOrigin,
      };
    }
  }

  const tenantBase = topology.tenantSubdomainBase ?? topology.baseDomain;
  if (tenantBase && host.endsWith(`.${tenantBase}`)) {
    const prefix = host.slice(0, -(tenantBase.length + 1));
    if (!prefix || prefix.includes('.')) {
      return { kind: 'platform_reserved', host, subdomain: prefix || host };
    }
    if (isReservedSubdomain(prefix, reservedSet)) {
      return { kind: 'platform_reserved', host, subdomain: prefix };
    }
    if (!isValidTenantSlug(prefix, reservedSet)) {
      return { kind: 'invalid', host };
    }
    return { kind: 'tenant_subdomain', host, tenantSlug: prefix };
  }

  if (
    topology.baseDomain &&
    topology.baseDomain !== tenantBase &&
    host.endsWith(`.${topology.baseDomain}`)
  ) {
    const prefix = host.slice(0, -(topology.baseDomain.length + 1));
    return { kind: 'platform_reserved', host, subdomain: prefix || host };
  }

  if (
    topology.parentDomain &&
    topology.parentDomain !== topology.baseDomain &&
    isDomainEqualOrSubdomain(host, topology.parentDomain)
  ) {
    return { kind: 'parent_reserved', host };
  }

  return { kind: 'custom_domain', host };
}

export function isAllowedTenantSubdomainOrigin(
  origin: string,
  topology: DomainTopology,
  options?: { allowLocalhostSubdomains?: boolean }
): boolean {
  const normalizedOrigin = normalizeOrigin(origin);
  if (!normalizedOrigin) {
    return false;
  }
  const parsed = new URL(normalizedOrigin);
  const host = parsed.hostname.toLowerCase();

  if (host.endsWith('.localhost')) {
    if (!options?.allowLocalhostSubdomains) {
      return false;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const classified = classifyIncomingHost(host, topology, {
      allowLocalhostSubdomains: true,
    });
    return classified.kind === 'tenant_subdomain';
  }

  if (parsed.protocol !== `${topology.protocol}:`) {
    return false;
  }
  if (parsed.port) {
    return false;
  }
  const classified = classifyIncomingHost(host, topology, {
    allowLocalhostSubdomains: false,
  });
  return classified.kind === 'tenant_subdomain';
}

export function extractCustomDomainCandidateFromOrigin(
  origin: string,
  topology: DomainTopology,
  options?: { requireHttps?: boolean }
): string | null {
  const normalizedOrigin = normalizeOrigin(origin);
  if (!normalizedOrigin) {
    return null;
  }
  const parsed = new URL(normalizedOrigin);
  if (options?.requireHttps && parsed.protocol !== 'https:') {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const validation = validateTenantCustomDomain(host, topology);
  if (!validation.valid || !validation.domain) {
    return null;
  }
  return validation.domain;
}

export function sanitizeRedirectPath(
  rawPath: string | null | undefined,
  fallback = '/'
): string {
  if (!rawPath) {
    return fallback;
  }
  const trimmed = rawPath.trim();
  if (!trimmed || /[\r\n\t\0\\]/.test(trimmed)) {
    return fallback;
  }
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return fallback;
  }
  try {
    const parsed = new URL(trimmed, 'http://localhost');
    if (parsed.origin !== 'http://localhost') {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export function sanitizePlatformRedirectUrl(
  rawUrl: string | null | undefined,
  allowedOrigins: readonly string[],
  fallback: string
): string {
  if (!rawUrl) {
    return fallback;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\r\n\t\0\\]/.test(trimmed)) {
    return fallback;
  }
  if (trimmed.startsWith('/')) {
    return sanitizeRedirectPath(trimmed, fallback);
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return fallback;
    }
    const normalizedAllowed = new Set(
      allowedOrigins
        .map((origin) => normalizeOrigin(origin))
        .filter((origin): origin is string => origin !== null)
    );
    if (!normalizedAllowed.has(parsed.origin.toLowerCase())) {
      return fallback;
    }
    return parsed.toString();
  } catch {
    return fallback;
  }
}

export function buildTenantPublicSiteUrl(
  tenantSlug: string,
  topology: DomainTopology,
  customDomain?: string | null
): string {
  const cleanSlug = tenantSlug.trim().toLowerCase();
  if (customDomain) {
    const checked = validateTenantCustomDomain(customDomain, topology);
    if (checked.valid && checked.domain) {
      return `${topology.protocol}://${checked.domain}`;
    }
  }
  if (topology.tenantSubdomainBase) {
    return `${topology.protocol}://${encodeURIComponent(cleanSlug)}.${topology.tenantSubdomainBase}`;
  }
  return `${topology.marketingOrigin}/sites/${encodeURIComponent(cleanSlug)}`;
}

export const DOMAIN_UNAVAILABLE_PATH = '/sites/__domain-unavailable__';

export type WebsiteRouteAction =
  | { action: 'next' }
  | { action: 'rewrite'; pathname: string }
  | { action: 'redirect'; location: string; status: 308 };

function resolveTenantHostPath(
  tenantSlug: string,
  pathname: string
): WebsiteRouteAction {
  const cleanSlug = tenantSlug.trim().toLowerCase();
  if (pathname === '/') {
    return {
      action: 'rewrite',
      pathname: `/sites/${encodeURIComponent(cleanSlug)}`,
    };
  }
  if (
    pathname === `/sites/${cleanSlug}` ||
    pathname === `/sites/${cleanSlug}/`
  ) {
    return {
      action: 'redirect',
      location: '/',
      status: 308,
    };
  }
  return {
    action: 'rewrite',
    pathname: DOMAIN_UNAVAILABLE_PATH,
  };
}

export async function resolveWebsiteHostRouteAction(params: {
  hostHeader: string | null | undefined;
  pathname: string;
  search?: string;
  topology: DomainTopology;
  allowLocalhostSubdomains?: boolean;
  resolveCustomDomain: (host: string) => Promise<string | null>;
}): Promise<WebsiteRouteAction> {
  const classified = classifyIncomingHost(params.hostHeader, params.topology, {
    allowLocalhostSubdomains: params.allowLocalhostSubdomains,
  });

  if (classified.kind === 'local' || classified.kind === 'marketing') {
    return { action: 'next' };
  }

  if (classified.kind === 'marketing_www_redirect') {
    const safePath = sanitizeRedirectPath(
      `${params.pathname}${params.search ?? ''}`,
      '/'
    );
    return {
      action: 'redirect',
      location: `${classified.targetOrigin}${safePath}`,
      status: 308,
    };
  }

  if (
    classified.kind === 'parent_reserved' ||
    classified.kind === 'platform_reserved' ||
    classified.kind === 'invalid'
  ) {
    return {
      action: 'rewrite',
      pathname: DOMAIN_UNAVAILABLE_PATH,
    };
  }

  if (classified.kind === 'tenant_subdomain') {
    return resolveTenantHostPath(classified.tenantSlug, params.pathname);
  }

  const tenantSlug = await params.resolveCustomDomain(classified.host);
  if (!tenantSlug) {
    return {
      action: 'rewrite',
      pathname: DOMAIN_UNAVAILABLE_PATH,
    };
  }

  return resolveTenantHostPath(tenantSlug, params.pathname);
}

export function buildTenantPortalEntryUrl(
  tenantSlug: string,
  topology: DomainTopology
): string {
  const cleanSlug = tenantSlug.trim().toLowerCase();
  return `${topology.portalOrigin}/enter/${encodeURIComponent(cleanSlug)}`;
}
