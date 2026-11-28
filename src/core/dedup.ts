import { dayNumber } from './dates';
import { norm } from './classify';
import type { ParsedRow, Tx } from './model';

export type RowDecision =
  | { type: 'NEW' }
  | { type: 'DUPLICATE'; existingId?: number; reason: string }
  | { type: 'POSSIBLE'; existingId: number; reason: string }
  | { type: 'COMPLETES_PENDING'; pendingId: number; previous?: number }
  | { type: 'UPDATES_PENDING'; pendingId: number; previous?: number }
  | { type: 'REVERTS_PENDING'; pendingId: number }
  | { type: 'SKIP'; reason: string };

export function fingerprint(r: ParsedRow): string {
  const time = r.hasTime ? r.started : 'd' + r.started.slice(0, 10);
  return [time, r.amount, r.fee, r.currency, norm(r.description), r.bankType ?? ''].join('|');
}

function similar(a: string, b: string): boolean {
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const ta = new Set(na.split(' ').filter((t) => t.length >= 3));
  const tb = new Set(nb.split(' ').filter((t) => t.length >= 3));
  if (!ta.size || !tb.size) return false;
  let common = 0;
  ta.forEach((t) => { if (tb.has(t)) common++; });
  return common / Math.min(ta.size, tb.size) >= 0.5;
}

/**
 * Защита от повторного импорта (для операций одного счёта).
 * 1. ID операции → пара (счёт, ID).
 * 2. Без ID — отпечаток с подсчётом количества: две одинаковые покупки в один день остаются двумя.
 * 3. Новые версии операций «в обработке» заменяют старые, а не добавляются второй раз.
 * 4. Похожие операции (та же сумма, дата ±1 день, близкое описание) — «возможный дубль» на решение пользователя.
 */
