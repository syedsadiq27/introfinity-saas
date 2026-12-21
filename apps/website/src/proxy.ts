import { NextResponse, type NextRequest } from 'next/server';
import {
  EDGE_ORIGIN_SECRET_HEADER,
  evaluateNextOriginProtection,
} from '@saas/ui/origin-protection';
import {
  buildWebAppSecurityHeaders,
  resolveDomainTopologyFromNextEnv,
} from '@saas/ui/security-headers';
import {
  DOMAIN_UNAVAILABLE_PATH,
  resolveWebsiteRouteAction,
} from '@/lib/domain-routing';

const PUBLIC_EDGE_CACHE_HEADER =
  'public, max-age=0, s-maxage=60, stale-while-revalidate=300';

function applyWebsiteSecurityHeaders(response: NextResponse): NextResponse {
  const topology = resolveDomainTopologyFromNextEnv(process.env);
  const isProduction = process.env.NODE_ENV === 'production';
  for (const header of buildWebAppSecurityHeaders({
    app: 'website',
    topology,
    isProduction,
  })) {
    response.headers.set(header.key, header.value);
  }
  return response;
}

export async function proxy(request: NextRequest) {
  const originCheck = evaluateNextOriginProtection({
    pathname: request.nextUrl.pathname,
    providedSecret: request.headers.get(EDGE_ORIGIN_SECRET_HEADER),
    expectedSecret: process.env.EDGE_ORIGIN_VERIFY_SECRET,
  });
  if (!originCheck.allowed) {
    const blocked = new NextResponse('Forbidden', {
      status: originCheck.status,
      headers: { 'Cache-Control': 'private, no-store' },
    });
    return applyWebsiteSecurityHeaders(blocked);
  }

  if (request.nextUrl.pathname === '/api/health') {
    return applyWebsiteSecurityHeaders(NextResponse.next());
  }

  const hostHeader =
    request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  const decision = await resolveWebsiteRouteAction({
    hostHeader,
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
  });

  if (decision.action === 'next') {
    const response = NextResponse.next();
    if (request.method === 'GET' || request.method === 'HEAD') {
      response.headers.set('Cache-Control', PUBLIC_EDGE_CACHE_HEADER);
      response.headers.set('Vary', 'Host');
    }
    return applyWebsiteSecurityHeaders(response);
  }

  if (decision.action === 'redirect') {
    const target = decision.location.startsWith('/')
      ? new URL(decision.location, request.nextUrl.origin)
      : new URL(decision.location);
    return applyWebsiteSecurityHeaders(
      NextResponse.redirect(target, decision.status)
    );
  }

  const url = request.nextUrl.clone();
  url.pathname = decision.pathname;
  const response = NextResponse.rewrite(url);
  if (decision.pathname === DOMAIN_UNAVAILABLE_PATH) {
    response.headers.set('Cache-Control', 'private, no-store');
  } else if (request.method === 'GET' || request.method === 'HEAD') {
    response.headers.set('Cache-Control', PUBLIC_EDGE_CACHE_HEADER);
    response.headers.set('Vary', 'Host');
  }
  return applyWebsiteSecurityHeaders(response);
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)',
  ],
};
