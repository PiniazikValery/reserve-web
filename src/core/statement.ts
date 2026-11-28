import { decimalToMinor, floatStringToMinor, isCurrencyCode, type MinorResult } from './money';
import { detectOrder, needsOrder, parseDate, parseTime, serialToDate, type DateOrder, type ParsedDate } from './dates';
import { canonicalType, bankTypeTitle, type ColumnMapping, type DecimalSep, type FeeMode, type Field } from './formats';
import type { Cell, RawTable } from './table';
import type { Decision, ParsedRow, RowIssue, RowState } from './model';

// ---------------- суммы ----------------

const KNOWN_CODES = /(?<![A-Za-z])(EUR|USD|GBP|PLN|CHF|SEK|NOK|DKK|CZK|HUF|RON|BGN|JPY|CNY|AUD|CAD|eur|usd|gbp)(?![A-Za-z])/g;

/** «−1 234,56 €» → «-1234,56». null — не число. */
export function cleanAmount(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  let neg = false;
  if (s.startsWith('(') && s.endsWith(')')) { neg = true; s = s.slice(1, -1); }
  s = s.replace(/[−–‒]/g, '-').replace(KNOWN_CODES, '').replace(/[€$£    '’]/g, '');
  if (s.endsWith('-')) { neg = !neg; s = s.slice(0, -1); }
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
  if (!s || !/^[0-9.,]+$/.test(s)) return null;
  return (neg ? '-' : '') + s;
}

export interface SepDetection { sep: DecimalSep | null; ambiguous: boolean; conflict: boolean; example: string | null }

export function detectDecimalSep(samples: string[]): SepDetection {
  let dot = false;
  let comma = false;
  let ambiguous: string | null = null;
  let conflictEx: string | null = null;
  for (const raw of samples) {
    const s = cleanAmount(raw)?.replace(/^-/, '');
    if (!s) continue;
    const before = `${dot}${comma}`;
    const hasDot = s.includes('.');
    const hasComma = s.includes(',');
    if (hasDot && hasComma) { if (s.lastIndexOf('.') > s.lastIndexOf(',')) dot = true; else comma = true; }
    else if (hasDot) { const p = s.split('.'); if (p.length > 2) comma = true; else if (p[1].length !== 3) dot = true; else ambiguous ??= raw; }
    else if (hasComma) { const p = s.split(','); if (p.length > 2) dot = true; else if (p[1].length !== 3) comma = true; else ambiguous ??= raw; }
    if (dot && comma && !conflictEx && before !== `${dot}${comma}`) conflictEx = raw;
  }
  if (dot && comma) return { sep: null, ambiguous: false, conflict: true, example: conflictEx };
  if (dot) return { sep: 'DOT', ambiguous: false, conflict: false, example: null };
  if (comma) return { sep: 'COMMA', ambiguous: false, conflict: false, example: null };
  if (ambiguous) return { sep: null, ambiguous: true, conflict: false, example: ambiguous };
  return { sep: 'DOT', ambiguous: false, conflict: false, example: null };
}

/** Строгий разбор при известном разделителе. Возвращает строку для decimalToMinor или null. */
export function normalizeAmount(raw: string, sep: DecimalSep): string | null {
  const cleaned = cleanAmount(raw);
  if (!cleaned) return null;
  const neg = cleaned.startsWith('-');
  const u = cleaned.replace(/^-/, '');
  const dec = sep === 'DOT' ? '.' : ',';
  const thou = sep === 'DOT' ? ',' : '.';
  if (u.split(dec).length > 2) return null;
  const di = u.indexOf(dec);
  const intPart = di >= 0 ? u.slice(0, di) : u;
  const frac = di >= 0 ? u.slice(di + 1) : null;
  if (frac !== null && (!frac || !/^\d+$/.test(frac))) return null;
  let digits = intPart;
  if (intPart.includes(thou)) {
    const g = intPart.split(thou);
    if (!g[0] || g[0].length > 3 || g.slice(1).some((x) => x.length !== 3)) return null;
    digits = g.join('');
  }
  if (!digits && frac !== null) digits = '0';
  if (!/^\d+$/.test(digits)) return null;
  return (neg ? '-' : '') + digits + (frac !== null ? '.' + frac : '');
}

function parseMoney(c: Cell, currency: string, sep: DecimalSep | null): MinorResult {
  if (c.kind === 'number' || c.kind === 'dateSerial') return floatStringToMinor(c.text, currency);
  const n = normalizeAmount(c.text, sep ?? 'DOT');
  return n === null ? { ok: false, reason: 'invalid' } : decimalToMinor(n, currency);
}

function parseDateCell(c: Cell, order: DateOrder | null, date1904: boolean): ParsedDate | null {
  if (c.kind === 'dateSerial' || c.kind === 'number') {
    const v = Number(c.text);
    if (!Number.isFinite(v) || v < 20000 || v > 80000) return null;
    return serialToDate(v, date1904);
  }
  return parseDate(c.text, order);
}

// ---------------- разбор строк ----------------

const STATE_MAP: Record<string, RowState> = {};
['COMPLETED', 'COMPLETE', 'ЗАВЕРШЕНО', 'ЗАВЕРШЕНА', 'ВЫПОЛНЕНО', 'ПРОВЕДЕНА', 'ĮVYKDYTA', 'ATLIKTA', 'BOOKED', 'BOOK'].forEach((s) => (STATE_MAP[s] = 'COMPLETED'));
['PENDING', 'В ОБРАБОТКЕ', 'ОЖИДАЕТ', 'LAUKIAMA', 'VYKDOMA', 'PDNG'].forEach((s) => (STATE_MAP[s] = 'PENDING'));
['REVERTED', 'ОТМЕНЕНО', 'ОТМЕНЕНА', 'ATŠAUKTA', 'CANCELLED', 'CANCELED'].forEach((s) => (STATE_MAP[s] = 'REVERTED'));
['DECLINED', 'FAILED', 'ОТКЛОНЕНО', 'ОТКЛОНЕНА', 'ATMESTA'].forEach((s) => (STATE_MAP[s] = 'DECLINED'));

const DEBIT = new Set(['D', 'DB', 'DR', 'DEBIT', 'DEBETAS', 'DEBET', 'DEBETS', 'DEEBET', 'Д', 'ДЕБЕТ', 'DBIT']);
const CREDIT = new Set(['K', 'C', 'CR', 'CREDIT', 'KREDITAS', 'KREDIT', 'KREDĪTS', 'KREEDIT', 'К', 'КРЕДИТ', 'CRDT']);
const SAVINGS_PRODUCTS = ['savings', 'deposit', 'vault', 'pocket', 'сбереж', 'накоп', 'taupym', 'indėl'];

export interface ParseOutput {
  rows: ParsedRow[];
  issues: RowIssue[];
  decisions: Decision[];
  dataRows: number;
  /** Строки остатков/оборотов/процентов Swedbank — не операции. */
  serviceRows: number;
  blocked: boolean;
}

interface Tmp extends Omit<ParsedRow, 'total' | 'state'> {
  index: number;
  totalCol?: number;
  state: RowState;
}

export function parseStatement(t: RawTable, m: ColumnMapping): ParseOutput {
  const cols = m.columns;
  const issues: RowIssue[] = [...t.structuralErrors.map((e) => ({ line: 0, level: 'WARNING' as const, message: e })), ...t.notes.map((e) => ({ line: 0, level: 'WARNING' as const, message: e }))];
  const decisions: Decision[] = [];
  const cell = (row: Cell[], f: Field): Cell | undefined => {
    const i = cols[f];
    if (i === undefined) return undefined;
    const c = row[i];
    return c && c.kind !== 'empty' && c.text.trim() ? c : undefined;
  };
  const header = m.headerRow >= 0 ? (t.rows[m.headerRow] ?? []).map((c) => c.text.trim().toLowerCase()) : [];
  const data: [number, Cell[]][] = [];
  for (let i = m.headerRow + 1; i < t.rows.length; i++) {
    const r = t.rows[i];
    if (r && r.some((c) => c.kind !== 'empty' && c.text.trim())) data.push([i, r]);
  }

  // Разделитель копеек
  const moneyFields: Field[] = ['AMOUNT', 'PAID_OUT', 'PAID_IN', 'FEE', 'TOTAL_AMOUNT', 'BALANCE'];
  const sepDet = detectDecimalSep(data.flatMap(([, r]) => moneyFields.map((f) => cell(r, f)).filter((c) => c?.kind === 'text').map((c) => c!.text)));
  const sep = m.decimalSep ?? sepDet.sep;
  if (!sepDet.sep) {
    decisions.push({
      type: 'DECIMAL_SEP',
      question: 'Чем отделены копейки в суммах?',
      explanation: sepDet.conflict
        ? `В файле встречаются суммы, записанные по-разному (например, «${sepDet.example}»). Выберите разделитель — строки другого вида будут показаны как ошибки.`
        : `Значение «${sepDet.example}» можно прочитать и как тысячи, и как дробную часть.`,
      options: [['DOT', 'точка — 1234.56'], ['COMMA', 'запятая — 1234,56']],
      selected: m.decimalSep ?? null,
      blocking: !m.decimalSep,
    });
  }
  // Порядок дня и месяца
  const od = detectOrder(data.flatMap(([, r]) => (['STARTED', 'COMPLETED'] as Field[]).map((f) => cell(r, f)).filter((c) => c?.kind === 'text').map((c) => c!.text)));
  const order = m.dateOrder ?? od.order;
  if (!od.order && (od.ambiguous || od.conflict)) {
    decisions.push({
      type: 'DATE_ORDER',
      question: 'Как записаны даты?',
      explanation: od.conflict ? `Даты в файле противоречат друг другу (например, «${od.example}»).` : `Дату «${od.example}» можно прочитать двумя способами.`,
      options: [['DMY', 'день/месяц/год — 31/01/2026'], ['MDY', 'месяц/день/год — 01/31/2026']],
      selected: m.dateOrder ?? null,
      blocking: !m.dateOrder,
    });
  }
  if (decisions.some((d) => d.blocking && !d.selected)) return { rows: [], issues, decisions, dataRows: data.length, serviceRows: 0, blocked: true };

  const tmp: Tmp[] = [];
  let serviceRows = 0;
  for (const [idx, row] of data) {
    const line = idx + 1;
    const raw = row.map((c) => c.text).join(' | ');
    const err = (message: string) => issues.push({ line, level: 'ERROR', message, raw });
    const skip = (message: string) => issues.push({ line, level: 'SKIPPED', message, raw });
    const warn = (message: string) => issues.push({ line, level: 'WARNING', message, raw });

    if (header.length >= 3 && row.length >= 3 && row.map((c) => c.text.trim().toLowerCase()).join('|') === header.slice(0, row.length).join('|')) { skip('Повтор строки с названиями колонок.'); continue; }

    const rowType = cell(row, 'ROW_TYPE')?.text.trim();
    const typeRaw = cell(row, 'TYPE')?.text.trim();
    if (rowType !== undefined && rowType !== '20') { serviceRows++; continue; }
    if (rowType === undefined && m.formatId === 'swedbank_csv' && /^(AS|LS|K2)$/i.test(typeRaw ?? '')) { serviceRows++; continue; }

    const stateText = cell(row, 'STATE')?.text.trim();
    const state: RowState | undefined = stateText === undefined ? 'COMPLETED' : STATE_MAP[stateText.toUpperCase()];
    if (!state) { err(`Неизвестный статус операции «${stateText}». Строка не загружена, чтобы не учесть операцию неправильно.`); continue; }
    if (state === 'DECLINED') { skip(`Операция отклонена банком (статус «${stateText}») — деньги не списывались.`); continue; }

    const currency = (cell(row, 'CURRENCY')?.text.trim().toUpperCase() ?? m.headerCurrency ?? m.fixedCurrency);
    if (!currency) { err('Не указана валюта операции. Укажите колонку валюты или валюту счёта при сопоставлении колонок.'); continue; }
    if (!isCurrencyCode(currency)) { err(`Непонятная валюта «${currency}».`); continue; }

    const startedCell = cell(row, 'STARTED') ?? cell(row, 'COMPLETED');
    if (!startedCell) { err(row.length < header.length ? `Строка обрезана: ${row.length} колонок вместо ${header.length}. Даты нет.` : 'Пустая дата операции.'); continue; }
    let started = parseDateCell(startedCell, order, !!t.date1904);
    if (!started) { err(`Не удалось распознать дату «${startedCell.text}»${needsOrder(startedCell.text) ? ' при выбранном порядке день/месяц' : ''}.`); continue; }
    const timeCell = cell(row, 'TIME');
    if (timeCell) {
      const tm = parseTime(timeCell.text);
      if (!tm) warn(`Не удалось распознать время «${timeCell.text}» — используется только дата.`);
      else if (!started.time) started = { date: started.date, time: tm };
    }
    let completed: ParsedDate | null = null;
    if (cols.STARTED !== undefined) {
      const cc = cell(row, 'COMPLETED');
      if (cc) { completed = parseDateCell(cc, order, !!t.date1904); if (!completed) warn(`Дата завершения «${cc.text}» не распознана — используется дата операции.`); }
    }

    let amount: number;
    if (cols.AMOUNT !== undefined) {
      const c = cell(row, 'AMOUNT');
      if (!c) { err('Пустая сумма операции.'); continue; }
      const p = parseMoney(c, currency, sep);
      if (!p.ok) { err(p.reason === 'tooPrecise' ? `Сумма «${c.text}» содержит больше знаков после запятой, чем допускает ${currency}. Исправлять автоматически не будем.` : `Не удалось распознать сумму «${c.text}».`); continue; }
      amount = p.minor;
      if (cols.DC !== undefined) {
        const dcRaw = cell(row, 'DC')?.text.trim().toUpperCase() ?? '';
        if (DEBIT.has(dcRaw)) amount = -Math.abs(amount);
        else if (CREDIT.has(dcRaw)) amount = Math.abs(amount);
        else { err(dcRaw ? `Непонятный признак списания/зачисления «${dcRaw}» (ожидается D или K).` : 'Не указан признак списания/зачисления (D/K).'); continue; }
      }
    } else {
      const o = cell(row, 'PAID_OUT');
      const n = cell(row, 'PAID_IN');
      if (!o && !n) { err('Не заполнены ни «Списано», ни «Зачислено».'); continue; }
      const po = o ? parseMoney(o, currency, sep) : ({ ok: true, minor: 0 } as MinorResult);
      const pi = n ? parseMoney(n, currency, sep) : ({ ok: true, minor: 0 } as MinorResult);
      if (!po.ok || !pi.ok) { err(`Не удалось распознать сумму «${!po.ok ? o!.text : n!.text}».`); continue; }
      if (po.minor !== 0 && pi.minor !== 0) { err('Заполнены одновременно «Списано» и «Зачислено» — непонятно, какая сумма верна.'); continue; }
      amount = Math.abs(pi.minor) - Math.abs(po.minor);
    }

    let fee = 0;
    const feeCell = cell(row, 'FEE');
    if (feeCell) { const p = parseMoney(feeCell, currency, sep); if (!p.ok) { err(`Не удалось распознать комиссию «${feeCell.text}».`); continue; } fee = Math.abs(p.minor); }
    let totalCol: number | undefined;
    const totalCell = cell(row, 'TOTAL_AMOUNT');
    if (totalCell) { const p = parseMoney(totalCell, currency, sep); if (p.ok) totalCol = p.minor; else warn(`Не удалось распознать итоговую сумму «${totalCell.text}».`); }
    let balanceAfter: number | undefined;
    const balCell = cell(row, 'BALANCE');
    if (balCell) { const p = parseMoney(balCell, currency, sep); if (p.ok) balanceAfter = p.minor; else warn(`Не удалось распознать остаток «${balCell.text}».`); }

    if (amount === 0 && fee === 0 && (totalCol ?? 0) === 0) { skip('Нулевая сумма — операция не влияет на остаток.'); continue; }

    const type = canonicalType(m.formatId === 'swedbank_csv' ? undefined : typeRaw);
    const counterparty = cell(row, 'COUNTERPARTY')?.text.trim().replace(/\s+/g, ' ') || undefined;
    let description = (cell(row, 'DESCRIPTION') ?? cell(row, 'REFERENCE'))?.text.trim().replace(/\s+/g, ' ') || '';
    if (!description) description = counterparty ?? bankTypeTitle(type);
    const product = cell(row, 'PRODUCT')?.text.trim();
    const account = cell(row, 'ACCOUNT')?.text.trim();
    const groupPart = product ?? account ?? '';
    tmp.push({
      index: idx, line,
      groupKey: `${m.institution.toLowerCase()}|${groupPart}|${currency}`,
      groupLabel: [m.institution, groupPart, currency].filter(Boolean).join(' · '),
      institution: m.institution,
      savingsAccount: !!product && SAVINGS_PRODUCTS.some((w) => product.toLowerCase().includes(w)),
      externalId: cell(row, 'ID')?.text.trim() || undefined,
      bankType: type,
      started: `${started.date}T${started.time ?? '00:00:00'}`,
      completed: completed ? `${completed.date}T${completed.time ?? '00:00:00'}` : undefined,
      hasTime: !!started.time,
      description, counterparty, amount, fee, totalCol, currency, state, balanceAfter, raw,
    });
  }

  // Комиссия отдельно или уже в сумме — определяем по колонке остатка
  let feeMode: FeeMode | null = null;
  if (tmp.some((x) => x.fee !== 0 && x.totalCol === undefined)) {
    let explanation: string;
    if (m.feeMode !== 'AUTO') { feeMode = m.feeMode; explanation = 'Выбрано вручную.'; }
    else {
      const inf = inferFeeMode(tmp);
      if (inf.mode) { feeMode = inf.mode; explanation = `Определено по колонке остатка: проверено ${inf.votes} строк с комиссией.`; }
      else if (m.known) { feeMode = m.feeDefault; explanation = 'Проверить по колонке остатка не удалось, принято правило формата. Если суммы не сойдутся с банком — выберите другой вариант.'; }
      else explanation = 'В файле есть комиссии, но непонятно, включены ли они в сумму. От этого зависит, не будет ли комиссия учтена дважды.';
    }
    decisions.push({
      type: 'FEE_MODE', question: 'Как учитывать комиссии?', explanation,
      options: [['SEPARATE', 'Комиссия списывается дополнительно к сумме'], ['INCLUDED', 'Комиссия уже включена в сумму']],
      selected: feeMode, blocking: !feeMode,
    });
    if (!feeMode) return { rows: [], issues, decisions, dataRows: data.length, serviceRows, blocked: true };
  }

  const rows: ParsedRow[] = tmp.map(({ index: _i, totalCol, ...x }) => ({
    ...x,
    total: totalCol ?? (x.fee === 0 || feeMode === 'INCLUDED' ? x.amount : x.amount - x.fee),
  }));
  return { rows, issues, decisions, dataRows: data.length, serviceRows, blocked: false };
}

function inferFeeMode(rows: Tmp[]): { mode: FeeMode | null; votes: number } {
  let sep = 0;
  let inc = 0;
  const groups = new Map<string, Tmp[]>();
  rows.forEach((r) => { if (r.balanceAfter !== undefined && r.state === 'COMPLETED') groups.set(r.groupKey, [...(groups.get(r.groupKey) ?? []), r]); });
  groups.forEach((g) => {
    if (g.length < 2) return;
    const key = (r: Tmp) => r.completed ?? r.started;
    const asc = [...g].sort((a, b) => key(a).localeCompare(key(b)) || a.index - b.index);
    const desc = [...g].sort((a, b) => key(a).localeCompare(key(b)) || b.index - a.index);
    const score = (l: Tmp[]) => {
      const r = [0, 0, 0];
      for (let k = 1; k < l.length; k++) {
        const p = l[k - 1].balanceAfter!;
        const c = l[k];
        if (c.fee === 0) { if (p + c.amount === c.balanceAfter) r[2]++; }
        else { if (p + c.amount - c.fee === c.balanceAfter) r[0]++; if (p + c.amount === c.balanceAfter) r[1]++; }
      }
      return r;
    };
    const a = score(asc);
    const d = score(desc);
    const pick = a[0] + a[1] + a[2] >= d[0] + d[1] + d[2] ? a : d;
    sep += pick[0];
    inc += pick[1];
  });
  if (sep > inc) return { mode: 'SEPARATE', votes: sep };
  if (inc > sep) return { mode: 'INCLUDED', votes: inc };
  return { mode: null, votes: 0 };
}