export function decide(rows: ParsedRow[], existing: Tx[]): Map<number, RowDecision> {
  const result = new Map<number, RowDecision>();
  const pool = existing.filter((t) => t.supersededBy === undefined);
  const used = new Set<number>();
  const unmatched: ParsedRow[] = [];

  const pair = (r: ParsedRow, ex: Tx, dup: string): RowDecision => {
    if (r.state === 'COMPLETED' && ex.status === 'PENDING') return { type: 'COMPLETES_PENDING', pendingId: ex.id, previous: ex.amount !== r.total ? ex.amount : undefined };
    if (r.state === 'REVERTED' && ex.status === 'PENDING') return { type: 'REVERTS_PENDING', pendingId: ex.id };
    if (r.state === 'REVERTED' && ex.status === 'COMPLETED') return { type: 'SKIP', reason: 'Банк пометил операцию как отменённую, а ранее она была загружена как проведённая. Проверьте её вручную.' };
    if (r.state === 'PENDING' && ex.status !== 'PENDING') return { type: 'DUPLICATE', existingId: ex.id, reason: 'Уже загружена завершённая версия этой операции' };
    return { type: 'DUPLICATE', existingId: ex.id, reason: dup };
  };

  // 1. По ID
  const byExt = new Map<string, Tx[]>();
  pool.forEach((t) => { if (t.externalId) byExt.set(t.externalId, [...(byExt.get(t.externalId) ?? []), t]); });
  const seenExt = new Map<string, number>();
  for (const r of rows) {
    if (!r.externalId) { unmatched.push(r); continue; }
    const prev = seenExt.get(r.externalId);
    if (prev !== undefined) { result.set(r.line, { type: 'DUPLICATE', reason: `Повтор операции с тем же ID в этом файле (строка ${prev})` }); continue; }
    seenExt.set(r.externalId, r.line);
    const ex = byExt.get(r.externalId)?.find((t) => !used.has(t.id));
    if (!ex) unmatched.push(r);
    else { used.add(ex.id); result.set(r.line, pair(r, ex, 'Операция с тем же ID уже загружена')); }
  }

  // 2. По отпечатку с подсчётом количества
  const remaining: ParsedRow[] = [];
  const exByFp = new Map<string, Tx[]>();
  pool.filter((t) => !used.has(t.id)).forEach((t) => exByFp.set(t.fingerprint, [...(exByFp.get(t.fingerprint) ?? []), t]));
  const rowsByFp = new Map<string, ParsedRow[]>();
  unmatched.forEach((r) => { const f = fingerprint(r); rowsByFp.set(f, [...(rowsByFp.get(f) ?? []), r]); });
  rowsByFp.forEach((fileRows, fp) => {
    const cands = (exByFp.get(fp) ?? []).filter((t) => !used.has(t.id)).sort((a, b) => (a.status === 'COMPLETED' ? 0 : 1) - (b.status === 'COMPLETED' ? 0 : 1) || a.id - b.id);
    for (const r of fileRows) {
      const compatible = cands.filter((ex) => !ex.externalId || !r.externalId);
      const same = compatible.find((ex) => (r.state === 'COMPLETED' ? ex.status === 'COMPLETED' : ex.status === 'PENDING'));
      const match = same ?? compatible[0];
      if (!match) { remaining.push(r); continue; }
      cands.splice(cands.indexOf(match), 1);
      used.add(match.id);
      result.set(r.line, pair(r, match, 'Такая операция уже загружена'));
    }
  });

  // Индексы
  const normOf = new Map<number, string>();
  const nrm = (t: Tx) => { let v = normOf.get(t.id); if (v === undefined) { v = norm(t.description); normOf.set(t.id, v); } return v; };
  const byStart = new Map<string, Tx[]>();
  pool.forEach((t) => { if (t.hasTime && t.started) byStart.set(t.started, [...(byStart.get(t.started) ?? []), t]); });
  const byAmount = new Map<string, Tx[]>();
  pool.forEach((t) => { const k = `${t.currency}|${t.amount}`; byAmount.set(k, [...(byAmount.get(k) ?? []), t]); });

  // 3. Завершение и обновление операций «в обработке»
  const stillNew: ParsedRow[] = [];
  for (const r of remaining.sort((a, b) => a.line - b.line)) {
    const rn = norm(r.description);
    const sameMoment = r.hasTime ? byStart.get(r.started) ?? [] : [];
    if (r.state === 'COMPLETED' || r.state === 'REVERTED') {
      const p = sameMoment.find((ex) => !used.has(ex.id) && ex.status === 'PENDING' && ex.currency === r.currency && (nrm(ex) === rn || ex.amount === r.total));
      if (p) {
        used.add(p.id);
        result.set(r.line, r.state === 'REVERTED' ? { type: 'REVERTS_PENDING', pendingId: p.id } : { type: 'COMPLETES_PENDING', pendingId: p.id, previous: p.amount !== r.total ? p.amount : undefined });
        continue;
      }
    }
    if (r.state === 'PENDING') {
      const c = sameMoment.find((ex) => !used.has(ex.id) && ex.status !== 'PENDING' && ex.currency === r.currency && nrm(ex) === rn);
      if (c) { used.add(c.id); result.set(r.line, { type: 'DUPLICATE', existingId: c.id, reason: 'Уже загружена завершённая версия этой операции' }); continue; }
      const old = sameMoment.find((ex) => !used.has(ex.id) && ex.status === 'PENDING' && ex.currency === r.currency && (nrm(ex) === rn || ex.amount === r.total));
      if (old) { used.add(old.id); result.set(r.line, { type: 'UPDATES_PENDING', pendingId: old.id, previous: old.amount !== r.total ? old.amount : undefined }); continue; }
    }
    if (r.state === 'REVERTED') { result.set(r.line, { type: 'SKIP', reason: 'Операция отменена банком и не влияет на остаток' }); continue; }
    stillNew.push(r);
  }

  // 4. Возможные дубли
  for (const r of stillNew) {
    const day = dayNumber(r.started);
    const s = (byAmount.get(`${r.currency}|${r.total}`) ?? []).find((ex) =>
      !used.has(ex.id) && Math.abs(dayNumber(ex.date) - day) <= 1 && (!ex.externalId || !r.externalId) &&
      // у обеих операций из выписок точное и разное время — это разные покупки
      !(ex.importId !== null && ex.hasTime && r.hasTime && ex.started && ex.started !== r.started) &&
      (ex.importId === null || similar(ex.description, r.description)),
    );
    if (s) {
      used.add(s.id);
      result.set(r.line, { type: 'POSSIBLE', existingId: s.id, reason: s.importId === null ? 'Похожа на трату, добавленную вручную' : 'Та же сумма и дата, но описание отличается' });
    } else {
      result.set(r.line, { type: 'NEW' });
    }
  }
  return result;
}
