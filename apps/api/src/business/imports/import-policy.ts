import { createHash } from 'node:crypto';
import {
  getCurrencyMinorUnitDigits,
  isValidIsoCurrency,
  isValidLocale,
  isValidTimeZone,
} from '../branches/branch-policy';
import {
  isValidCalendarDateOnly,
  normalizeE164Phone,
  normalizePhotoCrop,
} from '../customers/customer-policy';
import {
  MAX_IMPORT_CELL_LENGTH,
  MAX_IMPORT_COLUMNS,
  MAX_IMPORT_ROWS,
  SYSTEM_ERROR_METADATA_COLUMNS,
  type CoreImportType,
  type HistoricalReceiptResolutionStatus,
  type ImportColumnMapping,
  type ImportDateFormat,
  type ImportFieldError,
  type ImportFinancialControlTotal,
  type ImportOptions,
  type ImportRowPreview,
  type ImportSubmittedRow,
  type NormalizedBranchRow,
  type NormalizedCustomerRow,
  type NormalizedHistoricalPaymentRow,
  type NormalizedOpeningBalanceRow,
  type NormalizedPhotoCrop,
} from './import.types';

const SYSTEM_ERROR_SET = new Set<string>(SYSTEM_ERROR_METADATA_COLUMNS);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BRANCH_CODE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COUNTRY_CODE_PATTERN = /^\+[1-9]\d{0,3}$/;
const EXTERNAL_ID_MAX_LEN = 128;
const ALLOWED_METHODS = new Set([
  'cash',
  'upi',
  'card',
  'bank_transfer',
  'other',
]);
const ALLOWED_RESOLUTION_STATUSES = new Set<HistoricalReceiptResolutionStatus>([
  'linked',
  'unresolved_orphan_customer',
  'unresolved_quarantined_customer',
]);

export function normalizeSourceSystem(raw: string | null | undefined): string {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (!cleaned) {
    return 'tenant_import';
  }
  return cleaned.replace(/[^a-z0-9._-]+/g, '_').slice(0, 80) || 'tenant_import';
}

export function parseExternalIdField(
  raw: string | undefined,
  field: string
): { value: string | null; error: ImportFieldError | null } {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return { value: null, error: null };
  }
  if (trimmed.length > EXTERNAL_ID_MAX_LEN) {
    return {
      value: null,
      error: {
        field,
        code: 'INVALID_EXTERNAL_ID',
        message: `${field} must be at most ${EXTERNAL_ID_MAX_LEN} characters.`,
      },
    };
  }
  return { value: trimmed, error: null };
}

export function parseIsoTimestampField(
  raw: string | undefined,
  field: string
): { value: string | null; error: ImportFieldError | null } {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return { value: null, error: null };
  }
  const isoPattern =
    /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;
  if (!isoPattern.test(trimmed)) {
    return {
      value: null,
      error: {
        field,
        code: 'INVALID_TIMESTAMP',
        message: `${field} "${trimmed}" must be a valid ISO-8601 timestamp (for example 2026-08-15T10:30:00.000Z).`,
      },
    };
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return {
      value: null,
      error: {
        field,
        code: 'INVALID_TIMESTAMP',
        message: `${field} "${trimmed}" is not a valid calendar timestamp.`,
      },
    };
  }
  return { value: parsed.toISOString(), error: null };
}

export function parsePhotoCropField(raw: string | undefined): {
  value: NormalizedPhotoCrop | null;
  error: ImportFieldError | null;
} {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return { value: null, error: null };
  }
  try {
    let candidate: unknown;
    if (trimmed.startsWith('{')) {
      candidate = JSON.parse(trimmed);
    } else {
      const parts = trimmed.split(',').map((p) => Number(p.trim()));
      if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
        throw new Error('Expected x,y,width,height');
      }
      candidate = {
        x: parts[0],
        y: parts[1],
        width: parts[2],
        height: parts[3],
      };
    }
    const obj = candidate as Record<string, unknown>;
    if (
      !obj ||
      typeof obj !== 'object' ||
      typeof obj.x !== 'number' ||
      typeof obj.y !== 'number' ||
      typeof obj.width !== 'number' ||
      typeof obj.height !== 'number'
    ) {
      throw new Error('Invalid crop shape');
    }
    const normalized = normalizePhotoCrop({
      x: obj.x,
      y: obj.y,
      width: obj.width,
      height: obj.height,
    });
    return { value: normalized, error: null };
  } catch {
    return {
      value: null,
      error: {
        field: 'photoCrop',
        code: 'INVALID_PHOTO_CROP',
        message:
          'photoCrop must be valid JSON {"x":0,"y":0,"width":100,"height":100} or x,y,width,height percentages.',
      },
    };
  }
}

export function parseOptionalBooleanField(
  raw: string | undefined,
  field: string
): { value: boolean; error: ImportFieldError | null } {
  const trimmed = (raw ?? '').trim().toLowerCase();
  if (!trimmed) {
    return { value: false, error: null };
  }
  if (trimmed === 'true' || trimmed === '1' || trimmed === 'yes') {
    return { value: true, error: null };
  }
  if (trimmed === 'false' || trimmed === '0' || trimmed === 'no') {
    return { value: false, error: null };
  }
  return {
    value: false,
    error: {
      field,
      code: 'INVALID_BOOLEAN',
      message: `${field} "${raw}" must be true or false.`,
    },
  };
}

export const CORE_IMPORT_FIELD_SPECS: Record<
  CoreImportType,
  {
    allowedFields: readonly string[];
    requiredFields: readonly string[];
  }
> = {
  branches: {
    allowedFields: [
      'externalId',
      'name',
      'code',
      'location',
      'managerName',
      'phone',
      'timezone',
      'currency',
      'locale',
      'createdAt',
      'updatedAt',
    ],
    requiredFields: ['name', 'code', 'timezone', 'currency', 'locale'],
  },
  customers: {
    allowedFields: [
      'externalId',
      'branchName',
      'fullName',
      'phone',
      'email',
      'dateJoined',
      'notes',
      'status',
      'photoCrop',
      'legacyHasImage',
      'createdAt',
      'updatedAt',
      'archivedAt',
    ],
    requiredFields: ['fullName', 'phone'],
  },
  historical_payments: {
    allowedFields: [
      'externalId',
      'branchName',
      'customerExternalId',
      'customerPhone',
      'customerEmail',
      'resolutionStatus',
      'externalReference',
      'amount',
      'amountPaid',
      'currency',
      'method',
      'paidDate',
      'paidAt',
      'periodStart',
      'periodEnd',
      'planExternalId',
      'planName',
      'durationMonths',
      'notes',
      'createdAt',
    ],
    requiredFields: ['externalReference', 'amount', 'method', 'paidDate'],
  },
  opening_balances: {
    allowedFields: [
      'branchName',
      'customerExternalId',
      'customerPhone',
      'customerEmail',
      'balanceType',
      'amount',
      'currency',
      'asOfDate',
      'reference',
      'notes',
    ],
    requiredFields: ['balanceType', 'amount', 'asOfDate', 'reference'],
  },
};

