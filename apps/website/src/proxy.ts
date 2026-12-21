import { NextResponse, type NextRequest } from 'next/server';
import {
  DOMAIN_UNAVAILABLE_PATH,
  resolveWebsiteRouteAction,
} from '@/lib/domain-routing';

const PUBLIC_EDGE_CACHE_HEADER =
  'public, max-age=0, s-maxage=60, stale-while-revalidate=300';

export async function proxy(request: NextRequest) {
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
    return response;
  }

  if (decision.action === 'redirect') {
    const target = decision.location.startsWith('/')
      ? new URL(decision.location, request.nextUrl.origin)
      : new URL(decision.location);
    return NextResponse.redirect(target, decision.status);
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
  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)',
  ],
};
