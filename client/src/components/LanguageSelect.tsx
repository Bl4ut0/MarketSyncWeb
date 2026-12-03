import { LANGUAGE_OPTIONS, getLanguagePreference, setLanguagePreference, t, useLanguage, type LanguagePreference } from '../i18n/index.js';

// Language picker for the site header. Changes apply at once; no reload needed.
export function LanguageSelect({
  onSelectPreference,
}: {
  onSelectPreference?: (next: LanguagePreference) => void | Promise<void>;
}) {
  useLanguage();
  const value = getLanguagePreference();
  return (
    <label className="ms-language-select">
      <span className="ms-visually-hidden">{t('LANGUAGE_LABEL')}</span>
      <select
        data-testid="language-select"
        value={value}
        onChange={(event) => {
          const next = event.target.value as LanguagePreference;
          setLanguagePreference(next);
          // Labels computed in memoized code only refresh on a fresh render, so the page reloads
          // once the choice is saved. Saving is awaited so the reload does not cancel it.
          void Promise.resolve(onSelectPreference?.(next)).catch(() => undefined).finally(() => window.location.reload());
        }}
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
