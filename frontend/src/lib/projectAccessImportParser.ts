export type ParsedProjectAccessRow = {
  sourceRow: number;
  sourceSheet?: string;
  projectName: string;
  title?: string;
  integrator?: string;
  login: string;
  password: string;
};

export type ProjectAccessPasteResult = {
  rows: ParsedProjectAccessRow[];
  skippedRows: number;
  format: string;
};

type ImportField = 'project' | 'login' | 'password' | 'title' | 'integrator';
type RawRow = { cells: string[]; rowNumber: number };

const aliases: Record<ImportField, string[]> = {
  project: [
    'project', 'project id', 'project name', 'project title', 'folder', 'folder id', 'folder name', 'client', 'client name', 'company', 'workspace',
    'проект', 'проекты', 'имя проекта', 'название проекта', 'наименование проекта', 'назва проекта', 'назва проєкту', 'проєкт', 'название чата', 'назва чату', 'клиент', 'название клиента', 'назва клієнта', 'клієнт', 'название',
  ],
  login: [
    'login', 'user login', 'username', 'user name', 'user', 'email', 'e-mail', 'email login', 'account',
    'логин', 'логин пользователя', 'логин проекта', 'логин клиента', 'имя пользователя', 'аккаунт', 'почта', 'электронная почта', 'пошта', 'логін', 'логін користувача', 'обліковий запис',
  ],
  password: ['password', 'pass', 'pwd', 'passcode', 'пароль', 'пароль пользователя', 'пароль для входа', 'пароль проекта', 'пароль клиента', 'пароль акаунта', 'пассворд'],
  title: [
    'service', 'service name', 'platform', 'agent', 'access name', 'label', 'type',
    'сервис', 'название сервиса', 'платформа', 'агент', 'доступ', 'название доступа', 'подпись', 'тип',
  ],
  integrator: ['integrator', 'owner', 'исполнитель', 'интегратор', 'інтегратор'],
};

const normalizeLabel = (value: string) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('ru-RU')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim();

export function normalizeProjectName(value: string): string {
  return normalizeLabel(value).replace(/\s+/g, '');
}

export function parseProjectAccessPaste(source: string): ProjectAccessPasteResult {
  const input = source.replace(/^\uFEFF/, '');
  if (!input.trim()) return { rows: [], skippedRows: 0, format: 'пустой ввод' };

  const json = parseJSON(input);
  if (json) return json;

  const keyValue = parseKeyValueBlocks(input);
  if (keyValue) return keyValue;

  const lines = input.split(/\r?\n/);
  const spacedRows = lines
    .map((line, index) => ({ cells: line.trim().split(/\s{2,}/), rowNumber: index + 1 }))
    .filter((row) => row.cells.length >= 3 && row.cells.some((cell) => cell.trim()));
  if (spacedRows.length > 0) return parseTable(spacedRows, 'столбцы с пробелами');

  const firstDataLine = lines.find((line) => line.trim()) ?? '';
  const markdown = firstDataLine.trim().startsWith('|') || firstDataLine.includes(' | ');
  const delimiter = markdown ? '|' : chooseDelimiter(lines);
  const rawRows = markdown
    ? lines.map((line, index) => ({ cells: splitMarkdownRow(line), rowNumber: index + 1 })).filter((row) => row.cells.length > 1 && !isMarkdownSeparator(row.cells))
    : splitDelimited(input, delimiter);

  return parseTable(rawRows, markdown ? 'таблица Markdown' : delimiter === '\t' ? 'таблица с табуляцией' : 'CSV/таблица');
}

function parseJSON(input: string): ProjectAccessPasteResult | undefined {
  const candidate = input.trimStart();
  if (!candidate.startsWith('{') && !candidate.startsWith('[')) return undefined;

  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    return undefined;
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.sheets)) return parseSpreadsheetJSON(record.sheets);
    value = Array.isArray(record.rows) ? record.rows : Array.isArray(record.data) ? record.data : [value];
  }
  if (!Array.isArray(value) || value.length === 0) return { rows: [], skippedRows: 0, format: 'JSON' };

  if (Array.isArray(value[0])) {
    const rows = value.map((cells, index) => ({ cells: cells.map(asString), rowNumber: index + 1 }));
    return parseTable(rows, 'JSON-массив');
  }

  const records = value.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item));
  if (records.length === 0) return { rows: [], skippedRows: value.length, format: 'JSON' };

  const parsed = records.map((record, index) => {
    const fields: Partial<Record<ImportField, string>> = {};
    for (const [key, fieldValue] of Object.entries(record)) {
      const field = fieldForHeader(key);
      if (field && fields[field] === undefined) fields[field] = asString(fieldValue);
    }
    return toRow(fields, index + 1);
  });
  return finishRows(parsed, 'JSON');
}

