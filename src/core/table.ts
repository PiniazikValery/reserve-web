import { unzipSync } from 'fflate';

export type CellKind = 'text' | 'number' | 'dateSerial' | 'empty';

export interface Cell {
  text: string;
  kind: CellKind;
}

export const EMPTY: Cell = { text: '', kind: 'empty' };
export const cellOf = (s: string): Cell => (s.trim() ? { text: s, kind: 'text' } : EMPTY);
export const isBlank = (c: Cell | undefined) => !c || c.kind === 'empty' || !c.text.trim();

export interface RawTable {
  /** rows[i] — строка i+1 исходного файла. */
  rows: Cell[][];
  source: string;
  date1904?: boolean;
  notes: string[];
  structuralErrors: string[];
}

export type FileKind = 'csv' | 'xlsx' | 'xml' | 'pdf' | 'xls' | 'zip' | 'binary' | 'empty';

const startsWith = (b: Uint8Array, p: number[]) => b.length >= p.length && p.every((v, i) => b[i] === v);

/** Определение формата по содержимому файла, а не по расширению. */
export function sniff(bytes: Uint8Array): FileKind {
  if (bytes.length === 0 || bytes.every((b) => b === 0 || b === 9 || b === 10 || b === 13 || b === 32)) return 'empty';
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    try {
      const files = unzipSync(bytes, { filter: (f) => f.name.replace(/^\//, '') === 'xl/workbook.xml' });
      return Object.keys(files).length ? 'xlsx' : 'zip';
    } catch {
      return 'zip';
    }
  }
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0])) return 'xls';
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return 'pdf';
  const head = decode(bytes.slice(0, 512)).text.trimStart();
  if (head.startsWith('<?xml') || /^<(\w+:)?Document[\s>]/.test(head)) return 'xml';
  if (head.startsWith('<')) return 'binary';
  const probe = bytes.slice(0, 4096);
  const utf16 = startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff]);
  if (!utf16 && probe.filter((b) => b === 0).length > probe.length / 20) return 'binary';
  return 'csv';
}

export function explainUnsupported(kind: FileKind): string {
  switch (kind) {
    case 'pdf': return 'Это PDF. PDF-выписки не поддерживаются — скачайте выписку в формате CSV, XML (ISO 20022) или Excel.';
    case 'xls': return 'Это старый формат Excel (XLS) или файл с паролем. Скачайте выписку в формате CSV или XML.';
    case 'zip': return 'Это архив, а не таблица. Распакуйте его или выберите CSV/XML-файл выписки.';
    case 'empty': return 'Файл пустой.';
    default: return 'Файл не похож на выписку: это не CSV, не XML и не Excel.';
  }
}

export function decode(bytes: Uint8Array): { text: string; encoding: string; note?: string } {
  if (startsWith(bytes, [0xef, 0xbb, 0xbf])) return { text: new TextDecoder('utf-8').decode(bytes.slice(3)), encoding: 'UTF-8 (BOM)' };
  if (startsWith(bytes, [0xff, 0xfe])) return { text: new TextDecoder('utf-16le').decode(bytes.slice(2)), encoding: 'UTF-16LE' };
  if (startsWith(bytes, [0xfe, 0xff])) return { text: new TextDecoder('utf-16be').decode(bytes.slice(2)), encoding: 'UTF-16BE' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'UTF-8' };
  } catch {
    return {
      text: new TextDecoder('windows-1257').decode(bytes),
      encoding: 'Windows-1257',
      note: 'Файл не в UTF-8 и прочитан как Windows-1257 (балтийская кодировка). Проверьте, что буквы в описаниях отображаются правильно.',
    };
  }
}

// ---------------- CSV ----------------

/**
 * CSV с поблажками: "" внутри кавычек, переводы строк в кавычках, CRLF/LF/CR.
 * Кавычка внутри поля закрывает его, только если за ней (после пробелов) идёт разделитель или конец строки —
 * так переживаются неэкранированные кавычки, которые встречаются в выписках Swedbank.
 */
