import { bringToFront, layoutHUD, makeDraggable } from "./layout.js";
import { isPunished, state } from "./state.js";
import { bindTabKeys, playSfx } from "./utils.js";

function showHelpTab(id) {
  const tabs = document.querySelectorAll("#helpTabs [data-help-tab]");
  for (const tab of tabs) {
    const selected = tab.dataset.helpTab === id;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    document.getElementById(tab.getAttribute("aria-controls")).hidden = !selected;
  }
  document.querySelector(".project-help-content").scrollTop = 0;
  document.querySelector('#helpTabs [aria-selected="true"]')?.focus();
}

export function closeHelpWindow() {
  const shell = document.getElementById("helpWindowShell");
  const trigger = document.querySelector('[data-action="help"]');
  if (shell.hidden) return;
  const hadFocus = shell.contains(document.activeElement);
  shell.hidden = true;
  trigger.setAttribute("aria-expanded", "false");
  if (hadFocus && !isPunished()) trigger.focus();
}

export function toggleHelpWindow() {
  if (isPunished() || state.account.screen !== "world") return;
  const shell = document.getElementById("helpWindowShell");
  if (!shell.hidden) {
    closeHelpWindow();
  } else {
    shell.hidden = false;
    bringToFront("help");
    layoutHUD();
    document.querySelector('[data-action="help"]').setAttribute("aria-expanded", "true");
    document.querySelector('#helpTabs [aria-selected="true"]').focus();
  }
  playSfx("tab");
}

export function initHelpWindow() {
  const shell = document.getElementById("helpWindowShell");
  const tabs = document.getElementById("helpTabs");
  makeDraggable("helpDragHandle", "helpWindowShell", "help");
  bindTabKeys(tabs);
  document.getElementById("helpCloseBtn").addEventListener("click", closeHelpWindow);
  shell.addEventListener("click", (event) => {
    const control = event.target.closest("[data-help-tab], [data-open-help-tab]");
    if (!control) return;
    showHelpTab(control.dataset.helpTab || control.dataset.openHelpTab);
    playSfx("click");
  });
}
