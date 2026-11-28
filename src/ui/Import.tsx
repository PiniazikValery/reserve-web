import { useState } from 'preact/hooks';
import { ruDate, ops } from '../core/dates';
import { formatMoney } from '../core/money';
import { KIND_SHORT, type Kind } from '../core/model';
import { FIELD_TITLES, MAPPABLE, type ColumnMapping, type DecimalSep, type Field as F } from '../core/formats';
import { isCurrencyCode } from '../core/money';
import type { LoadedFile, Preview, RowPreview } from '../core/importer';
import { Banner, Choice, Field, TopBar, type InputEvent } from './common';

export type ImportView =
  | { step: 'loading' }
  | { step: 'failed'; message: string }
  | { step: 'mapping'; file: LoadedFile; mapping: ColumnMapping; error?: string }
  | { step: 'preview'; preview: Preview };

interface Props {
  view: ImportView;
  onClose: () => void;
  pickAnother: () => void;
  onDecision: (type: string, value: string) => void;
  onKind: (line: number, kind: Kind) => void;
  onPossible: (line: number, include: boolean) => void;
  onMapping: (m: ColumnMapping) => void;
  onEditMapping: () => void;
  onCommit: () => void;
}

export function ImportScreen(p: Props) {
  const v = p.view;
  const title = v.step === 'mapping' ? 'Колонки выписки' : v.step === 'preview' ? 'Проверка перед загрузкой' : 'Загрузка выписки';
  return (
    <div class="screen">
      <TopBar title={title} onBack={p.onClose} />
      <main class="content">
        {v.step === 'loading' && <p class="center">Читаем файл…</p>}
        {v.step === 'failed' && (
          <div class="stack">
            <Banner kind="error" title="Файл не загружен">{v.message}</Banner>
            <p class="small">Данные приложения не изменены.</p>
            <button class="btn" onClick={p.pickAnother}>Выбрать другой файл</button>
          </div>
        )}
        {v.step === 'mapping' && <Mapping file={v.file} initial={v.mapping} error={v.error} onApply={p.onMapping} />}
        {v.step === 'preview' && <PreviewView {...p} preview={v.preview} />}
      </main>
    </div>
  );
}

