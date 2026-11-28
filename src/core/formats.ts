import { isBlank, type RawTable } from './table';

export type Field =
  | 'STARTED' | 'COMPLETED' | 'TIME' | 'DESCRIPTION' | 'COUNTERPARTY' | 'AMOUNT' | 'PAID_OUT' | 'PAID_IN' | 'DC'
  | 'FEE' | 'TOTAL_AMOUNT' | 'CURRENCY' | 'TYPE' | 'ROW_TYPE' | 'STATE' | 'BALANCE' | 'ID' | 'PRODUCT' | 'ACCOUNT' | 'REFERENCE';

export const FIELD_TITLES: Record<Field, string> = {
  STARTED: 'Дата операции',
  COMPLETED: 'Дата завершения',
  TIME: 'Время',
  DESCRIPTION: 'Описание / назначение',
  COUNTERPARTY: 'Получатель / плательщик',
  AMOUNT: 'Сумма',
  PAID_OUT: 'Списано',
  PAID_IN: 'Зачислено',
  DC: 'Признак списания/зачисления (D/K)',
  FEE: 'Комиссия',
  TOTAL_AMOUNT: 'Сумма с комиссией',
  CURRENCY: 'Валюта',
  TYPE: 'Тип операции',
  ROW_TYPE: 'Тип строки (Swedbank)',
  STATE: 'Статус',
  BALANCE: 'Остаток после операции',
  ID: 'ID операции',
  PRODUCT: 'Продукт',
  ACCOUNT: 'Номер счёта',
  REFERENCE: 'Код платежа',
};

/** Поля, которые показываются на экране ручного сопоставления. */
export const MAPPABLE: Field[] = ['STARTED', 'AMOUNT', 'DC', 'PAID_OUT', 'PAID_IN', 'DESCRIPTION', 'COUNTERPARTY', 'CURRENCY', 'ID', 'ACCOUNT', 'STATE'];

export type FeeMode = 'AUTO' | 'SEPARATE' | 'INCLUDED';
export type DecimalSep = 'DOT' | 'COMMA';

export interface ColumnMapping {
  formatId: string;
  formatTitle: string;
  /** -1 — в файле нет строки заголовков. */
  headerRow: number;
  columns: Partial<Record<Field, number>>;
  fixedCurrency?: string;
  dateOrder?: 'DMY' | 'MDY';
  decimalSep?: DecimalSep;
  feeMode: FeeMode;
  feeDefault: FeeMode;
  institution: string;
  known: boolean;
  headerCurrency?: string;
}

interface KnownFormat {
  id: string;
  title: string;
  institution: string;
  requiredAll: Field[];
  requiredAny: Field[][];
  feeDefault: FeeMode;
}

const REVOLUT_BUSINESS: KnownFormat = {
  id: 'revolut_business', title: 'Revolut Business', institution: 'Revolut',
  requiredAll: ['ID', 'TYPE', 'STATE', 'DESCRIPTION', 'AMOUNT', 'CURRENCY'], requiredAny: [['STARTED', 'COMPLETED']], feeDefault: 'SEPARATE',
};
const REVOLUT_PERSONAL: KnownFormat = {
  id: 'revolut_personal', title: 'Revolut — выписка по счёту', institution: 'Revolut',
  requiredAll: ['TYPE', 'DESCRIPTION', 'AMOUNT', 'CURRENCY', 'STATE'], requiredAny: [['STARTED', 'COMPLETED']], feeDefault: 'SEPARATE',
};
const REVOLUT_LEGACY: KnownFormat = {
  id: 'revolut_legacy', title: 'Revolut — старый формат', institution: 'Revolut',
  requiredAll: ['DESCRIPTION', 'PAID_OUT', 'PAID_IN'], requiredAny: [['STARTED', 'COMPLETED']], feeDefault: 'INCLUDED',
};
export const SWEDBANK: KnownFormat = {
  id: 'swedbank_csv', title: 'Swedbank — выписка CSV', institution: 'Swedbank',
  requiredAll: ['ROW_TYPE', 'DC', 'AMOUNT', 'STARTED'], requiredAny: [['DESCRIPTION', 'COUNTERPARTY']], feeDefault: 'INCLUDED',
};
// Порядок важен: более специфичные форматы раньше.
const FORMATS = [SWEDBANK, REVOLUT_BUSINESS, REVOLUT_PERSONAL, REVOLUT_LEGACY];

