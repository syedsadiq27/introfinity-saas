import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';

export const OBJECT_STORAGE_PORT = Symbol('OBJECT_STORAGE_PORT');

export type StorageConfig = {
  provider: 'gcs';
  mediaBucket: string;
  backupBucket: string;
  emulatorHost?: string;
};

export type StoredObjectMetadata = {
  bucket: string;
  objectKey: string;
  sha256: string;
  sizeBytes: number;
  contentType: string | null;
};

export type StoredObjectPayload = {
  buffer: Buffer;
  contentType: string | null;
  sha256: string;
  sizeBytes: number;
};

export interface ObjectStoragePort {
  putObject(params: {
    bucket: string;
    objectKey: string;
    buffer: Buffer;
    contentType: string;
    cacheControl?: string;
    metadata?: Record<string, string>;
  }): Promise<StoredObjectMetadata>;

  getObject(params: {
    bucket: string;
    objectKey: string;
  }): Promise<StoredObjectPayload | null>;

  headObject(params: { bucket: string; objectKey: string }): Promise<{
    exists: boolean;
    sizeBytes?: number;
    contentType?: string | null;
  }>;

  deleteObject(params: { bucket: string; objectKey: string }): Promise<void>;

  listObjectKeys(params: { bucket: string; prefix: string }): Promise<string[]>;
}

export function computeBufferSha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export function assertRelativeObjectKey(objectKey: string): void {
  if (
    !objectKey ||
    objectKey.startsWith('/') ||
    objectKey.includes('://') ||
    objectKey.includes('\\') ||
    objectKey.includes('..') ||
    objectKey.includes('//') ||
    /[\r\n\0]/.test(objectKey)
  ) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'Object storage key must be a safe relative path',
    });
  }
}

export function assertTenantScopedRelativeObjectKey(
  tenantId: string,
  objectKey: string
): void {
  assertRelativeObjectKey(objectKey);
  const prefix = `tenants/${tenantId}/`;
  if (!objectKey.startsWith(prefix)) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'Invalid tenant-scoped private storage path',
    });
  }
}
