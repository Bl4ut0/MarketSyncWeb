/**
 * Shared language and locale mapping helpers for MarketSyncWeb client, worker, and server.
 */

export const WEB_LANGUAGE_CODES = [
  'enUS',
  'deDE',
  'frFR',
  'esES',
  'esMX',
  'itIT',
  'ptBR',
  'ruRU',
  'koKR',
  'zhCN',
  'zhTW',
  'jaJP',
  'plPL',
  'trTR',
  'pirate',
] as const;

export type LanguageCode = (typeof WEB_LANGUAGE_CODES)[number];
export type LanguagePreference = 'auto' | LanguageCode;

const LANGUAGE_SET = new Set<string>(WEB_LANGUAGE_CODES);

export const WOW_CLIENT_LOCALES = [
  'en_US',
  'en_GB',
  'de_DE',
  'fr_FR',
  'es_ES',
  'es_MX',
  'it_IT',
  'pt_BR',
  'ru_RU',
  'ko_KR',
  'zh_CN',
  'zh_TW',
] as const;

export const HTML_LANG: Record<LanguageCode, string> = {
  enUS: 'en-US',
  deDE: 'de-DE',
  frFR: 'fr-FR',
  esES: 'es-ES',
  esMX: 'es-MX',
  itIT: 'it-IT',
  ptBR: 'pt-BR',
  ruRU: 'ru-RU',
  koKR: 'ko-KR',
  zhCN: 'zh-CN',
  zhTW: 'zh-TW',
  jaJP: 'ja-JP',
  plPL: 'pl-PL',
  trTR: 'tr-TR',
  pirate: 'en-US',
};

const BLIZZARD_LOCALE_BY_CODE: Record<LanguageCode, string> = {
  enUS: 'en_US',
  deDE: 'de_DE',
  frFR: 'fr_FR',
  esES: 'es_ES',
  esMX: 'es_MX',
  itIT: 'it_IT',
  ptBR: 'pt_BR',
  ruRU: 'ru_RU',
  koKR: 'ko_KR',
  zhCN: 'zh_CN',
  zhTW: 'zh_TW',
  // Non-WoW client locales safely fall back to English for Blizzard Game Data APIs.
  jaJP: 'en_US',
  plPL: 'en_US',
  trTR: 'en_US',
  pirate: 'en_US',
};

const WOWHEAD_LOCALE_BY_CODE: Record<LanguageCode, string> = {
  enUS: '',
  deDE: 'de',
  frFR: 'fr',
  esES: 'es',
  esMX: 'mx',
  itIT: 'it',
  ptBR: 'pt',
  ruRU: 'ru',
  koKR: 'ko',
  zhCN: 'cn',
  zhTW: 'tw',
  jaJP: '',
  plPL: '',
  trTR: '',
  pirate: '',
};

const CATALOG_LOCALE_BY_CODE: Partial<Record<LanguageCode, LanguageCode>> = {
  deDE: 'deDE',
  frFR: 'frFR',
  esES: 'esES',
  esMX: 'esMX',
  itIT: 'itIT',
  ptBR: 'ptBR',
  ruRU: 'ruRU',
  koKR: 'koKR',
  zhCN: 'zhCN',
  zhTW: 'zhTW',
};

// Browser language tags mapped to a translation. Full tags are tried before the base tag.
export const BROWSER_TAGS: Record<string, LanguageCode> = {
  en: 'enUS',
  de: 'deDE',
  fr: 'frFR',
  es: 'esES',
  'es-mx': 'esMX',
  'es-419': 'esMX',
  it: 'itIT',
  pt: 'ptBR',
  ru: 'ruRU',
  ko: 'koKR',
  zh: 'zhCN',
  'zh-hans': 'zhCN',
  'zh-cn': 'zhCN',
  'zh-sg': 'zhCN',
  'zh-hant': 'zhTW',
  'zh-tw': 'zhTW',
  'zh-hk': 'zhTW',
  'zh-mo': 'zhTW',
  ja: 'jaJP',
  pl: 'plPL',
  tr: 'trTR',
};

export function isWebLanguageCode(value: unknown): value is LanguageCode {
  return typeof value === 'string' && LANGUAGE_SET.has(value);
}

export function isLanguagePreference(value: unknown): value is LanguagePreference {
  return value === 'auto' || isWebLanguageCode(value);
}

export function normalizeWebLanguageCode(raw?: string | null): LanguageCode {
  if (!raw) return 'enUS';
  const trimmed = raw.trim();
  if (isWebLanguageCode(trimmed)) return trimmed;
  const compact = trimmed.replace('_', '-').toLowerCase();
  if (compact === 'en-gb') return 'enUS';
  if (compact.startsWith('zh-hant')) return 'zhTW';
  if (compact.startsWith('zh-hans')) return 'zhCN';
  const mapped = BROWSER_TAGS[compact] ?? BROWSER_TAGS[compact.split('-')[0] ?? ''];
  return mapped ?? 'enUS';
}

function readNavigatorLanguages(): readonly string[] {
  const nav = (globalThis as { navigator?: { languages?: readonly string[]; language?: string } }).navigator;
  if (!nav) return [];
  if (Array.isArray(nav.languages) && nav.languages.length > 0) return nav.languages;
  return nav.language ? [nav.language] : [];
}

export function detectBrowserLanguage(
  languages: readonly string[] = readNavigatorLanguages(),
): LanguageCode {
  for (const raw of languages) {
    const tag = String(raw ?? '').toLowerCase();
    if (!tag) continue;
    const full = BROWSER_TAGS[tag];
    if (full) return full;
    if (tag.startsWith('zh-hant-')) return 'zhTW';
    if (tag.startsWith('zh-hans-')) return 'zhCN';
    const base = BROWSER_TAGS[tag.split('-')[0] ?? ''];
    if (base) return base;
  }
  return 'enUS';
}

export function toIntlLocale(lang?: string | null): string {
  return HTML_LANG[normalizeWebLanguageCode(lang)];
}

export function toBlizzardLocale(lang?: string | null): string {
  if (lang && /^en[_-]gb$/i.test(lang.trim())) return 'en_GB';
  return BLIZZARD_LOCALE_BY_CODE[normalizeWebLanguageCode(lang)];
}

export function toWowheadLocale(lang?: string | null): string {
  return WOWHEAD_LOCALE_BY_CODE[normalizeWebLanguageCode(lang)];
}

export function toCatalogLocaleCode(lang?: string | null): LanguageCode | null {
  return CATALOG_LOCALE_BY_CODE[normalizeWebLanguageCode(lang)] ?? null;
}

export function normalizeTooltipCacheLocale(lang?: string | null): string {
  // Saved tooltips carry the cache code itself ('tw', 'cn', 'mx'), which is not a language code.
  // Reading it as one gave English and put foreign tooltips in the English cache.
  if (lang && (lang === 'en' || Object.values(WOWHEAD_LOCALE_BY_CODE).includes(lang))) return lang;
  return toWowheadLocale(lang) || 'en';
}

/**
 * Strips combining diacritical marks after NFD normalization and lowercases for
 * accent-insensitive matching in localized item search.
 */
export function foldDiacritics(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
