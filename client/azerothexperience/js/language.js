import {
  LANGUAGE_OPTIONS,
  STORAGE_KEY,
  getLanguagePreference,
  setLanguagePreference,
  subscribeLanguage,
} from "../../src/i18n/core.ts";
import { isOAuth, saveCloudPreferencesNow } from "./account.js";
import { applyPageLanguage } from "./i18n.js";

// Both menus share the preference with the React site.
export function initLanguagePickers() {
  const selects = [];
  for (const container of document.querySelectorAll("[data-language-picker]")) {
    const select = document.createElement("select");
    select.id = container.dataset.languagePicker;
    select.dataset.i18nAria = "LANGUAGE_LABEL";

    const auto = new Option("", "auto");
    auto.dataset.i18n = "LANGUAGE_AUTO";
    select.append(auto);
    for (const option of LANGUAGE_OPTIONS) {
      select.append(new Option(option.name, option.code));
    }
    select.value = getLanguagePreference();
    select.addEventListener("change", async () => {
      const preference = select.value;
      setLanguagePreference(preference);
      if (isOAuth()) {
        try {
          await saveCloudPreferencesNow();
        } catch {
          // Non-fatal: localStorage choice still applies.
        }
      }
      // Reload the script-rendered windows once the choice will survive a reload.
      try {
        if (localStorage.getItem(STORAGE_KEY) === preference) window.location.reload();
      } catch {
        // Keep the language active in this page when storage is unavailable.
      }
    });
    container.append(select);
    applyPageLanguage(container);
    selects.push(select);
  }
  subscribeLanguage(() => {
    for (const select of selects) select.value = getLanguagePreference();
    applyPageLanguage();
  });
}
