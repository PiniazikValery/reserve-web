import { useMemo, useState } from 'preact/hooks';
import { addMonths, dayMonth, days, inMonth, monthTitle, ops, ruDate, ruDateTime, todayIso, ymOf, type YM } from '../core/dates';
import { allowance, lastImport, type Allowance } from '../core/ledger';
import { formatMoney, parseUserAmount, toInput } from '../core/money';
import { KIND_SHORT, KIND_TITLES, type Kind, type State, type Tx } from '../core/model';
import { addManualExpense, deleteManual, setSavingsGoal, updateTx } from '../core/importer';
import { Banner, Choice, Field, Icon, Modal, Money, Progress, Row, TopBar, type InputEvent } from './common';

interface Props {
  state: State;
  update: (s: State, message?: string) => void;
  pickFile: () => void;
  openSettings: () => void;
  month: YM;
  setMonth: (m: YM) => void;
}

export function Home({ state, update, pickFile, openSettings, month, setMonth }: Props) {
  const today = todayIso();
  const a = useMemo(() => allowance(state, month, today), [state, month, today]);
  const txs = useMemo(
    () => state.txs.filter((t) => t.supersededBy === undefined && ymOf(t.date) === month).sort((x, y) => (y.started ?? y.date).localeCompare(x.started ?? x.date) || y.id - x.id),
    [state, month],
  );
  const [goalOpen, setGoalOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [openTx, setOpenTx] = useState<number | null>(null);
  const tx = openTx !== null ? state.txs.find((t) => t.id === openTx) : undefined;

  return (
    <div class="screen">
      <TopBar title="Резерв">
        <button class="icon-btn" aria-label="Загрузить выписку" onClick={pickFile}>{Icon.upload}</button>
        <button class="icon-btn" aria-label="Настройки" onClick={openSettings}>{Icon.settings}</button>
      </TopBar>
      <main class="content">
        <div class="month">
          <button class="icon-btn" aria-label="Предыдущий месяц" onClick={() => setMonth(addMonths(month, -1))}>{Icon.left}</button>
          <button class="month-title" onClick={() => setMonth(ymOf(today))} aria-label={`${monthTitle(month)}. Нажмите, чтобы вернуться к текущему месяцу`}>{monthTitle(month)}</button>
          <button class="icon-btn" aria-label="Следующий месяц" onClick={() => setMonth(addMonths(month, 1))}>{Icon.right}</button>
        </div>
        <MainCard a={a} onEditGoal={() => setGoalOpen(true)} />
        <Status state={state} a={a} pickFile={pickFile} />
        <h2 class="section">Операции {inMonth(month)}</h2>
        <p class="small">Нажмите на операцию, если она посчитана неправильно — например, перевод себе попал в траты.</p>
        {txs.length === 0 && <p class="small">За этот месяц операций нет.</p>}
        <ul class="ops">
          {txs.map((t) => <OpRow key={t.id} t={t} onClick={() => setOpenTx(t.id)} />)}
        </ul>
      </main>
      <button class="fab" onClick={() => setAddOpen(true)}>{Icon.plus}<span>Трата</span></button>
      {goalOpen && <GoalDialog state={state} month={month} onClose={() => setGoalOpen(false)} update={update} />}
      {addOpen && <AddExpense onClose={() => setAddOpen(false)} onSave={(d, amt, desc) => { update(addManualExpense(state, d, amt, desc), 'Трата добавлена'); setAddOpen(false); }} />}
      {tx && <TxDialog t={tx} state={state} update={update} onClose={() => setOpenTx(null)} />}
    </div>
  );
}

function MainCard({ a, onEditGoal }: { a: Allowance; onEditGoal: () => void }) {
  const goalRow = (
    <Row label="Откладываю" hint="нажмите, чтобы изменить" value={-a.savingsGoal} onClick={onEditGoal} trailing={<span class="edit-icon">{Icon.edit}</span>} />
  );
  if (a.income <= 0 && !a.incomeEstimatedFrom) {
    return (
      <section class="card">
        <div class="card-caption">Сколько можно потратить {inMonth(a.month)}</div>
        <div class="unknown">Пока неизвестно</div>
        <p class="small">
          {a.period === 'PAST' ? 'В загруженных выписках за этот месяц нет дохода.' : 'В выписках ещё нет дохода. Загрузите выписку, где есть поступление зарплаты, — приложение посчитает остаток и сумму на день.'}
        </p>
        {goalRow}
        <Row label="Потрачено" value={a.hasData ? a.spentTotal : null} />
      </section>
    );
  }
  const over = a.remaining < 0;
  const caption = a.period === 'PAST' ? (over ? `Перерасход ${inMonth(a.month)}` : `Не потрачено ${inMonth(a.month)}`) : over ? `Перерасход ${inMonth(a.month)}` : `Осталось потратить ${inMonth(a.month)}`;
  return (
    <section class="card">
      <div class="card-caption">{caption}</div>
      <Money minor={Math.abs(a.remaining)} class={`big ${over ? 'danger' : ''}`} />
      {a.perDay !== undefined && a.period === 'CURRENT' && <div class="per-day">≈ {formatMoney(a.perDay)} в день · {days(a.daysLeft!)} до конца месяца</div>}
      {a.perDay !== undefined && a.period === 'FUTURE' && <div class="per-day">≈ {formatMoney(a.perDay)} в день · {days(a.daysInMonth)}</div>}
      {a.period === 'CURRENT' && a.remaining <= 0 && <div class="danger-text">Деньги на этот месяц закончились — дальнейшие траты пойдут из отложенного.</div>}
      {a.period === 'PAST' && a.remaining > 0 && <div class="small">Эти деньги можно дополнительно отложить.</div>}
      <Progress value={a.canSpend > 0 ? a.spentTotal / a.canSpend : a.spentTotal > 0 ? 1 : 0} danger={over} label="Доля потраченного" />
      <Row
        label="Доход"
        color="income"
        value={a.income}
        hint={
          a.incomeEstimatedFrom && a.period === 'FUTURE' ? `ожидается, как ${inMonth(a.incomeEstimatedFrom)}`
            : a.incomeEstimatedFrom ? `ожидается, как ${inMonth(a.incomeEstimatedFrom)}; пока поступило ${formatMoney(a.incomeActual)}`
              : 'поступило по выписке'
        }
      />
      {goalRow}
      <hr />
      <Row label="Можно тратить за месяц" value={a.canSpend} strong />
      <Row label="Потрачено" value={a.spentTotal} hint={a.pending ? `в т.ч. ${formatMoney(a.pending)} ещё в обработке` : 'возвраты вычтены; переводы себе и в накопления не считаются'} />
      {a.savedActual !== 0 && <div class="small">Фактически переведено в накопления: {formatMoney(a.savedActual)}</div>}
    </section>
  );
}

function Status({ state, a, pickFile }: { state: State; a: Allowance; pickFile: () => void }) {
  const last = lastImport(state);
  if (!last && !state.txs.some((t) => t.importId !== null)) {
    return (
      <section class="card">
        <h2 class="card-title">Загрузите выписку из банка</h2>
        <p class="small">Swedbank: CSV или XML (ISO 20022). Revolut: CSV или Excel. Из выписки приложение возьмёт доход и траты — вручную их вводить не нужно.</p>
        <button class="btn tonal" onClick={pickFile}>{Icon.upload}Загрузить выписку</button>
      </section>
    );
  }
  return (
    <div class="stack">
      {a.stale ? (
        <Banner kind="warn" action={['Загрузить свежую выписку', pickFile]}>
          Операции загружены по {a.dataThrough ? ruDate(a.dataThrough) : '—'}. Траты после этой даты не учтены — остаток может быть меньше.
        </Banner>
      ) : (
        <div class="status-line">
          <span class="small">Выписка загружена {last ? ruDateTime(last.importedAt) : '—'}{a.dataThrough ? ` · операции по ${ruDate(a.dataThrough)}` : ''}</span>
          <button class="link" onClick={pickFile}>Обновить</button>
        </div>
      )}
      {!a.hasData && a.period !== 'FUTURE' && <Banner kind="info">За этот месяц выписка не загружена — траты и доход неизвестны.</Banner>}
      {a.unconverted > 0 && <Banner kind="warn">{ops(a.unconverted)} не в евро не учтены в расчёте.</Banner>}
    </div>
  );
}

const NOT_SPENDING: Kind[] = ['TRANSFER', 'SAVINGS', 'EXCHANGE'];

function OpRow({ t, onClick }: { t: Tx; onClick: () => void }) {
  const dim = t.excluded || t.status === 'REVERTED' || NOT_SPENDING.includes(t.kind);
  const tags = [
    t.kind !== 'EXPENSE' ? KIND_SHORT[t.kind] + (NOT_SPENDING.includes(t.kind) ? ' — не трата' : '') : null,
    t.status === 'PENDING' ? 'в обработке' : null,
    t.status === 'REVERTED' ? 'отменена банком' : null,
    t.excluded ? 'не учитывается' : null,
  ].filter(Boolean) as string[];
  return (
    <li>
      <button class="op" onClick={onClick}>
        <div class="op-main">
          <div class={dim ? 'op-title muted' : 'op-title'}>{t.counterparty || t.description}</div>
          <div class="small">{dayMonth(t.date)}{t.counterparty ? ` · ${t.description}` : ''}{t.importId === null ? ' · добавлена вручную' : ''}</div>
          {tags.length > 0 && <div class="tags">{tags.map((x) => <span class="tag" key={x}>{x}</span>)}</div>}
        </div>
        <Money minor={t.amount} currency={t.currency} cents plus class={dim ? 'muted' : t.kind === 'INCOME' || t.kind === 'REFUND' ? 'income' : ''} />
      </button>
    </li>
  );
}

function TxDialog({ t, state, update, onClose }: { t: Tx; state: State; update: Props['update']; onClose: () => void }) {
  const options: [string, string][] = (['EXPENSE', 'REFUND', 'INCOME', 'TRANSFER', 'SAVINGS'] as Kind[]).map((k) => [k, KIND_TITLES[k]]);
  if (t.kind === 'EXCHANGE') options.push(['EXCHANGE', KIND_TITLES.EXCHANGE]);
  return (
    <Modal
      title={formatMoney(t.amount, t.currency, { cents: true, plus: true })}
      onClose={onClose}
      actions={
        <>
          {t.importId === null && <button class="btn text danger" onClick={() => { update(deleteManual(state, t.id), 'Трата удалена'); onClose(); }}>Удалить</button>}
          <button class="btn" onClick={onClose}>Готово</button>
        </>
      }
    >
      <div class="strong">{t.counterparty ?? t.description}</div>
      {t.counterparty && <div class="small">{t.description}</div>}
      <div class="small">{dayMonth(t.date)} {t.date.slice(0, 4)}{t.status === 'PENDING' ? ' · в обработке' : ''}</div>
      <h3>Как учитывать</h3>
      <Choice name="kind" options={options} selected={t.kind} onSelect={(v) => update(updateTx(state, t.id, { kind: v as Kind }))} />
      <label class="switch-row">
        <span>Учитывать в расчёте</span>
        <input type="checkbox" role="switch" checked={!t.excluded} onChange={(e: InputEvent) => update(updateTx(state, t.id, { excluded: !e.currentTarget.checked }))} />
      </label>
      {t.importId !== null && <p class="small">Изменения сохраняются при повторной загрузке выписки.</p>}
    </Modal>
  );
}

export function GoalDialog({ state, month, update, onClose }: { state: State; month: YM; update: Props['update']; onClose: () => void }) {
  const current = ymOf(todayIso());
  const from = month < current ? month : current;
  const goals = state.settings.savingsGoals.filter((g) => g.from <= month).sort((x, y) => x.from.localeCompare(y.from));
  const [text, setText] = useState(toInput(goals[goals.length - 1]?.amount ?? 0));
  const v = parseUserAmount(text);
  const valid = v !== null && v >= 0;
  return (
    <Modal
      title="Сколько откладывать в месяц"
      onClose={onClose}
      actions={
        <>
          <button class="btn text" onClick={onClose}>Отмена</button>
          <button class="btn" disabled={!valid} onClick={() => { update(setSavingsGoal(state, from, v!), `Сохранено: откладывать ${formatMoney(v!)} с ${monthTitle(from).toLowerCase()}`); onClose(); }}>Сохранить</button>
        </>
      }
    >
      <Field label="Сумма, €" error={valid ? null : 'Неверная сумма'} hint={`Действует с ${monthTitle(from).toLowerCase()}. Прошлые месяцы не пересчитываются.`}>
        <input inputMode="decimal" value={text} onInput={(e: InputEvent) => setText(e.currentTarget.value)} autoFocus />
      </Field>
    </Modal>
  );
}

function AddExpense({ onClose, onSave }: { onClose: () => void; onSave: (date: string, amount: number, desc: string) => void }) {
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayIso());
  const [desc, setDesc] = useState('');
  const v = parseUserAmount(amount);
  const valid = v !== null && v !== 0 && /^\d{4}-\d{2}-\d{2}$/.test(date);
  return (
    <Modal
      title="Новая трата"
      onClose={onClose}
      actions={
        <>
          <button class="btn text" onClick={onClose}>Отмена</button>
          <button class="btn" disabled={!valid} onClick={() => onSave(date, Math.abs(v!), desc)}>Сохранить</button>
        </>
      }
    >
      <Field label="Сумма, €" error={amount && v === null ? 'Неверная сумма' : null}>
        <input inputMode="decimal" value={amount} onInput={(e: InputEvent) => setAmount(e.currentTarget.value)} autoFocus />
      </Field>
      <Field label="Дата"><input type="date" value={date} onInput={(e: InputEvent) => setDate(e.currentTarget.value)} /></Field>
      <Field label="На что"><input value={desc} onInput={(e: InputEvent) => setDesc(e.currentTarget.value)} /></Field>
      <p class="small">Для трат, которых нет в выписке: например, с другой карты. Снятие наличных в выписке уже считается тратой — покупки за эти наличные добавлять не нужно.</p>
    </Modal>
  );
}
