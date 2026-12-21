import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { extname, resolve } from 'node:path';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { readSnapshot } from './snapshot-io.js';

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const VALID_PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

export type AuditArchiveManifest = {
  schemaVersion: 1;
  sourceSystem: string;
  createdAt: string;
  recordCount: number;
  payloadSha256: string;
  actionBreakdown: Record<string, number>;
};

export type EncryptedAuditArchive = {
  version: 1;
  algorithm: 'aes-256-gcm';
  kdf: 'scrypt';
  saltBase64: string;
  ivBase64: string;
  authTagBase64: string;
  ciphertextBase64: string;
  manifest: AuditArchiveManifest;
};

export type DetectedImageFormat = {
  extension: 'jpg' | 'png' | 'webp';
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
};

export function detectImageMagicBytes(
  buffer: Buffer
): DetectedImageFormat | null {
  if (buffer.length < 12) {
    return null;
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { extension: 'jpg', contentType: 'image/jpeg' };
  }
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { extension: 'png', contentType: 'image/png' };
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { extension: 'webp', contentType: 'image/webp' };
  }
  return null;
}

export function encryptAuditArchive(
  plaintext: string,
  passphrase: string,
  manifest: AuditArchiveManifest
): EncryptedAuditArchive {
  if (!passphrase || passphrase.length < 12) {
    throw new Error(
      'Audit archive encryption passphrase must be at least 12 characters.'
    );
  }
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return {
    version: 1,
    algorithm: 'aes-256-gcm',
    kdf: 'scrypt',
    saltBase64: salt.toString('base64'),
    ivBase64: iv.toString('base64'),
    authTagBase64: authTag.toString('base64'),
    ciphertextBase64: ciphertext.toString('base64'),
    manifest,
  };
}

export function decryptAuditArchive(
  envelope: EncryptedAuditArchive,
  passphrase: string
): string {
  if (envelope.version !== 1 || envelope.algorithm !== 'aes-256-gcm') {
    throw new Error('Unsupported encrypted audit archive format.');
  }
  const salt = Buffer.from(envelope.saltBase64, 'base64');
  const iv = Buffer.from(envelope.ivBase64, 'base64');
  const authTag = Buffer.from(envelope.authTagBase64, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertextBase64, 'base64');
  const key = scryptSync(passphrase, salt, 32);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return plaintext.toString('utf8');
}

export async function runArchiveLegacyAuditLogs(params: {
  snapshotDir: string;
  archiveDir: string;
  passphrase: string;
  sourceSystem?: string;
}): Promise<{
  archivePath: string;
  manifestPath: string;
  manifest: AuditArchiveManifest;
}> {
  const sourceSystem = params.sourceSystem ?? 'fast-n-fit-legacy';
  const snapshot = await readSnapshot(params.snapshotDir);
  const auditDocs = snapshot.documents
    .filter(
      (doc) =>
        doc.exists &&
        doc.data !== null &&
        (doc.path.split('/')[0] ?? '') === 'auditLogs'
    )
    .sort((a, b) => a.id.localeCompare(b.id));

  const actionBreakdown: Record<string, number> = {};
  for (const doc of auditDocs) {
    const recordData =
      doc.data && typeof doc.data === 'object' && !Array.isArray(doc.data)
        ? (doc.data as Record<string, unknown>)
        : null;
    const rawAction =
      recordData &&
      typeof recordData.action === 'string' &&
      recordData.action.trim()
        ? recordData.action.trim()
        : 'unspecified';
    actionBreakdown[rawAction] = (actionBreakdown[rawAction] ?? 0) + 1;
  }

  const createdAt = new Date().toISOString();
  const payload = {
    schemaVersion: 1,
    sourceSystem,
    createdAt,
    recordCount: auditDocs.length,
    records: auditDocs.map((doc) => ({
      id: doc.id,
      path: doc.path,
      data: doc.data,
    })),
  };
  const plaintext = JSON.stringify(payload);
  const payloadSha256 = createHash('sha256').update(plaintext).digest('hex');

  const manifest: AuditArchiveManifest = {
    schemaVersion: 1,
    sourceSystem,
    createdAt,
    recordCount: auditDocs.length,
    payloadSha256,
    actionBreakdown,
  };

  const envelope = encryptAuditArchive(plaintext, params.passphrase, manifest);
  mkdirSync(params.archiveDir, { recursive: true });
  const archivePath = resolve(
    params.archiveDir,
    `${sourceSystem}-audit-archive.enc.json`
  );
  const manifestPath = resolve(
    params.archiveDir,
    `${sourceSystem}-audit-manifest.json`
  );
  writeFileSync(archivePath, JSON.stringify(envelope, null, 2), {
    mode: 0o600,
  });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), {
    mode: 0o600,
  });

  console.log(
    JSON.stringify(
      {
        action: 'archive-audit',
        archivePath,
        manifestPath,
        recordCount: manifest.recordCount,
        payloadSha256: manifest.payloadSha256,
        actionBreakdown,
      },
      null,
      2
    )
  );

  return { archivePath, manifestPath, manifest };
}

