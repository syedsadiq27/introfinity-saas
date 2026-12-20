import { slugifyName } from './formatters';

export type SubscriptionStatusInput = 'trial' | 'active';

export type BulkTenantPayload = {
  name: string;
  slug: string;
  ownerEmail: string;
  timezone: string;
  currency: string;
  locale: string;
  planCode: string;
  subscriptionStatus: SubscriptionStatusInput;
  enabledProducts: string[];
};

export type ParsedBulkTenantRow = {
  rowNumber: number;
  payload: BulkTenantPayload | null;
  displayName: string;
  displaySlug: string;
  displayOwnerEmail: string;
  errors: string[];
};

export type BulkImportParseResult = {
  format: 'csv' | 'json';
  rows: ParsedBulkTenantRow[];
  fileError: string | null;
};

const ALLOWED_SUBSCRIPTION_STATUSES = new Set<SubscriptionStatusInput>([
  'trial',
  'active',
]);

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

const MAX_IMPORT_ROWS = 200;

function parseCsvMatrix(text: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  const normalized = text.replace(/^\uFEFF/, '');

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    const next = normalized[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows.filter((row) => row.some((cell) => cell.trim().length > 0));
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function pickField(
  record: Record<string, unknown>,
  aliases: string[]
): unknown {
  for (const [key, value] of Object.entries(record)) {
    if (aliases.includes(normalizeHeaderKey(key))) {
      return value;
    }
  }
  return undefined;
}

function toTrimmedString(value: unknown): string {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value).trim();
  }
  return '';
}

function parseEnabledProducts(value: unknown): string[] {
  if (Array.isArray(value)) {
    return Array.from(
      new Set(
        value
          .map((item) => toTrimmedString(item).toLowerCase())
          .filter((item) => item.length > 0)
      )
    );
  }
  const raw = toTrimmedString(value);
  if (!raw) {
    return [];
  }
  return Array.from(
    new Set(
      raw
        .split(/[;,|]/)
        .map((item) => item.trim().toLowerCase())
        .filter((item) => item.length > 0)
    )
  );
}

function validateRecord(
  record: Record<string, unknown>,
  rowNumber: number,
  registeredProducts: string[],
  seenSlugs: Set<string>
): ParsedBulkTenantRow {
  const errors: string[] = [];

  const name = toTrimmedString(
    pickField(record, [
      'name',
      'organizationname',
      'tenantname',
      'organization',
    ])
  );
  const rawSlug = toTrimmedString(
    pickField(record, ['slug', 'webidentifier', 'webaddress'])
  );
  const slug = rawSlug ? rawSlug.toLowerCase() : slugifyName(name);
  const ownerEmail = toTrimmedString(
    pickField(record, ['owneremail', 'email', 'initialowneremail'])
  ).toLowerCase();
  const timezone =
    toTrimmedString(pickField(record, ['timezone', 'tz'])) || 'UTC';
  const currency = (
    toTrimmedString(pickField(record, ['currency', 'currencycode'])) || 'USD'
  ).toUpperCase();
  const locale = toTrimmedString(pickField(record, ['locale'])) || 'en-US';
  const planCode =
    toTrimmedString(pickField(record, ['plancode', 'plan'])) || 'starter';
  const rawStatus = (
    toTrimmedString(
      pickField(record, ['subscriptionstatus', 'status', 'initialstatus'])
    ) || 'trial'
  ).toLowerCase();
  const enabledProducts = parseEnabledProducts(
    pickField(record, ['enabledproducts', 'products', 'modules'])
  );

  if (!name || name.length < 2) {
    errors.push('Organization name is required (at least 2 characters).');
  }

  if (!slug || slug.length < 2 || !SLUG_PATTERN.test(slug)) {
    errors.push(
      'Web identifier must use lowercase letters, numbers, and hyphens.'
    );
  } else if (seenSlugs.has(slug)) {
    errors.push(`Duplicate web identifier "${slug}" in this import file.`);
  } else {
    seenSlugs.add(slug);
  }

  if (!ownerEmail || !EMAIL_PATTERN.test(ownerEmail)) {
    errors.push('A valid owner email address is required.');
  }

  if (!CURRENCY_PATTERN.test(currency)) {
    errors.push('Currency must be a 3-letter ISO code (for example USD).');
  }

  if (
    !ALLOWED_SUBSCRIPTION_STATUSES.has(rawStatus as SubscriptionStatusInput)
  ) {
    errors.push(
      `Subscription status "${rawStatus}" must be either trial or active.`
    );
  }

  const allowedProductSet = new Set(registeredProducts);
  const unknownProducts = enabledProducts.filter(
    (product) => !allowedProductSet.has(product)
  );
  if (unknownProducts.length > 0) {
    errors.push(`Unknown product module(s): ${unknownProducts.join(', ')}.`);
  }

  return {
    rowNumber,
    displayName: name || '—',
    displaySlug: slug || '—',
    displayOwnerEmail: ownerEmail || '—',
    errors,
    payload:
      errors.length === 0
        ? {
            name,
            slug,
            ownerEmail,
            timezone,
            currency,
            locale,
            planCode,
            subscriptionStatus: rawStatus as SubscriptionStatusInput,
            enabledProducts,
          }
        : null,
  };
}