function PreviewView(p: Props & { preview: Preview }) {
  const pr = p.preview;
  const [tab, setTab] = useState(0);
  const blocked = pr.decisions.some((d) => d.blocking && !d.selected);
  const c = pr.counts;
  const tabs = [
    `К загрузке ${c.toImport}`,
    `Возможные дубли ${c.possible}`,
    `Уже загружены ${c.duplicates}`,
    `Ошибки ${pr.issues.filter((i) => i.level !== 'WARNING').length + pr.rows.filter((r) => r.decision.type === 'SKIP').length}`,
  ];
  return (
    <>
      <section class="card">
        <div class="strong break">{pr.file.fileName}</div>
        <div class="small">Определено по содержимому: {pr.file.source}</div>
        <div class="small">{pr.file.note}</div>
        {pr.periodFrom && pr.periodTo && <div>Период: {ruDate(pr.periodFrom)} — {ruDate(pr.periodTo)}</div>}
        {pr.accounts.map((a) => <div class="small" key={a.label}>Счёт: {a.label}{a.isNew ? ' (новый)' : ''} · {ops(a.count)}</div>)}
      </section>
      {pr.decisions.map((d) => (
        <section class="card" key={d.type}>
          <div class="strong">{d.question}</div>
          <p class="small">{d.explanation}</p>
          {d.blocking && !d.selected && <p class="danger-text small">Нужно выбрать, чтобы продолжить.</p>}
          <Choice name={d.type} options={d.options} selected={d.selected} onSelect={(v) => p.onDecision(d.type, v)} />
        </section>
      ))}
      {!blocked && (
        <>
          <section class="card">
            <div class="strong">Итог проверки</div>
            <Count label="Новые операции" n={c.new} hint="будут загружены" />
            <Count label="Возможные дубли" n={c.possible} hint={c.possibleIncluded ? `отмечено к загрузке: ${c.possibleIncluded}` : 'не загружаются без вашего решения'} />
            <Count label="Уже загружены ранее" n={c.duplicates} hint="будут пропущены" />
            {c.pendingUpdates > 0 && <Count label="Обновление операций «в обработке»" n={c.pendingUpdates} hint="заменят старые версии без двойного учёта" />}
            <Count label="Пропущенные строки" n={c.skipped} hint="отклонённые, нулевые" />
            {c.serviceRows > 0 && <Count label="Служебные строки банка" n={c.serviceRows} hint="остатки и обороты — не операции" />}
            <Count label="Ошибки" n={c.errors} hint={c.errors ? 'эти строки не загружаются — см. вкладку «Ошибки»' : 'нет'} />
          </section>
          {pr.notices.map((n) => <Banner kind="info" key={n}>{n}</Banner>)}
          <div class="chips" role="tablist">
            {tabs.map((t, i) => <button key={t} role="tab" aria-selected={tab === i} class={tab === i ? 'chip on' : 'chip'} onClick={() => setTab(i)}>{t}</button>)}
          </div>
          {tab === 0 && <List rows={pr.rows.filter((r) => r.willImport)} onKind={p.onKind} />}
          {tab === 1 && (
            <>
              <p class="small">Похожи на уже загруженные операции, но совпадают не полностью. Отметьте, если это действительно новая операция.</p>
              <ul class="ops">
                {pr.rows.filter((r) => r.decision.type === 'POSSIBLE').map((r) => (
                  <li key={r.row.line} class="op-check">
                    <label>
                      <input type="checkbox" checked={r.willImport} onChange={(e: InputEvent) => p.onPossible(r.row.line, e.currentTarget.checked)} />
                      <RowSummary r={r} />
                    </label>
                    <div class="small">{r.decision.type === 'POSSIBLE' ? r.decision.reason : ''}</div>
                  </li>
                ))}
              </ul>
            </>
          )}
          {tab === 2 && (
            <ul class="ops">
              {pr.rows.filter((r) => r.decision.type === 'DUPLICATE').map((r) => (
                <li key={r.row.line}><RowSummary r={r} /><div class="small">{r.decision.type === 'DUPLICATE' ? r.decision.reason : ''}</div></li>
              ))}
            </ul>
          )}
          {tab === 3 && (
            <ul class="issues">
              {pr.issues.filter((i) => i.level !== 'WARNING').map((i, k) => (
                <li key={k} class={i.level === 'ERROR' ? 'danger-text' : ''}>{i.line ? `Строка ${i.line}: ` : ''}{i.message}{i.raw && <div class="small raw">{i.raw}</div>}</li>
              ))}
              {pr.rows.filter((r) => r.decision.type === 'SKIP').map((r) => (
                <li key={`s${r.row.line}`}>Строка {r.row.line}: {r.decision.type === 'SKIP' ? r.decision.reason : ''}</li>
              ))}
            </ul>
          )}
          {pr.issues.some((i) => i.level === 'WARNING') && (
            <>
              <h2 class="section">Предупреждения</h2>
              <ul class="issues">{pr.issues.filter((i) => i.level === 'WARNING').map((i, k) => <li key={k} class="small">{i.line ? `Строка ${i.line}: ` : ''}{i.message}</li>)}</ul>
            </>
          )}
        </>
      )}
      <div class="bottom-bar">
        {pr.blockReason && <div class="small danger-text">{pr.blockReason}</div>}
        <div class="bottom-actions">
          {pr.file.kind === 'table' && <button class="btn text" onClick={p.onEditMapping}>Колонки</button>}
          <button class="btn" disabled={!!pr.blockReason} onClick={p.onCommit}>Загрузить {ops(c.toImport)}</button>
        </div>
      </div>
    </>
  );
}

const Count = (p: { label: string; n: number; hint: string }) => (
  <div class="row"><div class="row-text"><div class="row-label">{p.label}</div><div class="small">{p.hint}</div></div><span class="strong">{p.n}</span></div>
);

function RowSummary({ r }: { r: RowPreview }) {
  return (
    <div class="op-static">
      <div class="op-main">
        <div class="op-title">{r.row.counterparty || r.row.description}</div>
        <div class="small">{ruDate(r.row.started.slice(0, 10))}{r.row.counterparty ? ` · ${r.row.description}` : ''}</div>
      </div>
      <span class="money">{formatMoney(r.row.total, r.row.currency, { cents: true, plus: true })}</span>
    </div>
  );
}

function List({ rows, onKind }: { rows: RowPreview[]; onKind: (line: number, k: Kind) => void }) {
  if (!rows.length) return <p class="small">Нет операций для загрузки.</p>;
  return (
    <ul class="ops">
      {rows.map((r) => (
        <li key={r.row.line}>
          <RowSummary r={r} />
          <div class="tags">
            <select aria-label="Как учитывать" class={r.kindOverridden ? 'kind on' : 'kind'} value={r.kind} onChange={(e) => onKind(r.row.line, (e.currentTarget as HTMLSelectElement).value as Kind)}>
              {(['EXPENSE', 'REFUND', 'INCOME', 'TRANSFER', 'SAVINGS', 'EXCHANGE'] as Kind[]).map((k) => <option key={k} value={k}>{KIND_SHORT[k]}</option>)}
            </select>
            {r.row.state === 'PENDING' && <span class="tag">в обработке</span>}
            {r.decision.type === 'COMPLETES_PENDING' && <span class="tag">завершает «в обработке»{r.decision.previous !== undefined ? `, было ${formatMoney(r.decision.previous, r.row.currency, { cents: true })}` : ''}</span>}
            {r.decision.type === 'UPDATES_PENDING' && <span class="tag">обновляет «в обработке»</span>}
            {r.decision.type === 'POSSIBLE' && <span class="tag">возможный дубль</span>}
          </div>
          <div class="small">{r.reason}</div>
        </li>
      ))}
    </ul>
  );
}