export function isSystemErrorColumn(header: string): boolean {
  return SYSTEM_ERROR_SET.has(header.trim().toLowerCase());
}

export function parseCsvWithLineNumbers(text: string): {
  headers: string[];
  rows: ImportSubmittedRow[];
  fileError: string | null;
} {
  const normalized = text.replace(/^\uFEFF/, '');
  if (!normalized.trim()) {
    return {
      headers: [],
      rows: [],
      fileError: 'The uploaded CSV file is empty.',
    };
  }

  const records: Array<{ lineNumber: number; cells: string[] }> = [];
  let currentCells: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let currentLine = 1;
  let recordStartLine = 1;
  let atRecordStart = true;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    const next = normalized[i + 1];

    if (atRecordStart && ch !== '\r' && ch !== '\n') {
      recordStartLine = currentLine;
      atRecordStart = false;
    }

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        if (ch === '\r' && next === '\n') {
          currentField += '\n';
          currentLine += 1;
          i += 1;
        } else if (ch === '\n' || ch === '\r') {
          currentField += '\n';
          currentLine += 1;
        } else {
          currentField += ch;
        }
      }
      continue;
    }

    if (ch === '"') {
      if (currentField.length === 0) {
        inQuotes = true;
      } else {
        return {
          headers: [],
          rows: [],
          fileError: `Malformed quote on CSV line ${currentLine}.`,
        };
      }
    } else if (ch === ',') {
      currentCells.push(currentField);
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentCells.push(currentField);
      if (currentCells.some((cell) => cell.trim().length > 0)) {
        records.push({ lineNumber: recordStartLine, cells: currentCells });
      }
      currentCells = [];
      currentField = '';
      currentLine += 1;
      atRecordStart = true;
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      currentCells.push(currentField);
      if (currentCells.some((cell) => cell.trim().length > 0)) {
        records.push({ lineNumber: recordStartLine, cells: currentCells });
      }
      currentCells = [];
      currentField = '';
      currentLine += 1;
      atRecordStart = true;
    } else {
      currentField += ch;
    }
  }

  if (inQuotes) {
    return {
      headers: [],
      rows: [],
      fileError: `Unterminated quoted field starting near CSV line ${recordStartLine}.`,
    };
  }

  if (currentField.length > 0 || currentCells.length > 0) {
    currentCells.push(currentField);
    if (currentCells.some((cell) => cell.trim().length > 0)) {
      records.push({ lineNumber: recordStartLine, cells: currentCells });
    }
  }

  if (records.length < 2) {
    return {
      headers: [],
      rows: [],
      fileError:
        'CSV file must contain a header row and at least one data record.',
    };
  }

  const headerRecord = records[0];
  if (!headerRecord) {
    return {
      headers: [],
      rows: [],
      fileError:
        'CSV file must contain a header row and at least one data record.',
    };
  }
  const headers = headerRecord.cells.map((header) => header.trim());
  if (headers.some((h) => !h)) {
    return {
      headers: [],
      rows: [],
      fileError: 'CSV header row contains an empty column name.',
    };
  }
  const uniqueHeaders = new Set(headers);
  if (uniqueHeaders.size !== headers.length) {
    return {
      headers: [],
      rows: [],
      fileError: 'CSV header row contains duplicate column names.',
    };
  }
  if (headers.length > MAX_IMPORT_COLUMNS) {
    return {
      headers: [],
      rows: [],
      fileError: `CSV file exceeds maximum of ${MAX_IMPORT_COLUMNS} columns.`,
    };
  }

  const dataRecords = records.slice(1);
  if (dataRecords.length > MAX_IMPORT_ROWS) {
    return {
      headers: [],
      rows: [],
      fileError: `Import batch exceeds maximum of ${MAX_IMPORT_ROWS} records.`,
    };
  }

  const rows: ImportSubmittedRow[] = [];
  for (const record of dataRecords) {
    if (record.cells.length > headers.length) {
      return {
        headers: [],
        rows: [],
        fileError: `CSV line ${record.lineNumber} has ${record.cells.length} columns but header defines ${headers.length}.`,
      };
    }
    const values: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      const colName = headers[c] ?? '';
      const cell = record.cells[c] ?? '';
      if (cell.length > MAX_IMPORT_CELL_LENGTH) {
        return {
          headers: [],
          rows: [],
          fileError: `CSV line ${record.lineNumber} column "${colName}" exceeds maximum length of ${MAX_IMPORT_CELL_LENGTH} characters.`,
        };
      }
      values[colName] = cell;
    }
    rows.push({
      sourceLineNumber: record.lineNumber,
      values,
    });
  }

  return { headers, rows, fileError: null };
}

export function validateColumnMapping(params: {
  columnMapping: ImportColumnMapping;
  allowedFields: readonly string[];
}): ImportFieldError[] {
  const errors: ImportFieldError[] = [];
  const allowedSet = new Set(params.allowedFields);
  const excludedSet = new Set(params.columnMapping.excludedColumns);
  const mappedTargets = new Map<string, string>();

  if (params.columnMapping.headers.length === 0) {
    errors.push({
      field: 'headers',
      code: 'MISSING_HEADERS',
      message: 'At least one column header is required.',
    });
    return errors;
  }

  if (params.columnMapping.headers.length > MAX_IMPORT_COLUMNS) {
    errors.push({
      field: 'headers',
      code: 'TOO_MANY_COLUMNS',
      message: `Maximum ${MAX_IMPORT_COLUMNS} columns are supported per import.`,
    });
  }

  for (const header of params.columnMapping.headers) {
    if (isSystemErrorColumn(header)) {
      continue;
    }
    const target = params.columnMapping.mapping[header];
    const isExcluded = excludedSet.has(header);

    if (!target && !isExcluded) {
      errors.push({
        field: header,
        code: 'UNMAPPED_COLUMN',
        message: `Column "${header}" is neither mapped to a supported field nor explicitly excluded.`,
      });
      continue;
    }

    if (target && isExcluded) {
      errors.push({
        field: header,
        code: 'CONFLICTING_COLUMN_MAPPING',
        message: `Column "${header}" cannot be both mapped and excluded.`,
      });
      continue;
    }

    if (target) {
      if (!allowedSet.has(target)) {
        errors.push({
          field: header,
          code: 'UNKNOWN_TARGET_FIELD',
          message: `Column "${header}" maps to unsupported field "${target}".`,
        });
        continue;
      }
      if (mappedTargets.has(target)) {
        errors.push({
          field: header,
          code: 'DUPLICATE_TARGET_FIELD',
          message: `Field "${target}" is mapped more than once ("${mappedTargets.get(target)}" and "${header}").`,
        });
      } else {
        mappedTargets.set(target, header);
      }
    }
  }

  return errors;
}

