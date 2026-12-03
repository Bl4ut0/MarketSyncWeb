import { t as translate } from "../../src/i18n/core.ts";

// The page's translation adapter. Strings come from the website's locale files
// (client/src/i18n/locales), through the same keys the React site uses. English is the fallback.
//
// Markup opts in with attributes:
//   data-i18n="KEY"          sets the element's text
//   data-i18n-html="KEY"     sets the element's HTML (translations may contain <strong>; they are our own strings)
//   data-i18n-title="KEY"    sets the title attribute
//   data-i18n-aria="KEY"     sets the aria-label attribute
//   data-i18n-placeholder="KEY"  sets the placeholder attribute
// A {name} in a translation is replaced from the vars argument, or from data-count for "count".
// Only mark elements that the page scripts do not rewrite, or a language change will overwrite them.

export function t(key, vars = {}) {
  let text = translate(key);
  if (text === undefined || text === null) return key;
  for (const [name, value] of Object.entries(vars)) {
    text = text.replaceAll(`{${name}}`, String(value));
  }
  return text;
}

export function applyPageLanguage(root = document) {
  for (const el of root.querySelectorAll("[data-i18n]")) {
    const vars = el.dataset.count ? { count: el.dataset.count } : {};
    el.textContent = t(el.dataset.i18n, vars);
  }
  for (const el of root.querySelectorAll("[data-i18n-html]")) {
    el.innerHTML = t(el.dataset.i18nHtml);
  }
  for (const el of root.querySelectorAll("[data-i18n-title]")) {
    el.title = t(el.dataset.i18nTitle);
  }
  for (const el of root.querySelectorAll("[data-i18n-aria]")) {
    el.setAttribute("aria-label", t(el.dataset.i18nAria));
  }
  for (const el of root.querySelectorAll("[data-i18n-placeholder]")) {
    el.setAttribute("placeholder", t(el.dataset.i18nPlaceholder));
  }
}
