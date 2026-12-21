import { Inject, Injectable } from '@nestjs/common';
import type { AppEnv } from '../../config/env';
import { APP_ENV_TOKEN, FirebaseService } from '../firebase/firebase.service';
import {
  assertTenantScopedRelativeObjectKey,
  computeBufferSha256,
  OBJECT_STORAGE_PORT,
  type ObjectStoragePort,
} from './object-storage.port';

export type TenantMediaReference = {
  objectKey: string;
  referencedBy: string[];
};

export type MediaBackupObjectEntry = {
  objectKey: string;
  backupObjectKey: string;
  sha256: string;
  sizeBytes: number;
  contentType: string;
  referencedBy: string[];
};

export type TenantMediaBackupManifest = {
  schemaVersion: 1;
  tenantId: string;
  backupId: string;
  createdAt: string;
  mediaBucket: string;
  backupBucket: string;
  objectCount: number;
  missingReferences: Array<{ objectKey: string; referencedBy: string[] }>;
  objects: MediaBackupObjectEntry[];
};

export type TenantMediaRestoreReport = {
  tenantId: string;
  backupId: string;
  mediaBucket: string;
  backupBucket: string;
  expectedObjectCount: number;
  restoredObjectCount: number;
  verifiedReferenceCount: number;
  allChecksumsMatch: boolean;
  allDatabaseReferencesValid: boolean;
  mismatches: string[];
};

function addReference(
  map: Map<string, Set<string>>,
  rawKey: unknown,
  docPath: string
): void {
  if (typeof rawKey !== 'string') {
    return;
  }
  const key = rawKey.trim();
  if (!key) {
    return;
  }
  const set = map.get(key) ?? new Set<string>();
  set.add(docPath);
  map.set(key, set);
}

