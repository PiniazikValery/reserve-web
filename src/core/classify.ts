import type { Kind, ParsedRow } from './model';

export const norm = (s?: string) => (s ?? '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const SAVINGS_WORDS = ['savings', 'vault', 'pocket', 'сбереж', 'накоплен', 'копилк', 'taupym', 'indėl'];
const OWN_TOPUP = ['top up by', 'apple pay top up', 'google pay top up', 'top up from', 'пополнение с карты'];
const REFUND_WORDS = ['refund', 'grąžinimas', 'grazinimas', 'возврат', 'tagastus', 'atgriez', 'chargeback'];
const INTEREST_WORDS = ['palūkanos', 'palukanos', 'interest', 'проценты', 'intress'];

/** Карточная покупка Swedbank: «PIRKINYS 5168******1234 2026.10.02 MAXIMA XX VILNIUS» → «MAXIMA XX VILNIUS». */
export function merchantOf(description: string, counterparty?: string): string {
  const card = /(?:PIRKINYS|PURCHASE|ПОКУПКА)\s+\S+\s+\d{4}[.-]\d{2}[.-]\d{2}\s+(.+?)(?:\s*\(\d+\))?$/i.exec(description);
  if (card) return card[1].trim();
  if (counterparty) return counterparty;
  return description.replace(/^(payment from|transfer from|transfer to|to|from)\s+/i, '').trim() || description;
}

/**
 * Как учитывать операцию. Списание — трата, поступление — доход; переводы себе и в накопления,
 * обмен валют — не трата. Возврат покупки уменьшает траты. Снятие наличных — трата.
 */
export function classify(r: ParsedRow, ownNames: string[]): { kind: Kind; reason: string } {
  const amt = r.total;
  const d = norm(`${r.description} ${r.counterparty ?? ''}`);
  const own = ownNames.some((n) => { const x = norm(n); return x.length >= 3 && (d.includes(x) || norm(r.counterparty) === x); });
  const savingsHint = SAVINGS_WORDS.some((w) => d.includes(w));
  const refundHint = REFUND_WORDS.some((w) => d.includes(w));
  let type = r.bankType;
  if (!type) {
    if (d.startsWith('exchanged to') || d.startsWith('exchanged from')) type = 'EXCHANGE';
    else if (INTEREST_WORDS.some((w) => d.includes(w)) && amt > 0) type = 'INTEREST';
    else if (refundHint && amt > 0) type = 'REFUND';
  }
  switch (type) {
    case 'CARD_PAYMENT': return amt < 0 ? { kind: 'EXPENSE', reason: 'Оплата картой' } : { kind: 'REFUND', reason: 'Возврат на карту' };
    case 'CARD_REFUND': case 'REFUND': case 'CHARGEBACK': return amt > 0 ? { kind: 'REFUND', reason: 'Возврат покупки — уменьшает траты' } : { kind: 'EXPENSE', reason: 'Списание' };
    case 'EXCHANGE': return { kind: 'EXCHANGE', reason: 'Обмен валют — не трата и не доход' };
    case 'ATM': case 'CASH_WITHDRAWAL': return amt < 0 ? { kind: 'EXPENSE', reason: 'Снятие наличных — считается тратой' } : { kind: 'TRANSFER', reason: 'Внесение наличных' };
    case 'FEE': case 'CHARGE': return amt < 0 ? { kind: 'EXPENSE', reason: 'Комиссия банка' } : { kind: 'REFUND', reason: 'Возврат комиссии' };
    case 'INTEREST': case 'CASHBACK': case 'REWARD': return { kind: 'INCOME', reason: 'Проценты / кэшбэк' };
  }
  if (r.savingsAccount || savingsHint) return { kind: 'SAVINGS', reason: 'Перевод в накопления или из них — не трата' };
  if (own || OWN_TOPUP.some((w) => d.includes(w))) return { kind: 'TRANSFER', reason: 'Перевод между своими счетами — не трата и не доход' };
  return amt < 0 ? { kind: 'EXPENSE', reason: 'Списание' } : { kind: 'INCOME', reason: 'Поступление' };
}
