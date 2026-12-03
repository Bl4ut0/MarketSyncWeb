import {
  LANGUAGE_OPTIONS,
  getLanguagePreference,
  setLanguagePreference,
  subscribeLanguage,
} from "../../src/i18n/core.ts";
import { applyPageLanguage } from "./i18n.js";

// Builds the language picker inside container. Changes apply at once. The choice is stored
// under the React site's key, so it carries over between the two pages.
export function initLanguagePicker(container) {
  if (!container) return;

  const select = document.createElement("select");
  select.id = "helpLanguageSelect";
  select.dataset.i18nAria = "LANGUAGE_LABEL";

  const auto = new Option("", "auto");
  auto.dataset.i18n = "LANGUAGE_AUTO";
  select.append(auto);
  for (const option of LANGUAGE_OPTIONS) {
    select.append(new Option(option.name, option.code));
  }
  select.value = getLanguagePreference();

  select.addEventListener("change", () => {
    setLanguagePreference(select.value);
  });
  subscribeLanguage(() => {
    select.value = getLanguagePreference();
    applyPageLanguage();
  });

  container.prepend(select);
  applyPageLanguage(container);
}