export function parseCsv(text: string, delim: string, maxRows = 200_000): { rows: string[][]; errors: string[] } {
  const rows: string[][] = [];
  const errors: string[] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let quoted = false;
  let quoteStart = 0;
  const n = text.length;
  const endField = () => { row.push(field.trim()); field = ''; quoted = false; };
  const endRecord = () => { endField(); rows.push(row); row = []; };
  let i = 0;
  while (i < n) {
    if (rows.length >= maxRows) { errors.push(`Файл слишком большой: прочитаны первые ${maxRows} строк.`); return { rows, errors }; }
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        let j = i + 1;
        while (j < n && (text[j] === ' ' || text[j] === '\t')) j++;
        if (j >= n || text[j] === delim || text[j] === '\n' || text[j] === '\r') { inQuotes = false; i = j; continue; }
        field += '"'; i++; continue; // неэкранированная кавычка внутри поля
      }
      field += c; i++; continue;
    }
    if (c === '"' && !quoted && field.trim() === '') { field = ''; inQuotes = true; quoted = true; quoteStart = rows.length + 1; i++; continue; }
    if (c === delim) { endField(); i++; continue; }
    if (c === '\r') { endRecord(); i++; if (text[i] === '\n') i++; continue; }
    if (c === '\n') { endRecord(); i++; continue; }
    field += c; i++;
  }
  if (inQuotes) errors.push(`Строка ${quoteStart}: открытая кавычка не закрыта до конца файла — файл, вероятно, повреждён или обрезан.`);
  if (field !== '' || row.length || quoted) endRecord();
  return { rows, errors };
}

export function detectDelimiter(text: string): string {
  const sample = text.slice(0, 64 * 1024);
  let best = ',';
  let bestScore = -1;
  for (const d of [';', ',', '\t', '|']) {
    let rows = parseCsv(sample, d, 60).rows.filter((r) => !(r.length === 1 && r[0] === ''));
    if (rows.length > 2) rows = rows.slice(0, -1); // последняя строка образца может быть обрезана
    if (!rows.length) continue;
    const freq = new Map<number, number>();
    rows.forEach((r) => freq.set(r.length, (freq.get(r.length) ?? 0) + 1));
    let mode = 0;
    let modeCount = 0;
    freq.forEach((cnt, len) => { if (cnt > modeCount || (cnt === modeCount && len > mode)) { mode = len; modeCount = cnt; } });
    if (mode < 2) continue;
    const score = modeCount * mode;
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

export function csvTable(bytes: Uint8Array): RawTable {
  const dec = decode(bytes);
  const delim = detectDelimiter(dec.text);
  const res = parseCsv(dec.text, delim);
  const name = delim === '\t' ? 'табуляция' : delim;
  return {
    rows: res.rows.map((r) => r.map(cellOf)),
    source: `CSV, разделитель «${name}», кодировка ${dec.encoding}`,
    notes: dec.note ? [dec.note] : [],
    structuralErrors: res.errors,
  };
}

// ---------------- XML helpers ----------------

export function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const err = doc.getElementsByTagName('parsererror');
  if (err.length) throw new Error('XML повреждён');
  return doc;
}

/** Все потомки с данным локальным именем (без учёта префикса пространства имён). */
export function els(node: Node, local: string): Element[] {
  const out: Element[] = [];
  const walk = (n: Node) => {
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1) {
        if ((c as Element).localName === local) out.push(c as Element);
        walk(c);
      }
    }
  };
  walk(node);
  return out;
}

/** Прямые дети с данным локальным именем. */
export function kids(node: Node, local: string): Element[] {
  const out: Element[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) if (c.nodeType === 1 && (c as Element).localName === local) out.push(c as Element);
  return out;
}

export function child(node: Node | undefined | null, ...path: string[]): Element | undefined {
  let cur: Node | undefined | null = node;
  for (const p of path) {
    if (!cur) return undefined;
    cur = kids(cur, p)[0];
  }
  return (cur as Element) ?? undefined;
}

export const textOf = (e: Element | undefined | null) => (e?.textContent ?? '').trim();

// ---------------- XLSX ----------------

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

export function isDateFormatCode(code: string): boolean {
  const c = code.replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[(?![hms]+\])[^\]]*\]/g, '').toLowerCase();
  if (c.includes('general')) return false;
  return /[ydhs]/.test(c) || (c.includes('m') && !c.includes('0') && !c.includes('#'));
}

