import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeCollectionChecksums,
  decryptBackupPayload,
  deriveCollectionKey,
  encryptBackupPayload,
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
];

test('deriveCollectionKey classifies tenant root, subcollections, and top-level indexes', () => {
  assert.equal(
    deriveCollectionKey('tenants/ten-mig-fnf', 'ten-mig-fnf'),
    'tenantRoot'
  );
  assert.equal(
    deriveCollectionKey(
      'tenants/ten-mig-fnf/gymMemberships/m-1/history/h-1',
      'ten-mig-fnf'
    ),
    'gymMemberships/history'
  );
  assert.equal(
    deriveCollectionKey('publicWebsiteSnapshots/fast-and-fit', 'ten-mig-fnf'),
    'publicWebsiteSnapshots'
  );
});

test('computeCollectionChecksums is deterministic regardless of key and document order', () => {
  const first = computeCollectionChecksums(sampleDocs);
  const reversed = computeCollectionChecksums([...sampleDocs].reverse());
  assert.deepEqual(first, reversed);
  assert.equal(first.historicalReceipts.count, 2);
  assert.equal(first.tenantRoot.count, 1);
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
    schemaVersion: 1,
    tenantId: 'ten-mig-fnf',
    targetProjectId: 'demo-fast-and-fit',
    createdAt: '2026-12-21T00:00:00.000Z',
    documentCount: sampleDocs.length,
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