function Mapping({ file, initial, error, onApply }: { file: LoadedFile; initial: ColumnMapping; error?: string; onApply: (m: ColumnMapping) => void }) {
  const table = file.tables[file.tableIndex];
  const [headerRow, setHeaderRow] = useState(initial.headerRow);
  const [cols, setCols] = useState<Partial<Record<F, number>>>({ ...initial.columns });
  const [currency, setCurrency] = useState(initial.fixedCurrency ?? initial.headerCurrency ?? 'EUR');
  const [sep, setSep] = useState<DecimalSep | ''>(initial.decimalSep ?? '');
  const [order, setOrder] = useState<'DMY' | 'MDY' | ''>(initial.dateOrder ?? '');
  const header = headerRow >= 0 ? table.rows[headerRow] ?? [] : [];
  const width = Math.max(0, ...table.rows.slice(Math.max(headerRow, 0), headerRow + 30).map((r) => r.length));
  const samples = table.rows.slice(headerRow + 1).filter((r) => r.some((c) => c.text.trim())).slice(0, 3);
  const colLabel = (i: number) => {
    const h = header[i]?.text.trim() || `Колонка ${i + 1}`;
    const ex = samples.map((r) => r[i]?.text.trim()).find(Boolean);
    return ex ? `${h} — напр. «${ex.slice(0, 22)}»` : h;
  };
  return (
    <div class="stack">
      <Banner kind="info">{file.note}</Banner>
      {error && <Banner kind="error">{error}</Banner>}
      <Field label="Строка с названиями колонок">
        <select value={headerRow} onChange={(e) => setHeaderRow(Number((e.currentTarget as HTMLSelectElement).value))}>
          <option value={-1}>Нет строки заголовков</option>
          {table.rows.slice(0, 30).map((r, i) => <option key={i} value={i}>Строка {i + 1}: {r.map((c) => c.text).join(' | ').slice(0, 50)}</option>)}
        </select>
      </Field>
      {MAPPABLE.map((f) => (
        <Field key={f} label={FIELD_TITLES[f]}>
          <select value={cols[f] ?? ''} onChange={(e) => { const v = (e.currentTarget as HTMLSelectElement).value; setCols((c) => { const n = { ...c }; if (v === '') delete n[f]; else n[f] = Number(v); return n; }); }}>
            <option value="">— нет —</option>
            {Array.from({ length: width }, (_, i) => <option key={i} value={i}>{colLabel(i)}</option>)}
          </select>
        </Field>
      ))}
      <Field label="Валюта, если в файле нет колонки валюты" error={isCurrencyCode(currency) ? null : 'Три латинские буквы, например EUR'}>
        <input value={currency} onInput={(e: InputEvent) => setCurrency(e.currentTarget.value.toUpperCase().slice(0, 3))} />
      </Field>
      <Field label="Разделитель копеек">
        <select value={sep} onChange={(e) => setSep((e.currentTarget as HTMLSelectElement).value as DecimalSep | '')}>
          <option value="">Определить автоматически</option><option value="DOT">точка — 1234.56</option><option value="COMMA">запятая — 1234,56</option>
        </select>
      </Field>
      <Field label="Порядок в датах вида 01/02/2026">
        <select value={order} onChange={(e) => setOrder((e.currentTarget as HTMLSelectElement).value as 'DMY' | 'MDY' | '')}>
          <option value="">Определить автоматически</option><option value="DMY">день/месяц/год</option><option value="MDY">месяц/день/год</option>
        </select>
      </Field>
      <button class="btn" onClick={() => {
        const unchanged = initial.known && headerRow === initial.headerRow && JSON.stringify(cols) === JSON.stringify(initial.columns);
        onApply({
        ...initial, ...(unchanged ? {} : { formatId: 'custom', formatTitle: 'Пользовательский формат', known: false }), headerRow, columns: cols,
        fixedCurrency: isCurrencyCode(currency) ? currency : undefined, decimalSep: sep || undefined, dateOrder: order || undefined,
        institution: initial.institution || 'Банк',
        });
      }}>Продолжить</button>
    </div>
  );
}
