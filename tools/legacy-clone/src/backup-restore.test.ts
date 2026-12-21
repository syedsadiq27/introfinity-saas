import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeCollectionChecksums,
  decryptBackupPayload,
  deriveCollectionKey,
  encryptBackupPayload,
  isWipeEligibleForTenant,
  planRestoreActions,
  summarizeFinancialTotals,
  type BackupDocEntry,
  type BackupManifest,
} from './backup-restore.js';

const sampleDocs: BackupDocEntry[] = [
  {
    path: 'tenants/ten-mig-fnf',
    collectionKey: deriveCollectionKey('tenants/ten-mig-fnf', 'ten-mig-fnf'),
    data: { slug: 'fast-and-fit', status: 'active' },
  },
  {
    path: 'tenants/ten-mig-fnf/historicalReceipts/r-1',
    collectionKey: deriveCollectionKey(
      'tenants/ten-mig-fnf/historicalReceipts/r-1',
      'ten-mig-fnf'
    ),
    data: { amountMinor: 150000, amountPaidMinor: 150000, currency: 'INR' },
  },
  {
    path: 'tenants/ten-mig-fnf/historicalReceipts/r-2',
    collectionKey: deriveCollectionKey(
      'tenants/ten-mig-fnf/historicalReceipts/r-2',
      'ten-mig-fnf'
    ),
    data: { currency: 'INR', amountPaidMinor: 250000, amountMinor: 250000 },
  },
  {
    path: 'users/owner-1/tenantMemberships/ten-mig-fnf',
    collectionKey: deriveCollectionKey(
      'users/owner-1/tenantMemberships/ten-mig-fnf',
      'ten-mig-fnf'
    ),
    data: { tenantId: 'ten-mig-fnf', staff: { status: 'active' } },
  },
  {
    path: 'tenantSlugs/fit-n-fast',
    collectionKey: deriveCollectionKey('tenantSlugs/fit-n-fast', 'ten-mig-fnf'),
    data: { tenantId: 'ten-mig-fnf', slug: 'fit-n-fast' },
  },
];

test('deriveCollectionKey classifies tenant root, subcollections, discovery docs, and top-level indexes', () => {
  assert.equal(
    deriveCollectionKey('tenants/ten-mig-fnf', 'ten-mig-fnf'),
    'tenantRoot'
  );
  assert.equal(
    deriveCollectionKey(
      'tenants/ten-mig-fnf/gymMemberships/m-1/events/e-1',
      'ten-mig-fnf'
    ),
    'gymMemberships/events'
  );
  assert.equal(
    deriveCollectionKey(
      'users/owner-1/tenantMemberships/ten-mig-fnf',
      'ten-mig-fnf'
    ),
    'userTenantMemberships'
  );
  assert.equal(
    deriveCollectionKey('users/owner-1', 'ten-mig-fnf'),
    'userIdentitySeeds'
  );
  assert.equal(
    deriveCollectionKey('publicWebsiteSnapshots/fast-and-fit', 'ten-mig-fnf'),
    'publicWebsiteSnapshots'
  );
});

test('isWipeEligibleForTenant protects shared user identities and unrelated tenant records', () => {
  assert.equal(
    isWipeEligibleForTenant(
      { path: 'tenants/ten-mig-fnf/customers/c-1', data: {} },
      'ten-mig-fnf'
    ),
    true
  );
  assert.equal(
    isWipeEligibleForTenant(
      {
        path: 'users/shared-uid/tenantMemberships/ten-mig-fnf',
        data: { tenantId: 'ten-mig-fnf' },
      },
      'ten-mig-fnf'
    ),
    true
  );
  assert.equal(
    isWipeEligibleForTenant(
      {
        path: 'users/shared-uid/tenantMemberships/ten-alpha',
        data: { tenantId: 'ten-alpha' },
      },
      'ten-mig-fnf'
    ),
    false
  );
  assert.equal(
    isWipeEligibleForTenant(
      { path: 'users/shared-uid', data: { uid: 'shared-uid' } },
      'ten-mig-fnf'
    ),
    false
  );
  assert.equal(
    isWipeEligibleForTenant(
      {
        path: 'tenantSlugs/fit-n-fast',
        data: { tenantId: 'ten-mig-fnf' },
      },
      'ten-mig-fnf'
    ),
    true
  );
  assert.equal(
    isWipeEligibleForTenant(
      {
        path: 'tenantSlugs/alpha-gym',
        data: { tenantId: 'ten-alpha' },
      },
      'ten-mig-fnf'
    ),
    false
  );
});