export async function runVerifyAuditArchive(params: {
  archiveDir: string;
  passphrase: string;
  sourceSystem?: string;
}): Promise<{
  verified: boolean;
  recordCount: number;
  payloadSha256: string;
}> {
  const sourceSystem = params.sourceSystem ?? 'fast-n-fit-legacy';
  const archivePath = resolve(
    params.archiveDir,
    `${sourceSystem}-audit-archive.enc.json`
  );
  const envelope = JSON.parse(
    readFileSync(archivePath, 'utf8')
  ) as EncryptedAuditArchive;
  const plaintext = decryptAuditArchive(envelope, params.passphrase);
  const actualSha256 = createHash('sha256').update(plaintext).digest('hex');
  if (actualSha256 !== envelope.manifest.payloadSha256) {
    throw new Error('Audit archive SHA-256 verification failed.');
  }
  const parsed = JSON.parse(plaintext) as {
    recordCount: number;
    records: unknown[];
  };
  if (
    parsed.recordCount !== envelope.manifest.recordCount ||
    parsed.records.length !== envelope.manifest.recordCount
  ) {
    throw new Error('Audit archive record count mismatch.');
  }

  console.log(
    JSON.stringify(
      {
        action: 'verify-audit-archive',
        archivePath,
        verified: true,
        recordCount: parsed.recordCount,
        payloadSha256: actualSha256,
      },
      null,
      2
    )
  );

  return {
    verified: true,
    recordCount: parsed.recordCount,
    payloadSha256: actualSha256,
  };
}

function getTargetApp(projectId: string, storageBucket: string) {
  const appName = `migrate-assets-${projectId}`;
  const existing = getApps().find((a) => a.name === appName);
  return (
    existing ??
    initializeApp(
      {
        projectId,
        storageBucket,
      },
      appName
    )
  );
}