export function parseBulkTenantImport(
  fileName: string,
  content: string,
  registeredProducts: string[]
): BulkImportParseResult {
  const lowerName = fileName.toLowerCase();
  const trimmed = content.trim();
  const isJson =
    lowerName.endsWith('.json') ||
    trimmed.startsWith('[') ||
    trimmed.startsWith('{');

  if (!trimmed) {
    return {
      format: isJson ? 'json' : 'csv',
      rows: [],
      fileError: 'The selected file is empty.',
    };
  }

  const seenSlugs = new Set<string>();

  if (isJson) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return {
        format: 'json',
        rows: [],
        fileError:
          'Unable to parse JSON. Provide a JSON array of tenant objects or an object with a "tenants" array.',
      };
    }

    const items = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' &&
          parsed !== null &&
          Array.isArray((parsed as { tenants?: unknown }).tenants)
        ? (parsed as { tenants: unknown[] }).tenants
        : null;

    if (!items) {
      return {
        format: 'json',
        rows: [],
        fileError:
          'JSON file must contain an array of tenant records or a top-level "tenants" array.',
      };
    }

    if (items.length === 0) {
      return {
        format: 'json',
        rows: [],
        fileError: 'No tenant records found in the JSON file.',
      };
    }

    if (items.length > MAX_IMPORT_ROWS) {
      return {
        format: 'json',
        rows: [],
        fileError: `Import files are limited to ${MAX_IMPORT_ROWS} tenants per batch.`,
      };
    }

    const rows = items.map((item, index) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        return {
          rowNumber: index + 1,
          displayName: '—',
          displaySlug: '—',
          displayOwnerEmail: '—',
          errors: ['Record must be a JSON object.'],
          payload: null,
        };
      }
      return validateRecord(
        item as Record<string, unknown>,
        index + 1,
        registeredProducts,
        seenSlugs
      );
    });

    return { format: 'json', rows, fileError: null };
  }

  const matrix = parseCsvMatrix(trimmed);
  if (matrix.length < 2) {
    return {
      format: 'csv',
      rows: [],
      fileError:
        'CSV file must include a header row and at least one tenant row.',
    };
  }

  const headers = matrix[0];
  const dataRows = matrix.slice(1);

  if (dataRows.length > MAX_IMPORT_ROWS) {
    return {
      format: 'csv',
      rows: [],
      fileError: `Import files are limited to ${MAX_IMPORT_ROWS} tenants per batch.`,
    };
  }

  const rows = dataRows.map((cells, index) => {
    const record: Record<string, unknown> = {};
    headers.forEach((header, colIndex) => {
      record[header] = cells[colIndex] ?? '';
    });
    return validateRecord(record, index + 2, registeredProducts, seenSlugs);
  });

  return { format: 'csv', rows, fileError: null };
}

export function buildSampleCsvTemplate(registeredProducts: string[]): string {
  const sampleProduct = registeredProducts[0] ?? '';
  const headers = [
    'name',
    'slug',
    'ownerEmail',
    'timezone',
    'currency',
    'locale',
    'planCode',
    'subscriptionStatus',
    'enabledProducts',
  ];
  const sampleRows = [
    [
      'Harbor Wellness Group',
      'harbor-wellness',
      'owner-harbor@example.com',
      'UTC',
      'USD',
      'en-US',
      'starter',
      'trial',
      sampleProduct,
    ],
    [
      'Crestline Operations',
      'crestline-ops',
      'owner-crestline@example.com',
      'Asia/Dubai',
      'AED',
      'en-AE',
      'pro',
      'active',
      sampleProduct,
    ],
  ];

  return [
    headers.join(','),
    ...sampleRows.map((row) =>
      row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')
    ),
  ].join('\n');
}

export function buildSampleJsonTemplate(registeredProducts: string[]): string {
  const sampleProducts = registeredProducts.slice(0, 1);
  return JSON.stringify(
    {
      tenants: [
        {
          name: 'Harbor Wellness Group',
          slug: 'harbor-wellness',
          ownerEmail: 'owner-harbor@example.com',
          timezone: 'UTC',
          currency: 'USD',
          locale: 'en-US',
          planCode: 'starter',
          subscriptionStatus: 'trial',
          enabledProducts: sampleProducts,
        },
        {
          name: 'Crestline Operations',
          slug: 'crestline-ops',
          ownerEmail: 'owner-crestline@example.com',
          timezone: 'Asia/Dubai',
          currency: 'AED',
          locale: 'en-AE',
          planCode: 'pro',
          subscriptionStatus: 'active',
          enabledProducts: sampleProducts,
        },
      ],
    },
    null,
    2
  );
}

export function buildErrorReportCsv(
  rows: Array<{
    rowNumber: number;
    displayName: string;
    displaySlug: string;
    displayOwnerEmail: string;
    reason: string;
  }>
): string {
  const escape = (val: string) => `"${val.replace(/"/g, '""')}"`;
  const lines = [
    ['rowNumber', 'name', 'slug', 'ownerEmail', 'error'].join(','),
    ...rows.map((row) =>
      [
        String(row.rowNumber),
        escape(row.displayName),
        escape(row.displaySlug),
        escape(row.displayOwnerEmail),
        escape(row.reason),
      ].join(',')
    ),
  ];
  return lines.join('\n');
}
