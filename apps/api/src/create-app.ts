import { type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { json, raw, urlencoded } from 'express';
import { AppModule } from './app.module';
import { ApiExceptionFilter } from './common/http-exception.filter';
import { requestContextMiddleware } from './common/request-context.middleware';
import { type AppEnv, parseEnv } from './config/env';

export async function createApp(
  env: AppEnv = parseEnv()
): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.forRoot(env), {
    logger: ['error', 'warn'],
    bodyParser: false,
  });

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
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void
    ) => {
      if (!origin || env.corsOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'Idempotency-Key',
      'X-Request-Id',
    ],
    exposedHeaders: ['X-Request-Id'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  app.enableShutdownHooks();

  return app;
}