export function extractMappedFields(
  values: Record<string, string>,
  columnMapping: ImportColumnMapping
): Record<string, string> {
  const result: Record<string, string> = {};
  const excludedSet = new Set(columnMapping.excludedColumns);
  for (const header of columnMapping.headers) {
    if (isSystemErrorColumn(header) || excludedSet.has(header)) {
      continue;
    }
    const target = columnMapping.mapping[header];
    if (target) {
      result[target] = (values[header] ?? '').trim();
    }
  }
  return result;
}

export function parseExplicitDate(
  raw: string,
  format: ImportDateFormat
): { value: string | null; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { value: null, error: null };
  }

  let year = '';
  let month = '';
  let day = '';

  if (format === 'YYYY-MM-DD') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (!match) {
      return {
        value: null,
        error: `Date "${trimmed}" does not match expected format YYYY-MM-DD.`,
      };
    }
    year = match[1] ?? '';
    month = match[2] ?? '';
    day = match[3] ?? '';
  } else if (format === 'DD/MM/YYYY') {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
    if (!match) {
      return {
        value: null,
        error: `Date "${trimmed}" does not match expected format DD/MM/YYYY.`,
      };
    }
    day = match[1] ?? '';
    month = match[2] ?? '';
    year = match[3] ?? '';
  } else if (format === 'MM/DD/YYYY') {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
    if (!match) {
      return {
        value: null,
        error: `Date "${trimmed}" does not match expected format MM/DD/YYYY.`,
      };
    }
    month = match[1] ?? '';
    day = match[2] ?? '';
    year = match[3] ?? '';
  }

  const iso = `${year}-${month}-${day}`;
  if (!isValidCalendarDateOnly(iso)) {
    return {
      value: null,
      error: `Date "${trimmed}" is not a valid calendar date.`,
    };
  }
  return { value: iso, error: null };
}

export function normalizeImportPhone(
  raw: string,
  defaultCountryCode?: string | null
): { value: string | null; error: string | null } {
  const rawTrimmed = raw.trim();
  if (!rawTrimmed) {
    return { value: null, error: null };
  }
  const trimmed = /^'\+\d/.test(rawTrimmed) ? rawTrimmed.slice(1) : rawTrimmed;

  if (trimmed.startsWith('+')) {
    const parsed = normalizeE164Phone(trimmed);
    if (!parsed.valid) {
      return {
        value: null,
        error: `Phone "${trimmed}" is not a valid international E.164 number.`,
      };
    }
    return { value: parsed.e164, error: null };
  }

  const code = (defaultCountryCode ?? '').trim();
  if (!code) {
    return {
      value: null,
      error: `Phone "${trimmed}" is missing a country calling code and no default country code was provided.`,
    };
  }
  if (!COUNTRY_CODE_PATTERN.test(code)) {
    return {
      value: null,
      error: `Default country code "${code}" is invalid (use format like +91 or +971).`,
    };
  }

  const digitsOnly = trimmed.replace(/[\s\-().]/g, '');
  if (!/^\d{6,14}$/.test(digitsOnly)) {
    return {
      value: null,
      error: `Phone "${trimmed}" contains invalid characters or an unsupported length.`,
    };
  }

  const combined = `${code}${digitsOnly.replace(/^0+/, '')}`;
  const parsed = normalizeE164Phone(combined);
  if (!parsed.valid) {
    return {
      value: null,
      error: `Phone "${trimmed}" with country code ${code} is not a valid E.164 number.`,
    };
  }
  return { value: parsed.e164, error: null };
}

export function parseMajorAmountToMinor(
  raw: string,
  currency: string
): { value: number | null; error: string | null } {
  const trimmed = raw.trim().replace(/,/g, '');
  if (!trimmed) {
    return { value: null, error: null };
  }

  const digits = getCurrencyMinorUnitDigits(currency);
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return {
      value: null,
      error: `Amount "${raw}" must be a non-negative decimal number.`,
    };
  }

  const [wholePart, fracPart = ''] = trimmed.split('.');
  if (fracPart.length > digits) {
    return {
      value: null,
      error: `Amount "${raw}" has more decimal places than ${currency} supports (${digits}).`,
    };
  }

  const paddedFrac = fracPart.padEnd(digits, '0');
  const combined = BigInt(`${wholePart}${paddedFrac}`);
  if (combined > BigInt(Number.MAX_SAFE_INTEGER)) {
    return {
      value: null,
      error: `Amount "${raw}" exceeds supported numeric bounds.`,
    };
  }

  return { value: Number(combined), error: null };
}

export function normalizeLookupKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function computeImportRowFingerprint(
  importType: string,
  normalizedPayload: Record<string, unknown>
): string {
  const canonical = canonicalizeObject(normalizedPayload);
  return createHash('sha256')
    .update(`${importType}:${JSON.stringify(canonical)}`)
    .digest('hex');
}

export function computeImportFileFingerprint(
  headers: readonly string[],
  rows: readonly ImportSubmittedRow[]
): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        headers,
        rows: rows.map((row) => ({
          line: row.sourceLineNumber,
          values: canonicalizeObject(row.values),
        })),
      })
    )
    .digest('hex');
}

export function computeImportFinancialControlTotals(
  importType: string,
  previewRows: readonly ImportRowPreview[]
): ImportFinancialControlTotal[] {
  const byCurrency = new Map<string, ImportFinancialControlTotal>();

  const add = (
    currency: string,
    totalMinor: number,
    receivableMinor: number,
    creditMinor: number
  ) => {
    const key = currency.toUpperCase();
    const existing = byCurrency.get(key) ?? {
      currency: key,
      rowCount: 0,
      totalAmountMinor: 0,
      receivableMinor: 0,
      customerCreditMinor: 0,
    };
    existing.rowCount += 1;
    existing.totalAmountMinor += totalMinor;
    existing.receivableMinor += receivableMinor;
    existing.customerCreditMinor += creditMinor;
    byCurrency.set(key, existing);
  };

  for (const row of previewRows) {
    if (row.status !== 'ready' || !row.normalized) {
      continue;
    }
    const norm = row.normalized;
    const currency =
      typeof norm.currency === 'string' && norm.currency.trim()
        ? norm.currency.trim().toUpperCase()
        : '';
    if (!currency) {
      continue;
    }
    if (importType === 'opening_balances') {
      const amount = Number(norm.amountMinor ?? 0);
      const balanceType = String(norm.balanceType ?? '');
      if (balanceType === 'receivable') {
        add(currency, amount, amount, 0);
      } else if (balanceType === 'customer_credit') {
        add(currency, amount, 0, amount);
      }
    } else if (importType === 'historical_payments') {
      const amount = Number(norm.amountPaidMinor ?? norm.amountMinor ?? 0);
      add(currency, amount, 0, 0);
    } else if (typeof norm.priceMinor === 'number') {
      add(currency, norm.priceMinor, 0, 0);
    }
  }

  return Array.from(byCurrency.values()).sort((a, b) =>
    a.currency.localeCompare(b.currency)
  );
}

