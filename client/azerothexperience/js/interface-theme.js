import { bus } from "./state.js";

const THEME_KEY = "marketsync:azeroth-interface-theme";

export function initInterfaceTheme() {
  const controls = document.querySelectorAll("[data-interface-theme-select]");
  const applyTheme = (value) => {
    const theme = value === "legacy" ? "legacy" : "forever";
    const changed = document.documentElement.dataset.interfaceTheme !== theme;
    document.documentElement.dataset.interfaceTheme = theme;
    for (const control of controls) control.value = theme;
    if (changed) bus.emit("interface:changed", theme);
    return theme;
  };

  let savedTheme = null;
  try { savedTheme = localStorage.getItem(THEME_KEY); } catch { /* Storage may be disabled. */ }
  applyTheme(savedTheme);

  for (const control of controls) {
    control.addEventListener("change", () => {
      const theme = applyTheme(control.value);
      try { localStorage.setItem(THEME_KEY, theme); } catch { /* Keep the choice for this page. */ }
    });
  }
}