function colIndex(ref: string): number | null {
  const m = /^([A-Za-z]+)/.exec(ref);
  if (!m) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return col - 1;
}

export function xlsxTables(bytes: Uint8Array): RawTable[] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name.startsWith('xl/') && (f.name.endsWith('.xml') || f.name.endsWith('.rels')) && f.originalSize < 64 * 1024 * 1024 });
  } catch {
    throw new Error('Не удалось распаковать файл Excel: он повреждён или не является XLSX.');
  }
  const txt = (p: string) => (files[p] ? new TextDecoder('utf-8').decode(files[p]) : null);
  const wbText = txt('xl/workbook.xml');
  if (!wbText) throw new Error('В файле Excel нет описания книги.');
  const wb = parseXml(wbText);
  const date1904 = els(wb, 'workbookPr').some((e) => ['1', 'true'].includes(e.getAttribute('date1904') ?? ''));
  const rels = new Map<string, string>();
  const relText = txt('xl/_rels/workbook.xml.rels');
  if (relText) for (const r of els(parseXml(relText), 'Relationship')) rels.set(r.getAttribute('Id') ?? '', r.getAttribute('Target') ?? '');
  const shared: string[] = [];
  const sst = txt('xl/sharedStrings.xml');
  if (sst) for (const si of els(parseXml(sst), 'si')) shared.push(els(si, 't').filter((t) => (t.parentNode as Element)?.localName !== 'rPh').map((t) => t.textContent ?? '').join(''));
  const dateStyles = new Set<number>();
  const st = txt('xl/styles.xml');
  if (st) {
    const sdoc = parseXml(st);
    const custom = new Map<number, string>();
    for (const f of els(sdoc, 'numFmt')) custom.set(Number(f.getAttribute('numFmtId')), f.getAttribute('formatCode') ?? '');
    const xfs = els(sdoc, 'cellXfs')[0];
    if (xfs) kids(xfs, 'xf').forEach((xf, i) => {
      const id = Number(xf.getAttribute('numFmtId') ?? 0);
      const code = custom.get(id);
      if (code !== undefined ? isDateFormatCode(code) : BUILTIN_DATE_FORMATS.has(id)) dateStyles.add(i);
    });
  }
  const tables: RawTable[] = [];
  els(wb, 'sheet').forEach((sh, idx) => {
    let rid = '';
    for (let i = 0; i < sh.attributes.length; i++) if (sh.attributes[i].localName === 'id') rid = sh.attributes[i].value;
    let target = rels.get(rid) ?? `worksheets/sheet${idx + 1}.xml`;
    target = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
    const sheetText = txt(target.replace(/[^/]+\/\.\.\//g, ''));
    if (!sheetText) return;
    const rows: Cell[][] = [];
    for (const r of els(parseXml(sheetText), 'row')) {
      const rIdx = Number(r.getAttribute('r') ?? rows.length + 1);
      while (rows.length < rIdx - 1) rows.push([]);
      const cells: Cell[] = [];
      let next = 0;
      for (const c of kids(r, 'c')) {
        const col = colIndex(c.getAttribute('r') ?? '') ?? next;
        next = col + 1;
        const t = c.getAttribute('t');
        const s = Number(c.getAttribute('s') ?? 0);
        const v = textOf(child(c, 'v'));
        let cell: Cell;
        if (t === 's') cell = cellOf(shared[Number(v)] ?? '');
        else if (t === 'inlineStr') cell = cellOf(els(c, 't').map((e) => e.textContent ?? '').join(''));
        else if (t === 'str' || t === 'e' || t === 'd') cell = cellOf(v);
        else if (t === 'b') cell = v ? { text: v === '1' ? 'TRUE' : 'FALSE', kind: 'text' } : EMPTY;
        else if (!v) cell = EMPTY;
        else cell = { text: v, kind: dateStyles.has(s) ? 'dateSerial' : 'number' };
        while (cells.length < col) cells.push(EMPTY);
        cells[col] = cell;
      }
      rows[rIdx - 1] = cells;
    }
    tables.push({ rows, source: `Excel (XLSX), лист «${sh.getAttribute('name') ?? idx + 1}»`, date1904, notes: [], structuralErrors: [] });
  });
  if (!tables.length) throw new Error('В файле Excel не найдено листов с данными.');
  return tables;
}
