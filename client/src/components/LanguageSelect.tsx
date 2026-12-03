import { LANGUAGE_OPTIONS, getLanguagePreference, setLanguagePreference, t, useLanguage, type LanguagePreference } from '../i18n/index.js';

// Language picker for the site header. Changes apply at once; no reload needed.
export function LanguageSelect() {
  useLanguage();
  const value = getLanguagePreference();
  return (
    <label className="ms-language-select">
      <span className="ms-visually-hidden">{t('LANGUAGE_LABEL')}</span>
      <select
        data-testid="language-select"
        value={value}
        onChange={(event) => setLanguagePreference(event.target.value as LanguagePreference)}
        aria-label={t('LANGUAGE_LABEL')}
      >
        <option value="auto">{t('LANGUAGE_AUTO')}</option>
        {LANGUAGE_OPTIONS.map((option) => (
          <option key={option.code} value={option.code}>
            {option.name}
          </option>
        ))}
      </select>
    </label>
  );
}
