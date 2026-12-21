import readXlsxFile from 'read-excel-file/browser';
import writeXlsxFile from 'write-excel-file/browser';

export type ImportDateFormat = 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY';

export type ParsedSpreadsheetRow = {
  sourceLineNumber: number;
  values: Record<string, string>;
};

export type ParsedSpreadsheetResult = {
  fileName: string;
  format: 'csv' | 'xlsx';
  sheetNames: string[];
  selectedSheet: string | null;
  headers: string[];
  rows: ParsedSpreadsheetRow[];
  fileError: string | null;
};

export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;
export const IMPORT_BATCH_SIZE = 500;
export const MAX_IMPORT_ROWS = IMPORT_BATCH_SIZE;
export const MAX_IMPORT_TOTAL_ROWS = 10_000;
export const MAX_IMPORT_COLUMNS = 50;
export const MAX_IMPORT_CELL_LENGTH = 2000;

export const SYSTEM_ERROR_COLUMNS = [
  '__import_line',
  '__import_error_field',
  '__import_error_code',
  '__import_error_reason',
] as const;

const SYSTEM_ERROR_SET = new Set<string>(SYSTEM_ERROR_COLUMNS);

export function isSystemErrorHeader(header: string): boolean {
  return SYSTEM_ERROR_SET.has(header.trim().toLowerCase());
}