test('planRestoreActions preserves existing shared user identities and rejects foreign docs', () => {
  const plan = planRestoreActions({
    tenantId: 'ten-mig-fnf',
    tenantDocs: [
      ...sampleDocs,
      {
        path: 'tenantSlugs/alpha-gym',
        collectionKey: 'tenantSlugs',
        data: { tenantId: 'ten-alpha' },
      },
    ],
    userIdentitySeeds: [
      {
        path: 'users/shared-existing',
        collectionKey: 'userIdentitySeeds',
        data: { uid: 'shared-existing', displayName: 'Backup Copy' },
      },
      {
        path: 'users/new-restored',
        collectionKey: 'userIdentitySeeds',
        data: { uid: 'new-restored', displayName: 'Missing Copy' },
      },
    ],
    existingPaths: new Set(['users/shared-existing']),
  });

  assert.equal(plan.overwriteDocs.length, sampleDocs.length);
  assert.equal(plan.skippedForeignDocs.length, 1);
  assert.equal(plan.skippedForeignDocs[0]?.path, 'tenantSlugs/alpha-gym');
  assert.equal(plan.preservedExistingIdentities.length, 1);
  assert.equal(
    plan.preservedExistingIdentities[0]?.path,
    'users/shared-existing'
  );
  assert.equal(plan.createMissingIdentities.length, 1);
  assert.equal(plan.createMissingIdentities[0]?.path, 'users/new-restored');
});

test('computeCollectionChecksums is deterministic regardless of key and document order', () => {
  const first = computeCollectionChecksums(sampleDocs);
  const reversed = computeCollectionChecksums([...sampleDocs].reverse());
  assert.deepEqual(first, reversed);
  assert.equal(first.historicalReceipts.count, 2);
  assert.equal(first.tenantRoot.count, 1);
  assert.equal(first.userTenantMemberships.count, 1);
  assert.equal(first.tenantSlugs.count, 1);
});

test('summarizeFinancialTotals aggregates historical receipt minor units and operational counts', () => {
  const summary = summarizeFinancialTotals(sampleDocs);
  assert.deepEqual(summary, {
    historicalReceiptsCount: 2,
    historicalReceiptsAmountMinor: 400000,
    historicalReceiptsPaidMinor: 400000,
    operationalInvoicesCount: 0,
    operationalPaymentsCount: 0,
    operationalLedgerEntriesCount: 0,
  });
});

test('AES-256-GCM backup encryption round-trips, rejects wrong passphrase, and detects tampering', () => {
  const plaintext = JSON.stringify({ docs: sampleDocs });
  const manifest: BackupManifest = {
    schemaVersion: 2,
    tenantId: 'ten-mig-fnf',
    targetProjectId: 'demo-fast-and-fit',
    createdAt: '2026-12-21T00:00:00.000Z',
    documentCount: sampleDocs.length,
    userIdentitySeedCount: 1,
    payloadSha256: 'abc',
    collectionChecksums: computeCollectionChecksums(sampleDocs),
    financialSummary: summarizeFinancialTotals(sampleDocs),
  };

  assert.throws(
    () => encryptBackupPayload(plaintext, 'short', manifest),
    /at least 12 characters/
  );

  const envelope = encryptBackupPayload(
    plaintext,
    'rehearsal-local-passphrase-2026',
    manifest
  );
  assert.equal(
    decryptBackupPayload(envelope, 'rehearsal-local-passphrase-2026'),
    plaintext
  );

  assert.throws(() =>
    decryptBackupPayload(envelope, 'wrong-passphrase-2026')
  );

  const tamperedBytes = Buffer.from(envelope.ciphertextBase64, 'base64');
  tamperedBytes[0] = tamperedBytes[0] ^ 0xff;
  assert.throws(() =>
    decryptBackupPayload(
      { ...envelope, ciphertextBase64: tamperedBytes.toString('base64') },
      'rehearsal-local-passphrase-2026'
    )
  );
});
