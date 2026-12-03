import { enUS } from './locales/enUS.js';
import { deDE } from './locales/deDE.js';
import { frFR } from './locales/frFR.js';
import { esES } from './locales/esES.js';
import { esMX } from './locales/esMX.js';
import { itIT } from './locales/itIT.js';
import { ptBR } from './locales/ptBR.js';
import { ruRU } from './locales/ruRU.js';
import { koKR } from './locales/koKR.js';
import { zhCN } from './locales/zhCN.js';
import { zhTW } from './locales/zhTW.js';
import { jaJP } from './locales/jaJP.js';
import { plPL } from './locales/plPL.js';
import { trTR } from './locales/trTR.js';
import { pirate } from './locales/pirate.js';
import type { LanguageCode, MessageKey, Messages } from './types.js';

export type { LanguageCode, MessageKey, Messages } from './types.js';

// Plain (non-React) language state. Shared by the React site and the Azeroth Experience page,
// which is why it lives apart from the React hook in index.ts. Keep it free of React imports.

// The website's translation files. One per language; see docs/LANGUAGES.md.
export const MESSAGES: Record<LanguageCode, Messages> = {
  enUS, deDE, frFR, esES, esMX, itIT, ptBR, ruRU, koKR, zhCN, zhTW, jaJP, plPL, trTR, pirate,
};

// Names are written in each language so a speaker can find theirs.
export const LANGUAGE_OPTIONS: ReadonlyArray<{ code: LanguageCode; name: string }> = [
  { code: 'enUS', name: 'English' },
  { code: 'deDE', name: 'Deutsch' },
  { code: 'frFR', name: 'Français' },
  { code: 'esES', name: 'Español (España)' },
  { code: 'esMX', name: 'Español (Latinoamérica)' },
  { code: 'itIT', name: 'Italiano' },
  { code: 'ptBR', name: 'Português (Brasil)' },
  { code: 'ruRU', name: 'Русский' },
  { code: 'koKR', name: '한국어' },
  { code: 'zhCN', name: '简体中文' },
  { code: 'zhTW', name: '繁體中文' },
  { code: 'jaJP', name: '日本語' },
  { code: 'plPL', name: 'Polski' },
  { code: 'trTR', name: 'Türkçe' },
  { code: 'pirate', name: 'Pirate (English)' },
];

// BCP 47 tag set on <html lang> so screen readers and hyphenation follow the language.
const HTML_LANG: Record<LanguageCode, string> = {
  enUS: 'en-US', deDE: 'de-DE', frFR: 'fr-FR', esES: 'es-ES', esMX: 'es-MX', itIT: 'it-IT',
  ptBR: 'pt-BR', ruRU: 'ru-RU', koKR: 'ko-KR', zhCN: 'zh-CN', zhTW: 'zh-TW', jaJP: 'ja-JP',
  plPL: 'pl-PL', trTR: 'tr-TR', pirate: 'en-US',
};

// Browser language tags mapped to a translation. Full tags are tried before the base tag.
const BROWSER_TAGS: Record<string, LanguageCode> = {
  en: 'enUS', de: 'deDE', fr: 'frFR', es: 'esES', 'es-mx': 'esMX', 'es-419': 'esMX',
  it: 'itIT', pt: 'ptBR', ru: 'ruRU', ko: 'koKR', zh: 'zhCN', 'zh-cn': 'zhCN', 'zh-sg': 'zhCN',
  'zh-tw': 'zhTW', 'zh-hk': 'zhTW', 'zh-mo': 'zhTW', ja: 'jaJP', pl: 'plPL', tr: 'trTR',
};

// Shared by the React site and the Azeroth Experience page, so one choice applies to both.
export const STORAGE_KEY = 'marketsync.language';

export function detectBrowserLanguage(
  languages: readonly string[] = typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : [],
): LanguageCode {
  for (const raw of languages) {
    const tag = String(raw ?? '').toLowerCase();
    if (!tag) continue;
    const full = BROWSER_TAGS[tag];
    if (full) return full;
    const base = BROWSER_TAGS[tag.split('-')[0] ?? ''];
    if (base) return base;
  }
  return 'enUS';
}

export type LanguagePreference = 'auto' | LanguageCode;

function isLanguageCode(value: unknown): value is LanguageCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MESSAGES, value);
}

function readStoredPreference(): LanguagePreference {
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (stored === 'auto' || isLanguageCode(stored)) return stored;
  } catch {
    // Storage can be blocked (private mode). Fall back to browser detection.
  }
  return 'auto';
}

function resolve(pref: LanguagePreference): LanguageCode {
  return pref === 'auto' ? detectBrowserLanguage() : pref;
}

function applyDocumentLanguage(code: LanguageCode): void {
  if (typeof document !== 'undefined') document.documentElement.lang = HTML_LANG[code];
}

let preference: LanguagePreference = readStoredPreference();
let active: LanguageCode = resolve(preference);
const listeners = new Set<() => void>();
applyDocumentLanguage(active);

export function getLanguagePreference(): LanguagePreference {
  return preference;
}

export function getActiveLanguage(): LanguageCode {
  return active;
}

// Saves the choice and tells every subscriber (React components or page code) to redraw.
export function setLanguagePreference(next: LanguagePreference): void {
  preference = next === 'auto' || isLanguageCode(next) ? next : 'auto';
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Not persisted; the choice still applies for this page view.
  }
  active = resolve(preference);
  applyDocumentLanguage(active);
  listeners.forEach((listener) => listener());
}

// Calls listener after every language change. Returns the unsubscribe function.
export function subscribeLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Text for a key in the active language, falling back to English for any key a locale lacks.
export function t(key: MessageKey): string {
  return MESSAGES[active][key] ?? enUS[key];
}
