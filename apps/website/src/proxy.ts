import { NextResponse, type NextRequest } from 'next/server';
import {
  normalizeRequestHost,
  resolveTenantSlugForHost,
} from '@/lib/domain-routing';

export async function proxy(request: NextRequest) {
  const host = normalizeRequestHost(
    request.headers.get('x-forwarded-host') ?? request.headers.get('host')
  );
  if (!host) {
    return NextResponse.next();
  }

  const pathname = request.nextUrl.pathname;
  if (pathname.startsWith('/sites/')) {
    return NextResponse.next();
  }

  const tenantSlug = await resolveTenantSlugForHost(host);
  const url = request.nextUrl.clone();
  url.pathname = tenantSlug
    ? `/sites/${encodeURIComponent(tenantSlug)}`
    : '/sites/__domain-unavailable__';
  return NextResponse.rewrite(url);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)'],
};
