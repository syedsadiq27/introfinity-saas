import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { redactUrlPathForLog, writeStructuredLog } from './logger';

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

export type RequestWithContext = Request & {
  requestId?: string;
};

export function requestContextMiddleware(
  req: RequestWithContext,
  res: Response,
  next: NextFunction
): void {
  const incoming = req.header('x-request-id')?.trim();
  const requestId =
    incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startedAt = Date.now();
  res.on('finish', () => {
    const rawPath = req.originalUrl || req.url || '';
    const sanitizedPath = redactUrlPathForLog(rawPath);
    writeStructuredLog('info', 'http_request', {
      requestId,
      method: req.method,
      path: sanitizedPath,
      statusCode: res.statusCode,
      durationMs: Date.now() - startedAt,
    });
  });

  next();
}
