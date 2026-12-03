import { describe, expect, it } from 'vitest';
import {
  LANGUAGE_OPTIONS,
  MESSAGES,
  detectBrowserLanguage,
  getActiveLanguage,
  getLanguagePreference,
  setLanguagePreference,
  t,
} from '../src/i18n/index.js';
import { enUS } from '../src/i18n/locales/enUS.js';

describe('website translations', () => {
  const englishKeys = Object.keys(enUS).sort();

  it('every locale defines every English key and nothing else', () => {
    for (const [code, messages] of Object.entries(MESSAGES)) {
      expect(Object.keys(messages).sort(), `locale ${code}`).toEqual(englishKeys);
      for (const key of englishKeys) {
        const text = (messages as Record<string, string>)[key];
        expect(typeof text === 'string' && text.length > 0, `${code}.${key} is empty`).toBe(true);
      }
    }
  });

  it('settings list and locale files agree', () => {
    const offered = LANGUAGE_OPTIONS.map((option) => option.code).sort();
    expect(offered).toEqual(Object.keys(MESSAGES).sort());
  });

  it('maps browser languages to the closest translation', () => {
    expect(detectBrowserLanguage(['zh-TW', 'en'])).toBe('zhTW');
    expect(detectBrowserLanguage(['zh-HK'])).toBe('zhTW');
    expect(detectBrowserLanguage(['zh-CN'])).toBe('zhCN');
    expect(detectBrowserLanguage(['es-MX'])).toBe('esMX');
    expect(detectBrowserLanguage(['es-419'])).toBe('esMX');
    expect(detectBrowserLanguage(['es-ES'])).toBe('esES');
    expect(detectBrowserLanguage(['pt-PT'])).toBe('ptBR');
    expect(detectBrowserLanguage(['ko-KR'])).toBe('koKR');
    expect(detectBrowserLanguage(['de-AT'])).toBe('deDE');
    expect(detectBrowserLanguage(['ja'])).toBe('jaJP');
    expect(detectBrowserLanguage(['xx-YY'])).toBe('enUS');
    expect(detectBrowserLanguage([])).toBe('enUS');
  });

  it('switches the active language and falls back to English', () => {
    const before = getLanguagePreference();
    try {
      setLanguagePreference('pirate');
      expect(getActiveLanguage()).toBe('pirate');
      expect(t('NAV_ALERTS')).toBe(MESSAGES.pirate.NAV_ALERTS);
      setLanguagePreference('deDE');
      expect(t('NAV_ANALYTICS')).toBe('Analyse');
      setLanguagePreference('not-a-language' as 'auto');
      expect(getLanguagePreference()).toBe('auto');
    } finally {
      setLanguagePreference(before);
    }
  });
});
