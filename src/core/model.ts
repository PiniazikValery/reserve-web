/** Как учитывается операция. Только EXPENSE/REFUND влияют на «потрачено», INCOME — на доход. */
export type Kind = 'EXPENSE' | 'INCOME' | 'REFUND' | 'TRANSFER' | 'SAVINGS' | 'EXCHANGE';
export type Status = 'COMPLETED' | 'PENDING' | 'REVERTED';
export type RowState = 'COMPLETED' | 'PENDING' | 'REVERTED' | 'DECLINED';

export interface Account {
  id: number;
  /** Ключ выписки: «swedbank|LT12…|EUR», «revolut|Current|EUR», «manual». */
  key: string;
  name: string;
  currency: string;
  savings: boolean;
  createdByImport?: number;
}

export interface Tx {
  id: number;
  accountId: number;
  /** null — добавлена вручную. */
  importId: number | null;
  externalId?: string;
  /** Отпечаток для поиска дублей без ID. Не уникален: одинаковые покупки в один день — разные операции. */
  fingerprint: string;
  /** ISO-дата операции, определяет месяц. */
  date: string;
  started?: string;
  hasTime: boolean;
  /** Влияние на остаток в центах, включая комиссию. Отрицательное — списание. */
  amount: number;
  /** Часть amount, являющаяся комиссией (≥ 0). */
  fee: number;
  currency: string;
  description: string;
  counterparty?: string;
  bankType?: string;
  status: Status;
  kind: Kind;
  kindManual: boolean;
  supersededBy?: number;
  linkedId?: number;
  excluded: boolean;
  createdAt: number;
}

export interface ImportBatch {
  id: number;
  fileName: string;
  fileHash: string;
  formatTitle: string;
  importedAt: number;
  periodFrom?: string;
  periodTo?: string;
  newCount: number;
  duplicateCount: number;
  skippedCount: number;
  errorCount: number;
  status: 'ACTIVE' | 'UNDONE';
  undoneAt?: number;
  /** Уже загруженные операции, которые есть и в этом файле: при отмене более раннего импорта они переходят сюда. */
  matched: number[];
}

export interface SavingsGoal {
  /** Действует с месяца «2026-11». */
  from: string;
  amount: number;
}

export interface Settings {
  savingsGoals: SavingsGoal[];
  ownNames: string[];
  savedMappings: { signature: string; mappingJson: string }[];
}

export interface State {
  version: 1;
  nextId: number;
  accounts: Account[];
  txs: Tx[];
  imports: ImportBatch[];
  settings: Settings;
}

export const BEGINNING = '2000-01';

export function emptyState(): State {
  return {
    version: 1,
    nextId: 1,
    accounts: [],
    txs: [],
    imports: [],
    settings: { savingsGoals: [{ from: BEGINNING, amount: 0 }], ownNames: [], savedMappings: [] },
  };
}

/** Распознанная строка выписки (до сохранения). */
export interface ParsedRow {
  line: number;
  /** Счёт внутри файла: номер счёта/IBAN или продукт Revolut + валюта. */
  groupKey: string;
  groupLabel: string;
  institution: string;
  savingsAccount: boolean;
  externalId?: string;
  bankType?: string;
  /** «2026-10-03T18:30:00» или «2026-10-03T00:00:00». */
  started: string;
  completed?: string;
  hasTime: boolean;
  description: string;
  counterparty?: string;
  /** Сумма как в выписке (со знаком), без отдельной комиссии. */
  amount: number;
  fee: number;
  /** Итоговое влияние на остаток. */
  total: number;
  currency: string;
  state: RowState;
  balanceAfter?: number;
  raw: string;
}

export type IssueLevel = 'ERROR' | 'SKIPPED' | 'WARNING';

export interface RowIssue {
  line: number;
  level: IssueLevel;
  message: string;
  raw?: string;
}

export type DecisionType = 'DATE_ORDER' | 'DECIMAL_SEP' | 'FEE_MODE';

export interface Decision {
  type: DecisionType;
  question: string;
  explanation: string;
  options: [string, string][];
  selected: string | null;
  blocking: boolean;
}

export const KIND_TITLES: Record<Kind, string> = {
  EXPENSE: 'Трата',
  REFUND: 'Возврат покупки',
  INCOME: 'Доход',
  TRANSFER: 'Перевод себе — не трата',
  SAVINGS: 'В накопления — не трата',
  EXCHANGE: 'Обмен валют — не трата',
};

export const KIND_SHORT: Record<Kind, string> = {
  EXPENSE: 'трата',
  REFUND: 'возврат',
  INCOME: 'доход',
  TRANSFER: 'перевод себе',
  SAVINGS: 'в накопления',
  EXCHANGE: 'обмен валют',
};
