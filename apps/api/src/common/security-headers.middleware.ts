import type { NextFunction, Request, Response } from 'express';
import type { AppEnv } from '../config/env';
import { resolveApiSecurityHeaders } from '../config/security-policy';

export function createSecurityHeadersMiddleware(env: AppEnv) {
  const enableHsts = env.appEnv === 'staging' || env.appEnv === 'production';

  return function securityHeadersMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    const pathname = (req.originalUrl || req.url || '').split('?')[0] ?? '/';
    const headers = resolveApiSecurityHeaders({
      pathname,
      enableHsts,
    });

    for (const [key, value] of Object.entries(headers)) {
      res.setHeader(key, value);
    }

    next();
  };
}