function parseSpreadsheetJSON(sheets: unknown[]): ProjectAccessPasteResult {
  const parsed: Array<ParsedProjectAccessRow | undefined> = [];
  let parsedSheetCount = 0;

  for (const value of sheets) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const sheet = value as Record<string, unknown>;
    const headers = Array.isArray(sheet.headers) ? sheet.headers.map(asString) : [];
    const sourceRows = Array.isArray(sheet.rows) ? sheet.rows : [];
    if (headers.length === 0 || sourceRows.length === 0) continue;
    parsedSheetCount += 1;

    const chatColumn = headers.findIndex(isChatNameHeader);
    const companyColumn = headers.findIndex(isCompanyHeader);
    const integratorColumn = headers.findIndex(isIntegratorHeader);
    const sheetTitle = asString(sheet.title).trim();
    let previousProjectName = '';
    let previousCompanyName = '';
    let previousIntegrator = '';

    for (let index = 0; index < sourceRows.length; index += 1) {
      const sourceRow = sourceRows[index];
      const rowRecord = sourceRow && typeof sourceRow === 'object' && !Array.isArray(sourceRow)
        ? sourceRow as Record<string, unknown>
        : undefined;
      const values = Array.isArray(sourceRow)
        ? sourceRow
        : rowRecord && Array.isArray(rowRecord.values) ? rowRecord.values : undefined;
      if (!values || !values.some((cell) => asString(cell).trim())) continue;

      const isHeaderRow = headers.every((header, column) =>
        normalizeLabel(header) === normalizeLabel(asString(values[column] ?? '')),
      );
      if (isHeaderRow) continue;

      const fields: Partial<Record<ImportField, string>> = {};
      const chatName = chatColumn >= 0 ? asString(values[chatColumn]).trim() : '';
      const companyName = companyColumn >= 0 ? asString(values[companyColumn]).trim() : '';
      const integratorName = integratorColumn >= 0 ? asString(values[integratorColumn]).trim() : '';
      if (chatColumn >= 0) {
        if (chatName) {
          if (chatName !== previousProjectName) previousCompanyName = companyName;
          else if (companyName) previousCompanyName = companyName;
          previousProjectName = chatName;
        } else if (companyName) {
          previousProjectName = companyName;
          previousCompanyName = companyName;
        }
        if (previousProjectName) fields.project = previousProjectName;
        if (previousCompanyName) fields.title = previousCompanyName;
      }
      if (integratorName) previousIntegrator = integratorName;
      if (previousIntegrator) fields.integrator = previousIntegrator;

      headers.forEach((header, column) => {
        if (column === chatColumn || column === integratorColumn || (chatColumn >= 0 && column === companyColumn)) return;
        const field = fieldForHeader(header);
        if (!field) return;
        const cell = asString(values[column] ?? '');
        if (fields[field] === undefined || !fields[field]?.trim()) fields[field] = cell;
      });

      const rowNumber = typeof rowRecord?.rowNumber === 'number' ? rowRecord.rowNumber : index + 1;
      parsed.push(toRow(fields, rowNumber, sheetTitle || undefined));
    }
  }

  const sheetLabel = parsedSheetCount === 1 ? 'лист' : 'листа';
  return finishRows(parsed, `JSON книги Google Sheets, ${parsedSheetCount} ${sheetLabel}`);
}

function isChatNameHeader(header: string): boolean {
  const normalized = normalizeLabel(header);
  return normalized === normalizeLabel('название чата') || normalized === normalizeLabel('назва чату');
}

function isCompanyHeader(header: string): boolean {
  const normalized = normalizeLabel(header);
  return normalized === normalizeLabel('компания') || normalized === normalizeLabel('компанія');
}

function isIntegratorHeader(header: string): boolean {
  const normalized = normalizeLabel(header);
  return normalized === normalizeLabel('интегратор') || normalized === normalizeLabel('інтегратор');
}

function parseKeyValueBlocks(input: string): ProjectAccessPasteResult | undefined {
  const labelAlternatives = Object.values(aliases).flat()
    .sort((left, right) => right.length - left.length)
    .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'))
    .join('|');
  const pairPattern = new RegExp(
    `(?:^|[|;,/\\n])\\s*(${labelAlternatives})\\s*[:=]\\s*([\\s\\S]*?)(?=[|;,/\\n]\\s*(?:${labelAlternatives})\\s*[:=]|$)`,
    'giu',
  );
  const labeledPairs = [...input.matchAll(pairPattern)].flatMap((match) => {
    const field = fieldForHeader(match[1]);
    return field ? [{ field, value: match[2].replace(/^\s+/, '') }] : [];
  });
  if (labeledPairs.length < 3) return undefined;

  const rows: Array<ParsedProjectAccessRow | undefined> = [];
  let fields: Partial<Record<ImportField, string>> = {};
  const flush = () => {
    if (Object.keys(fields).length > 0) rows.push(toRow(fields, rows.length + 1));
    fields = {};
  };

  for (const entry of labeledPairs) {
    if (entry.field === 'project' && fields.project && (fields.login || fields.password)) flush();
    fields[entry.field] = entry.value;
  }
  flush();
  return finishRows(rows, 'поля с подписями');
}

