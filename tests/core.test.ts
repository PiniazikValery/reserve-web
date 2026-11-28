import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyze, buildPreview, commit, undoImport, addManualExpense, updateTx, setSavingsGoal, type ImportOptions, type Preview } from '../src/core/importer';
import { allowance } from '../src/core/ledger';
import { emptyState, type State } from '../src/core/model';
import { parseCsv } from '../src/core/table';
import { decimalToMinor, floatStringToMinor, formatMoney, parseUserAmount } from '../src/core/money';
import { parseCamt } from '../src/core/camt';
import { fromBackup, toBackup } from '../src/core/store';

/** Все файлы — синтетические примеры из web/samples, а не реальные выписки банков. */
const sample = (name: string) => new Uint8Array(readFileSync(new URL(`../samples/${name}`, import.meta.url)));

async function preview(state: State, name: string, bytes: Uint8Array = sample(name), tweak: (o: ImportOptions) => ImportOptions = (o) => o): Promise<Preview> {
  const a = await analyze(bytes, name, state);
  if (!a.ok) throw new Error(a.message);
  return buildPreview(a.file, tweak({ mapping: a.file.mapping, includePossible: [], kindOverrides: {}, rememberMapping: true }), state);
}

async function load(state: State, name: string, bytes?: Uint8Array): Promise<State> {
  const p = await preview(state, name, bytes);
  expect(p.blockReason).toBeNull();
  return commit(state, p).state;
}

const csv = (text: string) => new TextEncoder().encode(text);

describe('деньги', () => {
  it('точные центы без округлений', () => {
    expect(decimalToMinor('12.34', 'EUR')).toEqual({ ok: true, minor: 1234 });
    expect(decimalToMinor('-0.10', 'EUR')).toEqual({ ok: true, minor: -10 });
    expect(decimalToMinor('12.345', 'EUR')).toEqual({ ok: false, reason: 'tooPrecise' });
    expect(floatStringToMinor('-12.339999999999998', 'EUR')).toEqual({ ok: true, minor: -1234 });
    expect(formatMoney(350000)).toBe('€3 500');
    expect(formatMoney(-1240)).toBe('−€12,40');
    expect(parseUserAmount('1 234,56')).toBe(123456);
    expect(parseUserAmount('1,234')).toBeNull();
  });
});

describe('CSV', () => {
  it('переживает неэкранированные кавычки Swedbank', () => {
    const r = parseCsv('"a","PIRKINYS "KAVINE" VILNIUS","b"\n"x", "y" ,"z"', ',');
    expect(r.rows[0]).toEqual(['a', 'PIRKINYS "KAVINE" VILNIUS', 'b']);
    expect(r.rows[1]).toEqual(['x', 'y', 'z']);
    expect(r.errors).toEqual([]);
  });
});

