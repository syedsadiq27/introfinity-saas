import { applyDecorators } from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiHeader,
  ApiParam,
  ApiQuery,
  ApiResponse,
} from '@nestjs/swagger';
import type {
  ReferenceObject,
  SchemaObject,
} from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { z } from 'zod';
import { idempotencyKeySchema, resourceIdSchema } from './api-schemas';

export function zodToOpenApiSchema(
  schema: z.ZodType,
  io: 'input' | 'output' = 'output'
): SchemaObject {
  const raw = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    unrepresentable: 'any',
    io,
  }) as Record<string, unknown>;
  delete raw.$schema;
  return raw as SchemaObject;
}

const ERROR_DESCRIPTIONS: Record<number, string> = {
  400: 'Validation error',
  401: 'Unauthenticated or revoked credential',
  403: 'Forbidden, insufficient permissions, MFA/freshness required, or invalid invitation',
  404: 'Resource not found',
  409: 'Conflict or idempotency payload mismatch',
  429: 'Rate limit exceeded',
  500: 'Internal server error',
  503: 'Dependency or service unavailable',
};

export function ApiStandardErrors(statuses: readonly number[]) {
  return applyDecorators(
    ...statuses.map((status) =>
      ApiResponse({
        status,
        description: ERROR_DESCRIPTIONS[status] ?? 'Error response',
        schema: { $ref: '#/components/schemas/ApiErrorEnvelope' },
      })
    )
  );
}

export function ApiZodBody(schemaName: string, description?: string) {
  return ApiBody({
    required: true,
    description,
    schema: { $ref: `#/components/schemas/${schemaName}` },
  });
}

export function ApiZodResponse(
  status: number,
  schemaName: string,
  description: string
) {
  return ApiResponse({
    status,
    description,
    schema: { $ref: `#/components/schemas/${schemaName}` },
  });
}

export function ApiBinaryImageBody(description: string) {
  return applyDecorators(
    ApiConsumes('image/jpeg', 'image/png', 'image/webp'),
    ApiBody({
      required: true,
      description,
      schema: { type: 'string', format: 'binary' },
    })
  );
}

export function ApiBinaryImageResponse(status: number, description: string) {
  return ApiResponse({
    status,
    description,
    content: {
      'image/jpeg': { schema: { type: 'string', format: 'binary' } },
      'image/png': { schema: { type: 'string', format: 'binary' } },
      'image/webp': { schema: { type: 'string', format: 'binary' } },
    },
  });
}

export function ApiBinaryPdfResponse(status: number, description: string) {
  return ApiResponse({
    status,
    description,
    content: {
      'application/pdf': { schema: { type: 'string', format: 'binary' } },
    },
  });
}

export function ApiBinaryExportResponse(status: number, description: string) {
  return ApiResponse({
    status,
    description,
    content: {
      'text/csv': { schema: { type: 'string', format: 'binary' } },
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
        schema: { type: 'string', format: 'binary' },
      },
      'application/zip': { schema: { type: 'string', format: 'binary' } },
    },
  });
}

export function ApiIdParam(name: string, description: string) {
  return ApiParam({
    name,
    required: true,
    description,
    schema: zodToOpenApiSchema(resourceIdSchema, 'input'),
  });
}

export function ApiIdempotencyHeader() {
  return ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Caller-generated unique key (1-128 chars) for safe retries',
    schema: zodToOpenApiSchema(idempotencyKeySchema, 'input'),
  });
}

export function ApiZodQuery(schema: z.ZodObject<z.ZodRawShape>) {
  const json = zodToOpenApiSchema(schema, 'input');
  const properties = (json.properties ?? {}) as Record<
    string,
    SchemaObject | ReferenceObject
  >;
  const requiredSet = new Set(json.required ?? []);
  return applyDecorators(
    ...Object.entries(properties).map(([name, propSchema]) =>
      ApiQuery({
        name,
        required: requiredSet.has(name),
        schema: propSchema as SchemaObject,
      })
    )
  );
}
