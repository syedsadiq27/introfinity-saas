import assert from 'node:assert/strict';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import {
  buildExportZipBuffer,
  buildSanitizedCsv,
  buildSanitizedXlsxBuffer,
  computeExportBufferFingerprint,
  formatMinorAmountForExport,
  matchesExportDateRange,
  mergeFinancialControlTotals,
  sanitizeSpreadsheetCell,
} from '../src/business/exports/export-policy';
import { normalizeImportPhone } from '../src/business/imports/import-policy';

test('sanitizeSpreadsheetCell neutralizes spreadsheet formula injection triggers', () => {
  assert.equal(sanitizeSpreadsheetCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
  assert.equal(sanitizeSpreadsheetCell('+1+1'), "'+1+1");
  assert.equal(sanitizeSpreadsheetCell('-2+3'), "'-2+3");
  assert.equal(sanitizeSpreadsheetCell('@CMD'), "'@CMD");
  assert.equal(sanitizeSpreadsheetCell('\t=1+1'), "'\t=1+1");
  assert.equal(sanitizeSpreadsheetCell('\r=1+1'), "'\r=1+1");
  assert.equal(sanitizeSpreadsheetCell('Normal Text'), 'Normal Text');
  assert.equal(sanitizeSpreadsheetCell(null), '');
});

test('exported formula-escaped phone numbers round-trip cleanly through normalizeImportPhone', () => {
  const escapedPhone = sanitizeSpreadsheetCell('+971501234567');
  assert.equal(escapedPhone, "'+971501234567");
  const normalized = normalizeImportPhone(escapedPhone, '+971');
  assert.equal(normalized.error, null);
  assert.equal(normalized.value, '+971501234567');
});

test('buildSanitizedCsv escapes quotes, commas, newlines, and formulas', () => {
  const csv = buildSanitizedCsv(
    ['fullName', 'notes'],
    [
      ['=CMD|calc', 'Line 1, "quoted"\nLine 2'],
      ['Amina', 'Regular note'],
    ]
  );
  assert.match(csv, /^fullName,notes\r\n/);
  assert.match(csv, /'=CMD\|calc,"Line 1, ""quoted""\nLine 2"\r\n/);
  assert.match(csv, /Amina,Regular note\r\n$/);
});

test('formatMinorAmountForExport formats 0, 2, and 3 decimal currencies deterministically', () => {
  assert.equal(formatMinorAmountForExport(15050, 'AED'), '150.50');
  assert.equal(formatMinorAmountForExport(1500, 'JPY'), '1500');
  assert.equal(formatMinorAmountForExport(12500, 'KWD'), '12.500');
  assert.equal(formatMinorAmountForExport(-505, 'USD'), '-5.05');
});

test('matchesExportDateRange enforces inclusive YYYY-MM-DD boundaries', () => {
  assert.equal(
    matchesExportDateRange('2026-06-15T10:00:00Z', '2026-06-01', '2026-06-30'),
    true
  );
  assert.equal(
    matchesExportDateRange('2026-06-01', '2026-06-01', '2026-06-30'),
    true
  );
  assert.equal(
    matchesExportDateRange('2026-06-30', '2026-06-01', '2026-06-30'),
    true
  );
  assert.equal(
    matchesExportDateRange('2026-05-31', '2026-06-01', '2026-06-30'),
    false
  );
  assert.equal(
    matchesExportDateRange('2026-07-01', '2026-06-01', '2026-06-30'),
    false
  );
  assert.equal(matchesExportDateRange(null, '2026-06-01', null), false);
  assert.equal(matchesExportDateRange(null, null, null), true);
});

test('buildSanitizedXlsxBuffer and buildExportZipBuffer generate valid binary packages with manifest checksums', async () => {
  const tables = [
    {
      tableName: 'customers',
      sheetName: 'Customers',
      headers: ['customerId', 'fullName', 'phone'],
      rows: [['cust-1', '=EVIL()', '+971501112233']],
    },
    {
      tableName: 'branches',
      sheetName: 'Branches',
      headers: ['branchId', 'name'],
      rows: [['br-1', 'Main Branch']],
    },
  ];

  const xlsxBuf = await buildSanitizedXlsxBuffer(tables);
  assert.ok(xlsxBuf.byteLength > 200);
  assert.equal(xlsxBuf.subarray(0, 2).toString('utf8'), 'PK');

  const zipBuf = buildExportZipBuffer({
    tables,
    manifest: { tenantId: 'ten-alpha', totalRecords: 2 },
  });
  const fingerprint = computeExportBufferFingerprint(zipBuf);
  assert.match(fingerprint, /^[a-f0-9]{64}$/);

  const extracted = unzipSync(new Uint8Array(zipBuf));
  assert.ok(extracted['customers.csv']);
  assert.ok(extracted['branches.csv']);
  assert.ok(extracted['manifest.json']);

  const customersCsv = strFromU8(extracted['customers.csv']);
  assert.ok(customersCsv.includes("'=EVIL()"));
  assert.ok(customersCsv.includes("'+971501112233"));

  const manifest = JSON.parse(strFromU8(extracted['manifest.json'])) as {
    tenantId: string;
    files: Record<string, { sha256: string; rows: number }>;
  };
  assert.equal(manifest.tenantId, 'ten-alpha');
  assert.equal(manifest.files['customers.csv']?.rows, 1);
  assert.match(manifest.files['customers.csv']?.sha256 ?? '', /^[a-f0-9]{64}$/);
});

test('mergeFinancialControlTotals aggregates totals by currency and metric', () => {
  const merged = mergeFinancialControlTotals([
    [
      {
        currency: 'AED',
        metric: 'payments_total',
        recordCount: 2,
        totalMinor: 5000,
      },
    ],
    [
      {
        currency: 'AED',
        metric: 'payments_total',
        recordCount: 1,
        totalMinor: 2500,
      },
      {
        currency: 'USD',
        metric: 'invoiced_total',
        recordCount: 3,
        totalMinor: 9000,
      },
    ],
  ]);
  assert.deepEqual(merged, [
    {
      currency: 'AED',
      metric: 'payments_total',
      recordCount: 3,
      totalMinor: 7500,
    },
    {
      currency: 'USD',
      metric: 'invoiced_total',
      recordCount: 3,
      totalMinor: 9000,
    },
  ]);
});