const SYN: Record<Field, string[]> = {
  ROW_TYPE: ['row type', 'record type', 'eilutės tipas', 'eilutes tipas', 'įrašo tipas', 'reatüüp', 'ieraksta tips', 'rindas tips', 'тип строки', 'тип записи'],
  ACCOUNT: ['account', 'client account', 'account name', 'kliento sąskaita', 'sąskaita', 'sąskaitos nr.', 'sąskaitos nr', 'sąskaitos numeris', 'kliendi konto', 'klienta konts', 'счёт', 'счет', 'счёт клиента', 'счет клиента', 'iban'],
  DC: ['debit/credit', 'd/k', 'd/c', 'dc', 'debetas/kreditas', 'debetas / kreditas', 'deebet/kreedit', 'debets/kredīts', 'дебет/кредит', 'cdtdbtind'],
  COUNTERPARTY: ['beneficiary/payer', 'payer/beneficiary', 'gavėjas/mokėtojas', 'mokėtojas/gavėjas', 'gavėjas / mokėtojas', 'saaja/maksja', 'saņēmējs/maksātājs', 'получатель/плательщик', 'плательщик/получатель', 'counterparty', 'контрагент', 'gavėjas', 'payee'],
  ID: ['transfer reference', 'transaction reference', 'archive id', 'įrašo id', 'įrašo nr.', 'operacijos nuoroda', 'sandorio nuoroda', 'arhiveerimistunnus', 'arhīva kods', 'id', 'transaction id', 'operation id', 'идентификатор', 'id операции', 'operacijos id', 'архивный код'],
  TYPE: ['type', 'transaction type', 'тип', 'тип операции', 'tipas', 'operacijos tipas', 'operacijos kodas', 'kodas', 'tehingu tüüp', 'maksājuma veids'],
  PRODUCT: ['product', 'продукт', 'produktas'],
  STARTED: ['started date', 'date started', 'date started (utc)', 'start date', 'дата начала', 'pradžios data', 'date', 'дата', 'data', 'transaction date', 'дата операции', 'operacijos data', 'booking date', 'kuupäev', 'datums'],
  COMPLETED: ['completed date', 'date completed', 'date completed (utc)', 'completion date', 'дата завершения', 'užbaigimo data', 'дата исполнения'],
  TIME: ['time', 'время', 'laikas'],
  DESCRIPTION: ['description', 'details', 'описание', 'детали', 'назначение', 'назначение платежа', 'aprašymas', 'paaiškinimai', 'paaiškinimas', 'paskirtis', 'mokėjimo paskirtis', 'selgitus', 'informācija saņēmējam', 'merchant', 'продавец'],
  AMOUNT: ['amount', 'сумма', 'suma', 'summa', 'value', 'сумма операции'],
  FEE: ['fee', 'fees', 'комиссия', 'mokestis', 'commission'],
  TOTAL_AMOUNT: ['total amount', 'итоговая сумма', 'общая сумма', 'bendra suma'],
  CURRENCY: ['currency', 'валюта', 'valiuta', 'valuuta', 'valūta', 'payment currency'],
  STATE: ['state', 'status', 'состояние', 'статус', 'būsena', 'busena'],
  BALANCE: ['balance', 'баланс', 'остаток', 'likutis'],
  REFERENCE: ['reference', 'reference number', 'įmokos kodas', 'viitenumber', 'references numurs', 'notes'],
  PAID_OUT: ['paid out', 'списано', 'debit', 'расход'],
  PAID_IN: ['paid in', 'зачислено', 'credit', 'приход'],
};