describe('Swedbank CSV', () => {
  it('распознаёт формат, знаки по D/K, пропускает строки остатков и оборотов', async () => {
    const p = await preview(emptyState(), 'synthetic_swedbank_oct.csv');
    expect(p.file.mapping?.formatId).toBe('swedbank_csv');
    expect(p.counts.serviceRows).toBe(5);
    expect(p.counts.toImport).toBe(10);
    expect(p.counts.errors).toBe(0);
    const by = (id: string) => p.rows.find((r) => r.row.externalId === id)!;
    expect(by('2026100100000001').row.total).toBe(210000);
    expect(by('2026100100000001').kind).toBe('INCOME');
    expect(by('2026100300000002').row.total).toBe(-3427);
    expect(by('2026100300000002').kind).toBe('EXPENSE');
    expect(by('2026100400000003').row.description).toBe('PIRKINYS 5168******1234 2026.10.04 "KAVINE" VILNIUS');
    expect(by('2026100600000005').kind).toBe('SAVINGS');
    expect(by('2026100700000006').kind).toBe('EXPENSE'); // снятие наличных — трата
    expect(by('2026100900000007').kind).toBe('REFUND');
    expect(by('2026101200000009').kind).toBe('INCOME');
    expect(by('2026101400000010').kind).toBe('EXPENSE'); // без «моих имён» перевод себе не распознать
  });

  it('считает доход, траты, отложенное и остаток месяца', async () => {
    const s = await load(emptyState(), 'synthetic_swedbank_oct.csv');
    const a = allowance(setSavingsGoal(s, '2000-01', 150000), '2026-10', '2026-11-28');
    expect(a.period).toBe('PAST');
    expect(a.income).toBe(240000);
    // 34,27 + 3,50 + 3,50 + 50 − 10 + 1,45 + 100 (перевод себе, пока имя не указано)
    expect(a.spent).toBe(18272);
    expect(a.savedActual).toBe(50000);
    expect(a.remaining).toBe(240000 - 150000 - 18272);
  });

  it('«мои имена» превращают перевод себе в не-трату', async () => {
    const st = emptyState();
    st.settings.ownNames = ['Ona Pavyzdytė'];
    const s = await load(st, 'synthetic_swedbank_oct.csv');
    expect(allowance(s, '2026-10', '2026-11-28').spent).toBe(8272);
  });

  it('повторная загрузка того же файла ничего не добавляет', async () => {
    const s = await load(emptyState(), 'synthetic_swedbank_oct.csv');
    const again = await preview(s, 'synthetic_swedbank_oct.csv');
    expect(again.counts.toImport).toBe(0);
    expect(again.counts.duplicates).toBe(10);
    expect(again.blockReason).toContain('Новых операций нет');
    expect(again.notices[0]).toContain('уже загружался');
  });

  it('пересекающийся период: дубли по ID пропускаются, новые добавляются', async () => {
    const s = await load(emptyState(), 'synthetic_swedbank_oct.csv');
    const p = await preview(s, 'synthetic_swedbank_overlap.csv');
    expect(p.counts.duplicates).toBe(2);
    expect(p.counts.new).toBe(2);
    const s2 = commit(s, p).state;
    expect(s2.txs).toHaveLength(12);
  });

  it('две одинаковые покупки в один день остаются двумя', async () => {
    const s = await load(emptyState(), 'synthetic_swedbank_oct.csv');
    expect(s.txs.filter((t) => t.description.includes('KAVINE'))).toHaveLength(2);
  });

  it('отмена более ранней из пересекающихся загрузок сохраняет общие операции', async () => {
    const s1 = commit(emptyState(), await preview(emptyState(), 'synthetic_swedbank_oct.csv'));
    const p2 = await preview(s1.state, 'synthetic_swedbank_overlap.csv');
    const s2 = commit(s1.state, p2);
    const s3 = undoImport(s2.state, s1.batchId);
    const left = s3.txs.map((t) => t.externalId).sort();
    expect(left).toEqual(['2026100900000007', '2026101000000008', '2026101500000011', '2026102000000012']);
    expect(s3.txs.every((t) => t.importId === s2.batchId)).toBe(true);
    const s4 = undoImport(s3, s2.batchId);
    expect(s4.txs).toHaveLength(0);
    expect(s4.accounts).toHaveLength(0);
  });

  it('литовские заголовки, «;», десятичная запятая, Windows-1257 — по содержимому', async () => {
    const p = await preview(emptyState(), 'synthetic_swedbank_lt_cp1257.csv');
    expect(p.file.mapping?.formatId).toBe('swedbank_csv');
    expect(p.file.note).toContain('по содержимому');
    expect(p.counts.toImport).toBe(2);
    expect(p.rows.map((r) => r.row.total)).toEqual([125000, -1899]);
    expect(p.rows[0].row.counterparty).toBe('Ona Pavyzdytė');
    expect(p.issues.some((i) => i.message.includes('Windows-1257'))).toBe(true);
  });

  it('строка без признака D/K — понятная ошибка, а не угаданный знак', async () => {
    const text = new TextDecoder().decode(sample('synthetic_swedbank_oct.csv')).replace('"34.27","EUR","D"', '"34.27","EUR",""');
    const p = await preview(emptyState(), 'broken.csv', csv(text));
    expect(p.counts.errors).toBe(1);
    expect(p.issues.find((i) => i.level === 'ERROR')!.message).toContain('D/K');
  });
});

describe('ISO 20022 camt.053', () => {
  it('разбирает записи, знаки, статусы и ссылки банка', () => {
    const r = parseCamt(new TextDecoder().decode(sample('synthetic_swedbank_camt053.xml')));
    expect(r.rows).toHaveLength(3);
    expect(r.rows[0]).toMatchObject({ total: 210000, externalId: '2026100500000201', counterparty: 'UAB Pavyzdys', description: 'Atlyginimas', state: 'COMPLETED' });
    expect(r.rows[1]).toMatchObject({ total: -2745, bankType: 'CARD_PAYMENT', counterparty: 'MAXIMA LT' });
    expect(r.rows[2]).toMatchObject({ total: -1500, state: 'PENDING' });
  });

  it('импорт XML и повторная загрузка', async () => {
    const s = await load(emptyState(), 'synthetic_swedbank_camt053.xml');
    const a = allowance(s, '2026-10', '2026-11-28');
    expect(a.income).toBe(210000);
    expect(a.spent).toBe(2745);
    expect(a.pending).toBe(1500);
    expect((await preview(s, 'synthetic_swedbank_camt053.xml')).counts.toImport).toBe(0);
  });
});

