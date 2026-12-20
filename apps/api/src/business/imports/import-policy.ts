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
} from '../customers/customer-policy';
import {
  MAX_IMPORT_CELL_LENGTH,
  MAX_IMPORT_COLUMNS,
  MAX_IMPORT_ROWS,
  SYSTEM_ERROR_METADATA_COLUMNS,
  type CoreImportType,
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
} from './import.types';

const SYSTEM_ERROR_SET = new Set<string>(SYSTEM_ERROR_METADATA_COLUMNS);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BRANCH_CODE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COUNTRY_CODE_PATTERN = /^\+[1-9]\d{0,3}$/;
const ALLOWED_METHODS = new Set([
  'cash',
  'upi',
  'card',
  'bank_transfer',
  'other',
]);

export const CORE_IMPORT_FIELD_SPECS: Record<
  CoreImportType,
  {
    allowedFields: readonly string[];
    requiredFields: readonly string[];
  }
> = {
  branches: {
    allowedFields: [
      'name',
      'code',
      'location',
      'managerName',
      'phone',
      'timezone',
      'currency',
      'locale',
    ],
    requiredFields: ['name', 'code', 'timezone', 'currency', 'locale'],
  },
  customers: {
    allowedFields: [
      'branchName',
      'fullName',
      'phone',
      'email',
      'dateJoined',
      'notes',
      'status',
    ],
    requiredFields: ['fullName', 'phone'],
  },
  historical_payments: {
    allowedFields: [
      'branchName',
      'customerPhone',
      'customerEmail',
      'externalReference',
      'amount',
      'amountPaid',
      'currency',
      'method',
      'paidDate',
      'periodStart',
      'periodEnd',
      'planName',
      'notes',
    ],
    requiredFields: ['externalReference', 'amount', 'method', 'paidDate'],
  },
  opening_balances: {
    allowedFields: [
      'branchName',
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
};

export type CustomerLookupItem = {
  customerId: string;
  branchId: string;
  fullName: string;
  phone: string;
  email: string | null;
  status: 'active' | 'archived';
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
  rawPhone: string;
  rawEmail: string;
  defaultCountryCode?: string | null;
  customers: ReadonlyArray<CustomerLookupItem>;
}): {
  customer: CustomerLookupItem | null;
  normalizedPhone: string | null;
  normalizedEmail: string | null;
  errors: ImportFieldError[];
} {
  const errors: ImportFieldError[] = [];
  let normalizedPhone: string | null = null;
  let normalizedEmail: string | null = null;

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

  if (!normalizedPhone && !normalizedEmail) {
    if (errors.length === 0) {
      errors.push({
        field: 'customerPhone',
        code: 'CUSTOMER_IDENTIFIER_REQUIRED',
        message:
          'Provide customerPhone or customerEmail to identify the customer.',
      });
    }
    return { customer: null, normalizedPhone, normalizedEmail, errors };
  }

  const branchCustomers = params.customers.filter(
    (c) => c.branchId === params.branchId
  );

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
    return { customer: null, normalizedPhone, normalizedEmail, errors };
  }

  if (matches.length > 1) {
    errors.push({
      field: normalizedPhone ? 'customerPhone' : 'customerEmail',
      code: 'AMBIGUOUS_CUSTOMER',
      message: `Multiple customers matched ${normalizedPhone ?? normalizedEmail} in this branch.`,
    });
    return { customer: null, normalizedPhone, normalizedEmail, errors };
  }

  return {
    customer: matches[0] ?? null,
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
    },
    errors: [],
  };
}

export function validateHistoricalPaymentImportRow(params: {
  fields: Record<string, string>;
  options: ImportOptions;
  branches: ReadonlyArray<BranchLookupItem>;
  customers: ReadonlyArray<CustomerLookupItem>;
  authorizedBranchIds: ReadonlySet<string> | null;
}): {
  normalized: NormalizedHistoricalPaymentRow | null;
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
  let customerPhone: string | null = null;
  let customerEmail: string | null = null;
  if (branchRes.branch) {
    const custRes = resolveCustomerReference({
      branchId: branchRes.branch.branchId,
      rawPhone: params.fields.customerPhone ?? '',
      rawEmail: params.fields.customerEmail ?? '',
      defaultCountryCode: params.options.defaultCountryCode,
      customers: params.customers,
    });
    resolvedCustomer = custRes.customer;
    customerPhone = custRes.normalizedPhone;
    customerEmail = custRes.normalizedEmail;
    errors.push(...custRes.errors);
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

  if (
    errors.length > 0 ||
    !branchRes.branch ||
    !resolvedCustomer ||
    amountMinor === null ||
    amountPaidMinor === null ||
    !paidDate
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
      customerId: resolvedCustomer.customerId,
      externalReference,
      amountMinor,
      amountPaidMinor,
      method: rawMethod as NormalizedHistoricalPaymentRow['method'],
      paidDate,
      periodStart,
      periodEnd,
      planName: (params.fields.planName ?? '').trim() || null,
      notes: (params.fields.notes ?? '').trim() || null,
    },
    errors: [],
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
  let customerPhone: string | null = null;
  let customerEmail: string | null = null;
  if (branchRes.branch) {
    const custRes = resolveCustomerReference({
      branchId: branchRes.branch.branchId,
      rawPhone: params.fields.customerPhone ?? '',
      rawEmail: params.fields.customerEmail ?? '',
      defaultCountryCode: params.options.defaultCountryCode,
      customers: params.customers,
    });
    resolvedCustomer = custRes.customer;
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
