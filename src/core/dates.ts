/** Даты хранятся строками ISO без часового пояса: «2026-10-03» и «2026-10-03T18:30:00». */

export type DateOrder = 'DMY' | 'MDY';

export interface ParsedDate {
  date: string;
  time: string | null;
}

const ymd = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?)?\s*(?:Z|UTC|[+-]\d{2}:?\d{2})?$/i;
const xy = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$/;
const dMonY = /^(\d{1,2})[ -]([A-Za-z]{3,9})\.?,?[ -](\d{4})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$/;
const monDY = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const pad = (n: number) => String(n).padStart(2, '0');

function valid(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function ampm(h: number, marker: string | undefined): number {
  const mk = (marker ?? '').toLowerCase();
  if (mk === 'am') return h === 12 ? 0 : h;
  if (mk === 'pm') return h < 12 ? h + 12 : h;
  return h;
}

function build(y: number, mo: number, d: number, hh?: string, mm?: string, ss?: string, marker?: string): ParsedDate | null {
  if (!valid(y, mo, d)) return null;
  const date = `${y}-${pad(mo)}-${pad(d)}`;
  if (!hh) return { date, time: null };
  const h = ampm(Number(hh), marker);
  const mi = Number(mm);
  const se = Number(ss ?? '0');
  if (h > 23 || mi > 59 || se > 59) return null;
  return { date, time: `${pad(h)}:${pad(mi)}:${pad(se)}` };
}

export function needsOrder(raw: string): boolean {
  const m = xy.exec(raw.trim());
  return !!m && m[2] !== '.';
}

export interface OrderDetection {
  order: DateOrder | null;
  ambiguous: boolean;
  conflict: boolean;
  example: string | null;
}

/** Для дат вида 01/02/2026 определяет, где день, а где месяц. С точкой (01.02.2026) — всегда день.месяц. */
export function detectOrder(samples: string[]): OrderDetection {
  let dmy = false;
  let mdy = false;
  let any = false;
  let example: string | null = null;
  for (const raw of samples) {
    const s = raw.trim();
    const m = xy.exec(s);
    if (!m) continue;
    any = true;
    const a = Number(m[1]);
    const b = Number(m[3]);
    if (m[2] === '.') { dmy = true; continue; }
    if (a > 12 && b <= 12) dmy = true;
    if (b > 12 && a <= 12) mdy = true;
    example ??= s;
  }
  if (!any) return { order: null, ambiguous: false, conflict: false, example: null };
  if (dmy && mdy) return { order: null, ambiguous: false, conflict: true, example };
  if (dmy) return { order: 'DMY', ambiguous: false, conflict: false, example: null };
  if (mdy) return { order: 'MDY', ambiguous: false, conflict: false, example: null };
  return { order: null, ambiguous: true, conflict: false, example };
}

export function parseDate(raw: string, order: DateOrder | null): ParsedDate | null {
  const s = raw.trim();
  if (!s) return null;
  let m = ymd.exec(s);
  if (m) return build(+m[1], +m[2], +m[3], m[4], m[5], m[6]);
  m = xy.exec(s);
  if (m) {
    const a = +m[1];
    const b = +m[3];
    const year = m[4].length === 2 ? 2000 + +m[4] : +m[4];
    const eff: DateOrder | null = m[2] === '.' ? 'DMY' : order;
    if (!eff) return null;
    return eff === 'DMY' ? build(year, b, a, m[5], m[6], m[7], m[8]) : build(year, a, b, m[5], m[6], m[7], m[8]);
  }
  m = dMonY.exec(s);
  if (m) {
    const mi = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    return mi < 0 ? null : build(+m[3], mi + 1, +m[1], m[4], m[5], m[6], m[7]);
  }
  m = monDY.exec(s);
  if (m) {
    const mi = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    return mi < 0 ? null : build(+m[3], mi + 1, +m[2], m[4], m[5], m[6], m[7]);
  }
  return null;
}

export function parseTime(raw: string): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/.exec(raw.trim());
  if (!m) return null;
  const h = ampm(+m[1], m[4]);
  if (h > 23 || +m[2] > 59 || +(m[3] ?? 0) > 59) return null;
  return `${pad(h)}:${m[2]}:${pad(+(m[3] ?? 0))}`;
}

/** Excel serial → дата/время (система 1900 или 1904). */
export function serialToDate(serial: number, date1904: boolean): ParsedDate {
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const days = Math.floor(serial);
  const secs = Math.round((serial - days) * 86400);
  const d = new Date(base + days * 86400000 + secs * 1000);
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return { date, time: secs ? `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` : null };
}

// ---------- календарная арифметика ----------

export function dayNumber(isoDate: string): number {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

export function fromDayNumber(n: number): string {
  const d = new Date(n * 86400000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function todayIso(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Месяц «2026-11». */
export type YM = string;

export const ymOf = (isoDate: string): YM => isoDate.slice(0, 7);

export function addMonths(ym: YM, n: number): YM {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
}

export function daysInMonth(ym: YM): number {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// ---------- русские названия ----------

const MONTH_NAMES = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const MONTH_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTH_IN = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];

export const monthTitle = (ym: YM) => `${MONTH_NAMES[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
export const inMonth = (ym: YM) => `в ${MONTH_IN[+ym.slice(5, 7) - 1]}`;
export const dayMonth = (iso: string) => `${+iso.slice(8, 10)} ${MONTH_GEN[+iso.slice(5, 7) - 1]}`;
export const ruDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

export function ruDateTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function plural(n: number, one: string, few: string, many: string): string {
  const n10 = n % 10;
  const n100 = n % 100;
  const w = n10 === 1 && n100 !== 11 ? one : n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14) ? few : many;
  return `${n} ${w}`;
}

export const ops = (n: number) => plural(n, 'операция', 'операции', 'операций');
export const days = (n: number) => plural(n, 'день', 'дня', 'дней');