export function parseCsvWithSourceLines(
  fileName: string,
  text: string
): ParsedSpreadsheetResult {
  const normalized = text.replace(/^\uFEFF/, '');
  if (!normalized.trim()) {
    return {
      fileName,
      format: 'csv',
      sheetNames: [],
      selectedSheet: null,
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
      } else if (ch === '\r' && next === '\n') {
        currentField += '\n';
        currentLine += 1;
        i += 1;
      } else if (ch === '\n' || ch === '\r') {
        currentField += '\n';
        currentLine += 1;
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (currentField.length === 0) {
        inQuotes = true;
      } else {
        return {
          fileName,
          format: 'csv',
          sheetNames: [],
          selectedSheet: null,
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
      fileName,
      format: 'csv',
      sheetNames: [],
      selectedSheet: null,
      headers: [],
      rows: [],
      fileError: `Unterminated quoted field starting on CSV line ${recordStartLine}.`,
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
      fileName,
      format: 'csv',
      sheetNames: [],
      selectedSheet: null,
      headers: [],
      rows: [],
      fileError:
        'CSV file must contain a header row and at least one data record.',
    };
  }

  const headerRow = records[0];
  const headers = (headerRow?.cells ?? []).map((cell) => cell.trim());
  if (headers.some((h) => !h)) {
    return {
      fileName,
      format: 'csv',
      sheetNames: [],
      selectedSheet: null,
      headers: [],
      rows: [],
      fileError: 'CSV header row contains an empty column name.',
    };
  }

  if (new Set(headers).size !== headers.length) {
    return {
      fileName,
      format: 'csv',
      sheetNames: [],
      selectedSheet: null,
      headers: [],
      rows: [],
      fileError: 'CSV header row contains duplicate column names.',
    };
  }

  if (headers.length > MAX_IMPORT_COLUMNS) {
    return {
      fileName,
      format: 'csv',
      sheetNames: [],
      selectedSheet: null,
      headers: [],
      rows: [],
      fileError: `File exceeds maximum of ${MAX_IMPORT_COLUMNS} columns.`,
    };
  }

  const dataRecords = records.slice(1);
  if (dataRecords.length > MAX_IMPORT_TOTAL_ROWS) {
    return {
      fileName,
      format: 'csv',
      sheetNames: [],
      selectedSheet: null,
      headers: [],
      rows: [],
      fileError: `File has ${dataRecords.length} records, exceeding the ${MAX_IMPORT_TOTAL_ROWS}-record upload limit.`,
    };
  }

  const rows: ParsedSpreadsheetRow[] = [];
  for (const record of dataRecords) {
    if (record.cells.length > headers.length) {
      return {
        fileName,
        format: 'csv',
        sheetNames: [],
        selectedSheet: null,
        headers: [],
        rows: [],
        fileError: `CSV line ${record.lineNumber} has ${record.cells.length} values, but header defines ${headers.length} columns.`,
      };
    }
    const values: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      const colName = headers[c] ?? '';
      const cell = record.cells[c] ?? '';
      if (cell.length > MAX_IMPORT_CELL_LENGTH) {
        return {
          fileName,
          format: 'csv',
          sheetNames: [],
          selectedSheet: null,
          headers: [],
          rows: [],
          fileError: `CSV line ${record.lineNumber} column "${colName}" exceeds ${MAX_IMPORT_CELL_LENGTH} characters.`,
        };
      }
      values[colName] = cell;
    }
    rows.push({
      sourceLineNumber: record.lineNumber,
      values,
    });
  }

  return {
    fileName,
    format: 'csv',
    sheetNames: [],
    selectedSheet: null,
    headers,
    rows,
    fileError: null,
  };
}

function formatDateCell(date: Date, dateFormat: ImportDateFormat): string {
  const yyyy = String(date.getUTCFullYear()).padStart(4, '0');
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  if (dateFormat === 'DD/MM/YYYY') {
    return `${dd}/${mm}/${yyyy}`;
  }
  if (dateFormat === 'MM/DD/YYYY') {
    return `${mm}/${dd}/${yyyy}`;
  }
  return `${yyyy}-${mm}-${dd}`;
}

function stringifyXlsxCell(
  cell: unknown,
  dateFormat: ImportDateFormat
): string {
  if (cell === null || cell === undefined) {
    return '';
  }
  if (cell instanceof Date) {
    return formatDateCell(cell, dateFormat);
  }
  return String(cell);
}

export async function parseSpreadsheetFile(params: {
  file: File;
  dateFormat: ImportDateFormat;
  sheetName?: string;
}): Promise<ParsedSpreadsheetResult> {
  if (params.file.size > MAX_IMPORT_FILE_BYTES) {
    return {
      fileName: params.file.name,
      format: params.file.name.toLowerCase().endsWith('.xlsx') ? 'xlsx' : 'csv',
      sheetNames: [],
      selectedSheet: null,
      headers: [],
      rows: [],
      fileError: 'File exceeds the 10 MB upload limit.',
    };
  }

  const lower = params.file.name.toLowerCase();
  if (lower.endsWith('.xlsx')) {
    try {
      const sheets = await readXlsxFile(params.file);
      if (sheets.length === 0) {
        return {
          fileName: params.file.name,
          format: 'xlsx',
          sheetNames: [],
          selectedSheet: null,
          headers: [],
          rows: [],
          fileError: 'Excel workbook contains no worksheets.',
        };
      }
      const sheetNames = sheets.map((entry) => entry.sheet);
      const activeSheet =
        (params.sheetName
          ? sheets.find((entry) => entry.sheet === params.sheetName)
          : undefined) ?? sheets[0]!;
      const selectedSheet = activeSheet.sheet;
      const rawMatrix = activeSheet.data;

      const nonEmptyRows: Array<{ lineNumber: number; cells: string[] }> = [];
      rawMatrix.forEach((rawRow, index) => {
        const cells = rawRow.map((cell) =>
          stringifyXlsxCell(cell, params.dateFormat)
        );
        if (cells.some((val) => val.trim().length > 0)) {
          nonEmptyRows.push({ lineNumber: index + 1, cells });
        }
      });

      if (nonEmptyRows.length < 2) {
        return {
          fileName: params.file.name,
          format: 'xlsx',
          sheetNames,
          selectedSheet,
          headers: [],
          rows: [],
          fileError:
            'Worksheet must contain a header row and at least one data record.',
        };
      }

      const headers = nonEmptyRows[0]!.cells.map((cell) => cell.trim());
      if (headers.some((h) => !h)) {
        return {
          fileName: params.file.name,
          format: 'xlsx',
          sheetNames,
          selectedSheet,
          headers: [],
          rows: [],
          fileError: 'Header row contains an empty column name.',
        };
      }
      if (new Set(headers).size !== headers.length) {
        return {
          fileName: params.file.name,
          format: 'xlsx',
          sheetNames,
          selectedSheet,
          headers: [],
          rows: [],
          fileError: 'Header row contains duplicate column names.',
        };
      }
      if (headers.length > MAX_IMPORT_COLUMNS) {
        return {
          fileName: params.file.name,
          format: 'xlsx',
          sheetNames,
          selectedSheet,
          headers: [],
          rows: [],
          fileError: `Worksheet exceeds maximum of ${MAX_IMPORT_COLUMNS} columns.`,
        };
      }

      const dataRows = nonEmptyRows.slice(1);
      if (dataRows.length > MAX_IMPORT_TOTAL_ROWS) {
        return {
          fileName: params.file.name,
          format: 'xlsx',
          sheetNames,
          selectedSheet,
          headers: [],
          rows: [],
          fileError: `Worksheet has ${dataRows.length} records, exceeding the ${MAX_IMPORT_TOTAL_ROWS}-record upload limit.`,
        };
      }

      const rows: ParsedSpreadsheetRow[] = dataRows.map((record) => {
        const values: Record<string, string> = {};
        for (let c = 0; c < headers.length; c += 1) {
          values[headers[c]!] = record.cells[c] ?? '';
        }
        return {
          sourceLineNumber: record.lineNumber,
          values,
        };
      });

      return {
        fileName: params.file.name,
        format: 'xlsx',
        sheetNames,
        selectedSheet,
        headers,
        rows,
        fileError: null,
      };
    } catch {
      return {
        fileName: params.file.name,
        format: 'xlsx',
        sheetNames: [],
        selectedSheet: null,
        headers: [],
        rows: [],
        fileError:
          'Unable to read Excel (.xlsx) file. Ensure it is a valid, unencrypted .xlsx workbook.',
      };
    }
  }

  if (!lower.endsWith('.csv') && params.file.type !== 'text/csv') {
    return {
      fileName: params.file.name,
      format: 'csv',
      sheetNames: [],
      selectedSheet: null,
      headers: [],
      rows: [],
      fileError: 'Unsupported file format. Upload a .csv or .xlsx file.',
    };
  }

  const text = await params.file.text();
  return parseCsvWithSourceLines(params.file.name, text);
}

export function escapeCsvCell(value: string): string {
  const safe = /^[\t\r\n]*[=+\-@]|^[\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsvDocument(headers: string[], rows: string[][]): string {
  return [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ].join('\n');
}

export function downloadBlobFile(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function downloadTextFile(
  fileName: string,
  content: string,
  mimeType: string
): void {
  downloadBlobFile(fileName, new Blob([content], { type: mimeType }));
}

export async function downloadXlsxTemplate(
  fileName: string,
  headers: string[],
  sampleRows: string[][]
): Promise<void> {
  const sheetData = [
    headers.map((header) => ({ value: header, fontWeight: 'bold' as const })),
    ...sampleRows.map((row) => row.map((cell) => ({ value: cell }))),
  ];
  await writeXlsxFile(sheetData).toFile(fileName);
}

export function buildReimportableErrorCsv(params: {
  headers: string[];
  failedRows: Array<{
    sourceLineNumber: number;
    originalValues: Record<string, string>;
    errors: Array<{ field: string; code: string; message: string }>;
  }>;
}): string {
  const cleanOriginalHeaders = params.headers.filter(
    (h) => !isSystemErrorHeader(h)
  );
  const allHeaders = [...cleanOriginalHeaders, ...SYSTEM_ERROR_COLUMNS];
  const rows = params.failedRows.map((row) => {
    const firstErr = row.errors[0];
    const combinedFields = row.errors.map((e) => e.field).join('; ');
    const combinedCodes = row.errors.map((e) => e.code).join('; ');
    const combinedReasons = row.errors
      .map((e) => `${e.field}: ${e.message}`)
      .join(' | ');
    return [
      ...cleanOriginalHeaders.map((header) => row.originalValues[header] ?? ''),
      String(row.sourceLineNumber),
      combinedFields || (firstErr?.field ?? ''),
      combinedCodes || (firstErr?.code ?? ''),
      combinedReasons || (firstErr?.message ?? ''),
    ];
  });
  return buildCsvDocument(allHeaders, rows);
}