function canonicalizeObject(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeObject);
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry !== undefined) {
      sorted[key] = canonicalizeObject(entry);
    }
  }
  return sorted;
}

export type BranchLookupItem = {
  branchId: string;
  name: string;
  code: string;
  currency: string;
  timezone: string;
  status: 'active' | 'archived';
  externalId?: string | null;
};

export type CustomerLookupItem = {
  customerId: string;
  branchId: string;
  fullName: string;
  phone: string;
  email: string | null;
  status: 'active' | 'archived';
  externalId?: string | null;
  sourceSystem?: string | null;
};

export type HistoricalPlanLookupItem = {
  planId: string;
  branchId: string | null;
  name: string;
  durationMonths: number;
  externalId?: string | null;
};

export function resolveBranchReference(params: {
  rawBranchName: string;
  defaultBranchName?: string | null;
  branches: ReadonlyArray<BranchLookupItem>;
  authorizedBranchIds: ReadonlySet<string> | null;
}): { branch: BranchLookupItem | null; error: ImportFieldError | null } {
  const candidate = (
    params.rawBranchName ||
    params.defaultBranchName ||
    ''
  ).trim();
  if (!candidate) {
    return {
      branch: null,
      error: {
        field: 'branchName',
        code: 'REQUIRED_FIELD_MISSING',
        message: 'Branch name is required.',
      },
    };
  }

  const key = normalizeLookupKey(candidate);
  const matches = params.branches.filter(
    (branch) =>
      normalizeLookupKey(branch.name) === key ||
      normalizeLookupKey(branch.code) === key
  );

  if (matches.length === 0) {
    return {
      branch: null,
      error: {
        field: 'branchName',
        code: 'BRANCH_NOT_FOUND',
        message: `Branch "${candidate}" was not found. Import or create branches before referencing them.`,
      },
    };
  }

  if (matches.length > 1) {
    return {
      branch: null,
      error: {
        field: 'branchName',
        code: 'AMBIGUOUS_BRANCH',
        message: `Branch "${candidate}" matched multiple branches. Use the exact unique branch name or code.`,
      },
    };
  }

  const branch = matches[0]!;
  if (branch.status !== 'active') {
    return {
      branch: null,
      error: {
        field: 'branchName',
        code: 'BRANCH_ARCHIVED',
        message: `Branch "${branch.name}" is archived and cannot receive new imported records.`,
      },
    };
  }

  if (
    params.authorizedBranchIds !== null &&
    !params.authorizedBranchIds.has(branch.branchId)
  ) {
    return {
      branch: null,
      error: {
        field: 'branchName',
        code: 'BRANCH_OUT_OF_SCOPE',
        message: `You do not have permission to import records into branch "${branch.name}".`,
      },
    };
  }

  return { branch, error: null };
}

export function resolveCustomerReference(params: {
  branchId: string;
  rawExternalId?: string;
  rawPhone: string;
  rawEmail: string;
  defaultCountryCode?: string | null;
  customers: ReadonlyArray<CustomerLookupItem>;
  allowCrossBranchExternalIdLookup?: boolean;
}): {
  customer: CustomerLookupItem | null;
  normalizedExternalId: string | null;
  normalizedPhone: string | null;
  normalizedEmail: string | null;
  matchedCrossBranch?: boolean;
  errors: ImportFieldError[];
} {
  const errors: ImportFieldError[] = [];
  let normalizedExternalId: string | null = null;
  let normalizedPhone: string | null = null;
  let normalizedEmail: string | null = null;

  const extRes = parseExternalIdField(
    params.rawExternalId,
    'customerExternalId'
  );
  if (extRes.error) {
    errors.push(extRes.error);
  } else {
    normalizedExternalId = extRes.value;
  }

  if (params.rawPhone) {
    const phoneRes = normalizeImportPhone(
      params.rawPhone,
      params.defaultCountryCode
    );
    if (phoneRes.error) {
      errors.push({
        field: 'customerPhone',
        code: 'INVALID_PHONE',
        message: phoneRes.error,
      });
    } else {
      normalizedPhone = phoneRes.value;
    }
  }

  if (params.rawEmail) {
    const email = params.rawEmail.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(email)) {
      errors.push({
        field: 'customerEmail',
        code: 'INVALID_EMAIL',
        message: `Customer email "${params.rawEmail}" is invalid.`,
      });
    } else {
      normalizedEmail = email;
    }
  }

  const branchCustomers = params.customers.filter(
    (c) => c.branchId === params.branchId
  );

  if (normalizedExternalId) {
    const extMatches = branchCustomers.filter(
      (c) => c.externalId === normalizedExternalId
    );
    if (extMatches.length === 0) {
      if (params.allowCrossBranchExternalIdLookup) {
        const tenantExtMatches = params.customers.filter(
          (c) => c.externalId === normalizedExternalId
        );
        if (tenantExtMatches.length === 1) {
          return {
            customer: tenantExtMatches[0]!,
            normalizedExternalId,
            normalizedPhone,
            normalizedEmail,
            matchedCrossBranch: true,
            errors,
          };
        }
        if (tenantExtMatches.length > 1) {
          errors.push({
            field: 'customerExternalId',
            code: 'AMBIGUOUS_CUSTOMER',
            message: `Multiple customers across branches matched customerExternalId "${normalizedExternalId}".`,
          });
          return {
            customer: null,
            normalizedExternalId,
            normalizedPhone,
            normalizedEmail,
            errors,
          };
        }
      }
      errors.push({
        field: 'customerExternalId',
        code: 'CUSTOMER_NOT_FOUND',
        message: `No customer found in the target branch matching customerExternalId "${normalizedExternalId}".`,
      });
      return {
        customer: null,
        normalizedExternalId,
        normalizedPhone,
        normalizedEmail,
        errors,
      };
    }
    if (extMatches.length > 1) {
      errors.push({
        field: 'customerExternalId',
        code: 'AMBIGUOUS_CUSTOMER',
        message: `Multiple customers matched customerExternalId "${normalizedExternalId}" in this branch.`,
      });
      return {
        customer: null,
        normalizedExternalId,
        normalizedPhone,
        normalizedEmail,
        errors,
      };
    }
    return {
      customer: extMatches[0] ?? null,
      normalizedExternalId,
      normalizedPhone,
      normalizedEmail,
      errors,
    };
  }

  if (!normalizedPhone && !normalizedEmail) {
    if (errors.length === 0) {
      errors.push({
        field: 'customerPhone',
        code: 'CUSTOMER_IDENTIFIER_REQUIRED',
        message:
          'Provide customerExternalId, customerPhone, or customerEmail to identify the customer.',
      });
    }
    return {
      customer: null,
      normalizedExternalId,
      normalizedPhone,
      normalizedEmail,
      errors,
    };
  }

  let matches = branchCustomers.filter((c) => {
    if (normalizedPhone && c.phone === normalizedPhone) {
      return true;
    }
    if (
      !normalizedPhone &&
      normalizedEmail &&
      c.email?.toLowerCase() === normalizedEmail
    ) {
      return true;
    }
    return false;
  });

  if (matches.length === 0 && normalizedPhone && normalizedEmail) {
    matches = branchCustomers.filter(
      (c) => c.email?.toLowerCase() === normalizedEmail
    );
  }

  if (matches.length === 0) {
    errors.push({
      field: normalizedPhone ? 'customerPhone' : 'customerEmail',
      code: 'CUSTOMER_NOT_FOUND',
      message: `No customer found in the target branch matching ${normalizedPhone ?? normalizedEmail}.`,
    });
    return {
      customer: null,
      normalizedExternalId,
      normalizedPhone,
      normalizedEmail,
      errors,
    };
  }

  if (matches.length > 1) {
    errors.push({
      field: normalizedPhone ? 'customerPhone' : 'customerEmail',
      code: 'AMBIGUOUS_CUSTOMER',
      message: `Multiple customers matched ${normalizedPhone ?? normalizedEmail} in this branch. Provide customerExternalId to disambiguate.`,
    });
    return {
      customer: null,
      normalizedExternalId,
      normalizedPhone,
      normalizedEmail,
      errors,
    };
  }

  return {
    customer: matches[0] ?? null,
    normalizedExternalId,
    normalizedPhone,
    normalizedEmail,
    errors,
  };
}

