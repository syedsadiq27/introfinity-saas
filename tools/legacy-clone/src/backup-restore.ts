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

export type BackupRestorePolicy = 'overwrite' | 'create_if_missing';

export type BackupDocEntry = {
  path: string;
  collectionKey: string;
  data: Record<string, EncodedValue>;
  restorePolicy?: BackupRestorePolicy;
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
  schemaVersion: 2;
  tenantId: string;
  targetProjectId: string;
  createdAt: string;
  documentCount: number;
  docs: BackupDocEntry[];
  userIdentitySeeds: BackupDocEntry[];
};

export type BackupManifest = {
  schemaVersion: 2;
  tenantId: string;
  targetProjectId: string;
  createdAt: string;
  documentCount: number;
  userIdentitySeedCount: number;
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
  createdUserIdentityCount: number;
  preservedExistingUserIdentityCount: number;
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
  if (
    parts.length === 4 &&
    parts[0] === 'users' &&
    parts[2] === 'tenantMemberships'
  ) {
    return 'userTenantMemberships';
  }
  if (parts.length === 2 && parts[0] === 'users') {
    return 'userIdentitySeeds';
  }
  return parts[0] ?? 'root';
}

export function isWipeEligibleForTenant(
  entry: Pick<BackupDocEntry, 'path' | 'data'>,
  tenantId: string
): boolean {
  if (
    entry.path === `tenants/${tenantId}` ||
    entry.path.startsWith(`tenants/${tenantId}/`)
  ) {
    return true;
  }
  const parts = entry.path.split('/');
  if (
    parts.length === 4 &&
    parts[0] === 'users' &&
    parts[2] === 'tenantMemberships' &&
    parts[3] === tenantId
  ) {
    return true;
  }
  if (
    parts.length === 2 &&
    (parts[0] === 'tenantSlugs' ||
      parts[0] === 'publicWebsiteSnapshots' ||
      parts[0] === 'publicWebsiteDomains')
  ) {
    return entry.data.tenantId === tenantId;
  }
  return false;
}

