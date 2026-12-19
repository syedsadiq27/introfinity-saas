import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FirebaseService } from './firebase.service';

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024;

const ALLOWED_IMAGE_SET = new Set<string>(ALLOWED_IMAGE_MIME_TYPES);

const MIME_TO_EXTENSION: Record<AllowedImageMimeType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function detectImageMimeType(
  buffer: Buffer
): AllowedImageMimeType | null {
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function validatePrivateImageUpload(params: {
  rawContentType: string | undefined;
  buffer: unknown;
}): {
  contentType: AllowedImageMimeType;
  extension: string;
  buffer: Buffer;
} {
  const declared = (params.rawContentType ?? '')
    .split(';')[0]
    ?.trim()
    .toLowerCase();
  if (!declared || !ALLOWED_IMAGE_SET.has(declared)) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message:
        'Content-Type must be one of image/jpeg, image/png, or image/webp',
    });
  }
  if (!Buffer.isBuffer(params.buffer) || params.buffer.byteLength === 0) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'Non-empty image binary payload is required',
    });
  }
  if (params.buffer.byteLength > MAX_IMAGE_UPLOAD_BYTES) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'Image upload exceeds maximum allowed size of 5 MiB',
    });
  }
  const detected = detectImageMimeType(params.buffer);
  if (!detected || detected !== declared) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message:
        'Image binary signature does not match the declared Content-Type',
    });
  }
  return {
    contentType: detected,
    extension: MIME_TO_EXTENSION[detected],
    buffer: params.buffer,
  };
}

function assertTenantScopedPath(tenantId: string, objectPath: string): void {
  const prefix = `tenants/${tenantId}/`;
  if (
    !objectPath.startsWith(prefix) ||
    objectPath.includes('..') ||
    objectPath.includes('//')
  ) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'Invalid tenant-scoped private storage path',
    });
  }
}

@Injectable()
export class PrivateStorageService {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  async putPrivateObject(params: {
    tenantId: string;
    objectPath: string;
    buffer: Buffer;
    contentType: AllowedImageMimeType;
  }): Promise<void> {
    assertTenantScopedPath(params.tenantId, params.objectPath);
    const file = this.firebase.storage.bucket().file(params.objectPath);
    await file.save(params.buffer, {
      resumable: false,
      metadata: {
        contentType: params.contentType,
        cacheControl: 'private, no-store',
      },
    });
  }

  async getPrivateObject(params: {
    tenantId: string;
    objectPath: string;
  }): Promise<{ buffer: Buffer; contentType: string }> {
    assertTenantScopedPath(params.tenantId, params.objectPath);
    const file = this.firebase.storage.bucket().file(params.objectPath);
    const [exists] = await file.exists();
    if (!exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Private media asset not found',
      });
    }
    const [[buffer], [metadata]] = await Promise.all([
      file.download(),
      file.getMetadata(),
    ]);
    const contentType =
      typeof metadata.contentType === 'string' &&
      ALLOWED_IMAGE_SET.has(metadata.contentType)
        ? metadata.contentType
        : (detectImageMimeType(buffer) ?? 'application/octet-stream');
    return { buffer, contentType };
  }

  async deletePrivateObjectBestEffort(params: {
    tenantId: string;
    objectPath: string;
  }): Promise<void> {
    try {
      assertTenantScopedPath(params.tenantId, params.objectPath);
      await this.firebase.storage
        .bucket()
        .file(params.objectPath)
        .delete({ ignoreNotFound: true });
    } catch {
      return;
    }
  }
}
