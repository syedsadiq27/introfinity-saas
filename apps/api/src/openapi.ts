import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  type OpenAPIObject,
  SwaggerModule,
} from '@nestjs/swagger';

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Multi-Tenant SaaS Foundation API')
    .setDescription(
      'Versioned REST API for the multi-tenant SaaS foundation and Fast & Fit.'
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Firebase Auth ID token',
      },
      'FirebaseBearerAuth'
    )
    .build();

  return SwaggerModule.createDocument(app, config);
}
