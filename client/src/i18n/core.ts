import {
  HTML_LANG,
  detectBrowserLanguage,
  isLanguagePreference,
  isWebLanguageCode,
  normalizeWebLanguageCode,
  type LanguageCode,
  type LanguagePreference,
} from '@marketsync/shared';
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
import type { MessageKey, Messages } from './types.js';

export type { LanguageCode, LanguagePreference, MessageKey, Messages } from './types.js';
export {
  HTML_LANG,
  detectBrowserLanguage,
  isLanguagePreference,
  isWebLanguageCode,
  normalizeWebLanguageCode,
};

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

// Shared by the React site and the Azeroth Experience page, so one choice applies to both.
export const STORAGE_KEY = 'marketsync.language';

function readStoredPreference(): LanguagePreference {
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (stored === 'auto' || isLanguageCode(stored)) return stored;
  } catch {
    // Storage can be blocked (private mode). Fall back to browser detection.
  }
  return 'auto';
}

function isLanguageCode(value: unknown): value is LanguageCode {
  return isWebLanguageCode(value) && Object.prototype.hasOwnProperty.call(MESSAGES, value);
}

function resolve(pref: LanguagePreference): LanguageCode {
  return pref === 'auto' ? detectBrowserLanguage() : pref;
}

function resolveDocumentTitleKey(): MessageKey {
  if (typeof window !== 'undefined') {
    const path = window.location?.pathname ?? '';
    if (path.startsWith('/azeroth') || path.includes('/azerothexperience')) return 'PAGE_TITLE_AZEROTH';
    if (path.startsWith('/harbor')) return 'PAGE_TITLE_HARBOR';
  }
  return 'PAGE_TITLE_CLASSIC';
}

function applyDocumentLanguage(code: LanguageCode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = HTML_LANG[code];
  const titleText = t(resolveDocumentTitleKey());
  if (titleText) document.title = titleText;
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

// Interpolates {var} placeholders inside a translated string.
export function fmt(key: MessageKey, vars?: Record<string, string | number>): string {
  let text = t(key);
  if (!vars) return text;
  for (const [name, value] of Object.entries(vars)) {
    text = text.replaceAll(`{${name}}`, String(value));
  }
  return text;
}
