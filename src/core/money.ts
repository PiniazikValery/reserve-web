/** Деньги хранятся в целых минимальных единицах (центах). Никаких float-вычислений с суммами. */
export const BASE = 'EUR';

const ZERO_DECIMALS = new Set(['JPY', 'KRW', 'ISK', 'CLP', 'VND']);
const THREE_DECIMALS = new Set(['BHD', 'KWD', 'OMR', 'JOD', 'TND', 'LYD', 'IQD']);

export function fractionDigits(currency: string): number {
  const c = currency.toUpperCase();
  if (ZERO_DECIMALS.has(c)) return 0;
  if (THREE_DECIMALS.has(c)) return 3;
  return 2;
}

export function isCurrencyCode(code: string): boolean {
  return /^[A-Z]{3}$/.test(code);
}

export type MinorResult = { ok: true; minor: number } | { ok: false; reason: 'invalid' | 'tooPrecise' };

/** Точный перевод строки вида "-1234.56" (точка — десятичный разделитель) в минимальные единицы. */
export function decimalToMinor(s: string, currency: string): MinorResult {
  const m = /^(-?)(\d*)(?:\.(\d+))?$/.exec(s);
  if (!m || (m[2] === '' && m[3] === undefined)) return { ok: false, reason: 'invalid' };
  const digits = fractionDigits(currency);
  let frac = m[3] ?? '';
  if (frac.length > digits) {
    if (/[^0]/.test(frac.slice(digits))) return { ok: false, reason: 'tooPrecise' };
    frac = frac.slice(0, digits);
  }
  frac = frac.padEnd(digits, '0');
  const whole = m[2] === '' ? '0' : m[2];
  const value = Number(whole) * 10 ** digits + (digits > 0 ? Number(frac) : 0);
  if (!Number.isSafeInteger(value)) return { ok: false, reason: 'invalid' };
  return { ok: true, minor: m[1] === '-' && value !== 0 ? -value : value };
}

/**
 * Число из XLSX хранится как double-строка ("12.339999999999998").
 * Округляем до копеек, только если отклонение — шум представления (< 1e-6), иначе ошибка.
 */
export function floatStringToMinor(s: string, currency: string): MinorResult {
  const n = Number(s);
  if (!Number.isFinite(n)) return { ok: false, reason: 'invalid' };
  const digits = fractionDigits(currency);
  const scaled = n * 10 ** digits;
  const rounded = Math.round(scaled);
  if (Math.abs(scaled - rounded) > 1e-6 * 10 ** digits) return { ok: false, reason: 'tooPrecise' };
  return { ok: true, minor: rounded === 0 ? 0 : rounded };
}

function symbol(currency: string): string {
  switch (currency.toUpperCase()) {
    case 'EUR': return '€';
    case 'USD': return '$';
    case 'GBP': return '£';
    default: return currency.toUpperCase() + ' ';
  }
}

function group(n: number): string {
  const s = String(n);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ' ';
    out += s[i];
  }
  return out;
}

/** «€3 500», «−€12,40», «+$1 821,05». */
export function formatMoney(minor: number, currency = BASE, opts: { cents?: boolean; plus?: boolean } = {}): string {
  const digits = fractionDigits(currency);
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const factor = 10 ** digits;
  const whole = Math.floor(abs / factor);
  const frac = abs % factor;
  const showFrac = digits > 0 && (opts.cents || frac !== 0);
  const body = group(whole) + (showFrac ? ',' + String(frac).padStart(digits, '0') : '');
  const sign = neg ? '−' : opts.plus && minor > 0 ? '+' : '';
  return sign + symbol(currency) + body;
}

export function toInput(minor: number, currency = BASE): string {
  const digits = fractionDigits(currency);
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 10 ** digits);
  const frac = abs % 10 ** digits;
  return (neg ? '-' : '') + whole + (frac ? ',' + String(frac).padStart(digits, '0').replace(/0+$/, '') : '');
}

/** Разбор суммы, введённой человеком: «12,34», «1 234.5», «-5». null — некорректно. */
export function parseUserAmount(text: string, currency = BASE): number | null {
  let s = text.trim().replace(/[\s  ]/g, '').replace('−', '-');
  if (!s) return null;
  const lc = s.lastIndexOf(',');
  const ld = s.lastIndexOf('.');
  if (lc >= 0 && ld >= 0) s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (lc >= 0) s = s.replace(',', '.');
  const r = decimalToMinor(s, currency);
  return r.ok ? r.minor : null;
}