export async function runMigrateCustomerPhotos(params: {
  targetProjectId: string;
  storageBucket: string;
  tenantId: string;
  sourceDir: string;
  sourceSystem?: string;
  actorUid?: string;
  seedLocalFixtures?: boolean;
}): Promise<{
  tenantId: string;
  expectedWithLegacyImage: number;
  uploadedCount: number;
  alreadyMigratedCount: number;
  missingSourceFileCount: number;
  invalidFileCount: number;
  unmatchedSourceFileCount: number;
  preservedPhotoCropsCount: number;
}> {
  const sourceSystem = params.sourceSystem ?? 'fast-n-fit-legacy';
  const actorUid = params.actorUid ?? 'syn-platform-admin';
  const app = getTargetApp(params.targetProjectId, params.storageBucket);
  const db = getFirestore(app);
  const bucket = getStorage(app).bucket(params.storageBucket);

  const customersSnap = await db
    .collection(`tenants/${params.tenantId}/customers`)
    .get();

  const customerByExternalId = new Map<
    string,
    {
      customerId: string;
      photoAssetPath: string | null;
      photoCrop: unknown;
      legacyHasImage: boolean;
    }
  >();

  let expectedWithLegacyImage = 0;
  for (const doc of customersSnap.docs) {
    const d = doc.data() as Record<string, unknown>;
    const extId =
      typeof d.externalId === 'string' && d.externalId.trim()
        ? d.externalId.trim()
        : typeof d.legacyCustomerId === 'string' && d.legacyCustomerId.trim()
          ? d.legacyCustomerId.trim()
          : null;
    const legacyHasImage = d.legacyHasImage === true;
    if (legacyHasImage) {
      expectedWithLegacyImage += 1;
    }
    if (extId) {
      customerByExternalId.set(extId, {
        customerId: doc.id,
        photoAssetPath:
          typeof d.photoAssetPath === 'string' && d.photoAssetPath.trim()
            ? d.photoAssetPath.trim()
            : null,
        photoCrop: d.photoCrop ?? null,
        legacyHasImage,
      });
    }
  }

  mkdirSync(params.sourceDir, { recursive: true });
  if (params.seedLocalFixtures) {
    if (!params.targetProjectId.startsWith('demo-')) {
      throw new Error(
        'Refusing to seed local photo fixtures outside a demo-* emulator project.'
      );
    }
    const fixturePng = Buffer.from(VALID_PNG_1X1_BASE64, 'base64');
    let seeded = 0;
    for (const [extId, cust] of customerByExternalId.entries()) {
      if (!cust.legacyHasImage) {
        continue;
      }
      if (seeded >= 5) {
        break;
      }
      const targetFile = resolve(params.sourceDir, `${extId}.png`);
      if (!existsSync(targetFile)) {
        writeFileSync(targetFile, fixturePng, { mode: 0o600 });
      }
      seeded += 1;
    }
  }

  const fileByExternalId = new Map<string, string>();
  const manifestFile = resolve(params.sourceDir, 'photo-manifest.json');
  if (existsSync(manifestFile)) {
    const map = JSON.parse(readFileSync(manifestFile, 'utf8')) as Record<
      string,
      string
    >;
    for (const [extId, relPath] of Object.entries(map)) {
      fileByExternalId.set(extId, resolve(params.sourceDir, relPath));
    }
  } else {
    for (const entry of readdirSync(params.sourceDir)) {
      const fullPath = resolve(params.sourceDir, entry);
      if (!statSync(fullPath).isFile()) {
        continue;
      }
      const ext = extname(entry);
      const base = ext ? entry.slice(0, -ext.length) : entry;
      if (base && !fileByExternalId.has(base)) {
        fileByExternalId.set(base, fullPath);
      }
    }
  }

  let uploadedCount = 0;
  let alreadyMigratedCount = 0;
  let missingSourceFileCount = 0;
  let invalidFileCount = 0;
  let unmatchedSourceFileCount = 0;
  let preservedPhotoCropsCount = 0;

  for (const extId of fileByExternalId.keys()) {
    if (!customerByExternalId.has(extId)) {
      unmatchedSourceFileCount += 1;
    }
  }

  for (const [extId, cust] of customerByExternalId.entries()) {
    const filePath = fileByExternalId.get(extId);
    if (!filePath || !existsSync(filePath)) {
      if (cust.legacyHasImage && !cust.photoAssetPath) {
        missingSourceFileCount += 1;
      }
      continue;
    }

    const buffer = readFileSync(filePath);
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_PHOTO_BYTES) {
      invalidFileCount += 1;
      continue;
    }
    const format = detectImageMagicBytes(buffer);
    if (!format) {
      invalidFileCount += 1;
      continue;
    }

    const contentHash = createHash('sha256')
      .update(buffer)
      .digest('hex')
      .slice(0, 16);
    const objectPath = `tenants/${params.tenantId}/customers/${cust.customerId}/photos/legacy-${contentHash}.${format.extension}`;

    if (cust.photoAssetPath === objectPath) {
      alreadyMigratedCount += 1;
      if (cust.photoCrop) {
        preservedPhotoCropsCount += 1;
      }
      continue;
    }

    const file = bucket.file(objectPath);
    await file.save(buffer, {
      resumable: false,
      metadata: {
        contentType: format.contentType,
        cacheControl: 'private, max-age=300',
        metadata: {
          tenantId: params.tenantId,
          customerId: cust.customerId,
          sourceSystem,
          externalId: extId,
        },
      },
    });

    await db
      .doc(`tenants/${params.tenantId}/customers/${cust.customerId}`)
      .update({
        photoAssetPath: objectPath,
        updatedByUid: actorUid,
        updatedAt: Timestamp.now(),
      });

    uploadedCount += 1;
    if (cust.photoCrop) {
      preservedPhotoCropsCount += 1;
    }
  }

  const report = {
    action: 'migrate-photos',
    tenantId: params.tenantId,
    storageBucket: params.storageBucket,
    sourceDir: params.sourceDir,
    expectedWithLegacyImage,
    uploadedCount,
    alreadyMigratedCount,
    missingSourceFileCount,
    invalidFileCount,
    unmatchedSourceFileCount,
    preservedPhotoCropsCount,
  };

  console.log(JSON.stringify(report, null, 2));
  return report;
}