const withCurrency = /^(.+?)\s*\(([a-z]{3})\)$/;

export const normHeader = (h: string) => h.replace(/﻿/g, '').trim().replace(/:$/, '').toLowerCase().replace(/\s+/g, ' ');

export function fieldOf(header: string): [Field, string | null] | null {
  const n = normHeader(header);
  if (!n) return null;
  for (const [f, list] of Object.entries(SYN) as [Field, string[]][]) if (list.includes(n)) return [f, null];
  const m = withCurrency.exec(n);
  if (!m || m[1].trim() === 'date started' || m[1].trim() === 'date completed') return null;
  for (const [f, list] of Object.entries(SYN) as [Field, string[]][]) if (list.includes(m[1].trim())) return [f, m[2].toUpperCase()];
  return null;
}

export const headerSignature = (headers: string[]) => headers.map(normHeader).join('|').replace(/\|+$/, '');

interface HeaderMatch {
  rowIndex: number;
  columns: Partial<Record<Field, number>>;
  headerCurrency?: string;
  headers: string[];
}

export function detectHeader(t: RawTable): HeaderMatch | null {
  let best: HeaderMatch | null = null;
  let bestScore = 0;
  t.rows.slice(0, 40).forEach((row, idx) => {
    const cols: Partial<Record<Field, number>> = {};
    let cur: string | undefined;
    row.forEach((cell, ci) => {
      if (cell.kind !== 'text') return;
      const r = fieldOf(cell.text);
      if (!r) return;
      const [f, c] = r;
      if (cols[f] === undefined) {
        cols[f] = ci;
        if (c && ['PAID_OUT', 'PAID_IN', 'AMOUNT', 'BALANCE'].includes(f)) cur ??= c;
      }
    });
    if (cols.DESCRIPTION === undefined && cols.REFERENCE !== undefined) { cols.DESCRIPTION = cols.REFERENCE; delete cols.REFERENCE; }
    const score = Object.keys(cols).length;
    if (score > bestScore) { bestScore = score; best = { rowIndex: idx, columns: cols, headerCurrency: cur, headers: row.map((c) => c.text) }; }
  });
  return bestScore >= 2 ? best : null;
}

/**
 * Swedbank (Baltic) без опоры на язык заголовков: фиксированный порядок колонок,
 * коды строк 10/20/82/86/900 во 2-й колонке и признак D/K в 8-й.
 */
export function detectSwedbankByContent(t: RawTable): ColumnMapping | null {
  let txRows = 0;
  let okRows = 0;
  let firstData = -1;
  for (let i = 0; i < Math.min(t.rows.length, 400); i++) {
    const r = t.rows[i];
    if (r.length < 9 || r.every((c) => isBlank(c))) continue;
    const rowType = r[1]?.text.trim();
    if (!/^(10|20|82|86|900)$/.test(rowType ?? '')) continue;
    if (firstData < 0) firstData = i;
    okRows++;
    if (rowType === '20') {
      txRows++;
      if (!/^(D|K|C)$/i.test(r[7]?.text.trim() ?? '')) return null;
    }
  }
  if (txRows === 0 || okRows < 2) return null;
  return {
    formatId: SWEDBANK.id,
    formatTitle: SWEDBANK.title,
    headerRow: firstData - 1,
    columns: { ACCOUNT: 0, ROW_TYPE: 1, STARTED: 2, COUNTERPARTY: 3, DESCRIPTION: 4, AMOUNT: 5, CURRENCY: 6, DC: 7, ID: 8, TYPE: 9 },
    feeMode: 'AUTO',
    feeDefault: 'INCLUDED',
    institution: 'Swedbank',
    known: true,
  };
}

export interface FormatDetection {
  mapping: ColumnMapping | null;
  note: string;
  needsMapping: boolean;
  headers: string[];
}

