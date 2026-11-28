import { useState } from 'preact/hooks';
import { ruDate, ruDateTime, ops, todayIso, ymOf } from '../core/dates';
import { formatMoney } from '../core/money';
import { emptyState, type State } from '../core/model';
import { savingsGoalFor } from '../core/ledger';
import { undoImport } from '../core/importer';
import { fromBackup, toBackup } from '../core/store';
import { Banner, Modal, TopBar, type InputEvent } from './common';
import { GoalDialog } from './Home';

interface Props {
  state: State;
  update: (s: State, message?: string) => void;
  onBack: () => void;
  openHistory: () => void;
  pickFile: () => void;
  toast: (m: string) => void;
}

export function Settings({ state, update, onBack, openHistory, pickFile, toast }: Props) {
  const [goal, setGoal] = useState(false);
  const [names, setNames] = useState(false);
  const [wipe, setWipe] = useState(false);
  const [restore, setRestore] = useState<State | null>(null);
  const month = ymOf(todayIso());

  const exportBackup = async () => {
    const name = `reserve-backup-${todayIso()}.json`;
    const file = new File([toBackup(state)], name, { type: 'application/json' });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Резервная копия «Резерв»' });
        return;
      }
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return;
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const pickBackup = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        setRestore(fromBackup(await f.text()));
      } catch (e) {
        toast((e as Error).message);
      }
    };
    input.click();
  };

  return (
    <div class="screen">
      <TopBar title="Настройки" onBack={onBack} />
      <main class="content">
        <ul class="list">
          <li><button onClick={() => setGoal(true)}><span>Откладывать в месяц</span><span class="small">{formatMoney(savingsGoalFor(state, month))} — вычитается из дохода перед расчётом остатка</span></button></li>
          <li><button onClick={pickFile}><span>Загрузить выписку</span><span class="small">Swedbank: CSV или XML (ISO 20022). Revolut: CSV или Excel. Файл обрабатывается только на телефоне.</span></button></li>
          <li><button onClick={openHistory}><span>История загрузок</span><span class="small">{state.imports.filter((b) => b.status === 'ACTIVE').length} выписок · можно отменить загрузку</span></button></li>
          <li><button onClick={() => setNames(true)}><span>Мои имена</span><span class="small">{state.settings.ownNames.join(', ') || 'Не указаны. Нужны, чтобы переводы самой себе (например, на свой счёт в другом банке) не считались тратой или доходом.'}</span></button></li>
          <li><button onClick={exportBackup}><span>Сохранить резервную копию</span><span class="small">Файл со всеми данными — сохраните его в «Файлы» или iCloud</span></button></li>
          <li><button onClick={pickBackup}><span>Восстановить из копии</span><span class="small">Текущие данные будут заменены</span></button></li>
          <li><button onClick={() => setWipe(true)}><span class="danger-text">Удалить все данные</span><span class="small">Загруженные выписки, операции и настройки</span></button></li>
        </ul>
        <Banner kind="warn" title="Важно про данные">
          Данные хранятся только в этом приложении на телефоне. Если удалить значок с экрана «Домой» или очистить данные Safari, они пропадут — время от времени сохраняйте резервную копию.
        </Banner>
        <section class="card">
          <div class="strong">Как считается</div>
          <p class="small">Осталось потратить = доход по выписке − откладываю − потрачено. В день = остаток / дни до конца месяца, включая сегодня.</p>
          <p class="small">Доход берётся из выписки. Пока в этом месяце не поступило хотя бы половины дохода прошлого месяца, используется доход прошлого месяца с пометкой «ожидается».</p>
          <p class="small">Не считаются тратами: переводы между своими счетами и в накопления, обмен валют. Возвраты уменьшают траты. Снятие наличных считается тратой.</p>
          <p class="small">Приложение не отправляет данные в интернет. Распознавание выписок Swedbank и Revolut проверено на синтетических примерах, на реальных выписках — нет.</p>
        </section>
      </main>
      {goal && <GoalDialog state={state} month={month} update={update} onClose={() => setGoal(false)} />}
      {names && <NamesDialog state={state} update={update} onClose={() => setNames(false)} />}
      {wipe && <WipeDialog onClose={() => setWipe(false)} onConfirm={() => { update(emptyState(), 'Все данные удалены'); setWipe(false); }} />}
      {restore && (
        <Modal title="Восстановить из копии?" onClose={() => setRestore(null)} actions={<><button class="btn text" onClick={() => setRestore(null)}>Отмена</button><button class="btn danger" onClick={() => { update(restore, 'Данные восстановлены из резервной копии'); setRestore(null); }}>Восстановить</button></>}>
          <p>Все текущие данные будут заменены данными из файла: {ops(restore.txs.length)}, загрузок: {restore.imports.length}.</p>
        </Modal>
      )}
    </div>
  );
}

