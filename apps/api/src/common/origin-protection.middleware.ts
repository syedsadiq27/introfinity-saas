import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Response } from 'express';
import type { AppEnv } from '../config/env';
import { redactUrlPathForLog, writeStructuredLog } from './logger';
import type { RequestWithContext } from './request-context.middleware';

export const EDGE_ORIGIN_SECRET_HEADER = 'x-edge-origin-secret';
const LIVENESS_PATH = '/v1/health';

export function matchesOriginVerifySecret(
  provided: string | undefined,
  expected: string
): boolean {
  if (!provided) {
    return false;
  }
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}

export function createOriginProtectionMiddleware(env: AppEnv) {
  const expectedSecret = env.edgeProtection.originVerifySecret;
  if (!expectedSecret) {
    return function noopOriginProtectionMiddleware(
      _req: RequestWithContext,
      _res: Response,
      next: NextFunction
    ): void {
      next();
    };
  }

  return function originProtectionMiddleware(
    req: RequestWithContext,
    res: Response,
    next: NextFunction
  ): void {
    const pathname = (req.originalUrl || req.url || '').split('?')[0] ?? '/';
    if (pathname === LIVENESS_PATH) {
      next();
      return;
    }

    const provided = req.header(EDGE_ORIGIN_SECRET_HEADER)?.trim();
    if (!matchesOriginVerifySecret(provided, expectedSecret)) {
      const requestId = req.requestId ?? 'unknown';
      writeStructuredLog('warn', 'origin_protection_rejected', {
        requestId,
        method: req.method,
        path: redactUrlPathForLog(req.originalUrl || req.url || '/'),
      });
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'Direct origin access is not permitted',
          requestId,
        },
      });
      return;
    }

    next();
  };
}
