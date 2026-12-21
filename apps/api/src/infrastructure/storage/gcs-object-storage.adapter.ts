import { Storage } from '@google-cloud/storage';
import { Inject, Injectable } from '@nestjs/common';
import type { AppEnv } from '../../config/env';
import { APP_ENV_TOKEN } from '../firebase/firebase.service';
import {
  assertRelativeObjectKey,
  computeBufferSha256,
  type ObjectStoragePort,
  type StoredObjectMetadata,
  type StoredObjectPayload,
} from './object-storage.port';

function normalizeEmulatorEndpoint(hostPort: string): string {
  const trimmed = hostPort.trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const code = (err as { code?: number | string }).code;
  return code === 404 || code === '404';
}

@Injectable()
export class GcsObjectStorageAdapter implements ObjectStoragePort {
  private readonly client: Storage;

  constructor(@Inject(APP_ENV_TOKEN) private readonly env: AppEnv) {
    if (
      (env.appEnv === 'local' || env.appEnv === 'test') &&
      env.storage.emulatorHost
    ) {
      this.client = new Storage({
        projectId: env.firebaseProjectId,
        apiEndpoint: normalizeEmulatorEndpoint(env.storage.emulatorHost),
      });
    } else {
      this.client = new Storage({
        projectId: env.firebaseProjectId,
      });
    }
  }

  async putObject(params: {
    bucket: string;
    objectKey: string;
    buffer: Buffer;
    contentType: string;
    cacheControl?: string;
    metadata?: Record<string, string>;
  }): Promise<StoredObjectMetadata> {
    assertRelativeObjectKey(params.objectKey);
    const sha256 = computeBufferSha256(params.buffer);
    const file = this.client.bucket(params.bucket).file(params.objectKey);
    await file.save(params.buffer, {
      resumable: false,
      metadata: {
        contentType: params.contentType,
        cacheControl: params.cacheControl ?? 'private, no-store',
        metadata: {
          ...(params.metadata ?? {}),
          sha256,
        },
      },
    });
    return {
      bucket: params.bucket,
      objectKey: params.objectKey,
      sha256,
      sizeBytes: params.buffer.byteLength,
      contentType: params.contentType,
    };
  }

  async getObject(params: {
    bucket: string;
    objectKey: string;
  }): Promise<StoredObjectPayload | null> {
    assertRelativeObjectKey(params.objectKey);
    const file = this.client.bucket(params.bucket).file(params.objectKey);
    try {
      const [buffer] = await file.download();
      let contentType: string | null = null;
      try {
        const [meta] = await file.getMetadata();
        if (typeof meta.contentType === 'string' && meta.contentType.trim()) {
          contentType = meta.contentType.trim();
        }
      } catch {
        contentType = null;
      }
      return {
        buffer,
        contentType,
        sha256: computeBufferSha256(buffer),
        sizeBytes: buffer.byteLength,
      };
    } catch (err) {
      if (isNotFoundError(err)) {
        return null;
      }
      throw err;
    }
  }

  async headObject(params: { bucket: string; objectKey: string }): Promise<{
    exists: boolean;
    sizeBytes?: number;
    contentType?: string | null;
  }> {
    assertRelativeObjectKey(params.objectKey);
    const file = this.client.bucket(params.bucket).file(params.objectKey);
    try {
      const [meta] = await file.getMetadata();
      const rawSize = Number(meta.size);
      return {
        exists: true,
        sizeBytes: Number.isFinite(rawSize) ? rawSize : undefined,
        contentType:
          typeof meta.contentType === 'string' ? meta.contentType : null,
      };
    } catch (err) {
      if (isNotFoundError(err)) {
        return { exists: false };
      }
      throw err;
    }
  }

  async deleteObject(params: {
    bucket: string;
    objectKey: string;
  }): Promise<void> {
    assertRelativeObjectKey(params.objectKey);
    await this.client
      .bucket(params.bucket)
      .file(params.objectKey)
      .delete({ ignoreNotFound: true });
  }

  async listObjectKeys(params: {
    bucket: string;
    prefix: string;
  }): Promise<string[]> {
    assertRelativeObjectKey(params.prefix);
    const [files] = await this.client.bucket(params.bucket).getFiles({
      prefix: params.prefix,
    });
    return files
      .map((file) => file.name)
      .filter((name) => typeof name === 'string' && name.length > 0)
      .sort();
  }
}