export function detectFormat(t: RawTable, saved: Map<string, ColumnMapping>): FormatDetection {
  const header = detectHeader(t);
  if (header) {
    const s = saved.get(headerSignature(header.headers));
    if (s && s.headerRow === header.rowIndex) return { mapping: s, note: `Формат распознан по сохранённому сопоставлению колонок.`, needsMapping: false, headers: header.headers };
  }
  if (header) {
    const fields = Object.keys(header.columns) as Field[];
    const fmt = FORMATS.find((f) => f.requiredAll.every((x) => fields.includes(x)) && f.requiredAny.every((any) => any.some((x) => fields.includes(x))));
    if (fmt) {
      return {
        mapping: {
          formatId: fmt.id, formatTitle: fmt.title, headerRow: header.rowIndex, columns: header.columns, feeMode: 'AUTO',
          feeDefault: fmt.feeDefault, institution: fmt.institution, known: true, headerCurrency: header.headerCurrency,
        },
        note: `Формат определён по названиям колонок: ${fmt.title}.`,
        needsMapping: false,
        headers: header.headers,
      };
    }
  }
  const swed = detectSwedbankByContent(t);
  if (swed) {
    return {
      mapping: swed,
      note: 'Формат определён по содержимому: выписка Swedbank (коды строк и признак D/K). Названия колонок не использовались — проверьте результат.',
      needsMapping: false,
      headers: swed.headerRow >= 0 ? t.rows[swed.headerRow].map((c) => c.text) : [],
    };
  }
  if (!header) return { mapping: null, note: 'Не удалось найти строку с названиями колонок. Укажите колонки вручную.', needsMapping: true, headers: [] };
  return {
    mapping: {
      formatId: 'custom', formatTitle: 'Пользовательский формат', headerRow: header.rowIndex, columns: header.columns,
      feeMode: 'AUTO', feeDefault: 'INCLUDED', institution: '', known: false, headerCurrency: header.headerCurrency,
    },
    note: 'Формат файла не распознан. Проверьте сопоставление колонок — часть из них предложена автоматически.',
    needsMapping: true,
    headers: header.headers,
  };
}

export function canonicalType(raw?: string): string | undefined {
  if (!raw?.trim()) return undefined;
  const n = raw.trim().toUpperCase().replace(/[\s-]+/g, '_');
  const map: Record<string, string> = {
    'ОПЛАТА_КАРТОЙ': 'CARD_PAYMENT', 'MOKĖJIMAS_KORTELE': 'CARD_PAYMENT', 'ПОПОЛНЕНИЕ': 'TOPUP', 'PAPILDYMAS': 'TOPUP',
    'ПЕРЕВОД': 'TRANSFER', 'PERVEDIMAS': 'TRANSFER', 'ОБМЕН': 'EXCHANGE', 'KEITIMAS': 'EXCHANGE', 'ВОЗВРАТ': 'REFUND', 'GRĄŽINIMAS': 'REFUND',
    'КОМИССИЯ': 'FEE', 'MOKESTIS': 'FEE', 'БАНКОМАТ': 'ATM', 'СНЯТИЕ_НАЛИЧНЫХ': 'ATM', 'BANKOMATAS': 'ATM', 'КЭШБЭК': 'CASHBACK',
    'ПРОЦЕНТЫ': 'INTEREST', 'PALŪKANOS': 'INTEREST',
  };
  return map[n] ?? n;
}

export function bankTypeTitle(t?: string): string {
  switch (t) {
    case 'CARD_PAYMENT': return 'Оплата картой';
    case 'CARD_REFUND': case 'REFUND': return 'Возврат';
    case 'TOPUP': return 'Пополнение';
    case 'TRANSFER': return 'Перевод';
    case 'EXCHANGE': return 'Обмен валют';
    case 'ATM': return 'Снятие наличных';
    case 'FEE': case 'CHARGE': return 'Комиссия банка';
    case 'INTEREST': return 'Проценты';
    case 'CASHBACK': return 'Кэшбэк';
    default: return 'Операция';
  }
}