@Injectable()
export class TenantMediaBackupService {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService,
    @Inject(OBJECT_STORAGE_PORT) private readonly storage: ObjectStoragePort,
    @Inject(APP_ENV_TOKEN) private readonly env: AppEnv
  ) {}

  async collectTenantMediaReferences(
    tenantId: string
  ): Promise<TenantMediaReference[]> {
    const db = this.firebase.firestore;
    const refs = new Map<string, Set<string>>();

    const [tenantSnap, customersSnap, branchesSnap, draftWebSnap, pubWebSnap] =
      await Promise.all([
        db.doc(`tenants/${tenantId}`).get(),
        db.collection(`tenants/${tenantId}/customers`).get(),
        db.collection(`tenants/${tenantId}/branches`).get(),
        db.doc(`tenants/${tenantId}/websiteConfig/default`).get(),
        db.doc(`tenants/${tenantId}/websiteConfig/published`).get(),
      ]);

    for (const doc of customersSnap.docs) {
      addReference(
        refs,
        doc.get('photoAssetPath'),
        `tenants/${tenantId}/customers/${doc.id}`
      );
    }

    for (const doc of branchesSnap.docs) {
      addReference(
        refs,
        doc.get('logoAssetPath'),
        `tenants/${tenantId}/branches/${doc.id}`
      );
    }

    for (const webSnap of [draftWebSnap, pubWebSnap]) {
      if (!webSnap.exists) {
        continue;
      }
      const branding = webSnap.get('branding') as
        { mediaSlots?: Record<string, unknown> } | undefined;
      if (branding?.mediaSlots && typeof branding.mediaSlots === 'object') {
        for (const [slot, val] of Object.entries(branding.mediaSlots)) {
          addReference(
            refs,
            val,
            `${webSnap.ref.path}#branding.mediaSlots.${slot}`
          );
        }
      }
    }

    const slug =
      tenantSnap.exists && typeof tenantSnap.get('slug') === 'string'
        ? String(tenantSnap.get('slug')).trim().toLowerCase()
        : null;
    if (slug) {
      const snapshotSnap = await db.doc(`publicWebsiteSnapshots/${slug}`).get();
      if (snapshotSnap.exists && snapshotSnap.get('tenantId') === tenantId) {
        const mediaSlots = snapshotSnap.get('mediaSlots') as
          Record<string, { assetPath?: unknown }> | undefined;
        if (mediaSlots && typeof mediaSlots === 'object') {
          for (const [slot, entry] of Object.entries(mediaSlots)) {
            addReference(
              refs,
              entry?.assetPath,
              `publicWebsiteSnapshots/${slug}#mediaSlots.${slot}`
            );
          }
        }
      }
    }

    return [...refs.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([objectKey, docSet]) => {
        assertTenantScopedRelativeObjectKey(tenantId, objectKey);
        return {
          objectKey,
          referencedBy: [...docSet].sort(),
        };
      });
  }

  async backupTenantMedia(params: {
    tenantId: string;
    backupId: string;
    mediaBucket?: string;
    backupBucket?: string;
  }): Promise<TenantMediaBackupManifest> {
    const mediaBucket = params.mediaBucket ?? this.env.storage.mediaBucket;
    const backupBucket = params.backupBucket ?? this.env.storage.backupBucket;
    const references = await this.collectTenantMediaReferences(params.tenantId);

    const objects: MediaBackupObjectEntry[] = [];
    const missingReferences: Array<{
      objectKey: string;
      referencedBy: string[];
    }> = [];

    for (const ref of references) {
      const payload = await this.storage.getObject({
        bucket: mediaBucket,
        objectKey: ref.objectKey,
      });
      if (!payload) {
        missingReferences.push(ref);
        continue;
      }
      const backupObjectKey = `backups/${params.tenantId}/${params.backupId}/objects/${ref.objectKey}`;
      const contentType = payload.contentType ?? 'application/octet-stream';
      await this.storage.putObject({
        bucket: backupBucket,
        objectKey: backupObjectKey,
        buffer: payload.buffer,
        contentType,
        cacheControl: 'private, no-store',
        metadata: {
          tenantId: params.tenantId,
          sourceObjectKey: ref.objectKey,
          sourceSha256: payload.sha256,
        },
      });
      objects.push({
        objectKey: ref.objectKey,
        backupObjectKey,
        sha256: payload.sha256,
        sizeBytes: payload.sizeBytes,
        contentType,
        referencedBy: ref.referencedBy,
      });
    }

    const manifest: TenantMediaBackupManifest = {
      schemaVersion: 1,
      tenantId: params.tenantId,
      backupId: params.backupId,
      createdAt: new Date().toISOString(),
      mediaBucket,
      backupBucket,
      objectCount: objects.length,
      missingReferences,
      objects,
    };

    await this.storage.putObject({
      bucket: backupBucket,
      objectKey: `backups/${params.tenantId}/${params.backupId}/manifest.json`,
      buffer: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'),
      contentType: 'application/json',
      cacheControl: 'private, no-store',
    });

    return manifest;
  }

  async restoreTenantMedia(params: {
    tenantId: string;
    backupId: string;
    mediaBucket?: string;
    backupBucket?: string;
    wipeExistingReferencedFirst?: boolean;
  }): Promise<TenantMediaRestoreReport> {
    const mediaBucket = params.mediaBucket ?? this.env.storage.mediaBucket;
    const backupBucket = params.backupBucket ?? this.env.storage.backupBucket;
    const manifestObj = await this.storage.getObject({
      bucket: backupBucket,
      objectKey: `backups/${params.tenantId}/${params.backupId}/manifest.json`,
    });
    if (!manifestObj) {
      throw new Error(
        `Media backup manifest not found for tenant ${params.tenantId} backup ${params.backupId}`
      );
    }

    const manifest = JSON.parse(
      manifestObj.buffer.toString('utf8')
    ) as TenantMediaBackupManifest;
    if (manifest.tenantId !== params.tenantId) {
      throw new Error(
        `Media backup tenant mismatch: expected ${params.tenantId}, found ${manifest.tenantId}`
      );
    }

    const mismatches: string[] = [];

    if (params.wipeExistingReferencedFirst) {
      for (const entry of manifest.objects) {
        assertTenantScopedRelativeObjectKey(params.tenantId, entry.objectKey);
        await this.storage.deleteObject({
          bucket: mediaBucket,
          objectKey: entry.objectKey,
        });
      }
    }

    let restoredObjectCount = 0;
    for (const entry of manifest.objects) {
      assertTenantScopedRelativeObjectKey(params.tenantId, entry.objectKey);
      const backupObj = await this.storage.getObject({
        bucket: backupBucket,
        objectKey: entry.backupObjectKey,
      });
      if (!backupObj) {
        mismatches.push(`missing backup blob: ${entry.backupObjectKey}`);
        continue;
      }
      const backupSha = computeBufferSha256(backupObj.buffer);
      if (backupSha !== entry.sha256) {
        mismatches.push(
          `backup checksum mismatch for ${entry.objectKey}: expected ${entry.sha256}, got ${backupSha}`
        );
        continue;
      }

      await this.storage.putObject({
        bucket: mediaBucket,
        objectKey: entry.objectKey,
        buffer: backupObj.buffer,
        contentType: entry.contentType,
        cacheControl: 'private, no-store',
      });

      const restoredObj = await this.storage.getObject({
        bucket: mediaBucket,
        objectKey: entry.objectKey,
      });
      if (!restoredObj) {
        mismatches.push(`restored object missing: ${entry.objectKey}`);
        continue;
      }
      if (
        restoredObj.sha256 !== entry.sha256 ||
        restoredObj.sizeBytes !== entry.sizeBytes
      ) {
        mismatches.push(
          `restored checksum/size mismatch for ${entry.objectKey}`
        );
        continue;
      }
      restoredObjectCount += 1;
    }

    const currentRefs = await this.collectTenantMediaReferences(
      params.tenantId
    );
    let verifiedReferenceCount = 0;
    for (const ref of currentRefs) {
      const head = await this.storage.headObject({
        bucket: mediaBucket,
        objectKey: ref.objectKey,
      });
      if (!head.exists) {
        mismatches.push(
          `dangling Firestore media reference: ${ref.objectKey} (${ref.referencedBy.join(', ')})`
        );
      } else {
        verifiedReferenceCount += 1;
      }
    }

    return {
      tenantId: params.tenantId,
      backupId: params.backupId,
      mediaBucket,
      backupBucket,
      expectedObjectCount: manifest.objectCount,
      restoredObjectCount,
      verifiedReferenceCount,
      allChecksumsMatch:
        restoredObjectCount === manifest.objectCount &&
        mismatches.filter((m) => !m.startsWith('dangling Firestore')).length ===
          0,
      allDatabaseReferencesValid:
        verifiedReferenceCount === currentRefs.length &&
        mismatches.filter((m) => m.startsWith('dangling Firestore')).length ===
          0,
      mismatches,
    };
  }
}
