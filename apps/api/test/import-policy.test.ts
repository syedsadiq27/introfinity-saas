import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CORE_IMPORT_FIELD_SPECS,
  computeImportRowFingerprint,
  normalizeImportPhone,
  parseCsvWithLineNumbers,
  parseExplicitDate,
  parseMajorAmountToMinor,
  resolveCustomerReference,
  validateBranchImportRow,
  validateColumnMapping,
  validateCustomerImportRow,
  validateHistoricalPaymentImportRow,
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

test('resolveCustomerReference disambiguates shared phone numbers via customerExternalId and rejects ambiguous phone-only lookups', () => {
  const customers = [
    {
      customerId: 'cust-1',
      branchId: 'br-1',
      fullName: 'Parent Member',
      phone: '+919876543210',
      email: null,
      status: 'active' as const,
      externalId: 'leg-cust-1',
    },
    {
      customerId: 'cust-2',
      branchId: 'br-1',
      fullName: 'Dependent Member',
      phone: '+919876543210',
      email: null,
      status: 'active' as const,
      externalId: 'leg-cust-2',
    },
  ];

  const byExternal = resolveCustomerReference({
    branchId: 'br-1',
    rawExternalId: 'leg-cust-2',
    rawPhone: '+919876543210',
    rawEmail: '',
    defaultCountryCode: '+91',
    customers,
  });
  assert.equal(byExternal.errors.length, 0);
  assert.equal(byExternal.customer?.customerId, 'cust-2');

  const ambiguous = resolveCustomerReference({
    branchId: 'br-1',
    rawExternalId: '',
    rawPhone: '+919876543210',
    rawEmail: '',
    defaultCountryCode: '+91',
    customers,
  });
  assert.equal(ambiguous.customer, null);
  assert.ok(ambiguous.errors.some((e) => e.code === 'AMBIGUOUS_CUSTOMER'));
});

test('validateHistoricalPaymentImportRow supports explicitly unresolved historical receipts without customer linkage', () => {
  const result = validateHistoricalPaymentImportRow({
    fields: {
      branchName: 'Main Branch',
      externalId: 'leg-pay-orphan-1',
      customerExternalId: 'deleted-cust-999',
      resolutionStatus: 'unresolved_orphan_customer',
      externalReference: 'TXN-ORPHAN-1',
      amount: '2500.00',
      amountPaid: '2500.00',
      currency: 'INR',
      method: 'upi',
      paidDate: '2026-09-15',
      paidAt: '2026-09-15T10:30:00.000Z',
    },
    options: {
      dateFormat: 'YYYY-MM-DD',
      defaultCountryCode: '+91',
      defaultBranchName: null,
      sourceSystem: 'fast-n-fit-legacy',
    },
    branches: [
      {
        branchId: 'br-1',
        name: 'Main Branch',
        code: 'main-branch',
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        status: 'active',
      },
    ],
    customers: [],
    plans: [],
    authorizedBranchIds: null,
  });

  assert.equal(result.errors.length, 0);
  assert.ok(result.normalized);
  assert.equal(result.normalized?.customerId, null);
  assert.equal(
    result.normalized?.resolutionStatus,
    'unresolved_orphan_customer'
  );
  assert.equal(result.normalized?.amountPaidMinor, 250000);
  assert.ok(result.warnings.length >= 1);
});

test('validateCustomerImportRow preserves photoCrop, legacyHasImage, archival metadata, and historical timestamps', () => {
  const result = validateCustomerImportRow({
    fields: {
      branchName: 'Main Branch',
      externalId: 'leg-cust-archived',
      fullName: 'Archived Member',
      phone: '+919800000001',
      status: 'archived',
      photoCrop: '{"x":10,"y":5,"width":80,"height":90}',
      legacyHasImage: 'true',
      createdAt: '2025-05-01T08:00:00.000Z',
      updatedAt: '2025-11-10T12:00:00.000Z',
      archivedAt: '2025-11-10T12:00:00.000Z',
    },
    options: {
      dateFormat: 'YYYY-MM-DD',
      defaultCountryCode: '+91',
      defaultBranchName: null,
      sourceSystem: 'fast-n-fit-legacy',
    },
    branches: [
      {
        branchId: 'br-1',
        name: 'Main Branch',
        code: 'main-branch',
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        status: 'active',
      },
    ],
    authorizedBranchIds: null,
  });

  assert.equal(result.errors.length, 0);
  assert.ok(result.normalized);
  assert.equal(result.normalized?.externalId, 'leg-cust-archived');
  assert.equal(result.normalized?.status, 'archived');
  assert.equal(result.normalized?.legacyHasImage, true);
  assert.deepEqual(result.normalized?.photoCrop, {
    x: 10,
    y: 5,
    width: 80,
    height: 90,
  });
  assert.equal(result.normalized?.createdAt, '2025-05-01T08:00:00.000Z');
  assert.equal(result.normalized?.archivedAt, '2025-11-10T12:00:00.000Z');
});
