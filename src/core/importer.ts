import { ruDateTime, ops } from './dates';
import { classify } from './classify';
import { decide, fingerprint, type RowDecision } from './dedup';
import { detectFormat, headerSignature, type ColumnMapping } from './formats';
import { isCamt, parseCamt } from './camt';
import { parseStatement } from './statement';
import { csvTable, decode, explainUnsupported, sniff, xlsxTables, type RawTable } from './table';
import type { Decision, ImportBatch, Kind, ParsedRow, RowIssue, State, Tx } from './model';

export interface LoadedFile {
  fileName: string;
  hash: string;
  kind: 'table' | 'camt';
  tables: RawTable[];
  tableIndex: number;
  mapping: ColumnMapping | null;
  note: string;
  needsMapping: boolean;
  source: string;
  camtText?: string;
}

export type Analyze = { ok: true; file: LoadedFile } | { ok: false; message: string };

export const MAX_FILE_BYTES = 20 * 1024 * 1024;

async function sha256(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function analyze(bytes: Uint8Array, fileName: string, state: State): Promise<Analyze> {
  if (bytes.length > MAX_FILE_BYTES) return { ok: false, message: 'Файл больше 20 МБ — это не похоже на выписку.' };
  const kind = sniff(bytes);
  const hash = await sha256(bytes);
  if (kind === 'xml') {
    const text = decode(bytes).text;
    if (!isCamt(text)) return { ok: false, message: 'Это XML-файл, но не выписка ISO 20022 (camt.053). Скачайте выписку в формате CSV или ISO XML.' };
    return { ok: true, file: { fileName, hash, kind: 'camt', tables: [], tableIndex: 0, mapping: null, note: 'Формат определён по содержимому: выписка ISO 20022 (camt), стандарт банков ЕС.', needsMapping: false, source: 'XML (ISO 20022 camt.053)', camtText: text } };
  }
  let tables: RawTable[];
  try {
    if (kind === 'csv') tables = [csvTable(bytes)];
    else if (kind === 'xlsx') tables = xlsxTables(bytes);
    else return { ok: false, message: explainUnsupported(kind) };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  if (tables.every((t) => t.rows.every((r) => r.every((c) => !c.text.trim())))) return { ok: false, message: 'В файле нет данных.' };
  const saved = new Map<string, ColumnMapping>();
  state.settings.savedMappings.forEach((m) => { try { saved.set(m.signature, JSON.parse(m.mappingJson)); } catch { /* повреждённое сохранение пропускаем */ } });
  const dets = tables.map((t) => detectFormat(t, saved));
  let idx = dets.findIndex((d) => !d.needsMapping);
  if (idx < 0) idx = 0;
  const d = dets[idx];
  return { ok: true, file: { fileName, hash, kind: 'table', tables, tableIndex: idx, mapping: d.mapping, note: d.note, needsMapping: d.needsMapping, source: tables[idx].source } };
}

export function validateMapping(m: ColumnMapping): string | null {
  const c = m.columns;
  if (c.STARTED === undefined && c.COMPLETED === undefined) return 'Укажите колонку с датой операции.';
  if (c.AMOUNT === undefined && c.PAID_OUT === undefined && c.PAID_IN === undefined) return 'Укажите колонку суммы.';
  if (c.CURRENCY === undefined && !m.fixedCurrency && !m.headerCurrency) return 'Укажите колонку валюты или валюту счёта.';
  return null;
}

export interface ImportOptions {
  mapping: ColumnMapping | null;
  includePossible: number[];
  kindOverrides: Record<number, Kind>;
  rememberMapping: boolean;
}

export interface RowPreview {
  row: ParsedRow;
  decision: RowDecision;
  kind: Kind;
  reason: string;
  kindOverridden: boolean;
  willImport: boolean;
}

export interface Counts {
  dataRows: number;
  serviceRows: number;
  new: number;
  duplicates: number;
  possible: number;
  possibleIncluded: number;
  pendingUpdates: number;
  skipped: number;
  errors: number;
  toImport: number;
}

export interface Preview {
  file: LoadedFile;
  options: ImportOptions;
  decisions: Decision[];
  rows: RowPreview[];
  issues: RowIssue[];
  notices: string[];
  counts: Counts;
  periodFrom?: string;
  periodTo?: string;
  accounts: { label: string; count: number; isNew: boolean }[];
  blockReason: string | null;
}

export function buildPreview(file: LoadedFile, options: ImportOptions, state: State): Preview {
  let rows: ParsedRow[];
  let issues: RowIssue[];
  let decisions: Decision[] = [];
  let dataRows: number;
  let serviceRows = 0;
  if (file.kind === 'camt') {
    const r = parseCamt(file.camtText!);
    rows = r.rows; issues = r.issues; dataRows = r.dataRows;
  } else {
    const p = parseStatement(file.tables[file.tableIndex], options.mapping!);
    rows = p.rows; issues = p.issues; decisions = p.decisions; dataRows = p.dataRows; serviceRows = p.serviceRows;
    if (p.blocked) {
      return {
        file, options, decisions, rows: [], issues, notices: [], accounts: [],
        counts: { dataRows, serviceRows, new: 0, duplicates: 0, possible: 0, possibleIncluded: 0, pendingUpdates: 0, skipped: issues.filter((i) => i.level === 'SKIPPED').length, errors: issues.filter((i) => i.level === 'ERROR').length, toImport: 0 },
        blockReason: 'Ответьте на вопрос о формате файла — без этого суммы или даты можно прочитать неправильно.',
      };
    }
  }
  const notices: string[] = [];
  const same = state.imports.find((b) => b.fileHash === file.hash && b.status === 'ACTIVE');
  if (same) notices.push(`Этот файл уже загружался ${ruDateTime(same.importedAt)}. Уже загруженные операции будут пропущены.`);
  const previews: RowPreview[] = [];
  const accounts: Preview['accounts'] = [];
  const groups = new Map<string, ParsedRow[]>();
  rows.forEach((r) => groups.set(r.groupKey, [...(groups.get(r.groupKey) ?? []), r]));
  groups.forEach((gr, key) => {
    const acc = state.accounts.find((a) => a.key === key);
    accounts.push({ label: gr[0].groupLabel, count: gr.length, isNew: !acc });
    const existing = acc ? state.txs.filter((t) => t.accountId === acc.id) : [];
    const dec = decide(gr, existing);
    for (const r of gr) {
      const c = classify(r, state.settings.ownNames);
      const ov = options.kindOverrides[r.line];
      const d = dec.get(r.line)!;
      const will = d.type === 'NEW' || d.type === 'COMPLETES_PENDING' || d.type === 'UPDATES_PENDING' || d.type === 'REVERTS_PENDING' || (d.type === 'POSSIBLE' && options.includePossible.includes(r.line));
      previews.push({ row: r, decision: d, kind: ov ?? c.kind, reason: c.reason, kindOverridden: ov !== undefined, willImport: will });
    }
  });
  previews.sort((a, b) => a.row.started.localeCompare(b.row.started) || a.row.line - b.row.line);
  const pend = previews.filter((p) => p.willImport && p.row.state === 'PENDING').length;
  if (pend) notices.push(`${ops(pend)} ещё «в обработке». Они учитываются сразу и будут заменены завершёнными версиями при следующей загрузке, без двойного учёта.`);
  const counts: Counts = {
    dataRows, serviceRows,
    new: previews.filter((p) => p.decision.type === 'NEW').length,
    duplicates: previews.filter((p) => p.decision.type === 'DUPLICATE').length,
    possible: previews.filter((p) => p.decision.type === 'POSSIBLE').length,
    possibleIncluded: previews.filter((p) => p.decision.type === 'POSSIBLE' && p.willImport).length,
    pendingUpdates: previews.filter((p) => ['COMPLETES_PENDING', 'UPDATES_PENDING', 'REVERTS_PENDING'].includes(p.decision.type)).length,
    skipped: issues.filter((i) => i.level === 'SKIPPED').length + previews.filter((p) => p.decision.type === 'SKIP').length,
    errors: issues.filter((i) => i.level === 'ERROR').length,
    toImport: previews.filter((p) => p.willImport).length,
  };
  const dates = rows.map((r) => r.started.slice(0, 10)).sort();
  const blockReason = !rows.length
    ? 'В файле не найдено ни одной операции, которую можно загрузить.'
    : counts.toImport === 0 && counts.possible > 0
      ? `Новых операций нет, но есть возможные дубли (${counts.possible}). Отметьте их, если это действительно новые операции.`
      : counts.toImport === 0 ? 'Новых операций нет — всё из этого файла уже загружено.' : null;
  return { file, options, decisions, rows: previews, issues, notices, counts, periodFrom: dates[0], periodTo: dates[dates.length - 1], accounts, blockReason };
}

const LINKABLE: Kind[] = ['TRANSFER', 'SAVINGS', 'EXCHANGE'];

/** Связывает две части перевода между своими счетами, чтобы «отложено» не считалось дважды. */
export function linkTransfers(state: State): void {
  const pool = state.txs.filter((t) => LINKABLE.includes(t.kind) && t.status === 'COMPLETED' && t.supersededBy === undefined && t.linkedId === undefined && !t.excluded);
  const ins = pool.filter((t) => t.amount > 0);
  for (const o of pool.filter((t) => t.amount < 0)) {
    const cands = ins.filter((i) => i.accountId !== o.accountId && i.currency === o.currency && i.amount + i.fee === -(o.amount + o.fee) && Math.abs(Date.parse(i.date) - Date.parse(o.date)) <= 2 * 86400000);
    let best: Tx | undefined;
    if (cands.length === 1) best = cands[0];
    else if (cands.length > 1) {
      const exact = cands.filter((c) => c.started !== undefined && c.started === o.started);
      if (exact.length === 1) best = exact[0];
    }
    if (!best) continue; // неоднозначно — не связываем
    o.linkedId = best.id;
    best.linkedId = o.id;
    ins.splice(ins.indexOf(best), 1);
  }
}

/** Сохраняет импорт. Возвращает новое состояние (исходное не меняется). */
export function commit(state0: State, p: Preview, now = Date.now()): { state: State; batchId: number } {
  if (p.blockReason) throw new Error(p.blockReason);
  const state: State = structuredClone(state0);
  const batchId = state.nextId++;
  const accId = new Map<string, number>();
  const toImport = p.rows.filter((r) => r.willImport);
  for (const rp of toImport) {
    const k = rp.row.groupKey;
    if (accId.has(k)) continue;
    let acc = state.accounts.find((a) => a.key === k);
    if (!acc) {
      acc = { id: state.nextId++, key: k, name: rp.row.groupLabel, currency: rp.row.currency, savings: rp.row.savingsAccount, createdByImport: batchId };
      state.accounts.push(acc);
    }
    accId.set(k, acc.id);
  }
  for (const rp of toImport) {
    const r = rp.row;
    const tx: Tx = {
      id: state.nextId++, accountId: accId.get(r.groupKey)!, importId: batchId, externalId: r.externalId, fingerprint: fingerprint(r),
      date: r.started.slice(0, 10), started: r.started, hasTime: r.hasTime, amount: r.total, fee: r.fee, currency: r.currency,
      description: r.description, counterparty: r.counterparty, bankType: r.bankType,
      status: r.state === 'COMPLETED' ? 'COMPLETED' : r.state === 'PENDING' ? 'PENDING' : 'REVERTED',
      kind: rp.kind, kindManual: rp.kindOverridden, excluded: false, createdAt: now,
    };
    const d = rp.decision;
    const pendingId = d.type === 'COMPLETES_PENDING' || d.type === 'UPDATES_PENDING' || d.type === 'REVERTS_PENDING' ? d.pendingId : undefined;
    const pending = pendingId !== undefined ? state.txs.find((t) => t.id === pendingId) : undefined;
    if (pending) {
      // Ручные правки операции «в обработке» переносятся на новую версию.
      if (pending.kindManual && !rp.kindOverridden) { tx.kind = pending.kind; tx.kindManual = true; }
      tx.excluded = pending.excluded;
      pending.supersededBy = tx.id;
    }
    state.txs.push(tx);
  }
  const matched = [...new Set(p.rows.flatMap((rp) => {
    const d = rp.decision;
    if (d.type === 'DUPLICATE' && d.existingId !== undefined) return [d.existingId];
    if (d.type === 'POSSIBLE' && !rp.willImport) return [d.existingId];
    return [];
  }))];
  const batch: ImportBatch = {
    id: batchId, fileName: p.file.fileName, fileHash: p.file.hash,
    formatTitle: p.file.kind === 'camt' ? 'ISO 20022 XML' : p.options.mapping?.formatTitle ?? '',
    importedAt: now, periodFrom: p.periodFrom, periodTo: p.periodTo,
    newCount: p.counts.toImport, duplicateCount: p.counts.duplicates, skippedCount: p.counts.skipped, errorCount: p.counts.errors,
    status: 'ACTIVE', matched,
  };
  state.imports.push(batch);
  linkTransfers(state);
  const m = p.options.mapping;
  if (p.file.kind === 'table' && m && p.options.rememberMapping && !m.known && m.headerRow >= 0) {
    const sig = headerSignature(p.file.tables[p.file.tableIndex].rows[m.headerRow].map((c) => c.text));
    state.settings.savedMappings = [...state.settings.savedMappings.filter((s) => s.signature !== sig), { signature: sig, mappingJson: JSON.stringify({ ...m, formatTitle: `Сохранённый формат: ${p.file.fileName}` }) }];
  }
  return { state, batchId };
}

/**
 * Отмена загрузки: удаляются только операции, которых нет ни в одной другой активной загрузке.
 * Общие с другой загрузкой операции (пересекающиеся периоды) переходят к ней. Ручные траты не затрагиваются.
 */
export function undoImport(state0: State, importId: number, now = Date.now()): State {
  const state: State = structuredClone(state0);
  const batch = state.imports.find((b) => b.id === importId);
  if (!batch || batch.status === 'UNDONE') return state;
  const active = state.imports.filter((b) => b.status === 'ACTIVE' && b.id !== importId);
  const owner = new Map<number, number>();
  active.forEach((b) => b.matched.forEach((txId) => owner.set(txId, Math.max(owner.get(txId) ?? 0, b.id))));
  const removed = new Set<number>();
  for (const t of state.txs) {
    if (t.importId !== importId) continue;
    const o = owner.get(t.id);
    if (o !== undefined) t.importId = o;
    else removed.add(t.id);
  }
  for (const t of state.txs) {
    if (removed.has(t.id)) continue;
    if (t.supersededBy !== undefined && removed.has(t.supersededBy)) t.supersededBy = undefined;
    if (t.linkedId !== undefined && removed.has(t.linkedId)) t.linkedId = undefined;
  }
  state.txs = state.txs.filter((t) => !removed.has(t.id));
  state.imports.forEach((b) => { b.matched = b.matched.filter((id) => !removed.has(id)); });
  state.accounts = state.accounts.filter((a) => a.createdByImport !== importId || state.txs.some((t) => t.accountId === a.id));
  // Счёт, созданный отменённой загрузкой, но оставшийся с операциями другой загрузки, теперь «принадлежит» ей.
  for (const a of state.accounts) {
    if (a.createdByImport !== importId) continue;
    const owners = state.txs.filter((t) => t.accountId === a.id && t.importId !== null).map((t) => t.importId!);
    a.createdByImport = owners.length ? Math.max(...owners) : undefined;
  }
  batch.status = 'UNDONE';
  batch.undoneAt = now;
  batch.matched = [];
  linkTransfers(state);
  return state;
}

// ---------------- ручные действия ----------------

export function addManualExpense(state0: State, date: string, amount: number, description: string, now = Date.now()): State {
  const state: State = structuredClone(state0);
  let acc = state.accounts.find((a) => a.key === 'manual');
  if (!acc) { acc = { id: state.nextId++, key: 'manual', name: 'Вручную', currency: 'EUR', savings: false }; state.accounts.push(acc); }
  state.txs.push({
    id: state.nextId++, accountId: acc.id, importId: null, fingerprint: `manual:${now}:${state.nextId}`, date, hasTime: false,
    amount: -Math.abs(amount), fee: 0, currency: 'EUR', description: description.trim() || 'Трата', status: 'COMPLETED',
    kind: 'EXPENSE', kindManual: true, excluded: false, createdAt: now,
  });
  return state;
}

export function updateTx(state0: State, id: number, patch: Partial<Pick<Tx, 'kind' | 'excluded'>>): State {
  const state: State = structuredClone(state0);
  const t = state.txs.find((x) => x.id === id);
  if (!t) return state;
  if (patch.kind && patch.kind !== t.kind) {
    t.kind = patch.kind;
    t.kindManual = true;
    if (t.linkedId !== undefined && !LINKABLE.includes(patch.kind)) {
      const other = state.txs.find((x) => x.id === t.linkedId);
      if (other?.linkedId === t.id) other.linkedId = undefined;
      t.linkedId = undefined;
    }
  }
  if (patch.excluded !== undefined) t.excluded = patch.excluded;
  linkTransfers(state);
  return state;
}

export function deleteManual(state0: State, id: number): State {
  const state: State = structuredClone(state0);
  state.txs = state.txs.filter((t) => !(t.id === id && t.importId === null));
  return state;
}

export function setSavingsGoal(state0: State, from: string, amount: number): State {
  const state: State = structuredClone(state0);
  state.settings.savingsGoals = [...state.settings.savingsGoals.filter((g) => g.from !== from), { from, amount }].sort((a, b) => a.from.localeCompare(b.from));
  return state;
}
