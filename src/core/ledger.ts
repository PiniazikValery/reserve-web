import { BASE } from './money';
import { addMonths, dayNumber, daysInMonth, fromDayNumber, ymOf, type YM } from './dates';
import { BEGINNING, type State, type Tx } from './model';

export const counted = (t: Tx) => t.status === 'COMPLETED' && t.supersededBy === undefined && !t.excluded;
export const isPending = (t: Tx) => t.status === 'PENDING' && t.supersededBy === undefined && !t.excluded;

/** Влияние операции на «потрачено» (в центах). Комиссии переводов и обмена — тоже траты. */
export function spendingOf(t: Tx): number {
  switch (t.kind) {
    case 'EXPENSE':
    case 'REFUND': return -t.amount;
    default: return t.fee;
  }
}

export const incomeOf = (t: Tx) => (t.kind === 'INCOME' ? t.amount + t.fee : 0);

export function savingsGoalFor(state: State, month: YM): number {
  const g = state.settings.savingsGoals.filter((x) => x.from <= month).sort((a, b) => a.from.localeCompare(b.from)).pop();
  return g?.amount ?? 0;
}

interface MonthAgg { spent: number; pending: number; income: number; saved: number; unconverted: number; count: number }

export function monthAgg(state: State, month: YM): MonthAgg {
  const acc = new Map(state.accounts.map((a) => [a.id, a]));
  const agg: MonthAgg = { spent: 0, pending: 0, income: 0, saved: 0, unconverted: 0, count: 0 };
  for (const t of state.txs) {
    if (ymOf(t.date) !== month || t.supersededBy !== undefined) continue;
    if (t.status !== 'REVERTED') agg.count++;
    const c = counted(t);
    const p = isPending(t);
    if (!c && !p) continue;
    if (t.currency !== BASE) {
      // Валютная операция без курса не попадает в расчёт; предупреждаем, только если она влияет на траты или доход.
      if (t.kind === 'EXPENSE' || t.kind === 'REFUND' || t.kind === 'INCOME' || t.fee > 0) agg.unconverted++;
      continue;
    }
    if (c) {
      agg.spent += spendingOf(t);
      agg.income += incomeOf(t);
      if (t.kind === 'SAVINGS') {
        // Перевод в накопления считается один раз: по части на обычном счёте или по непарной части на накопительном.
        const onSavings = acc.get(t.accountId)?.savings ?? false;
        if (!onSavings) agg.saved += -(t.amount + t.fee);
        else if (t.linkedId === undefined) agg.saved += t.amount + t.fee;
      }
    } else {
      agg.pending += spendingOf(t);
    }
  }
  return agg;
}

export interface Allowance {
  month: YM;
  period: 'PAST' | 'CURRENT' | 'FUTURE';
  incomeActual: number;
  income: number;
  /** Месяц, по которому взят ожидаемый доход; undefined — фактический. */
  incomeEstimatedFrom?: YM;
  savingsGoal: number;
  spent: number;
  pending: number;
  savedActual: number;
  daysLeft?: number;
  daysInMonth: number;
  hasData: boolean;
  dataThrough?: string;
  stale: boolean;
  unconverted: number;
  canSpend: number;
  spentTotal: number;
  remaining: number;
  perDay?: number;
}

export function lastImport(state: State) {
  return state.imports.filter((b) => b.status === 'ACTIVE').sort((a, b) => b.importedAt - a.importedAt)[0];
}

export function dataThrough(state: State): string | undefined {
  const ends = state.imports.filter((b) => b.status === 'ACTIVE' && b.periodTo).map((b) => b.periodTo!);
  state.txs.forEach((t) => { if (t.importId !== null) ends.push(t.date); });
  return ends.sort().pop();
}

const LOOKBACK = 3;

/**
 * Осталось потратить = доход по выписке − откладываю − потрачено; в день = остаток / дни до конца месяца (включая сегодня).
 * Пока в текущем месяце пришло меньше половины дохода прошлого месяца — используется доход прошлого месяца («ожидается»).
 */
export function allowance(state: State, month: YM, today: string, staleDays = 3): Allowance {
  const current = ymOf(today);
  const period = month < current ? 'PAST' : month > current ? 'FUTURE' : 'CURRENT';
  const agg = monthAgg(state, month);
  let income = agg.income;
  let est: YM | undefined;
  if (period === 'CURRENT') {
    for (let i = 1; i <= LOOKBACK; i++) {
      const ref = addMonths(month, -i);
      const ri = monthAgg(state, ref).income;
      if (ri > 0) { if (agg.income * 2 < ri) { income = ri; est = ref; } break; }
    }
  } else if (period === 'FUTURE') {
    const cur = allowance(state, current, today, staleDays);
    income = cur.income;
    est = cur.incomeEstimatedFrom ?? (cur.income > 0 ? current : undefined);
  }
  const through = dataThrough(state);
  const importsCover = state.imports.some((b) => b.status === 'ACTIVE' && b.periodFrom && b.periodTo && ymOf(b.periodFrom) <= month && ymOf(b.periodTo) >= month);
  const savingsGoal = savingsGoalFor(state, month);
  const canSpend = income - savingsGoal;
  const spentTotal = agg.spent + agg.pending;
  const remaining = canSpend - spentTotal;
  const dim = daysInMonth(month);
  const daysLeft = period === 'CURRENT' ? dim - Number(today.slice(8, 10)) + 1 : undefined;
  const perDay = period === 'CURRENT'
    ? remaining > 0 && daysLeft ? Math.floor(remaining / daysLeft) : undefined
    : period === 'FUTURE' && canSpend > 0 ? Math.floor(canSpend / dim) : undefined;
  return {
    month, period, incomeActual: agg.income, income, incomeEstimatedFrom: est, savingsGoal, spent: agg.spent, pending: agg.pending,
    savedActual: agg.saved, daysLeft, daysInMonth: dim, hasData: agg.count > 0 || importsCover, dataThrough: through,
    stale: period === 'CURRENT' && (!through || dayNumber(through) < dayNumber(today) - staleDays),
    unconverted: agg.unconverted, canSpend, spentTotal, remaining, perDay,
  };
}

export const firstMonthDay = (ym: YM) => `${ym}-01`;
export const lastMonthDay = (ym: YM) => fromDayNumber(dayNumber(`${addMonths(ym, 1)}-01`) - 1);
export { BEGINNING };
