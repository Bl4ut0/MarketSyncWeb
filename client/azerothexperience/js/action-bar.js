/* ==========================================================================
   BOTTOM HUD MODULE: Authentic Classic 1024x55 MainMenuBar
   - Exact Blizzard 4-tile order: [Band 3 (1-6), Band 2 (7-12), Band 1 (Micro), Band 0 (Bags)]
   - Supports filled spells AND authentic blank stone gryphon sockets (null entries)
   - Live XP bar status caption, Page 1/2 arrows, 8 Micro Buttons, Latency meter & 5 Bags
   ========================================================================== */
import {
  ACTION_BAR_PAGES,
  ICON,
  resolveBagIconSrc,
  SPELL_HOTKEYS,
  SPELL_SOCKET_X,
} from "./data.js";
import { formatCaptureFreshness, marketLabel } from "./live-engine.js";
import {
  BAG_KEYS,
  bus,
  getActiveHallMeta,
  getActivePartitionObj,
  getFlavorObj,
  isPunished,
  state,
} from "./state.js";
import { hideTooltip, moveTooltip, showSimpleTooltip, showSpellTooltip } from "./tooltip.js";
import { playSfx } from "./utils.js";
import { t } from "./i18n.js";

export function getActivePageSpells() {
  return ACTION_BAR_PAGES[state.actionPage] || ACTION_BAR_PAGES[0];
}

export function updateXpSyncLabel() {
  const el = document.getElementById("xpSyncLabel");
  if (!el) return;
  const fl = getFlavorObj();
  const part = getActivePartitionObj();
  const fresh = state.snapshotLoading
    ? t("MSG_LOADING_LIVE_SNAPSHOT")
    : formatCaptureFreshness(state.activeBlockMeta?.timestamp);
  el.textContent = `MarketSync · ${fl.short} · ${part.label} (${marketLabel(state.market)}) · ${fresh} · ${t("MSG_XP_HINTS")}`;
}

export function renderActionBarSpells() {
  const container = document.getElementById("actionBarSpells");
  const pageSpells = getActivePageSpells();
  container.innerHTML = "";

  SPELL_SOCKET_X.forEach((leftPx, idx) => {
    const sp = pageSpells[idx] || null;
    const hotkey = SPELL_HOTKEYS[idx];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.style.left = `${leftPx}px`;

    if (!sp) {
      btn.className = "spell-slot empty";
      btn.setAttribute("aria-label", t("MSG_EMPTY_SLOT", { key: hotkey }));
      btn.innerHTML = `<span class="spell-hotkey">${hotkey}</span>`;
      container.appendChild(btn);
      return;
    }

    btn.className = "spell-slot";
    btn.dataset.spell = sp.id;
    if (sp.market) {
      btn.dataset.market = sp.market;
      btn.setAttribute("aria-label", sp.name);
      btn.setAttribute("aria-keyshortcuts", hotkey);
    }
    btn.innerHTML = `
      <img class="spell-ico" src="${sp.iconUrl || ICON(sp.icon)}" alt="${sp.market ? "" : sp.name}" draggable="false" />
      <span class="spell-hotkey">${hotkey}</span>
      <span class="spell-tag">${sp.tag}</span>
    `;
    btn.addEventListener("click", () => bus.emit("spell:cast", sp.id));
    btn.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "touch") return;
      const tooltip = btn.getAttribute("aria-disabled") === "true"
        ? { ...sp, desc: t("MSG_MARKET_UNAVAILABLE") }
        : sp;
      showSpellTooltip(tooltip, hotkey, e);
    });
    btn.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") moveTooltip(e); });
    btn.addEventListener("pointerleave", hideTooltip);
    container.appendChild(btn);
  });

  const pageNumEl = document.getElementById("actionBarPageNum");
  if (pageNumEl) pageNumEl.textContent = String(state.actionPage + 1);
  updateActionBarActiveStates();
}

