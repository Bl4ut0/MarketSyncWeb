import type { enUS } from './locales/enUS.js';

// Every message key the site uses. Keys come from the English file, so
// adding a key there makes TypeScript require it in every other locale.
export type MessageKey = keyof typeof enUS;

// A full translation: every key, no extras. Used by each locale file.
export type Messages = Record<MessageKey, string>;

export type LanguageCode =
  | 'enUS' | 'deDE' | 'frFR' | 'esES' | 'esMX' | 'itIT' | 'ptBR' | 'ruRU'
  | 'koKR' | 'zhCN' | 'zhTW' | 'jaJP' | 'plPL' | 'trTR' | 'pirate';