export function validateBranchImportRow(params: {
  fields: Record<string, string>;
  options: ImportOptions;
}): { normalized: NormalizedBranchRow | null; errors: ImportFieldError[] } {
  const errors: ImportFieldError[] = [];
  const name = (params.fields.name ?? '').trim();
  const code = (params.fields.code ?? '').trim().toLowerCase();
  const location = (params.fields.location ?? '').trim() || null;
  const managerName = (params.fields.managerName ?? '').trim() || null;
  const rawPhone = (params.fields.phone ?? '').trim();
  const timezone = (params.fields.timezone ?? '').trim();
  const currency = (params.fields.currency ?? '').trim().toUpperCase();
  const locale = (params.fields.locale ?? '').trim();

  if (!name || name.length < 2 || name.length > 120) {
    errors.push({
      field: 'name',
      code: !name ? 'REQUIRED_FIELD_MISSING' : 'INVALID_VALUE',
      message: !name
        ? 'Branch name is required.'
        : 'Branch name must be between 2 and 120 characters.',
    });
  }

  if (
    !code ||
    !BRANCH_CODE_PATTERN.test(code) ||
    code.length < 2 ||
    code.length > 40
  ) {
    errors.push({
      field: 'code',
      code: !code ? 'REQUIRED_FIELD_MISSING' : 'INVALID_BRANCH_CODE',
      message: !code
        ? 'Branch code is required.'
        : 'Branch code must be 2–40 lowercase letters, numbers, or hyphens.',
    });
  }

  let phone: string | null = null;
  if (rawPhone) {
    const phoneRes = normalizeImportPhone(
      rawPhone,
      params.options.defaultCountryCode
    );
    if (phoneRes.error) {
      errors.push({
        field: 'phone',
        code: 'INVALID_PHONE',
        message: phoneRes.error,
      });
    } else {
      phone = phoneRes.value;
    }
  }

  if (!timezone || !isValidTimeZone(timezone)) {
    errors.push({
      field: 'timezone',
      code: !timezone ? 'REQUIRED_FIELD_MISSING' : 'INVALID_TIMEZONE',
      message: !timezone
        ? 'Branch timezone is required (for example Asia/Dubai).'
        : `Timezone "${timezone}" is not a valid IANA timezone.`,
    });
  }

  if (!currency || !isValidIsoCurrency(currency)) {
    errors.push({
      field: 'currency',
      code: !currency ? 'REQUIRED_FIELD_MISSING' : 'INVALID_CURRENCY',
      message: !currency
        ? 'Branch currency is required (3-letter ISO-4217 code).'
        : `Currency "${currency}" is not a valid ISO-4217 currency code.`,
    });
  }

  if (!locale || !isValidLocale(locale)) {
    errors.push({
      field: 'locale',
      code: !locale ? 'REQUIRED_FIELD_MISSING' : 'INVALID_LOCALE',
      message: !locale
        ? 'Branch locale is required (for example en-US).'
        : `Locale "${locale}" is not a valid BCP-47 locale.`,
    });
  }

  const extRes = parseExternalIdField(params.fields.externalId, 'externalId');
  if (extRes.error) {
    errors.push(extRes.error);
  }
  const createdRes = parseIsoTimestampField(
    params.fields.createdAt,
    'createdAt'
  );
  if (createdRes.error) {
    errors.push(createdRes.error);
  }
  const updatedRes = parseIsoTimestampField(
    params.fields.updatedAt,
    'updatedAt'
  );
  if (updatedRes.error) {
    errors.push(updatedRes.error);
  }

  if (errors.length > 0) {
    return { normalized: null, errors };
  }

  return {
    normalized: {
      name,
      code,
      location,
      managerName,
      phone,
      timezone,
      currency,
      locale,
      externalId: extRes.value,
      createdAt: createdRes.value,
      updatedAt: updatedRes.value,
    },
    errors: [],
  };
}

