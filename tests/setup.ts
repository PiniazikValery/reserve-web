import { DOMParser } from '@xmldom/xmldom';

// В браузере DOMParser встроен; в тестах на Node используем xmldom.
(globalThis as unknown as { DOMParser: unknown }).DOMParser = DOMParser;