function chooseDelimiter(lines: string[]): string {
  if (lines.some((line) => line.includes('\t'))) return '\t';
  const sample = lines.find((line) => line.trim()) ?? '';
  const semicolons = countOutsideQuotes(sample, ';');
  const commas = countOutsideQuotes(sample, ',');
  return semicolons > commas ? ';' : ',';
}

function countOutsideQuotes(value: string, delimiter: string): number {
  let count = 0;
  let quoted = false;
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === '"') {
      if (quoted && value[index + 1] === '"') index += 1;
      else quoted = !quoted;
    } else if (!quoted && value[index] === delimiter) count += 1;
  }
  return count;
}

function splitDelimited(input: string, delimiter: string): RawRow[] {
  const rows: RawRow[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let rowNumber = 1;

  const finishCell = () => { cells.push(cell); cell = ''; };
  const finishRow = () => {
    finishCell();
    if (cells.some((value) => value.trim())) rows.push({ cells, rowNumber });
    cells = [];
    rowNumber += 1;
  };

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (character === '"') {
      if (quoted && input[index + 1] === '"') { cell += '"'; index += 1; }
      else quoted = !quoted;
    } else if (!quoted && character === delimiter) {
      finishCell();
    } else if (!quoted && (character === '\n' || character === '\r')) {
      finishRow();
      if (character === '\r' && input[index + 1] === '\n') index += 1;
    } else {
      cell += character;
    }
  }
  if (cell || cells.length > 0) finishRow();
  return rows;
}

function splitMarkdownRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
}

function isMarkdownSeparator(cells: string[]): boolean {
  return cells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s/g, '')));
}

function parseTable(rawRows: RawRow[], format: string): ProjectAccessPasteResult {
  const headerIndex = rawRows.slice(0, 20).findIndex((row) => {
    const fields = row.cells.map(fieldForHeader);
    return fields.includes('project') && fields.includes('login') && fields.includes('password');
  });
  const hasHeaders = headerIndex >= 0;
  const dataStart = hasHeaders ? headerIndex + 1 : 0;
  const header = hasHeaders ? rawRows[headerIndex].cells.map(fieldForHeader) : [];
  const parsed: Array<ParsedProjectAccessRow | undefined> = [];

  for (let index = dataStart; index < rawRows.length; index += 1) {
    const raw = rawRows[index];
    if (!raw.cells.some((cell) => cell.trim())) continue;
    let fields: Partial<Record<ImportField, string>>;

    if (hasHeaders) {
      fields = {};
      header.forEach((field, column) => {
        if (field && fields[field] === undefined) fields[field] = raw.cells[column] ?? '';
      });
    } else {
      fields = {
        project: raw.cells[0] ?? '',
        login: raw.cells[1] ?? '',
        password: raw.cells[2] ?? '',
        title: raw.cells[3] ?? '',
      };
    }
    parsed.push(toRow(fields, raw.rowNumber));
  }

  return finishRows(parsed, format);
}

function toRow(fields: Partial<Record<ImportField, string>>, sourceRow: number, sourceSheet?: string): ParsedProjectAccessRow | undefined {
  const projectName = (fields.project ?? '').trim();
  const login = (fields.login ?? '').trim();
  if (!projectName || !login) return undefined;
  return {
    sourceRow,
    sourceSheet,
    projectName,
    title: fields.title?.trim() || undefined,
    integrator: fields.integrator?.trim() || undefined,
    login,
    password: fields.password ?? '',
  };
}

function finishRows(rows: Array<ParsedProjectAccessRow | undefined>, format: string): ProjectAccessPasteResult {
  const valid = rows.filter((row): row is ParsedProjectAccessRow => !!row);
  return { rows: valid, skippedRows: rows.length - valid.length, format };
}

function fieldForHeader(header: string): ImportField | undefined {
  const normalized = normalizeLabel(header);
  for (const [field, names] of Object.entries(aliases) as Array<[ImportField, string[]]>) {
    if (names.some((name) => normalizeLabel(name) === normalized)) return field;
  }
  return undefined;
}

function asString(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return '';
}