function NamesDialog({ state, update, onClose }: { state: State; update: Props['update']; onClose: () => void }) {
  const [text, setText] = useState(state.settings.ownNames.join('\n'));
  return (
    <Modal title="Мои имена" onClose={onClose} actions={<><button class="btn text" onClick={onClose}>Отмена</button><button class="btn" onClick={() => {
      update({ ...state, settings: { ...state.settings, ownNames: text.split('\n').map((s) => s.trim()).filter((s) => s.length >= 3) } }, 'Сохранено');
      onClose();
    }}>Сохранить</button></>}>
      <p class="small">По одному в строке: ваше имя, как его пишет банк (например, «Ona Pavyzdytė»), и названия своих счетов в других банках. Операции с таким получателем или текстом будут считаться переводом себе. Действует для следующих загрузок.</p>
      <textarea rows={4} value={text} onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)} />
    </Modal>
  );
}

function WipeDialog({ onClose, onConfirm }: { onClose: () => void; onConfirm: () => void }) {
  const [typed, setTyped] = useState('');
  return (
    <Modal title="Удалить все данные?" onClose={onClose} actions={<><button class="btn text" onClick={onClose}>Отмена</button><button class="btn danger" disabled={typed.trim().toUpperCase() !== 'УДАЛИТЬ'} onClick={onConfirm}>Удалить</button></>}>
      <p>Будут удалены все операции, загрузки и настройки. Это нельзя отменить — сначала сохраните резервную копию.</p>
      <label class="field"><span class="field-label">Введите УДАЛИТЬ</span><input value={typed} onInput={(e: InputEvent) => setTyped(e.currentTarget.value)} /></label>
    </Modal>
  );
}

export function History({ state, update, onBack, pickFile }: Pick<Props, 'state' | 'update' | 'onBack' | 'pickFile'>) {
  const [undo, setUndo] = useState<number | null>(null);
  const list = [...state.imports].sort((a, b) => b.importedAt - a.importedAt);
  return (
    <div class="screen">
      <TopBar title="История загрузок" onBack={onBack} />
      <main class="content">
        {list.length === 0 && (
          <div class="center stack">
            <p>Выписки ещё не загружались.</p>
            <button class="btn" onClick={pickFile}>Загрузить выписку</button>
          </div>
        )}
        {list.map((b) => {
          const count = state.txs.filter((t) => t.importId === b.id).length;
          return (
            <section class="card" key={b.id}>
              <div class="strong break">{b.fileName}</div>
              <div class="small">{ruDateTime(b.importedAt)} · {b.formatTitle}</div>
              {b.periodFrom && b.periodTo && <div class="small">Период: {ruDate(b.periodFrom)} — {ruDate(b.periodTo)}</div>}
              <div class="small">Новых {b.newCount} · уже были {b.duplicateCount} · пропущено {b.skippedCount} · ошибок {b.errorCount}</div>
              {b.status === 'UNDONE'
                ? <div class="small danger-text">Отменена {b.undoneAt ? ruDateTime(b.undoneAt) : ''}</div>
                : <button class="link" onClick={() => setUndo(b.id)}>Отменить загрузку ({ops(count)})</button>}
            </section>
          );
        })}
      </main>
      {undo !== null && (
        <Modal title="Отменить загрузку?" onClose={() => setUndo(null)} actions={<><button class="btn text" onClick={() => setUndo(null)}>Нет</button><button class="btn danger" onClick={() => { update(undoImport(state, undo), 'Загрузка отменена, прежние данные сохранены'); setUndo(null); }}>Отменить загрузку</button></>}>
          <p>Операции этой выписки будут удалены. Операции, которые есть и в другой загруженной выписке, останутся. Траты, добавленные вручную, не затрагиваются.</p>
        </Modal>
      )}
    </div>
  );
}