export function planRestoreActions(params: {
  tenantId: string;
  tenantDocs: readonly BackupDocEntry[];
  userIdentitySeeds: readonly BackupDocEntry[];
  existingPaths: ReadonlySet<string>;
}): {
  overwriteDocs: BackupDocEntry[];
  createMissingIdentities: BackupDocEntry[];
  preservedExistingIdentities: BackupDocEntry[];
  skippedForeignDocs: BackupDocEntry[];
} {
  const overwriteDocs: BackupDocEntry[] = [];
  const skippedForeignDocs: BackupDocEntry[] = [];
  for (const doc of params.tenantDocs) {
    if (isWipeEligibleForTenant(doc, params.tenantId)) {
      overwriteDocs.push(doc);
    } else {
      skippedForeignDocs.push(doc);
    }
  }

  const createMissingIdentities: BackupDocEntry[] = [];
  const preservedExistingIdentities: BackupDocEntry[] = [];
  for (const seed of params.userIdentitySeeds) {
    if (params.existingPaths.has(seed.path)) {
      preservedExistingIdentities.push(seed);
    } else {
      createMissingIdentities.push(seed);
    }
  }

  return {
    overwriteDocs,
    createMissingIdentities,
    preservedExistingIdentities,
    skippedForeignDocs,
  };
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

function encodeDocData(raw: Record<string, unknown>): Record<string, EncodedValue> {
  const encoded: Record<string, EncodedValue> = {};
  for (const [k, v] of Object.entries(raw)) {
    encoded[k] = encodeValue(v);
  }
  return encoded;
}

async function collectSubcollectionDocs(
  sub: FirebaseFirestore.CollectionReference,
  tenantId: string,
  out: BackupDocEntry[]
): Promise<void> {
  const [snap, allRefs] = await Promise.all([sub.get(), sub.listDocuments()]);
  const existingMap = new Map<string, Record<string, unknown>>();
  for (const docSnap of snap.docs) {
    existingMap.set(docSnap.ref.path, docSnap.data() as Record<string, unknown>);
    out.push({
      path: docSnap.ref.path,
      collectionKey: deriveCollectionKey(docSnap.ref.path, tenantId),
      data: encodeDocData(docSnap.data() as Record<string, unknown>),
      restorePolicy: 'overwrite',
    });
  }

  const concurrency = 25;
  for (let i = 0; i < allRefs.length; i += concurrency) {
    const chunk = allRefs.slice(i, i + concurrency);
    await Promise.all(
      chunk.map(async (childRef) => {
        if (!existingMap.has(childRef.path)) {
          const nestedSubs = await childRef.listCollections();
          for (const nested of nestedSubs) {
            await collectSubcollectionDocs(nested, tenantId, out);
          }
          return;
        }
        const nestedSubs = await childRef.listCollections();
        for (const nested of nestedSubs) {
          await collectSubcollectionDocs(nested, tenantId, out);
        }
      })
    );
  }
}

async function collectDocumentTree(
  docRef: DocumentReference,
  tenantId: string,
  out: BackupDocEntry[]
): Promise<void> {
  const snap = await docRef.get();
  if (snap.exists) {
    const raw = snap.data() as Record<string, unknown>;
    out.push({
      path: docRef.path,
      collectionKey: deriveCollectionKey(docRef.path, tenantId),
      data: encodeDocData(raw),
      restorePolicy: 'overwrite',
    });
  }
  const subcollections = await docRef.listCollections();
  for (const sub of subcollections) {
    await collectSubcollectionDocs(sub, tenantId, out);
  }
}

async function collectTenantBackupState(
  db: Firestore,
  tenantId: string
): Promise<{
  docs: BackupDocEntry[];
  userIdentitySeeds: BackupDocEntry[];
}> {
  const docsByPath = new Map<string, BackupDocEntry>();
  const addTenantDoc = (entry: BackupDocEntry) => {
    if (isWipeEligibleForTenant(entry, tenantId)) {
      docsByPath.set(entry.path, entry);
    }
  };

  const treeDocs: BackupDocEntry[] = [];
  await collectDocumentTree(db.doc(`tenants/${tenantId}`), tenantId, treeDocs);
  for (const entry of treeDocs) {
    addTenantDoc(entry);
  }

  for (const colName of [
    'tenantSlugs',
    'publicWebsiteSnapshots',
    'publicWebsiteDomains',
  ] as const) {
    const querySnap = await db
      .collection(colName)
      .where('tenantId', '==', tenantId)
      .get();
    for (const docSnap of querySnap.docs) {
      const encoded = encodeDocData(docSnap.data() as Record<string, unknown>);
      addTenantDoc({
        path: docSnap.ref.path,
        collectionKey: deriveCollectionKey(docSnap.ref.path, tenantId),
        data: encoded,
        restorePolicy: 'overwrite',
      });
    }
  }

  const rootDoc = docsByPath.get(`tenants/${tenantId}`);
  const slug =
    rootDoc && typeof rootDoc.data.slug === 'string' ? rootDoc.data.slug : null;
  if (slug) {
    for (const extraPath of [
      `tenantSlugs/${slug}`,
      `publicWebsiteSnapshots/${slug}`,
    ]) {
      if (docsByPath.has(extraPath)) {
        continue;
      }
      const snap = await db.doc(extraPath).get();
      if (snap.exists) {
        const raw = snap.data() as Record<string, unknown>;
        if (raw.tenantId === tenantId) {
          addTenantDoc({
            path: extraPath,
            collectionKey: deriveCollectionKey(extraPath, tenantId),
            data: encodeDocData(raw),
            restorePolicy: 'overwrite',
          });
        }
      }
    }
  }

  const referencedUids = new Set<string>();
  for (const entry of treeDocs) {
    if (entry.collectionKey === 'memberships') {
      const uid =
        typeof entry.data.uid === 'string' && entry.data.uid
          ? entry.data.uid
          : entry.path.split('/').pop();
      if (uid) {
        referencedUids.add(uid);
      }
    } else if (entry.collectionKey === 'customers') {
      const linked =
        typeof entry.data.linkedUserUid === 'string' && entry.data.linkedUserUid
          ? entry.data.linkedUserUid
          : typeof entry.data.linkedUid === 'string' && entry.data.linkedUid
            ? entry.data.linkedUid
            : null;
      if (linked) {
        referencedUids.add(linked);
      }
    }
  }

  const membershipGroupSnap = await db
    .collectionGroup('tenantMemberships')
    .where('tenantId', '==', tenantId)
    .get();
  for (const docSnap of membershipGroupSnap.docs) {
    const parts = docSnap.ref.path.split('/');
    if (
      parts.length === 4 &&
      parts[0] === 'users' &&
      parts[2] === 'tenantMemberships' &&
      parts[3] === tenantId
    ) {
      referencedUids.add(parts[1]!);
      addTenantDoc({
        path: docSnap.ref.path,
        collectionKey: deriveCollectionKey(docSnap.ref.path, tenantId),
        data: encodeDocData(docSnap.data() as Record<string, unknown>),
        restorePolicy: 'overwrite',
      });
    }
  }

  for (const uid of referencedUids) {
    const membershipPath = `users/${uid}/tenantMemberships/${tenantId}`;
    if (!docsByPath.has(membershipPath)) {
      const snap = await db.doc(membershipPath).get();
      if (snap.exists) {
        addTenantDoc({
          path: membershipPath,
          collectionKey: deriveCollectionKey(membershipPath, tenantId),
          data: encodeDocData(snap.data() as Record<string, unknown>),
          restorePolicy: 'overwrite',
        });
      }
    }
  }

  const userIdentitySeeds: BackupDocEntry[] = [];
  for (const uid of [...referencedUids].sort()) {
    const userPath = `users/${uid}`;
    const snap = await db.doc(userPath).get();
    if (snap.exists) {
      userIdentitySeeds.push({
        path: userPath,
        collectionKey: 'userIdentitySeeds',
        data: encodeDocData(snap.data() as Record<string, unknown>),
        restorePolicy: 'create_if_missing',
      });
    }
  }

  const docs = [...docsByPath.values()].sort((a, b) =>
    a.path.localeCompare(b.path)
  );
  return { docs, userIdentitySeeds };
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
  const { docs, userIdentitySeeds } = await collectTenantBackupState(
    db,
    options.tenantId
  );
  if (docs.length === 0) {
    throw new Error(
      `No documents found for tenant ${options.tenantId} in ${options.targetProjectId}.`
    );
  }

  const createdAt = new Date().toISOString();
  const payload: BackupPayload = {
    schemaVersion: 2,
    tenantId: options.tenantId,
    targetProjectId: options.targetProjectId,
    createdAt,
    documentCount: docs.length,
    docs,
    userIdentitySeeds,
  };
  const plaintext = JSON.stringify(payload);
  const payloadSha256 = createHash('sha256').update(plaintext).digest('hex');
  const manifest: BackupManifest = {
    schemaVersion: 2,
    tenantId: options.tenantId,
    targetProjectId: options.targetProjectId,
    createdAt,
    documentCount: docs.length,
    userIdentitySeedCount: userIdentitySeeds.length,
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
        userIdentitySeedCount: manifest.userIdentitySeedCount,
        collectionCounts: Object.fromEntries(
          Object.entries(manifest.collectionChecksums).map(([k, v]) => [
            k,
            v.count,
          ])
        ),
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
    const existing = await collectTenantBackupState(db, options.tenantId);
    const wipePaths = existing.docs
      .filter((entry) => isWipeEligibleForTenant(entry, options.tenantId))
      .map((entry) => entry.path);
    await deleteDocPaths(db, wipePaths);
  }

  const identitySeeds = payload.userIdentitySeeds ?? [];
  const existingIdentityPaths = new Set<string>();
  for (const seed of identitySeeds) {
    const snap = await db.doc(seed.path).get();
    if (snap.exists) {
      existingIdentityPaths.add(seed.path);
    }
  }

  const restorePlan = planRestoreActions({
    tenantId: options.tenantId,
    tenantDocs: payload.docs,
    userIdentitySeeds: identitySeeds,
    existingPaths: existingIdentityPaths,
  });

  if (restorePlan.skippedForeignDocs.length > 0) {
    throw new Error(
      `Refusing to restore ${restorePlan.skippedForeignDocs.length} document(s) not owned by tenant ${options.tenantId}.`
    );
  }

  const chunkSize = 400;
  for (let i = 0; i < restorePlan.overwriteDocs.length; i += chunkSize) {
    const batch = db.batch();
    for (const entry of restorePlan.overwriteDocs.slice(i, i + chunkSize)) {
      const decoded: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(entry.data)) {
        decoded[k] = decodeValue(v, (path) => db.doc(path));
      }
      batch.set(db.doc(entry.path), decoded);
    }
    await batch.commit();
  }

  for (
    let i = 0;
    i < restorePlan.createMissingIdentities.length;
    i += chunkSize
  ) {
    const batch = db.batch();
    for (const seed of restorePlan.createMissingIdentities.slice(
      i,
      i + chunkSize
    )) {
      const decoded: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(seed.data)) {
        decoded[k] = decodeValue(v, (path) => db.doc(path));
      }
      batch.create(db.doc(seed.path), decoded);
    }
    await batch.commit();
  }

  const { docs: restoredDocs, userIdentitySeeds: restoredIdentities } =
    await collectTenantBackupState(db, options.tenantId);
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
  const restoredIdentityPaths = new Set(restoredIdentities.map((d) => d.path));
  for (const seed of identitySeeds) {
    if (!restoredIdentityPaths.has(seed.path)) {
      mismatches.push(`missing user identity profile: ${seed.path}`);
    }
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
    createdUserIdentityCount: restorePlan.createMissingIdentities.length,
    preservedExistingUserIdentityCount:
      restorePlan.preservedExistingIdentities.length,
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
