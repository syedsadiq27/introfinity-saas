import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
} from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getApps, initializeApp } from 'firebase-admin/app';
import {
  getFirestore,
  type DocumentReference,
  type Firestore,
} from 'firebase-admin/firestore';
import { decodeValue, encodeValue, type EncodedValue } from './codec.js';

export type BackupDocEntry = {
  path: string;
  collectionKey: string;
  data: Record<string, EncodedValue>;
};

export type CollectionChecksum = {
  count: number;
  sha256: string;
};

export type BackupFinancialSummary = {
  historicalReceiptsCount: number;
  historicalReceiptsAmountMinor: number;
  historicalReceiptsPaidMinor: number;
  operationalInvoicesCount: number;
  operationalPaymentsCount: number;
  operationalLedgerEntriesCount: number;
};

export type BackupPayload = {
  schemaVersion: 1;
  tenantId: string;
  targetProjectId: string;
  createdAt: string;
  documentCount: number;
  docs: BackupDocEntry[];
};

export type BackupManifest = {
  schemaVersion: 1;
  tenantId: string;
  targetProjectId: string;
  createdAt: string;
  documentCount: number;
  payloadSha256: string;
  collectionChecksums: Record<string, CollectionChecksum>;
  financialSummary: BackupFinancialSummary;
};

export type EncryptedBackupEnvelope = {
  version: 1;
  algorithm: 'aes-256-gcm';
  kdf: 'scrypt';
  saltBase64: string;
  ivBase64: string;
  authTagBase64: string;
  ciphertextBase64: string;
  manifest: BackupManifest;
};

export type RestoreVerificationReport = {
  tenantId: string;
  targetProjectId: string;
  wipedBeforeRestore: boolean;
  restoredDocumentCount: number;
  expectedDocumentCount: number;
  allChecksumsMatch: boolean;
  financialTotalsMatch: boolean;
  mismatches: string[];
  financialSummary: BackupFinancialSummary;
};

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item));
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
  }
  return sorted;
}

export function deriveCollectionKey(docPath: string, tenantId: string): string {
  if (docPath === `tenants/${tenantId}`) {
    return 'tenantRoot';
  }
  const prefix = `tenants/${tenantId}/`;
  if (docPath.startsWith(prefix)) {
    const rest = docPath.slice(prefix.length).split('/');
    const collectionSegments: string[] = [];
    for (let i = 0; i < rest.length; i += 2) {
      collectionSegments.push(rest[i]);
    }
    return collectionSegments.join('/');
  }
  const parts = docPath.split('/');
  return parts[0] ?? 'root';
}

export function computeCollectionChecksums(
  docs: BackupDocEntry[]
): Record<string, CollectionChecksum> {
  const grouped = new Map<string, BackupDocEntry[]>();
  for (const doc of docs) {
    const list = grouped.get(doc.collectionKey) ?? [];
    list.push(doc);
    grouped.set(doc.collectionKey, list);
  }
  const out: Record<string, CollectionChecksum> = {};
  for (const key of [...grouped.keys()].sort()) {
    const list = (grouped.get(key) ?? []).sort((a, b) =>
      a.path.localeCompare(b.path)
    );
    const hash = createHash('sha256');
    for (const item of list) {
      hash.update(item.path);
      hash.update('\0');
      hash.update(JSON.stringify(canonicalize(item.data)));
      hash.update('\n');
    }
    out[key] = {
      count: list.length,
      sha256: hash.digest('hex'),
    };
  }
  return out;
}

export function summarizeFinancialTotals(
  docs: BackupDocEntry[]
): BackupFinancialSummary {
  let historicalReceiptsCount = 0;
  let historicalReceiptsAmountMinor = 0;
  let historicalReceiptsPaidMinor = 0;
  let operationalInvoicesCount = 0;
  let operationalPaymentsCount = 0;
  let operationalLedgerEntriesCount = 0;

  for (const doc of docs) {
    if (doc.collectionKey === 'historicalReceipts') {
      historicalReceiptsCount += 1;
      const amount = doc.data.amountMinor;
      const paid = doc.data.amountPaidMinor;
      if (typeof amount === 'number') {
        historicalReceiptsAmountMinor += amount;
      }
      if (typeof paid === 'number') {
        historicalReceiptsPaidMinor += paid;
      }
    } else if (doc.collectionKey === 'invoices') {
      operationalInvoicesCount += 1;
    } else if (doc.collectionKey === 'payments') {
      operationalPaymentsCount += 1;
    } else if (doc.collectionKey === 'ledgerEntries') {
      operationalLedgerEntriesCount += 1;
    }
  }

  return {
    historicalReceiptsCount,
    historicalReceiptsAmountMinor,
    historicalReceiptsPaidMinor,
    operationalInvoicesCount,
    operationalPaymentsCount,
    operationalLedgerEntriesCount,
  };
}