export function updateActionBarActiveStates() {
  const activeMap = {
    ah: state.windows.ah && state.tab === "browse",
    prof: state.windows.prof,
    analytics: state.windows.ah && state.tab === "auctions",
    deals: state.windows.deals,
    bids: state.windows.ah && state.tab === "bids",
    sfx: state.soundOn,
  };
  document.querySelectorAll(".spell-slot[data-spell]").forEach((el) => {
    const market = el.dataset.market;
    const active = !isPunished() && (market ? market === state.market : Boolean(activeMap[el.dataset.spell]));
    el.classList.toggle("active", active);
    if (market) {
      el.setAttribute("aria-pressed", String(active));
      el.setAttribute("aria-disabled", String(!state.availableMarkets.includes(market)));
    }
  });
}

export function syncActionBarBagIcons() {
  for (const key of BAG_KEYS) {
    const img = document.querySelector(`.bag-slot-btn[data-bag="${key}"] img`);
    if (img) {
      img.src = resolveBagIconSrc(key, state.bagIcons?.[key], state.bags[key]?.defaultIcon);
    }
  }
}

export function syncActionBarFaction() {
  const hall = getActiveHallMeta();
  document.getElementById("endCapLeft").src = hall.endcap;
  document.getElementById("endCapRight").src = hall.endcap;
  updateActionBarActiveStates();
  updateXpSyncLabel();
}

function cycleActionPage(delta) {
  const total = ACTION_BAR_PAGES.length;
  state.actionPage = (state.actionPage + delta + total) % total;
  playSfx("click");
  renderActionBarSpells();
}

export function initActionBar() {
  renderActionBarSpells();
  updateXpSyncLabel();
  syncActionBarBagIcons();

  document.getElementById("actionPageUpBtn").addEventListener("click", () => cycleActionPage(-1));
  document.getElementById("actionPageDownBtn").addEventListener("click", () => cycleActionPage(1));

  document.querySelectorAll(".micro-btn[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => bus.emit("spell:cast", btn.dataset.action));
  });

  document.querySelectorAll(".bag-slot-btn").forEach((btn) => {
    btn.addEventListener("click", () => bus.emit("bag:select", btn.dataset.bag || "backpack"));
  });

  const latHit = document.getElementById("actionBarLatencyHit");
  if (latHit) {
    latHit.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "touch") return;
      showSimpleTooltip(
        t("MSG_LIVE_ENGINE_TITLE"),
        "#1eff00",
        [
          t("MSG_FLAVOR_LINE", { value: getFlavorObj().name }),
          t("MSG_PARTITION_LINE", { value: getActivePartitionObj().label }),
          t("MSG_MARKET_LINE", { value: marketLabel(state.market) }),
          t("MSG_STATUS_LINE", { value: state.snapshotLoading ? t("MSG_LOADING") : formatCaptureFreshness(state.activeBlockMeta?.timestamp) }),
        ],
        t("MSG_LIVE_ENGINE_NOTE"),
        e
      );
    });
    latHit.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") moveTooltip(e); });
    latHit.addEventListener("pointerleave", hideTooltip);
  }

  bus.on("windows:changed", updateActionBarActiveStates);
  bus.on("tab:changed", updateActionBarActiveStates);
  bus.on("sfx:changed", updateActionBarActiveStates);
  bus.on("bagIcons:changed", syncActionBarBagIcons);
  bus.on("bag:changed", syncActionBarBagIcons);
  bus.on("account:changed", syncActionBarBagIcons);
  bus.on("faction:changed", syncActionBarFaction);
  bus.on("scene:changed", syncActionBarFaction);
  bus.on("market:changed", () => {
    updateActionBarActiveStates();
    updateXpSyncLabel();
  });
  bus.on("snapshot:loading", updateXpSyncLabel);
  bus.on("snapshot:ready", () => {
    syncActionBarFaction();
    updateXpSyncLabel();
  });
  bus.on("realm:changed", updateXpSyncLabel);
}
