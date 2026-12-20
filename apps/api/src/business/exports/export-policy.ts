import { createHash } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
import writeXlsxFile from 'write-excel-file/node';
import type {
  ExportDatasetTable,
  ExportFinancialControlTotal,
} from './export.types';

const ZERO_DECIMAL_CURRENCIES = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK']);
const THREE_DECIMAL_CURRENCIES = new Set(['BHD', 'KWD', 'OMR', 'JOD', 'TND']);

export function getCurrencyMinorUnitDigits(currency: string): number {
  const code = currency.trim().toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) {
    return 0;
  }
  if (THREE_DECIMAL_CURRENCIES.has(code)) {
    return 3;
  }
  return 2;
}

const FORMULA_TRIGGER_REGEX = /^[\t\r\n]*[=+\-@]|^[\t\r]/;

export function sanitizeSpreadsheetCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  const text =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : JSON.stringify(value);
  if (text.length === 0) {
    return '';
  }
  if (FORMULA_TRIGGER_REGEX.test(text)) {
    return `'${text}`;
  }
  return text;
}

export function escapeCsvCell(value: unknown): string {
  const safe = sanitizeSpreadsheetCell(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildSanitizedCsv(headers: string[], rows: string[][]): string {
  const headerLine = headers.map((h) => escapeCsvCell(h)).join(',');
  const dataLines = rows.map((row) =>
    headers.map((_, index) => escapeCsvCell(row[index] ?? '')).join(',')
  );
  return `${[headerLine, ...dataLines].join('\r\n')}\r\n`;
}

export function sanitizeExcelSheetName(name: string): string {
  const cleaned = name.replace(/[\\/?*[\]:]/g, '_').trim();
  const safe = cleaned.length > 0 ? cleaned : 'Data';
  return safe.slice(0, 31);
}

export async function buildSanitizedXlsxBuffer(
  tables: ExportDatasetTable[]
): Promise<Buffer> {
  const usedNames = new Set<string>();
  const sheets = tables.map((table) => {
    const baseName = sanitizeExcelSheetName(table.sheetName || table.tableName);
    let candidate = baseName;
    let suffix = 2;
    while (usedNames.has(candidate)) {
      const suffixStr = `_${suffix}`;
      candidate = `${baseName.slice(0, 31 - suffixStr.length)}${suffixStr}`;
      suffix += 1;
    }
    usedNames.add(candidate);

    const headerRow = table.headers.map((header) => ({
      value: sanitizeSpreadsheetCell(header),
      fontWeight: 'bold' as const,
      type: String,
    }));

    const dataRows = table.rows.map((row) =>
      table.headers.map((_, idx) => ({
        value: sanitizeSpreadsheetCell(row[idx] ?? ''),
        type: String,
      }))
    );

    return {
      sheet: candidate,
      data: [headerRow, ...dataRows],
    };
  });

  if (sheets.length === 0) {
    return writeXlsxFile([
      {
        sheet: 'Empty',
        data: [[{ value: 'No records matched', type: String }]],
      },
    ]).toBuffer();
  }

  return writeXlsxFile(sheets).toBuffer();
}

export function buildExportZipBuffer(params: {
  tables: ExportDatasetTable[];
  manifest: Record<string, unknown>;
}): Buffer {
  const entries: Record<string, Uint8Array> = {};
  const fileChecksums: Record<string, { sha256: string; rows: number }> = {};

  for (const table of params.tables) {
    const csv = buildSanitizedCsv(table.headers, table.rows);
    const bytes = strToU8(csv);
    const fileName = `${table.tableName}.csv`;
    entries[fileName] = bytes;
    fileChecksums[fileName] = {
      sha256: createHash('sha256').update(bytes).digest('hex'),
      rows: table.rows.length,
    };
  }

  const manifestJson = JSON.stringify(
    {
      ...params.manifest,
      files: fileChecksums,
    },
    null,
    2
  );
  entries['manifest.json'] = strToU8(manifestJson);

  return Buffer.from(zipSync(entries, { level: 6 }));
}

export function computeExportBufferFingerprint(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export function formatMinorAmountForExport(
  amountMinor: number,
  currency: string
): string {
  const digits = getCurrencyMinorUnitDigits(currency);
  const sign = amountMinor < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(amountMinor));
  if (digits === 0) {
    return `${sign}${abs}`;
  }
  const divisor = 10 ** digits;
  const major = Math.floor(abs / divisor);
  const minor = String(abs % divisor).padStart(digits, '0');
  return `${sign}${major}.${minor}`;
}

export function matchesExportDateRange(
  isoOrYmd: string | null | undefined,
  dateFrom?: string | null,
  dateTo?: string | null
): boolean {
  if (!dateFrom && !dateTo) {
    return true;
  }
  if (!isoOrYmd) {
    return false;
  }
  const ymd = isoOrYmd.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    return false;
  }
  if (dateFrom && ymd < dateFrom) {
    return false;
  }
  if (dateTo && ymd > dateTo) {
    return false;
  }
  return true;
}

export function mergeFinancialControlTotals(
  lists: ExportFinancialControlTotal[][]
): ExportFinancialControlTotal[] {
  const map = new Map<string, ExportFinancialControlTotal>();
  for (const list of lists) {
    for (const item of list) {
      const key = `${item.currency}::${item.metric}`;
      const existing = map.get(key);
      if (existing) {
        existing.recordCount += item.recordCount;
        existing.totalMinor += item.totalMinor;
      } else {
        map.set(key, { ...item });
      }
    }
  }
  return [...map.values()].sort((a, b) =>
    `${a.currency}:${a.metric}`.localeCompare(`${b.currency}:${b.metric}`)
  );
}
