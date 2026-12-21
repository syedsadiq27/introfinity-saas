import type { NextFunction, Response } from 'express';
import type { AppEnv } from '../config/env';
import {
  BoundedRateLimiter,
  classifyApiRateLimitTier,
  resolveRateLimitClientIp,
} from '../config/security-policy';
import { redactUrlPathForLog, writeStructuredLog } from './logger';
import type { RequestWithContext } from './request-context.middleware';

const LIVENESS_PATH = '/v1/health';
const DEFAULT_MAX_BUCKETS = 20_000;
const RATE_LIMIT_WINDOW_MS = 60_000;

export function createRateLimitMiddleware(env: AppEnv) {
  if (!env.rateLimit.enabled) {
    return function noopRateLimitMiddleware(
      _req: RequestWithContext,
      _res: Response,
      next: NextFunction
    ): void {
      next();
    };
  }

  const limiter = new BoundedRateLimiter(DEFAULT_MAX_BUCKETS);

  return function rateLimitMiddleware(
    req: RequestWithContext,
    res: Response,
    next: NextFunction
  ): void {
    if (req.method === 'OPTIONS') {
      next();
      return;
    }

    const pathname = (req.originalUrl || req.url || '').split('?')[0] ?? '/';
    if (pathname === LIVENESS_PATH) {
      next();
      return;
    }

    const tier = classifyApiRateLimitTier(pathname);
    const limit =
      tier === 'public_site'
        ? env.rateLimit.publicSiteRpm
        : tier === 'sensitive_auth'
          ? env.rateLimit.sensitiveAuthRpm
          : env.rateLimit.defaultApiRpm;

    const clientIp = resolveRateLimitClientIp({
      expressIp: req.ip,
      remoteAddress: req.socket.remoteAddress,
      cfConnectingIp: req.header('cf-connecting-ip'),
      trustCloudflareConnectingIp: env.rateLimit.trustCloudflareConnectingIp,
    });
    const decision = limiter.consume(
      `${tier}:${clientIp}`,
      limit,
      RATE_LIMIT_WINDOW_MS
    );

    res.setHeader('RateLimit-Limit', String(decision.limit));
    res.setHeader('RateLimit-Remaining', String(decision.remaining));
    res.setHeader('RateLimit-Reset', String(decision.resetAtEpochSeconds));

    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSeconds));
      const requestId = req.requestId ?? 'unknown';
      writeStructuredLog('warn', 'rate_limit_exceeded', {
        requestId,
        tier,
        method: req.method,
        path: redactUrlPathForLog(req.originalUrl || req.url || pathname),
        limit: decision.limit,
      });
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please wait and try again.',
          requestId,
        },
      });
      return;
    }

    next();
  };
}