export function validateCustomerImportRow(params: {
  fields: Record<string, string>;
  options: ImportOptions;
  branches: ReadonlyArray<BranchLookupItem>;
  authorizedBranchIds: ReadonlySet<string> | null;
}): { normalized: NormalizedCustomerRow | null; errors: ImportFieldError[] } {
  const errors: ImportFieldError[] = [];

  const branchRes = resolveBranchReference({
    rawBranchName: params.fields.branchName ?? '',
    defaultBranchName: params.options.defaultBranchName,
    branches: params.branches,
    authorizedBranchIds: params.authorizedBranchIds,
  });
  if (branchRes.error) {
    errors.push(branchRes.error);
  }

  const fullName = (params.fields.fullName ?? '').trim();
  if (!fullName || fullName.length < 2 || fullName.length > 160) {
    errors.push({
      field: 'fullName',
      code: !fullName ? 'REQUIRED_FIELD_MISSING' : 'INVALID_VALUE',
      message: !fullName
        ? 'Customer full name is required.'
        : 'Customer full name must be between 2 and 160 characters.',
    });
  }

  const rawPhone = (params.fields.phone ?? '').trim();
  let phone = '';
  if (!rawPhone) {
    errors.push({
      field: 'phone',
      code: 'REQUIRED_FIELD_MISSING',
      message: 'Customer phone number is required.',
    });
  } else {
    const phoneRes = normalizeImportPhone(
      rawPhone,
      params.options.defaultCountryCode
    );
    if (phoneRes.error || !phoneRes.value) {
      errors.push({
        field: 'phone',
        code: 'INVALID_PHONE',
        message: phoneRes.error ?? 'Customer phone number is invalid.',
      });
    } else {
      phone = phoneRes.value;
    }
  }

  const rawEmail = (params.fields.email ?? '').trim().toLowerCase();
  let email: string | null = null;
  if (rawEmail) {
    if (!EMAIL_PATTERN.test(rawEmail)) {
      errors.push({
        field: 'email',
        code: 'INVALID_EMAIL',
        message: `Email "${params.fields.email}" is invalid.`,
      });
    } else {
      email = rawEmail;
    }
  }

  let dateJoined: string | null = null;
  const rawDateJoined = (params.fields.dateJoined ?? '').trim();
  if (rawDateJoined) {
    const parsedDate = parseExplicitDate(
      rawDateJoined,
      params.options.dateFormat
    );
    if (parsedDate.error) {
      errors.push({
        field: 'dateJoined',
        code: 'INVALID_DATE',
        message: parsedDate.error,
      });
    } else {
      dateJoined = parsedDate.value;
    }
  }

  const rawStatus =
    (params.fields.status ?? '').trim().toLowerCase() || 'active';
  let status: 'active' | 'archived' = 'active';
  if (rawStatus !== 'active' && rawStatus !== 'archived') {
    errors.push({
      field: 'status',
      code: 'INVALID_STATUS',
      message: `Status "${params.fields.status}" must be "active" or "archived".`,
    });
  } else {
    status = rawStatus;
  }

  const notes = (params.fields.notes ?? '').trim() || null;

  const extRes = parseExternalIdField(params.fields.externalId, 'externalId');
  if (extRes.error) {
    errors.push(extRes.error);
  }
  const photoCropRes = parsePhotoCropField(params.fields.photoCrop);
  if (photoCropRes.error) {
    errors.push(photoCropRes.error);
  }
  const legacyHasImageRes = parseOptionalBooleanField(
    params.fields.legacyHasImage,
    'legacyHasImage'
  );
  if (legacyHasImageRes.error) {
    errors.push(legacyHasImageRes.error);
  }
  const createdRes = parseIsoTimestampField(
    params.fields.createdAt,
    'createdAt'
  );
  if (createdRes.error) {
    errors.push(createdRes.error);
  }
  const updatedRes = parseIsoTimestampField(
    params.fields.updatedAt,
    'updatedAt'
  );
  if (updatedRes.error) {
    errors.push(updatedRes.error);
  }
  const archivedRes = parseIsoTimestampField(
    params.fields.archivedAt,
    'archivedAt'
  );
  if (archivedRes.error) {
    errors.push(archivedRes.error);
  }

  if (errors.length > 0 || !branchRes.branch) {
    return { normalized: null, errors };
  }

  return {
    normalized: {
      branchName: branchRes.branch.name,
      branchId: branchRes.branch.branchId,
      fullName,
      phone,
      email,
      dateJoined,
      notes,
      status,
      externalId: extRes.value,
      photoCrop: photoCropRes.value,
      legacyHasImage: legacyHasImageRes.value,
      createdAt: createdRes.value,
      updatedAt: updatedRes.value,
      archivedAt: archivedRes.value,
    },
    errors: [],
  };
}

