import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CORE_IMPORT_FIELD_SPECS,
  computeImportRowFingerprint,
  normalizeImportPhone,
  parseCsvWithLineNumbers,
  parseExplicitDate,
  parseMajorAmountToMinor,
  validateBranchImportRow,
  validateColumnMapping,
  validateCustomerImportRow,
} from '../src/business/imports/import-policy';

test('parseCsvWithLineNumbers preserves exact 1-based line numbers across quoted multiline fields', () => {
  const csv = [
    'fullName,email,notes',
    'Aarav Mehta,aarav@example.com,"First line',
    'Second line',
    'Third line"',
    'Diya Nair,diya@example.com,Single line',
  ].join('\n');

  const parsed = parseCsvWithLineNumbers(csv);
  assert.equal(parsed.fileError, null);
  assert.deepEqual(parsed.headers, ['fullName', 'email', 'notes']);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0]?.sourceLineNumber, 2);
  assert.equal(
    parsed.rows[0]?.values.notes,
    'First line\nSecond line\nThird line'
  );
  assert.equal(parsed.rows[1]?.sourceLineNumber, 5);
  assert.equal(parsed.rows[1]?.values.fullName, 'Diya Nair');
});

test('parseCsvWithLineNumbers reports file-level errors before any writes', () => {
  const empty = parseCsvWithLineNumbers('   \n  ');
  assert.ok(empty.fileError);

  const duplicateHeaders = parseCsvWithLineNumbers(
    'fullName,fullName\nAlice,Bob'
  );
  assert.ok(duplicateHeaders.fileError);

  const unterminatedQuote = parseCsvWithLineNumbers(
    'fullName,notes\nAlice,"unclosed value'
  );
  assert.ok(unterminatedQuote.fileError);
});

test('validateColumnMapping rejects unmapped columns unless explicitly excluded and ignores system error metadata', () => {
  const allowedFields = CORE_IMPORT_FIELD_SPECS.customers.allowedFields;

  const rejected = validateColumnMapping({
    columnMapping: {
      headers: ['fullName', 'email', 'mysteryCol'],
      mapping: { fullName: 'fullName', email: 'email' },
      excludedColumns: [],
    },
    allowedFields,
  });
  assert.ok(rejected.some((err) => err.code === 'UNMAPPED_COLUMN'));

  const acceptedWithExclusionAndErrorCols = validateColumnMapping({
    columnMapping: {
      headers: [
        'fullName',
        'email',
        'mysteryCol',
        '__import_line',
        '__import_error_field',
        '__import_error_code',
        '__import_error_reason',
      ],
      mapping: { fullName: 'fullName', email: 'email' },
      excludedColumns: ['mysteryCol'],
    },
    allowedFields,
  });
  assert.deepEqual(acceptedWithExclusionAndErrorCols, []);

  const duplicateTarget = validateColumnMapping({
    columnMapping: {
      headers: ['name1', 'name2'],
      mapping: { name1: 'fullName', name2: 'fullName' },
      excludedColumns: [],
    },
    allowedFields,
  });
  assert.ok(
    duplicateTarget.some((err) => err.code === 'DUPLICATE_TARGET_FIELD')
  );
});

test('parseExplicitDate enforces chosen format strictly without guessing or fabricating dates', () => {
  assert.equal(
    parseExplicitDate('2026-08-15', 'YYYY-MM-DD').value,
    '2026-08-15'
  );
  assert.equal(
    parseExplicitDate('15/08/2026', 'DD/MM/YYYY').value,
    '2026-08-15'
  );
  assert.equal(
    parseExplicitDate('08/15/2026', 'MM/DD/YYYY').value,
    '2026-08-15'
  );

  assert.equal(parseExplicitDate('15/08/2026', 'YYYY-MM-DD').value, null);
  assert.equal(parseExplicitDate('2026-02-30', 'YYYY-MM-DD').value, null);
  assert.equal(parseExplicitDate('13/15/2026', 'MM/DD/YYYY').value, null);
});

test('normalizeImportPhone uses explicit country code only and rejects ambiguous local numbers without default', () => {
  const e164 = normalizeImportPhone('+971 50 123 4567', null);
  assert.equal(e164.value, '+971501234567');
  assert.equal(e164.error, null);

  const withDefault = normalizeImportPhone('050 123 4567', '+971');
  assert.equal(withDefault.value, '+971501234567');
  assert.equal(withDefault.error, null);

  const missingDefault = normalizeImportPhone('050 123 4567', null);
  assert.equal(missingDefault.value, null);
  assert.ok(missingDefault.error);
});

test('parseMajorAmountToMinor enforces ISO-4217 decimal precision without rounding or silent correction', () => {
  assert.equal(parseMajorAmountToMinor('250.50', 'AED').value, 25050);
  assert.equal(parseMajorAmountToMinor('1500', 'JPY').value, 1500);
  assert.equal(parseMajorAmountToMinor('10.5', 'JPY').value, null);
  assert.equal(parseMajorAmountToMinor('10.555', 'AED').value, null);
  assert.equal(parseMajorAmountToMinor('abc', 'AED').value, null);
});

test('row validators collect ALL validation errors per row rather than stopping at the first error', () => {
  const branchResult = validateBranchImportRow({
    fields: {
      name: '',
      code: 'BAD CODE!!',
      phone: '0501234567',
      currency: 'BAD',
    },
    options: {
      dateFormat: 'YYYY-MM-DD',
      defaultCountryCode: null,
      defaultBranchName: null,
    },
  });

  assert.equal(branchResult.normalized, null);
  assert.ok(branchResult.errors.length >= 3);
  assert.ok(branchResult.errors.some((err) => err.field === 'name'));
  assert.ok(branchResult.errors.some((err) => err.field === 'code'));
  assert.ok(branchResult.errors.some((err) => err.field === 'phone'));

  const customerResult = validateCustomerImportRow({
    fields: {
      fullName: '',
      email: 'broken',
      phone: '0501234567',
      branchName: 'Unknown Branch',
    },
    options: {
      dateFormat: 'DD/MM/YYYY',
      defaultCountryCode: null,
      defaultBranchName: null,
    },
    branches: [],
    authorizedBranchIds: null,
  });

  assert.equal(customerResult.normalized, null);
  assert.ok(customerResult.errors.length >= 4);
});

test('computeImportRowFingerprint is deterministic and distinguishes identical replays from modified payloads', () => {
  const first = computeImportRowFingerprint('customers', {
    fullName: 'Aarav Mehta',
    email: 'aarav@example.com',
  });
  const replay = computeImportRowFingerprint('customers', {
    email: 'aarav@example.com',
    fullName: 'Aarav Mehta',
  });
  const modified = computeImportRowFingerprint('customers', {
    fullName: 'Aarav Mehta Updated',
    email: 'aarav@example.com',
  });

  assert.equal(first, replay);
  assert.notEqual(first, modified);
});
