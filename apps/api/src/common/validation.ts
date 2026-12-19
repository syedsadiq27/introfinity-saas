import { BadRequestException } from '@nestjs/common';
import type { z } from 'zod';

export function parseOrThrow<T>(
  schema: z.ZodType<T>,
  input: unknown,
  message = 'Invalid request input'
): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message,
      details: {
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
  }
  return result.data;
}
