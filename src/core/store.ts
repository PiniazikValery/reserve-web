import { emptyState, type State } from './model';

/** Данные хранятся только на телефоне: IndexedDB браузера. Никаких запросов в сеть. */
const DB_NAME = 'reserve';
const STORE = 'kv';
const KEY = 'state';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadState(): Promise<State> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
    req.onsuccess = () => resolve(req.result ? migrate(req.result) : emptyState());
    req.onerror = () => reject(req.error);
  });
}

export async function saveState(state: State): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(state, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** Просим браузер не удалять данные при нехватке места. */
export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

function migrate(raw: unknown): State {
  const s = raw as State;
  if (!s || s.version !== 1 || !Array.isArray(s.txs)) return emptyState();
  return { ...emptyState(), ...s, settings: { ...emptyState().settings, ...s.settings } };
}

const BACKUP_FORMAT = 'reserve-web-backup';

export function toBackup(state: State): string {
  return JSON.stringify({ format: BACKUP_FORMAT, exportedAt: new Date().toISOString(), state }, null, 1);
}

/** Проверяет резервную копию. Бросает ошибку с понятным текстом, если файл не подходит. */
export function fromBackup(text: string): State {
  let obj: { format?: string; state?: State };
  try {
    obj = JSON.parse(text);
  } catch {
    throw new Error('Это не резервная копия приложения или файл повреждён.');
  }
  if (obj.format !== BACKUP_FORMAT || !obj.state) throw new Error('Это не резервная копия приложения «Резерв».');
  const s = obj.state;
  if (s.version !== 1 || !Array.isArray(s.txs) || !Array.isArray(s.accounts) || !Array.isArray(s.imports)) throw new Error('Резервная копия повреждена.');
  const accIds = new Set(s.accounts.map((a) => a.id));
  if (s.txs.some((t) => !accIds.has(t.accountId) || !Number.isInteger(t.amount))) throw new Error('Резервная копия повреждена: операции ссылаются на несуществующие счета.');
  return migrate(s);
}