describe('Revolut (тот же движок)', () => {
  it('траты, ожидающие операции, комиссии, обмен и накопления', async () => {
    const s = await load(emptyState(), 'synthetic_revolut_personal_oct.csv');
    const a = allowance(s, '2026-10', '2026-11-28');
    expect(a.income).toBe(350000);
    // аренда 750 + Lidl 45,30 − возврат 12 + 2×3,50 + банкомат 101,50 + комиссия обмена 1
    expect(a.spent).toBe(89280);
    expect(a.pending).toBe(2340);
    expect(a.savedActual).toBe(50000); // обе части перевода в Savings — учтено один раз
  });

  it('завершённая версия операции «в обработке» заменяет её без двойного учёта', async () => {
    const s1 = await load(emptyState(), 'synthetic_revolut_personal_oct.csv');
    const p = await preview(s1, 'synthetic_revolut_personal_overlap.csv');
    expect(p.counts.pendingUpdates).toBe(1);
    expect(p.counts.duplicates).toBe(1);
    expect(p.counts.new).toBe(1);
    const a = allowance(commit(s1, p).state, '2026-10', '2026-11-28');
    expect(a.pending).toBe(0);
    expect(a.spent).toBe(89280 + 2390 + 6000);
  });
});

describe('главный расчёт', () => {
  const tx = (date: string, amount: number, kind: 'INCOME' | 'EXPENSE' | 'SAVINGS') => ({
    id: Math.random(), accountId: 1, importId: 1, fingerprint: String(Math.random()), date, hasTime: false, amount, fee: 0,
    currency: 'EUR', description: 'x', status: 'COMPLETED' as const, kind, kindManual: false, excluded: false, createdAt: 0,
  });
  const base = (): State => ({ ...emptyState(), accounts: [{ id: 1, key: 'k', name: 'k', currency: 'EUR', savings: false }], imports: [{ id: 1, fileName: 'f', fileHash: 'h', formatTitle: 't', importedAt: 0, periodFrom: '2026-10-01', periodTo: '2026-11-18', newCount: 0, duplicateCount: 0, skippedCount: 0, errorCount: 0, status: 'ACTIVE', matched: [] }] });

  it('пример: 3500 − 2000 − 700 = 800; 19 ноября — 12 дней, ≈ €66,66 в день', () => {
    let s = setSavingsGoal(base(), '2000-01', 200000);
    s = { ...s, txs: [tx('2026-11-05', 350000, 'INCOME'), tx('2026-11-06', -200000, 'SAVINGS'), tx('2026-11-10', -70000, 'EXPENSE')] };
    const a = allowance(s, '2026-11', '2026-11-19');
    expect(a.remaining).toBe(80000);
    expect(a.daysLeft).toBe(12);
    expect(a.perDay).toBe(6666);
    expect(a.savedActual).toBe(200000);
  });

  it('до прихода зарплаты используется доход прошлого месяца', () => {
    const s = { ...base(), txs: [tx('2026-10-10', 350000, 'INCOME'), tx('2026-11-02', 120, 'INCOME'), tx('2026-11-03', -20000, 'EXPENSE')] };
    const a = allowance(s, '2026-11', '2026-11-05');
    expect(a.income).toBe(350000);
    expect(a.incomeEstimatedFrom).toBe('2026-10');
    expect(a.incomeActual).toBe(120);
  });

  it('ручная трата и смена типа операции', () => {
    let s = addManualExpense(base(), '2026-11-10', 1250, 'Кофе');
    expect(allowance(s, '2026-11', '2026-11-19').spent).toBe(1250);
    s = updateTx(s, s.txs[0].id, { excluded: true });
    expect(allowance(s, '2026-11', '2026-11-19').spent).toBe(0);
  });
});

describe('резервная копия', () => {
  it('сохраняется и восстанавливается без потерь, чужие файлы отклоняются', async () => {
    const s = await load(emptyState(), 'synthetic_swedbank_oct.csv');
    expect(fromBackup(toBackup(s))).toEqual(s);
    expect(() => fromBackup('{"a":1}')).toThrow('не резервная копия');
  });
});
