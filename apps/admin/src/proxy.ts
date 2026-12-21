import { NextResponse, type NextRequest } from 'next/server';
import {
  EDGE_ORIGIN_SECRET_HEADER,
  evaluateNextOriginProtection,
} from '@saas/ui/origin-protection';
import {
  buildWebAppSecurityHeaders,
  resolveDomainTopologyFromNextEnv,
} from '@saas/ui/security-headers';

function applyAdminSecurityHeaders(response: NextResponse): NextResponse {
  const topology = resolveDomainTopologyFromNextEnv(process.env);
  const isProduction = process.env.NODE_ENV === 'production';
  for (const header of buildWebAppSecurityHeaders({
    app: 'admin',
    topology,
    isProduction,
  })) {
    response.headers.set(header.key, header.value);
  }
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export function proxy(request: NextRequest) {
  const originCheck = evaluateNextOriginProtection({
    pathname: request.nextUrl.pathname,
    providedSecret: request.headers.get(EDGE_ORIGIN_SECRET_HEADER),
    expectedSecret: process.env.EDGE_ORIGIN_VERIFY_SECRET,
  });
  if (!originCheck.allowed) {
    return applyAdminSecurityHeaders(
      new NextResponse('Forbidden', { status: originCheck.status })
    );
  }
  return applyAdminSecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