export function validateHistoricalPaymentImportRow(params: {
  fields: Record<string, string>;
  options: ImportOptions;
  branches: ReadonlyArray<BranchLookupItem>;
  customers: ReadonlyArray<CustomerLookupItem>;
  plans?: ReadonlyArray<HistoricalPlanLookupItem>;
  authorizedBranchIds: ReadonlySet<string> | null;
}): {
  normalized: NormalizedHistoricalPaymentRow | null;
  errors: ImportFieldError[];
  warnings: string[];
} {
  const errors: ImportFieldError[] = [];
  const warnings: string[] = [];

  const branchRes = resolveBranchReference({
    rawBranchName: params.fields.branchName ?? '',
    defaultBranchName: params.options.defaultBranchName,
    branches: params.branches,
    authorizedBranchIds: params.authorizedBranchIds,
  });
  if (branchRes.error) {
    errors.push(branchRes.error);
  }

  const branchCurrency = branchRes.branch?.currency ?? '';
  const suppliedCurrency = (params.fields.currency ?? '').trim().toUpperCase();
  const currency = suppliedCurrency || branchCurrency;
  if (suppliedCurrency && !isValidIsoCurrency(suppliedCurrency)) {
    errors.push({
      field: 'currency',
      code: 'INVALID_CURRENCY',
      message: `Currency "${suppliedCurrency}" is not a valid ISO-4217 currency code.`,
    });
  } else if (
    branchCurrency &&
    suppliedCurrency &&
    suppliedCurrency !== branchCurrency
  ) {
    errors.push({
      field: 'currency',
      code: 'CURRENCY_MISMATCH',
      message: `Currency "${suppliedCurrency}" does not match branch currency "${branchCurrency}".`,
    });
  }

  const rawResolutionStatus = (params.fields.resolutionStatus ?? '')
    .trim()
    .toLowerCase();
  let resolutionStatus: HistoricalReceiptResolutionStatus = 'linked';
  if (rawResolutionStatus) {
    if (
      !ALLOWED_RESOLUTION_STATUSES.has(
        rawResolutionStatus as HistoricalReceiptResolutionStatus
      )
    ) {
      errors.push({
        field: 'resolutionStatus',
        code: 'INVALID_RESOLUTION_STATUS',
        message: `resolutionStatus "${params.fields.resolutionStatus}" must be linked, unresolved_orphan_customer, or unresolved_quarantined_customer.`,
      });
    } else {
      resolutionStatus =
        rawResolutionStatus as HistoricalReceiptResolutionStatus;
    }
  }

  const extIdRes = parseExternalIdField(params.fields.externalId, 'externalId');
  if (extIdRes.error) {
    errors.push(extIdRes.error);
  }
  const custExtRes = parseExternalIdField(
    params.fields.customerExternalId,
    'customerExternalId'
  );
  if (custExtRes.error) {
    errors.push(custExtRes.error);
  }

  let resolvedCustomer: CustomerLookupItem | null = null;
  let customerPhone: string | null = null;
  let customerEmail: string | null = null;
  const customerExternalId = custExtRes.value;

  if (resolutionStatus === 'linked') {
    if (branchRes.branch) {
      const custRes = resolveCustomerReference({
        branchId: branchRes.branch.branchId,
        rawExternalId: params.fields.customerExternalId ?? '',
        rawPhone: params.fields.customerPhone ?? '',
        rawEmail: params.fields.customerEmail ?? '',
        defaultCountryCode: params.options.defaultCountryCode,
        customers: params.customers,
        allowCrossBranchExternalIdLookup: true,
      });
      resolvedCustomer = custRes.customer;
      customerPhone = custRes.normalizedPhone;
      customerEmail = custRes.normalizedEmail;
      if (custRes.matchedCrossBranch) {
        warnings.push(
          'Customer matched by customerExternalId in a different branch (transferred customer); receipt kept under its original collection branch.'
        );
      }
      errors.push(...custRes.errors);
    }
  } else {
    warnings.push(
      `Imported as explicitly unresolved historical receipt (${resolutionStatus}) without operational customer linkage.`
    );
    if (params.fields.customerPhone?.trim()) {
      const phoneRes = normalizeImportPhone(
        params.fields.customerPhone,
        params.options.defaultCountryCode
      );
      if (!phoneRes.error) {
        customerPhone = phoneRes.value;
      }
    }
    if (params.fields.customerEmail?.trim()) {
      const email = params.fields.customerEmail.trim().toLowerCase();
      if (EMAIL_PATTERN.test(email)) {
        customerEmail = email;
      }
    }
  }

  const externalReference = (params.fields.externalReference ?? '').trim();
  if (!externalReference) {
    errors.push({
      field: 'externalReference',
      code: 'REQUIRED_FIELD_MISSING',
      message: 'External receipt or transaction reference is required.',
    });
  }

  const rawAmount = (params.fields.amount ?? '').trim();
  let amountMinor: number | null = null;
  if (!rawAmount) {
    errors.push({
      field: 'amount',
      code: 'REQUIRED_FIELD_MISSING',
      message: 'Payment amount is required.',
    });
  } else if (currency && isValidIsoCurrency(currency)) {
    const parsed = parseMajorAmountToMinor(rawAmount, currency);
    if (parsed.error || parsed.value === null || parsed.value <= 0) {
      errors.push({
        field: 'amount',
        code: 'INVALID_AMOUNT',
        message: parsed.error ?? 'Payment amount must be greater than zero.',
      });
    } else {
      amountMinor = parsed.value;
    }
  }

  const rawAmountPaid = (params.fields.amountPaid ?? '').trim();
  let amountPaidMinor = amountMinor;
  if (rawAmountPaid && currency && isValidIsoCurrency(currency)) {
    const parsedPaid = parseMajorAmountToMinor(rawAmountPaid, currency);
    if (
      parsedPaid.error ||
      parsedPaid.value === null ||
      parsedPaid.value <= 0
    ) {
      errors.push({
        field: 'amountPaid',
        code: 'INVALID_AMOUNT',
        message: parsedPaid.error ?? 'Paid amount must be greater than zero.',
      });
    } else {
      amountPaidMinor = parsedPaid.value;
    }
  }

  const rawMethod = (params.fields.method ?? '').trim().toLowerCase();
  if (!rawMethod) {
    errors.push({
      field: 'method',
      code: 'REQUIRED_FIELD_MISSING',
      message:
        'Payment method is required (cash, upi, card, bank_transfer, other).',
    });
  } else if (!ALLOWED_METHODS.has(rawMethod)) {
    errors.push({
      field: 'method',
      code: 'INVALID_PAYMENT_METHOD',
      message: `Payment method "${params.fields.method}" must be one of cash, upi, card, bank_transfer, or other.`,
    });
  }

  const rawPaidDate = (params.fields.paidDate ?? '').trim();
  let paidDate: string | null = null;
  if (!rawPaidDate) {
    errors.push({
      field: 'paidDate',
      code: 'REQUIRED_FIELD_MISSING',
      message: 'Payment date is required.',
    });
  } else {
    const parsedDate = parseExplicitDate(
      rawPaidDate,
      params.options.dateFormat
    );
    if (parsedDate.error) {
      errors.push({
        field: 'paidDate',
        code: 'INVALID_DATE',
        message: parsedDate.error,
      });
    } else {
      paidDate = parsedDate.value;
    }
  }

  const paidAtRes = parseIsoTimestampField(params.fields.paidAt, 'paidAt');
  if (paidAtRes.error) {
    errors.push(paidAtRes.error);
  }

  const createdAtRes = parseIsoTimestampField(
    params.fields.createdAt,
    'createdAt'
  );
  if (createdAtRes.error) {
    errors.push(createdAtRes.error);
  }

  let periodStart: string | null = null;
  const rawPeriodStart = (params.fields.periodStart ?? '').trim();
  if (rawPeriodStart) {
    const parsed = parseExplicitDate(rawPeriodStart, params.options.dateFormat);
    if (parsed.error) {
      errors.push({
        field: 'periodStart',
        code: 'INVALID_DATE',
        message: parsed.error,
      });
    } else {
      periodStart = parsed.value;
    }
  }

  let periodEnd: string | null = null;
  const rawPeriodEnd = (params.fields.periodEnd ?? '').trim();
  if (rawPeriodEnd) {
    const parsed = parseExplicitDate(rawPeriodEnd, params.options.dateFormat);
    if (parsed.error) {
      errors.push({
        field: 'periodEnd',
        code: 'INVALID_DATE',
        message: parsed.error,
      });
    } else {
      periodEnd = parsed.value;
    }
  }

  if (periodStart && periodEnd && periodEnd < periodStart) {
    errors.push({
      field: 'periodEnd',
      code: 'INVALID_DATE_RANGE',
      message: 'Period end date cannot be earlier than period start date.',
    });
  }

  const planExtRes = parseExternalIdField(
    params.fields.planExternalId,
    'planExternalId'
  );
  if (planExtRes.error) {
    errors.push(planExtRes.error);
  }

  let durationMonths: number | null = null;
  const rawDuration = (params.fields.durationMonths ?? '').trim();
  if (rawDuration) {
    if (!/^\d+$/.test(rawDuration)) {
      errors.push({
        field: 'durationMonths',
        code: 'INVALID_DURATION',
        message: `durationMonths "${rawDuration}" must be a positive integer.`,
      });
    } else {
      const parsed = Number(rawDuration);
      if (parsed < 1 || parsed > 120) {
        errors.push({
          field: 'durationMonths',
          code: 'INVALID_DURATION',
          message: 'durationMonths must be between 1 and 120.',
        });
      } else {
        durationMonths = parsed;
      }
    }
  }

  const rawPlanName = (params.fields.planName ?? '').trim() || null;
  let resolvedPlanId: string | null = null;
  let resolvedPlanName = rawPlanName;
  if (branchRes.branch && params.plans && params.plans.length > 0) {
    const matchedPlan = planExtRes.value
      ? params.plans.find(
          (p) =>
            p.externalId === planExtRes.value &&
            (p.branchId === null || p.branchId === branchRes.branch!.branchId)
        )
      : rawPlanName
        ? params.plans.find(
            (p) =>
              normalizeLookupKey(p.name) === normalizeLookupKey(rawPlanName) &&
              (p.branchId === null || p.branchId === branchRes.branch!.branchId)
          )
        : undefined;
    if (matchedPlan) {
      resolvedPlanId = matchedPlan.planId;
      resolvedPlanName = resolvedPlanName ?? matchedPlan.name;
      durationMonths = durationMonths ?? matchedPlan.durationMonths;
    }
  }

  if (
    errors.length > 0 ||
    !branchRes.branch ||
    (resolutionStatus === 'linked' && !resolvedCustomer) ||
    amountMinor === null ||
    amountPaidMinor === null ||
    !paidDate
  ) {
    return { normalized: null, errors, warnings };
  }

  return {
    normalized: {
      branchName: branchRes.branch.name,
      branchId: branchRes.branch.branchId,
      currency,
      customerPhone,
      customerEmail,
      customerExternalId,
      customerId: resolvedCustomer ? resolvedCustomer.customerId : null,
      resolutionStatus,
      externalId: extIdRes.value,
      externalReference,
      amountMinor,
      amountPaidMinor,
      method: rawMethod as NormalizedHistoricalPaymentRow['method'],
      paidDate,
      paidAt: paidAtRes.value,
      periodStart,
      periodEnd,
      planId: resolvedPlanId,
      planExternalId: planExtRes.value,
      planName: resolvedPlanName,
      durationMonths,
      notes: (params.fields.notes ?? '').trim() || null,
      createdAt: createdAtRes.value,
    },
    errors: [],
    warnings,
  };
}

