import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { todayIso, ymOf, type YM } from '../core/dates';
import { analyze, buildPreview, commit, validateMapping, type ImportOptions, type LoadedFile } from '../core/importer';
import { emptyState, type State } from '../core/model';
import { loadState, requestPersistence, saveState } from '../core/store';
import type { ColumnMapping } from '../core/formats';
import { Home } from './Home';
import { ImportScreen, type ImportView } from './Import';
import { History, Settings } from './Settings';

type Route = 'home' | 'import' | 'settings' | 'history';

export function App() {
  const [state, setState] = useState<State | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [route, setRoute] = useState<Route>('home');
  const [month, setMonth] = useState<YM>(ymOf(todayIso()));
  const [toastText, setToastText] = useState<string | null>(null);
  const [view, setView] = useState<ImportView>({ step: 'loading' });
  const fileRef = useRef<{ file: LoadedFile; options: ImportOptions } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const prevRoute = useRef<Route>('home');

  useEffect(() => {
    loadState().then(setState).catch(() => { setLoadError('Не удалось открыть хранилище браузера. Возможно, включён частный режим Safari.'); setState(emptyState()); });
    requestPersistence();
  }, []);

  const toast = useCallback((m: string) => {
    setToastText(m);
    setTimeout(() => setToastText((cur) => (cur === m ? null : cur)), 3500);
  }, []);

  const update = useCallback((next: State, message?: string) => {
    setState(next);
    saveState(next).then(() => message && toast(message)).catch(() => toast('Не удалось сохранить данные на телефоне — проверьте свободное место.'));
  }, [toast]);

  const pickFile = () => inputRef.current?.click();

  const rebuild = (s: State) => {
    const cur = fileRef.current;
    if (!cur) return;
    setView({ step: 'preview', preview: buildPreview(cur.file, cur.options, s) });
  };

  const onFile = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f || !state) return;
    if (route !== 'import') prevRoute.current = route;
    setRoute('import');
    setView({ step: 'loading' });
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const a = await analyze(bytes, f.name, state);
      if (!a.ok) { setView({ step: 'failed', message: a.message }); return; }
      fileRef.current = { file: a.file, options: { mapping: a.file.mapping, includePossible: [], kindOverrides: {}, rememberMapping: true } };
      if (a.file.kind === 'table' && (a.file.needsMapping || !a.file.mapping)) {
        setView({ step: 'mapping', file: a.file, mapping: a.file.mapping ?? { formatId: 'custom', formatTitle: 'Пользовательский формат', headerRow: 0, columns: {}, feeMode: 'AUTO', feeDefault: 'INCLUDED', institution: '', known: false } });
      } else rebuild(state);
    } catch (err) {
      setView({ step: 'failed', message: `Не удалось прочитать файл: ${(err as Error).message}` });
    }
  };

  const setOptions = (fn: (o: ImportOptions) => ImportOptions) => {
    const cur = fileRef.current;
    if (!cur || !state) return;
    cur.options = fn(cur.options);
    rebuild(state);
  };

  const closeImport = () => { fileRef.current = null; setRoute(prevRoute.current); };

  if (!state) return <div class="center splash">Загрузка…</div>;

  return (
    <>
      <input ref={inputRef} type="file" class="hidden" onChange={onFile} aria-hidden="true" tabIndex={-1} />
      {loadError && <div class="banner banner-error top-error">{loadError}</div>}
      {route === 'home' && <Home state={state} update={update} pickFile={pickFile} openSettings={() => setRoute('settings')} month={month} setMonth={setMonth} />}
      {route === 'settings' && <Settings state={state} update={update} onBack={() => setRoute('home')} openHistory={() => setRoute('history')} pickFile={pickFile} toast={toast} />}
      {route === 'history' && <History state={state} update={update} onBack={() => setRoute('settings')} pickFile={pickFile} />}
      {route === 'import' && (
        <ImportScreen
          view={view}
          onClose={closeImport}
          pickAnother={pickFile}
          onDecision={(type, value) => setOptions((o) => {
            const m = { ...o.mapping! };
            if (type === 'DATE_ORDER') m.dateOrder = value as ColumnMapping['dateOrder'];
            if (type === 'DECIMAL_SEP') m.decimalSep = value as ColumnMapping['decimalSep'];
            if (type === 'FEE_MODE') m.feeMode = value as ColumnMapping['feeMode'];
            return { ...o, mapping: m };
          })}
          onKind={(line, kind) => setOptions((o) => ({ ...o, kindOverrides: { ...o.kindOverrides, [line]: kind } }))}
          onPossible={(line, include) => setOptions((o) => ({ ...o, includePossible: include ? [...o.includePossible, line] : o.includePossible.filter((l) => l !== line) }))}
          onMapping={(m) => {
            const cur = fileRef.current;
            if (!cur) return;
            const err = validateMapping(m);
            if (err) { setView({ step: 'mapping', file: cur.file, mapping: m, error: err }); return; }
            cur.options = { ...cur.options, mapping: m };
            rebuild(state);
          }}
          onEditMapping={() => { const cur = fileRef.current; if (cur?.options.mapping) setView({ step: 'mapping', file: cur.file, mapping: cur.options.mapping }); }}
          onCommit={() => {
            const cur = fileRef.current;
            if (!cur) return;
            // Пересчитываем по свежему состоянию прямо перед записью.
            const fresh = buildPreview(cur.file, cur.options, state);
            if (fresh.blockReason) { setView({ step: 'preview', preview: fresh }); return; }
            const res = commit(state, fresh);
            update(res.state, `Загружено: ${fresh.counts.toImport}. Пропущено как уже загруженные: ${fresh.counts.duplicates}.`);
            if (fresh.periodTo) setMonth(ymOf(fresh.periodTo));
            fileRef.current = null;
            setRoute('home');
          }}
        />
      )}
      {toastText && <div class="toast" role="status">{toastText}</div>}
    </>
  );
}
