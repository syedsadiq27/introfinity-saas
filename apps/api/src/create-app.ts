import { type INestApplication } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import { NestFactory } from '@nestjs/core';
import { json, raw, type Request, urlencoded } from 'express';
import { AppModule } from './app.module';
import { ApiExceptionFilter } from './common/http-exception.filter';
import { createOriginProtectionMiddleware } from './common/origin-protection.middleware';
import { createRateLimitMiddleware } from './common/rate-limit.middleware';
import { requestContextMiddleware } from './common/request-context.middleware';
import { createSecurityHeadersMiddleware } from './common/security-headers.middleware';
import {
  extractCustomDomainCandidateFromOrigin,
  isAllowedTenantSubdomainOrigin,
  normalizeOrigin,
} from './config/domain-policy';
import { type AppEnv, parseEnv } from './config/env';
import { PublicWebsiteSnapshotService } from './infrastructure/firebase/public-website-snapshot.service';

const PUBLIC_TENANT_SITE_ROUTE_RE = /^\/v1\/public\/sites(?:\/|$)/;
const ALLOWED_CORS_HEADERS = [
  'Authorization',
  'Content-Type',
  'Idempotency-Key',
  'X-Request-Id',
];
const ALLOWED_CORS_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
];

export async function createApp(
  env: AppEnv = parseEnv()
): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.forRoot(env), {
    logger: ['error', 'warn'],
    bodyParser: false,
  });

  const publicWebsiteSnapshots = app.get(PublicWebsiteSnapshotService);
  const isLocalOrTest = env.appEnv === 'local' || env.appEnv === 'test';
  const strictPlatformOrigins = new Set(env.corsOrigins);

  const expressInstance = app.getHttpAdapter().getInstance() as {
    disable: (name: string) => void;
    set: (name: string, value: unknown) => void;
  };
  expressInstance.disable('x-powered-by');
  expressInstance.set('trust proxy', env.rateLimit.trustProxyHops);

  app.setGlobalPrefix('v1');
  app.use(json({ limit: '5mb' }));
  app.use(urlencoded({ extended: true, limit: '5mb' }));
  app.use(
    raw({
      type: ['image/jpeg', 'image/png', 'image/webp'],
      limit: '5mb',
    })
  );
  app.use(requestContextMiddleware);
  app.use(createSecurityHeadersMiddleware(env));
  app.use(createOriginProtectionMiddleware(env));
  app.use(createRateLimitMiddleware(env));
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableCors(
    (
      req: Request,
      callback: (err: Error | null, options?: CorsOptions) => void
    ) => {
      const rawOrigin = req.headers.origin;
      const baseOptions: CorsOptions = {
        credentials: false,
        allowedHeaders: ALLOWED_CORS_HEADERS,
        exposedHeaders: [
          'X-Request-Id',
          'RateLimit-Limit',
          'RateLimit-Remaining',
          'RateLimit-Reset',
          'Retry-After',
        ],
        methods: ALLOWED_CORS_METHODS,
      };

      if (!rawOrigin || typeof rawOrigin !== 'string') {
        callback(null, { ...baseOptions, origin: true });
        return;
      }

      const normalizedOrigin = normalizeOrigin(rawOrigin);
      if (!normalizedOrigin) {
        callback(null, { ...baseOptions, origin: false });
        return;
      }

      if (strictPlatformOrigins.has(normalizedOrigin)) {
        callback(null, { ...baseOptions, origin: true });
        return;
      }

      const requestPath =
        (req.originalUrl || req.url || '').split('?')[0] ?? '';
      if (!PUBLIC_TENANT_SITE_ROUTE_RE.test(requestPath)) {
        callback(null, { ...baseOptions, origin: false });
        return;
      }

      if (
        isAllowedTenantSubdomainOrigin(normalizedOrigin, env.domainConfig, {
          allowLocalhostSubdomains: isLocalOrTest,
        })
      ) {
        callback(null, { ...baseOptions, origin: true });
        return;
      }

      const customDomainHost = extractCustomDomainCandidateFromOrigin(
        normalizedOrigin,
        env.domainConfig,
        { requireHttps: !isLocalOrTest }
      );
      if (!customDomainHost) {
        callback(null, { ...baseOptions, origin: false });
        return;
      }

      void publicWebsiteSnapshots
        .isPublishedCustomDomain(customDomainHost)
        .then((allowed) => {
          callback(null, { ...baseOptions, origin: allowed });
        })
        .catch(() => {
          callback(null, { ...baseOptions, origin: false });
        });
    }
  );
  app.enableShutdownHooks();

  return app;
}
