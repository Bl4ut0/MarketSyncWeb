import { describe, expect, it } from 'vitest';
import {
  HTML_LANG,
  WEB_LANGUAGE_CODES,
  detectBrowserLanguage,
  foldDiacritics,
  normalizeTooltipCacheLocale,
  normalizeWebLanguageCode,
  parseCopper,
  toBlizzardLocale,
  toCatalogLocaleCode,
  toIntlLocale,
  toWowheadLocale,
} from '@marketsync/shared';

describe('shared locale helpers & localized copper parsing', () => {
  it('maps every supported web language code consistently', () => {
    for (const code of WEB_LANGUAGE_CODES) {
      expect(normalizeWebLanguageCode(code)).toBe(code);
      expect(HTML_LANG[code]).toBeTruthy();
      expect(toIntlLocale(code)).toBe(HTML_LANG[code]);
      expect(toBlizzardLocale(code)).toMatch(/^[a-z]{2}_[A-Z]{2}$/);
    }
    expect(toWowheadLocale('frFR')).toBe('fr');
    expect(toWowheadLocale('zhTW')).toBe('tw');
    expect(toWowheadLocale('jaJP')).toBe('');
    expect(normalizeTooltipCacheLocale('frFR')).toBe('fr');
    expect(normalizeTooltipCacheLocale('jaJP')).toBe('en');
    expect(toCatalogLocaleCode('frFR')).toBe('frFR');
    expect(toCatalogLocaleCode('enUS')).toBeNull();
    expect(toBlizzardLocale('en_GB')).toBe('en_GB');
  });

  it('normalizes browser tags and detects preferred languages', () => {
    expect(normalizeWebLanguageCode('fr_FR')).toBe('frFR');
    expect(normalizeWebLanguageCode('zh-Hant-TW')).toBe('zhTW');
    expect(normalizeWebLanguageCode('en-GB')).toBe('enUS');
    expect(detectBrowserLanguage(['fr-CA', 'en-US'])).toBe('frFR');
    expect(detectBrowserLanguage(['es-419'])).toBe('esMX');
    expect(detectBrowserLanguage(['zh-Hant-MO'])).toBe('zhTW');
    expect(detectBrowserLanguage(['unknown-XX'])).toBe('enUS');
  });

  it('folds combining diacritics for accent-insensitive item search', () => {
    expect(foldDiacritics('Épée éternelle de l’ombre')).toBe('epee eternelle de l’ombre');
    expect(foldDiacritics('Tränke & Elixiere')).toBe('tranke & elixiere');
    expect(foldDiacritics('Poción de maná sublime')).toBe('pocion de mana sublime');
  });

  it('parses localized single-comma decimals and thousands grouping cleanly', () => {
    expect(parseCopper('4,5g')).toBe(45000);
    expect(parseCopper('1.000,5g')).toBe(10005000);
    expect(parseCopper('9,999,999g 99s 99c')).toBe(99999999999);
    expect(parseCopper('1,25s')).toBe(125);
    expect(parseCopper('4g 50s 5c')).toBe(45005);
  });
});