export function validateOpeningBalanceImportRow(params: {
  fields: Record<string, string>;
  options: ImportOptions;
  branches: ReadonlyArray<BranchLookupItem>;
  customers: ReadonlyArray<CustomerLookupItem>;
  authorizedBranchIds: ReadonlySet<string> | null;
}): {
  normalized: NormalizedOpeningBalanceRow | null;
  errors: ImportFieldError[];
} {
  const errors: ImportFieldError[] = [];

  const branchRes = resolveBranchReference({
    rawBranchName: params.fields.branchName ?? '',
    defaultBranchName: params.options.defaultBranchName,
    branches: params.branches,
    authorizedBranchIds: params.authorizedBranchIds,
  });
  if (branchRes.error) {
    errors.push(branchRes.error);
  }

  const branchCurrency = branchRes.branch?.currency ?? '';
  const suppliedCurrency = (params.fields.currency ?? '').trim().toUpperCase();
  const currency = suppliedCurrency || branchCurrency;
  if (suppliedCurrency && !isValidIsoCurrency(suppliedCurrency)) {
    errors.push({
      field: 'currency',
      code: 'INVALID_CURRENCY',
      message: `Currency "${suppliedCurrency}" is not a valid ISO-4217 currency code.`,
    });
  } else if (
    branchCurrency &&
    suppliedCurrency &&
    suppliedCurrency !== branchCurrency
  ) {
    errors.push({
      field: 'currency',
      code: 'CURRENCY_MISMATCH',
      message: `Currency "${suppliedCurrency}" does not match branch currency "${branchCurrency}".`,
    });
  }

  let resolvedCustomer: CustomerLookupItem | null = null;
  let customerExternalId: string | null = null;
  let customerPhone: string | null = null;
  let customerEmail: string | null = null;
  if (branchRes.branch) {
    const custRes = resolveCustomerReference({
      branchId: branchRes.branch.branchId,
      rawExternalId: params.fields.customerExternalId ?? '',
      rawPhone: params.fields.customerPhone ?? '',
      rawEmail: params.fields.customerEmail ?? '',
      defaultCountryCode: params.options.defaultCountryCode,
      customers: params.customers,
    });
    resolvedCustomer = custRes.customer;
    customerExternalId = custRes.normalizedExternalId;
    customerPhone = custRes.normalizedPhone;
    customerEmail = custRes.normalizedEmail;
    errors.push(...custRes.errors);
  }

  const rawBalanceType = (params.fields.balanceType ?? '').trim().toLowerCase();
  let balanceType: 'receivable' | 'customer_credit' | null = null;
  if (!rawBalanceType) {
    errors.push({
      field: 'balanceType',
      code: 'REQUIRED_FIELD_MISSING',
      message: 'Balance type is required (receivable or customer_credit).',
    });
  } else if (
    rawBalanceType !== 'receivable' &&
    rawBalanceType !== 'customer_credit'
  ) {
    errors.push({
      field: 'balanceType',
      code: 'INVALID_BALANCE_TYPE',
      message: `Balance type "${params.fields.balanceType}" must be "receivable" or "customer_credit".`,
    });
  } else {
    balanceType = rawBalanceType;
  }

  const rawAmount = (params.fields.amount ?? '').trim();
  let amountMinor: number | null = null;
  if (!rawAmount) {
    errors.push({
      field: 'amount',
      code: 'REQUIRED_FIELD_MISSING',
      message: 'Opening balance amount is required.',
    });
  } else if (currency && isValidIsoCurrency(currency)) {
    const parsed = parseMajorAmountToMinor(rawAmount, currency);
    if (parsed.error || parsed.value === null || parsed.value <= 0) {
      errors.push({
        field: 'amount',
        code: 'INVALID_AMOUNT',
        message:
          parsed.error ?? 'Opening balance amount must be greater than zero.',
      });
    } else {
      amountMinor = parsed.value;
    }
  }

  const rawAsOfDate = (params.fields.asOfDate ?? '').trim();
  let asOfDate: string | null = null;
  if (!rawAsOfDate) {
    errors.push({
      field: 'asOfDate',
      code: 'REQUIRED_FIELD_MISSING',
      message: 'Effective opening balance date (asOfDate) is required.',
    });
  } else {
    const parsedDate = parseExplicitDate(
      rawAsOfDate,
      params.options.dateFormat
    );
    if (parsedDate.error) {
      errors.push({
        field: 'asOfDate',
        code: 'INVALID_DATE',
        message: parsedDate.error,
      });
    } else {
      asOfDate = parsedDate.value;
    }
  }

  const reference = (params.fields.reference ?? '').trim();
  if (!reference || reference.length < 3) {
    errors.push({
      field: 'reference',
      code: !reference ? 'REQUIRED_FIELD_MISSING' : 'INVALID_VALUE',
      message: !reference
        ? 'Audit reference / verification document ID is required for opening balances.'
        : 'Audit reference must be at least 3 characters.',
    });
  }

  if (
    errors.length > 0 ||
    !branchRes.branch ||
    !resolvedCustomer ||
    !balanceType ||
    amountMinor === null ||
    !asOfDate
  ) {
    return { normalized: null, errors };
  }

  return {
    normalized: {
      branchName: branchRes.branch.name,
      branchId: branchRes.branch.branchId,
      currency,
      customerPhone,
      customerEmail,
      customerExternalId,
      customerId: resolvedCustomer.customerId,
      balanceType,
      amountMinor,
      asOfDate,
      reference,
      notes: (params.fields.notes ?? '').trim() || null,
    },
    errors: [],
  };
}
