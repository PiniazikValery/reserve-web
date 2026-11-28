import { decimalToMinor, isCurrencyCode } from './money';
import { child, els, kids, parseXml, textOf } from './table';
import type { ParsedRow, RowIssue, RowState } from './model';

/**
 * Выписка ISO 20022 camt.053 / camt.052 (XML) — стандартный формат, который выгружают Swedbank и многие банки ЕС.
 * Каждая запись Ntry: сумма (всегда положительная) + CdtDbtInd (CRDT/DBIT), дата, статус, ссылка банка.
 */
export function isCamt(text: string): boolean {
  return /urn:iso:std:iso:20022:tech:xsd:camt\.05[234]/.test(text.slice(0, 2000)) || /<(\w+:)?BkToCstmr(Stmt|AcctRpt|DbtCdtNtfctn)[\s>]/.test(text.slice(0, 4000));
}

export interface CamtResult {
  rows: ParsedRow[];
  issues: RowIssue[];
  institution: string;
  dataRows: number;
}

function bankTypeOf(ntry: Element): string | undefined {
  const dom = child(ntry, 'BkTxCd', 'Domn');
  const fam = textOf(child(dom, 'Fmly', 'Cd'));
  const sub = textOf(child(dom, 'Fmly', 'SubFmlyCd'));
  const prtry = textOf(child(ntry, 'BkTxCd', 'Prtry', 'Cd')).toUpperCase();
  if (sub === 'POSD' || fam === 'CCRD' || /CARD|POS/.test(prtry)) return 'CARD_PAYMENT';
  if (fam === 'CWDL' || sub === 'CWDL' || /ATM|CASH/.test(prtry)) return 'ATM';
  if (sub === 'CHRG' || sub === 'FEES' || /FEE|CHRG/.test(prtry)) return 'FEE';
  if (sub === 'INTR' || /INTR|INTEREST/.test(prtry)) return 'INTEREST';
  if (sub === 'RRTN' || /RFND|REFUND/.test(prtry)) return 'REFUND';
  return undefined;
}

export function parseCamt(text: string): CamtResult {
  const doc = parseXml(text);
  const rows: ParsedRow[] = [];
  const issues: RowIssue[] = [];
  let dataRows = 0;
  const stmts = [...els(doc, 'Stmt'), ...els(doc, 'Rpt'), ...els(doc, 'Ntfctn')];
  let n = 0;
  for (const st of stmts) {
    const acct = child(st, 'Acct');
    const iban = textOf(child(acct, 'Id', 'IBAN')) || textOf(child(acct, 'Id', 'Othr', 'Id'));
    const acctCcy = textOf(child(acct, 'Ccy'));
    const institution = textOf(child(acct, 'Svcr', 'FinInstnId', 'Nm')) || 'Банк';
    for (const ntry of kids(st, 'Ntry')) {
      n++;
      dataRows++;
      const line = n;
      const raw = (ntry.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
      const amtEl = child(ntry, 'Amt');
      const ccy = (amtEl?.getAttribute('Ccy') ?? acctCcy).toUpperCase();
      if (!isCurrencyCode(ccy)) { issues.push({ line, level: 'ERROR', message: `Запись ${line}: непонятная валюта «${ccy}».`, raw }); continue; }
      const amt = decimalToMinor(textOf(amtEl), ccy);
      if (!amt.ok) { issues.push({ line, level: 'ERROR', message: `Запись ${line}: не удалось распознать сумму «${textOf(amtEl)}».`, raw }); continue; }
      const ind = textOf(child(ntry, 'CdtDbtInd'));
      if (ind !== 'CRDT' && ind !== 'DBIT') { issues.push({ line, level: 'ERROR', message: `Запись ${line}: нет признака зачисления/списания (CdtDbtInd).`, raw }); continue; }
      const total = ind === 'DBIT' ? -Math.abs(amt.minor) : Math.abs(amt.minor);
      const stsEl = child(ntry, 'Sts');
      const sts = (textOf(child(stsEl, 'Cd')) || textOf(stsEl)).toUpperCase();
      const state: RowState = sts === 'PDNG' ? 'PENDING' : sts === 'INFO' ? 'DECLINED' : 'COMPLETED';
      if (state === 'DECLINED') { issues.push({ line, level: 'SKIPPED', message: `Запись ${line}: информационная, не проведена.`, raw }); continue; }
      const dtm = textOf(child(ntry, 'BookgDt', 'DtTm')) || textOf(child(ntry, 'ValDt', 'DtTm'));
      const dt = textOf(child(ntry, 'BookgDt', 'Dt')) || textOf(child(ntry, 'ValDt', 'Dt')) || dtm.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) { issues.push({ line, level: 'ERROR', message: `Запись ${line}: нет даты проводки.`, raw }); continue; }
      const time = /T(\d{2}:\d{2}:\d{2})/.exec(dtm)?.[1];
      const tx = els(ntry, 'TxDtls')[0];
      const ref = textOf(child(ntry, 'AcctSvcrRef')) || textOf(child(tx, 'Refs', 'AcctSvcrRef')) || textOf(child(ntry, 'NtryRef'));
      const party = ind === 'DBIT' ? 'Cdtr' : 'Dbtr';
      const rp = child(tx, 'RltdPties', party);
      const counterparty = textOf(child(rp, 'Nm')) || textOf(child(rp, 'Pty', 'Nm')) || undefined;
      const ustrd = els(ntry, 'Ustrd').map((e) => textOf(e)).filter(Boolean).join(' ');
      const description = (ustrd || textOf(child(tx, 'AddtlTxInf')) || textOf(child(ntry, 'AddtlNtryInf')) || counterparty || 'Операция').replace(/\s+/g, ' ');
      rows.push({
        line,
        groupKey: `${institution.toLowerCase()}|${iban}|${ccy}`,
        groupLabel: [institution, iban, ccy].filter(Boolean).join(' · '),
        institution,
        savingsAccount: false,
        externalId: ref || undefined,
        bankType: bankTypeOf(ntry),
        started: `${dt}T${time ?? '00:00:00'}`,
        hasTime: !!time,
        description,
        counterparty,
        amount: total,
        fee: 0,
        total,
        currency: ccy,
        state,
        raw,
      });
    }
  }
  return { rows, issues, institution: rows[0]?.institution ?? 'Банк', dataRows };
}
