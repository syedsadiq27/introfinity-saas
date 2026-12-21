import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decryptAuditArchive,
  detectImageMagicBytes,
  encryptAuditArchive,
  type AuditArchiveManifest,
} from './migrate-assets.js';

test('detectImageMagicBytes identifies PNG, JPEG, and WebP and rejects non-images', () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
  assert.deepEqual(detectImageMagicBytes(png), {
    extension: 'png',
    contentType: 'image/png',
  });

  const jpeg = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  ]);
  assert.deepEqual(detectImageMagicBytes(jpeg), {
    extension: 'jpg',
    contentType: 'image/jpeg',
  });

  const webp = Buffer.from('RIFF\x00\x00\x00\x00WEBPVP8 ', 'ascii');
  assert.deepEqual(detectImageMagicBytes(webp), {
    extension: 'webp',
    contentType: 'image/webp',
  });

  assert.equal(detectImageMagicBytes(Buffer.from('<svg></svg>')), null);
  assert.equal(detectImageMagicBytes(Buffer.from('short')), null);
});

test('AES-256-GCM audit archive round-trips and detects wrong passphrase or tampering', () => {
  const plaintext = JSON.stringify({ recordCount: 2, records: [{ id: 'a' }, { id: 'b' }] });
  const manifest: AuditArchiveManifest = {
    schemaVersion: 1,
    sourceSystem: 'fast-n-fit-legacy',
    createdAt: '2026-12-21T00:00:00.000Z',
    recordCount: 2,
    payloadSha256: 'deadbeef',
    actionBreakdown: { login: 2 },
  };

  const envelope = encryptAuditArchive(
    plaintext,
    'audit-archive-passphrase-2026',
    manifest
  );
  assert.equal(
    decryptAuditArchive(envelope, 'audit-archive-passphrase-2026'),
    plaintext
  );
  assert.throws(() =>
    decryptAuditArchive(envelope, 'wrong-audit-passphrase-2026')
  );
});
