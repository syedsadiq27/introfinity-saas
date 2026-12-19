import { z } from 'zod';

const appEnvSchema = z.enum(['local', 'test', 'staging', 'production']);

export const livenessResponseSchema = z.object({
  status: z.literal('ok'),
  environment: appEnvSchema,
  apiVersion: z.literal('v1'),
  timestamp: z.string(),
});

export const readinessResponseSchema = z.object({
  status: z.literal('ready'),
  environment: appEnvSchema,
  apiVersion: z.literal('v1'),
  timestamp: z.string(),
  dependencies: z.object({
    firestore: z.literal('ok'),
  }),
});
