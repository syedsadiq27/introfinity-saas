import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
import { PrivateStorageService } from '../src/infrastructure/firebase/private-storage.service';
import { TenantMediaBackupService } from '../src/infrastructure/storage/media-backup.service';
import {
  assertRelativeObjectKey,
  assertTenantScopedRelativeObjectKey,
  OBJECT_STORAGE_PORT,
  type ObjectStoragePort,
} from '../src/infrastructure/storage/object-storage.port';
import { seedSyntheticEmulator, SYNTHETIC_PASSWORD } from './seed';

const VALID_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

function loadLocalPhotoFixture(): Buffer {
  const stagingDir = resolve(process.cwd(), '../../.local/clone/photo-staging');
  if (existsSync(stagingDir)) {
    const firstPng = readdirSync(stagingDir).find((f) => f.endsWith('.png'));
    if (firstPng) {
      return readFileSync(resolve(stagingDir, firstPng));
    }
  }
  return VALID_PNG_BYTES;
}

async function signInEmulatorUser(email: string): Promise<string> {
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
  const res = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password: SYNTHETIC_PASSWORD,
        returnSecureToken: true,
      }),
    }
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { idToken: string };
  return body.idToken;
}

test('Phase 8D: independent GCS storage enforces relative tenant keys, distinct media/backup buckets, and verified checksum media backup/restore', async () => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST =
    process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  assert.throws(() => assertRelativeObjectKey('/tenants/ten-alpha/a.png'));
  assert.throws(() => assertRelativeObjectKey('gs://bucket/a.png'));
  assert.throws(() => assertRelativeObjectKey('tenants/ten-alpha/../secret'));
  assert.throws(() =>
    assertTenantScopedRelativeObjectKey('ten-alpha', 'tenants/ten-beta/a.png')
  );

  assert.throws(() =>
    parseEnv({
      APP_ENV: 'production',
      PORT: '3001',
      FIREBASE_PROJECT_ID: 'real-prod-project',
      PLATFORM_BASE_DOMAIN: 'introfinity.com',
      PLATFORM_PARENT_DOMAIN: 'introfinity.com',
      PLATFORM_MARKETING_ORIGIN: 'https://saas.introfinity.com',
      STORAGE_MEDIA_BUCKET: 'same-bucket-name',
      STORAGE_BACKUP_BUCKET: 'same-bucket-name',
    })
  );

  const env = parseEnv({
    APP_ENV: 'test',
    PORT: '3001',
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'demo-fast-and-fit',
    FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST,
    STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST,
    STORAGE_MEDIA_BUCKET: 'demo-fast-and-fit-media',
    STORAGE_BACKUP_BUCKET: 'demo-fast-and-fit-backups',
    RATE_LIMIT_ENABLED: 'false',
  });

  const app: INestApplication = await createApp(env);
  await app.init();

  try {
    const server = app.getHttpServer();
    const privateStorage = app.get(PrivateStorageService);
    const mediaBackup = app.get(TenantMediaBackupService);
    const rawStorage = app.get<ObjectStoragePort>(OBJECT_STORAGE_PORT);

    const adminToken = await signInEmulatorUser('admin@synthetic.example');
    const ownerToken = await signInEmulatorUser('owner-a@synthetic.example');

    await request(server)
      .put('/v1/platform/tenants/ten-alpha/subscription')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        planCode: 'growth',
        status: 'active',
        enabledProducts: ['gym'],
      });

    const fixturePng = loadLocalPhotoFixture();
    const fixtureSha = createHash('sha256').update(fixturePng).digest('hex');

    await assert.rejects(
      () =>
        privateStorage.putPrivateObject({
          tenantId: 'ten-alpha',
          objectPath: 'tenants/ten-beta/cross-tenant.png',
          buffer: fixturePng,
          contentType: 'image/png',
        }),
      /Invalid tenant-scoped private storage path/
    );

    const branchRes = await request(server)
      .post('/v1/tenants/ten-alpha/branches')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        name: 'Media Backup Branch',
        code: `mb-${Date.now()}`,
        location: 'Mumbai',
        timezone: 'Asia/Kolkata',
        currency: 'INR',
        locale: 'en-IN',
      });
    assert.equal(branchRes.status, 201);
    const branchId: string = branchRes.body.branch.branchId;

    const customerRes = await request(server)
      .post('/v1/tenants/ten-alpha/customers')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        branchId,
        fullName: 'Media Fixture Member',
        phone: '+919820012345',
      });
    assert.equal(customerRes.status, 201);
    const customerId: string = customerRes.body.customer.customerId;

    const photoUploadRes = await request(server)
      .put(`/v1/tenants/ten-alpha/customers/${customerId}/photo`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Content-Type', 'image/png')
      .send(fixturePng);
    assert.equal(photoUploadRes.status, 200);
    assert.ok(
      String(photoUploadRes.body.customer.photoAssetPath).startsWith(
        'tenants/ten-alpha/'
      )
    );
    assert.ok(
      !String(photoUploadRes.body.customer.photoAssetPath).includes('://')
    );

    const webLogoRes = await request(server)
      .put('/v1/tenants/ten-alpha/website/media/logo')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Content-Type', 'image/png')
      .send(fixturePng);
    assert.equal(webLogoRes.status, 200);

    const webHeroRes = await request(server)
      .put('/v1/tenants/ten-alpha/website/media/hero')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Content-Type', 'image/png')
      .send(fixturePng);
    assert.equal(webHeroRes.status, 200);

    const publishRes = await request(server)
      .post('/v1/tenants/ten-alpha/website/publish')
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(publishRes.status, 200);

    const backupId = `bkp-${Date.now()}`;
    const manifest = await mediaBackup.backupTenantMedia({
      tenantId: 'ten-alpha',
      backupId,
    });
    assert.equal(manifest.mediaBucket, 'demo-fast-and-fit-media');
    assert.equal(manifest.backupBucket, 'demo-fast-and-fit-backups');
    assert.equal(manifest.missingReferences.length, 0);
    assert.equal(manifest.objectCount, 3);
    for (const obj of manifest.objects) {
      assert.equal(obj.sha256, fixtureSha);
      assert.ok(obj.objectKey.startsWith('tenants/ten-alpha/'));
      const inBackup = await rawStorage.headObject({
        bucket: 'demo-fast-and-fit-backups',
        objectKey: obj.backupObjectKey,
      });
      assert.equal(inBackup.exists, true);
    }

    for (const obj of manifest.objects) {
      await rawStorage.deleteObject({
        bucket: 'demo-fast-and-fit-media',
        objectKey: obj.objectKey,
      });
    }

    const missingPhotoRes = await request(server)
      .get(`/v1/tenants/ten-alpha/customers/${customerId}/photo`)
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(missingPhotoRes.status, 404);

    const restoreReport = await mediaBackup.restoreTenantMedia({
      tenantId: 'ten-alpha',
      backupId,
      wipeExistingReferencedFirst: true,
    });
    assert.equal(restoreReport.allChecksumsMatch, true);
    assert.equal(restoreReport.allDatabaseReferencesValid, true);
    assert.equal(restoreReport.restoredObjectCount, 3);
    assert.equal(restoreReport.verifiedReferenceCount, 3);
    assert.deepEqual(restoreReport.mismatches, []);

    const restoredPhotoRes = await request(server)
      .get(`/v1/tenants/ten-alpha/customers/${customerId}/photo`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .buffer(true);
    assert.equal(restoredPhotoRes.status, 200);
    assert.equal(
      createHash('sha256')
        .update(restoredPhotoRes.body as Buffer)
        .digest('hex'),
      fixtureSha
    );

    const restoredPublicLogoRes = await request(server)
      .get('/v1/public/sites/alpha-athletics/media/logo')
      .buffer(true);
    assert.equal(restoredPublicLogoRes.status, 200);
    assert.equal(
      createHash('sha256')
        .update(restoredPublicLogoRes.body as Buffer)
        .digest('hex'),
      fixtureSha
    );
  } finally {
    await app.close();
  }
});