export function encryptBackupPayload(
  plaintext: string,
  passphrase: string,
  manifest: BackupManifest
): EncryptedBackupEnvelope {
  if (!passphrase || passphrase.length < 12) {
    throw new Error(
      'Backup encryption passphrase must be at least 12 characters.'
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

export function decryptBackupPayload(
  envelope: EncryptedBackupEnvelope,
  passphrase: string
): string {
  if (envelope.version !== 1 || envelope.algorithm !== 'aes-256-gcm') {
    throw new Error('Unsupported encrypted backup envelope format.');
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

function getDb(projectId: string): Firestore {
  const appName = `backup-restore-${projectId}`;
  const existing = getApps().find((a) => a.name === appName);
  const app = existing ?? initializeApp({ projectId }, appName);
  return getFirestore(app);
}

async function collectDocumentTree(
  docRef: DocumentReference,
  tenantId: string,
  out: BackupDocEntry[]
): Promise<void> {
  const snap = await docRef.get();
  if (snap.exists) {
    const raw = snap.data() as Record<string, unknown>;
    const encoded: Record<string, EncodedValue> = {};
    for (const [k, v] of Object.entries(raw)) {
      encoded[k] = encodeValue(v);
    }
    out.push({
      path: docRef.path,
      collectionKey: deriveCollectionKey(docRef.path, tenantId),
      data: encoded,
    });
  }
  const subcollections = await docRef.listCollections();
  for (const sub of subcollections) {
    const refs = await sub.listDocuments();
    for (const childRef of refs) {
      await collectDocumentTree(childRef, tenantId, out);
    }
  }
}

async function collectTenantBackupDocs(
  db: Firestore,
  tenantId: string
): Promise<BackupDocEntry[]> {
  const docs: BackupDocEntry[] = [];
  const rootRef = db.doc(`tenants/${tenantId}`);
  await collectDocumentTree(rootRef, tenantId, docs);

  const rootDoc = docs.find((d) => d.path === `tenants/${tenantId}`);
  const slug =
    rootDoc && typeof rootDoc.data.slug === 'string' ? rootDoc.data.slug : null;
  if (slug) {
    for (const extraPath of [
      `tenantSlugs/${slug}`,
      `publicWebsiteSnapshots/${slug}`,
    ]) {
      const snap = await db.doc(extraPath).get();
      if (snap.exists) {
        const raw = snap.data() as Record<string, unknown>;
        const encoded: Record<string, EncodedValue> = {};
        for (const [k, v] of Object.entries(raw)) {
          encoded[k] = encodeValue(v);
        }
        docs.push({
          path: extraPath,
          collectionKey: deriveCollectionKey(extraPath, tenantId),
          data: encoded,
        });
        if (
          extraPath === `publicWebsiteSnapshots/${slug}` &&
          typeof raw.customDomain === 'string' &&
          raw.customDomain
        ) {
          const domainPath = `publicWebsiteDomains/${raw.customDomain}`;
          const domainSnap = await db.doc(domainPath).get();
          if (domainSnap.exists) {
            const domainRaw = domainSnap.data() as Record<string, unknown>;
            const domainEncoded: Record<string, EncodedValue> = {};
            for (const [k, v] of Object.entries(domainRaw)) {
              domainEncoded[k] = encodeValue(v);
            }
            docs.push({
              path: domainPath,
              collectionKey: deriveCollectionKey(domainPath, tenantId),
              data: domainEncoded,
            });
          }
        }
      }
    }
  }

  docs.sort((a, b) => a.path.localeCompare(b.path));
  return docs;
}

async function deleteDocPaths(db: Firestore, paths: string[]): Promise<void> {
  const chunkSize = 400;
  for (let i = 0; i < paths.length; i += chunkSize) {
    const batch = db.batch();
    for (const path of paths.slice(i, i + chunkSize)) {
      batch.delete(db.doc(path));
    }
    await batch.commit();
  }
}

export async function runTenantBackup(options: {
  targetProjectId: string;
  tenantId: string;
  backupDir: string;
  passphrase: string;
}): Promise<{
  bundlePath: string;
  manifestPath: string;
  manifest: BackupManifest;
}> {
  const db = getDb(options.targetProjectId);
  const docs = await collectTenantBackupDocs(db, options.tenantId);
  if (docs.length === 0) {
    throw new Error(
      `No documents found for tenant ${options.tenantId} in ${options.targetProjectId}.`
    );
  }

  const createdAt = new Date().toISOString();
  const payload: BackupPayload = {
    schemaVersion: 1,
    tenantId: options.tenantId,
    targetProjectId: options.targetProjectId,
    createdAt,
    documentCount: docs.length,
    docs,
  };
  const plaintext = JSON.stringify(payload);
  const payloadSha256 = createHash('sha256').update(plaintext).digest('hex');
  const manifest: BackupManifest = {
    schemaVersion: 1,
    tenantId: options.tenantId,
    targetProjectId: options.targetProjectId,
    createdAt,
    documentCount: docs.length,
    payloadSha256,
    collectionChecksums: computeCollectionChecksums(docs),
    financialSummary: summarizeFinancialTotals(docs),
  };

  const envelope = encryptBackupPayload(
    plaintext,
    options.passphrase,
    manifest
  );
  mkdirSync(options.backupDir, { recursive: true });
  const bundlePath = resolve(
    options.backupDir,
    `${options.tenantId}-backup.enc.json`
  );
  const manifestPath = resolve(
    options.backupDir,
    `${options.tenantId}-manifest.json`
  );
  writeFileSync(bundlePath, JSON.stringify(envelope, null, 2), { mode: 0o600 });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), {
    mode: 0o600,
  });

  console.log(
    JSON.stringify(
      {
        action: 'backup',
        bundlePath,
        manifestPath,
        documentCount: manifest.documentCount,
        payloadSha256: manifest.payloadSha256,
        financialSummary: manifest.financialSummary,
      },
      null,
      2
    )
  );

  return { bundlePath, manifestPath, manifest };
}

export async function runTenantRestore(options: {
  targetProjectId: string;
  tenantId: string;
  backupDir: string;
  passphrase: string;
  wipeBeforeRestore: boolean;
}): Promise<RestoreVerificationReport> {
  const bundlePath = resolve(
    options.backupDir,
    `${options.tenantId}-backup.enc.json`
  );
  const envelope = JSON.parse(
    readFileSync(bundlePath, 'utf8')
  ) as EncryptedBackupEnvelope;

  const plaintext = decryptBackupPayload(envelope, options.passphrase);
  const actualSha256 = createHash('sha256').update(plaintext).digest('hex');
  if (actualSha256 !== envelope.manifest.payloadSha256) {
    throw new Error(
      'Decrypted backup payload SHA-256 does not match manifest.'
    );
  }

  const payload = JSON.parse(plaintext) as BackupPayload;
  if (payload.tenantId !== options.tenantId) {
    throw new Error(
      `Backup tenant mismatch: expected ${options.tenantId}, found ${payload.tenantId}.`
    );
  }

  const db = getDb(options.targetProjectId);
  if (options.wipeBeforeRestore) {
    const existing = await collectTenantBackupDocs(db, options.tenantId);
    await deleteDocPaths(
      db,
      existing.map((d) => d.path)
    );
  }

  const chunkSize = 400;
  for (let i = 0; i < payload.docs.length; i += chunkSize) {
    const batch = db.batch();
    for (const entry of payload.docs.slice(i, i + chunkSize)) {
      const decoded: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(entry.data)) {
        decoded[k] = decodeValue(v, (path) => db.doc(path));
      }
      batch.set(db.doc(entry.path), decoded);
    }
    await batch.commit();
  }

  const restoredDocs = await collectTenantBackupDocs(db, options.tenantId);
  const restoredChecksums = computeCollectionChecksums(restoredDocs);
  const restoredFinancial = summarizeFinancialTotals(restoredDocs);
  const expectedChecksums = envelope.manifest.collectionChecksums;
  const expectedFinancial = envelope.manifest.financialSummary;

  const mismatches: string[] = [];
  if (restoredDocs.length !== envelope.manifest.documentCount) {
    mismatches.push(
      `documentCount: expected ${envelope.manifest.documentCount}, got ${restoredDocs.length}`
    );
  }
  const allKeys = new Set([
    ...Object.keys(expectedChecksums),
    ...Object.keys(restoredChecksums),
  ]);
  for (const key of [...allKeys].sort()) {
    const exp = expectedChecksums[key];
    const got = restoredChecksums[key];
    if (!exp || !got || exp.count !== got.count || exp.sha256 !== got.sha256) {
      mismatches.push(
        `collection ${key}: expected ${JSON.stringify(exp)}, got ${JSON.stringify(got)}`
      );
    }
  }
  const financialTotalsMatch =
    JSON.stringify(restoredFinancial) === JSON.stringify(expectedFinancial);
  if (!financialTotalsMatch) {
    mismatches.push(
      `financialSummary: expected ${JSON.stringify(expectedFinancial)}, got ${JSON.stringify(restoredFinancial)}`
    );
  }

  const report: RestoreVerificationReport = {
    tenantId: options.tenantId,
    targetProjectId: options.targetProjectId,
    wipedBeforeRestore: options.wipeBeforeRestore,
    restoredDocumentCount: restoredDocs.length,
    expectedDocumentCount: envelope.manifest.documentCount,
    allChecksumsMatch: mismatches.length === 0,
    financialTotalsMatch,
    mismatches,
    financialSummary: restoredFinancial,
  };

  console.log(JSON.stringify({ action: 'restore', ...report }, null, 2));

  if (mismatches.length > 0) {
    throw new Error(
      `Post-restore verification failed: ${mismatches.join('; ')}`
    );
  }

  return report;
}
