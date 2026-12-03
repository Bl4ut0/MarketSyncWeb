/* ==========================================================================
   GAME MENU, SCENE PICKER, BAG CUSTOMIZER, ALL-GAME ITEM SEARCH & ADMIN PANEL
   ========================================================================== */
import {
  ANNOUNCEMENT_CATEGORIES,
  DEFAULT_ITEM_ICON,
  formatCharacterDisplayName,
  getItemIconUrl,
  resolveItemMetadata,
  SEED_ITEM_CATALOG,
} from "@marketsync/shared";
import {
  apiRequest,
  getActiveCharacter,
  isGuest,
  isOAuth,
  logoutAccount,
  promptLoginModal,
  saveCloudPreferencesNow,
  upgradeWithBattlenet,
} from "./account.js";
import {
  BAG_ICON_PRESETS,
  BAG_TYPE_PRESETS,
  getSceneObj,
  GM_ICON,
  GM_ISLAND,
  GM_ITEM,
  QUALITY_COLOR,
  resolveBagIconSrc,
} from "./data.js";
import { localizeCatalogLabel } from "../../src/i18n/catalogLabels.ts";
import { getLocaleBcp47 } from "../../src/i18n/format.ts";
import { openGlueScreen } from "./glue-screens.js";
import { t } from "./i18n.js";
import { initInterfaceTheme } from "./interface-theme.js";
import { bringToFront, layoutHUD, makeDraggable, syncWindowVisibility } from "./layout.js";
import { resolveItemIconSrc, snapshotClient } from "./live-engine.js";
import {
  applyBagIconsToState,
  applyBagPresetToState,
  BAG_KEYS,
  bus,
  findLoadedItemById,
  findLoadedItemByName,
  getFlavorObj,
  isAdminUser,
  isPunished,
  isSuperAdmin,
  state,
} from "./state.js";
import { bindTabKeys, formatMoneyHTML, playSfx } from "./utils.js";
import { addToActiveBag } from "./win-backpack.js";

const POPULAR_SEED_IDS = [
  13468, 12360, 13512, 13510, 14551, 12640, 2244, 1728,
  13463, 13465, 13466, 12359, 12363, 14155, 14046, 22248,
  4500, 873, 1168, 16252, 12728, 18777, 13444, 13446,
];

let selectedBagCustomKey = "backpack";
let itemSearchTimer = null;
let itemSearchSeq = 0;
let currentSearchResults = [];
let adminActiveTab = "reports";
let adminHistoryVisible = false;
let adminUsersQuery = "";
let adminUsersResults = [];
let superConnectedTimer = null;
let superConnectedAuto = true;
let superConnectedSeq = 0;

function formatDurationSince(tsMs) {
  const diffSec = Math.max(0, Math.floor((Date.now() - Number(tsMs || Date.now())) / 1000));
  if (diffSec < 60) return t("GM_TIME_JUST_NOW");
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return t("GM_TIME_MINS_AGO", { mins });
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? t("GM_TIME_HRS_MINS_AGO", { hrs, mins: remMins }) : t("GM_TIME_HRS_AGO", { hrs });
}

function stopSuperConnectedPolling() {
  if (superConnectedTimer) {
    clearInterval(superConnectedTimer);
    superConnectedTimer = null;
  }
}

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function logGeneral(text) {
  bus.emit("chat:log", { html: esc(text), kind: "info" });
}

function formatIsoDate(isoOrMs, includeYear = false) {
  if (!isoOrMs) return "—";
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(getLocaleBcp47(), {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" } : {}),
    hour: "2-digit",
    minute: "2-digit",
  });
}

function hasIslandConsole() {
  return isSuperAdmin() && state.sceneId === GM_ISLAND;
}

function claimGmItem() {
  if (!isAdminUser()) return;
  const order = [...new Set([state.activeBag, ...BAG_KEYS])];
  const existing = order.find((key) => state.bags[key].items.some((item) => item.itemKey === GM_ITEM.itemKey));
  const target = existing || order.find((key) => state.bags[key].items.length < state.bags[key].slots);
  if (!target) {
    logGeneral(t("GM_BAGS_FULL_CLAIM"));
    return;
  }
  if (existing) {
    state.openBags[existing] = true;
    bringToFront(existing);
    syncWindowVisibility();
  } else if (!addToActiveBag(GM_ITEM, target)) return;

  logGeneral(t("GM_VISIT_ISLAND"));
}

// ==========================================================================
// 1. CLASSIC ESCAPE GAME MENU (#gameMenuModal)
// ==========================================================================
export function syncGameMenuState() {
  const oauth = isOAuth();
  const activeChar = oauth ? getActiveCharacter() : null;
  const subEl = document.getElementById("gmSubtitle");
  const changeCharBtn = document.getElementById("gmChangeCharBtn");
  const loginBtn = document.getElementById("gmLoginBtn");
  const adminBtn = document.getElementById("gmAdminBtn");
  const gmPassBtn = document.getElementById("gmClaimPassBtn");
  const logoutBtn = document.getElementById("gmLogoutBtn");

  if (subEl) {
    if (oauth) {
      const tag = state.account.user?.battletag || "Battle.net";
      const charText = activeChar ? ` · ${formatCharacterDisplayName(activeChar)}` : "";
      subEl.textContent = `${tag}${charText}`;
    } else {
      subEl.textContent = t("GM_SUB_GUEST");
    }
  }
  if (changeCharBtn) changeCharBtn.hidden = !oauth;
  if (loginBtn) loginBtn.hidden = oauth;
  if (adminBtn) {
    const owner = isSuperAdmin();
    adminBtn.hidden = !isAdminUser();
    adminBtn.textContent = owner ? t("GM_SUPER_ADMIN") : t("GM_ADMIN_PANEL");
    if (owner) adminBtn.dataset.wowTooltipDetail = t("GM_TIP_CLAIM_PASS");
    else delete adminBtn.dataset.wowTooltipDetail;
  }
  if (gmPassBtn) gmPassBtn.hidden = !isAdminUser() || isSuperAdmin();
  if (logoutBtn) logoutBtn.textContent = oauth ? t("HUD_LOG_OUT") : t("GM_BTN_RETURN_LOGIN");
}

export function openGameMenuModal() {
  if (isPunished()) return;
  syncGameMenuState();
  const modal = document.getElementById("gameMenuModal");
  if (modal) modal.hidden = false;
  playSfx("tab");
}

export function closeGameMenuModal() {
  const modal = document.getElementById("gameMenuModal");
  if (modal) modal.hidden = true;
}

export function toggleGameMenuModal() {
  const modal = document.getElementById("gameMenuModal");
  if (!modal) return;
  if (modal.hidden) openGameMenuModal();
  else {
    closeGameMenuModal();
    playSfx("tab");
  }
}

// ==========================================================================
// 2. BAG ICONS, EQUIPPED BAG TYPE & SOUND CUSTOMIZER (#bagCustomModal)
// ==========================================================================
let bagCustomErrorMsg = "";

export function renderBagCustomModal() {
  const guest = isGuest();
  if (guest && selectedBagCustomKey !== "backpack") {
    selectedBagCustomKey = "backpack";
  }

  const sfxBtn = document.getElementById("bagCustomSfxToggle");
  if (sfxBtn) {
    sfxBtn.classList.toggle("active", Boolean(state.soundOn));
    sfxBtn.textContent = state.soundOn ? t("GM_SFX_ON") : t("GM_SFX_MUTED");
  }

  const tabsWrap = document.getElementById("bagCustomSlotTabs");
  if (tabsWrap) {
    tabsWrap.innerHTML = "";
    BAG_KEYS.forEach((key) => {
      const bag = state.bags[key];
      if (!bag) return;
      const locked = guest && key !== "backpack";
      const active = key === selectedBagCustomKey;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `gm-bag-tab${active ? " active" : ""}${locked ? " locked" : ""}`;
      btn.title = locked ? t("GM_TITLE_LOGIN_BAGS") : t("GM_TITLE_BAG_SLOTS", { label: bag.label, slots: bag.slots });
      btn.innerHTML = `
        <img src="${esc(resolveBagIconSrc(key, state.bagIcons?.[key], bag.defaultIcon))}" alt="" draggable="false" />
        <span>${key === "backpack" ? t("GM_BAG_BACKPACK") : `${key.toUpperCase()} (${bag.slots})`}</span>
        ${locked ? `<span class="gm-lock-tag">🔒</span>` : ""}
      `;
      btn.addEventListener("click", () => {
        playSfx("click");
        bagCustomErrorMsg = "";
        if (locked) {
          promptLoginModal(t("GM_LOGIN_FEATURE_BAGS"));
          return;
        }
        selectedBagCustomKey = key;
        renderBagCustomModal();
      });
      tabsWrap.appendChild(btn);
    });
  }

  const activeBagObj = state.bags[selectedBagCustomKey] || state.bags.backpack;
  const hintEl = document.getElementById("bagCustomHint");
  if (hintEl) {
    hintEl.textContent = guest
      ? t("GM_HINT_GUEST", { label: activeBagObj.label })
      : t("GM_HINT_SELECTED", { label: activeBagObj.label, used: activeBagObj.items.length, slots: activeBagObj.slots });
  }

  const errEl = document.getElementById("bagCustomError");
  if (errEl) {
    errEl.textContent = bagCustomErrorMsg;
    errEl.hidden = !bagCustomErrorMsg;
  }

  const typeSection = document.getElementById("bagCustomTypeSection");
  const typeGrid = document.getElementById("bagCustomTypeGrid");
  if (typeSection && typeGrid) {
    typeSection.hidden = false;
    typeGrid.innerHTML = "";
    if (selectedBagCustomKey === "backpack") {
      typeGrid.innerHTML = `<div class="gm-bag-fixed-note">${guest ? t("GM_BAG_FIXED_GUEST") : t("GM_BAG_FIXED_SELECT")}</div>`;
    } else {
      BAG_TYPE_PRESETS.forEach((preset) => {
        const isCurrent = activeBagObj.presetId === preset.id;
        const tooSmall = activeBagObj.items.length > preset.slots;
        const card = document.createElement("button");
        card.type = "button";
        card.className = `gm-bag-type-card${isCurrent ? " active" : ""}`;
        card.disabled = tooSmall;
        card.title = tooSmall
          ? t("GM_TITLE_CANNOT_EQUIP", { slots: preset.slots, count: activeBagObj.items.length })
          : t("GM_TITLE_BAG_SLOTS", { label: preset.label, slots: preset.slots });
        card.innerHTML = `
          <img src="${esc(preset.iconSrc)}" alt="" draggable="false" />
          <div class="gm-bag-type-meta">
            <div class="gm-bag-type-name">${esc(preset.label)}</div>
            <div class="gm-bag-type-slots">${tooSmall ? t("GM_BAG_NEED_ITEMS", { slots: preset.slots }) : t("GM_BAG_SLOT_COUNT", { slots: preset.slots })}</div>
          </div>
        `;
        card.addEventListener("click", () => {
          playSfx("click");
          const result = applyBagPresetToState(selectedBagCustomKey, preset.id);
          if (!result.ok) {
            bagCustomErrorMsg = result.error || t("GM_ERR_EQUIP_BAG");
            renderBagCustomModal();
            return;
          }
          bagCustomErrorMsg = "";
          bus.emit("bag:changed");
          bus.emit("bagIcons:changed");
          logGeneral(t("GM_LOG_EQUIPPED", { label: preset.label, slots: preset.slots, bag: selectedBagCustomKey.toUpperCase() }));
          if (isOAuth()) void saveCloudPreferencesNow();
          renderBagCustomModal();
        });
        typeGrid.appendChild(card);
      });
    }
  }

  const currentIconSrc = resolveBagIconSrc(
    selectedBagCustomKey,
    state.bagIcons?.[selectedBagCustomKey],
    activeBagObj.defaultIcon,
  );
  const grid = document.getElementById("bagCustomIconGrid");
  if (grid) {
    grid.innerHTML = "";
    BAG_ICON_PRESETS.forEach((preset) => {
      const isSelected =
        state.bagIcons?.[selectedBagCustomKey] === preset.id ||
        (!state.bagIcons?.[selectedBagCustomKey] && currentIconSrc === preset.src);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `gm-icon-tile${isSelected ? " active" : ""}`;
      btn.title = preset.label;
      btn.innerHTML = `
        <img src="${esc(preset.src)}" alt="${esc(preset.label)}" draggable="false" />
        <span>${esc(preset.label)}</span>
      `;
      btn.addEventListener("click", () => {
        playSfx("click");
        bagCustomErrorMsg = "";
        state.bagIcons = { ...(state.bagIcons || {}), [selectedBagCustomKey]: preset.id };
        applyBagIconsToState();
        bus.emit("bagIcons:changed");
        logGeneral(t("GM_LOG_ICON_SET", { label: activeBagObj.label, icon: preset.label }));
        if (isOAuth()) void saveCloudPreferencesNow();
        renderBagCustomModal();
      });
      grid.appendChild(btn);
    });
  }
}

export function openBagCustomModal(bagKey = "backpack") {
  if (isPunished()) return;
  bagCustomErrorMsg = "";
  selectedBagCustomKey = BAG_KEYS.includes(bagKey) && !(isGuest() && bagKey !== "backpack")
    ? bagKey
    : "backpack";
  renderBagCustomModal();
  const modal = document.getElementById("bagCustomModal");
  if (modal) modal.hidden = false;
}

export function closeBagCustomModal() {
  const modal = document.getElementById("bagCustomModal");
  if (modal) modal.hidden = true;
}

// ==========================================================================
// 4. ALL-GAME ITEM SEARCH FOR BACKPACK (#itemCatalogModal)
// ==========================================================================
function syncCatalogTargetBagOptions(preferredBagKey = null) {
  const sel = document.getElementById("itemCatalogTargetBag");
  if (!sel) return;
  const prev = preferredBagKey || sel.value || state.activeBag || "backpack";
  const guest = isGuest();
  const keys = guest ? ["backpack"] : BAG_KEYS;

  sel.innerHTML = "";
  keys.forEach((key) => {
    const bag = state.bags[key];
    if (!bag) return;
    const opt = document.createElement("option");
    opt.value = key;
    opt.textContent = `${bag.label} (${bag.items.length}/${bag.slots})`;
    sel.appendChild(opt);
  });

  sel.value = keys.includes(prev) ? prev : "backpack";
}

function findAhMatchForCatalogItem(entry) {
  if (entry.itemId > 0) {
    const byId = findLoadedItemById(entry.itemId, entry.itemKey);
    if (byId) return byId;
  }
  return findLoadedItemByName(entry.name) || null;
}

function entryFromSeed(itemId, seed) {
  const icon = seed.icon || DEFAULT_ITEM_ICON;
  return {
    itemId: Number(itemId),
    itemKey: String(itemId),
    name: seed.name,
    quality: Number(seed.quality ?? 1),
    category: seed.category || "Miscellaneous",
    icon,
    iconUrl: getItemIconUrl(icon),
  };
}

function entryFromMetadata(meta) {
  return {
    itemId: Number(meta.itemId),
    itemKey: meta.itemKey || String(meta.itemId),
    name: meta.name,
    quality: Number(meta.quality ?? 1),
    category: meta.category || "Miscellaneous",
    subCategory: meta.subCategory || "",
    icon: meta.icon || DEFAULT_ITEM_ICON,
    iconUrl: meta.iconUrl || getItemIconUrl(meta.icon || DEFAULT_ITEM_ICON),
  };
}

function renderCatalogResults(results, statusText = "") {
  const statusEl = document.getElementById("itemCatalogStatus");
  const listEl = document.getElementById("itemCatalogResults");
  const targetSel = document.getElementById("itemCatalogTargetBag");
  if (!listEl) return;

  if (statusEl) statusEl.textContent = statusText;
  const targetBagKey = targetSel?.value && state.bags[targetSel.value] ? targetSel.value : "backpack";
  const targetBag = state.bags[targetBagKey];

  if (!results || results.length === 0) {
    listEl.innerHTML = `<div class="gm-empty">${t("GM_CATALOG_NO_MATCH")}</div>`;
    return;
  }

  listEl.innerHTML = "";
  results.forEach((entry) => {
    const ahMatch = findAhMatchForCatalogItem(entry);
    const displayName = ahMatch?.name || entry.name;
    const displayCategory = ahMatch?.category || entry.category || "";
    const qColor = QUALITY_COLOR[ahMatch?.quality ?? entry.quality ?? 1] || "#ffffff";
    const icoSrc = ahMatch ? resolveItemIconSrc(ahMatch) : (entry.iconUrl || resolveItemIconSrc(entry));
    const entryId = Number(entry.itemId || 0);
    const entryKey = entry.itemKey ? String(entry.itemKey) : "";
    const alreadyInBag = Boolean(targetBag?.items?.some((i) => {
      if (entryKey && i.itemKey && String(i.itemKey) === entryKey) return true;
      if (entryId > 0 && Number(i.itemId) === entryId) return true;
      return i.name === entry.name || i.name === displayName;
    }));
    const ahBadgeHtml = ahMatch && ahMatch.minPrice > 0
      ? `<span class="gm-ah-price" title="${esc(t("GM_TITLE_AH_MIN"))}">${formatMoneyHTML(ahMatch.minPrice, true)}</span>`
      : `<span class="gm-ah-unlisted">${t("GM_NOT_ON_AH")}</span>`;

    const row = document.createElement("div");
    row.className = "gm-item-row";
    row.innerHTML = `
      <img class="gm-item-ico" src="${esc(icoSrc)}" alt="" style="border-color:${qColor}" draggable="false" />
      <div class="gm-item-meta">
        <div class="gm-item-name" style="color:${qColor}">${esc(displayName)}</div>
        <div class="gm-item-sub">${t("GM_ITEM_ID_LINE", { id: entry.itemId, category: esc(displayCategory ? localizeCatalogLabel(displayCategory) : t("GM_ITEM_FALLBACK")) })}</div>
      </div>
      <div class="gm-item-right">
        ${ahBadgeHtml}
        <button type="button" class="gm-add-bag-btn"${alreadyInBag ? " disabled" : ""}>${alreadyInBag ? t("GM_BTN_IN_BAG") : t("GM_BTN_ADD_TO_BAG")}</button>
      </div>
    `;

    const addBtn = row.querySelector(".gm-add-bag-btn");
    addBtn?.addEventListener("click", () => {
      const selectedKey = document.getElementById("itemCatalogTargetBag")?.value || "backpack";
      const payload = {
        itemId: entry.itemId,
        itemKey: entry.itemKey || String(entry.itemId),
        name: displayName,
        quality: ahMatch?.quality ?? entry.quality ?? 1,
        icon: ahMatch?.icon || entry.icon,
        iconUrl: icoSrc,
        category: ahMatch?.category || entry.category || "Item",
        subCategory: ahMatch?.subCategory || entry.subCategory || "",
        minPrice: ahMatch?.minPrice || 0,
        maxPrice: ahMatch?.maxPrice || 0,
        totalQty: ahMatch?.totalQty || 0,
        listings: ahMatch?.listings || 0,
      };
      const added = addToActiveBag(payload, selectedKey);
      if (added) {
        syncCatalogTargetBagOptions(selectedKey);
        renderCatalogResults(currentSearchResults, t("GM_LOG_ADDED", { name: displayName, bag: state.bags[selectedKey]?.label || t("GM_BAG_BACKPACK") }));
      }
    });

    listEl.appendChild(row);
  });
}

async function runItemCatalogSearch(rawQuery) {
  const seq = ++itemSearchSeq;
  const q = String(rawQuery || "").trim();
  const merged = new Map();

  if (!q) {
    for (const id of POPULAR_SEED_IDS) {
      const seed = SEED_ITEM_CATALOG[id];
      if (seed) merged.set(id, entryFromSeed(id, seed));
    }
    currentSearchResults = Array.from(merged.values());
    renderCatalogResults(currentSearchResults, t("GM_STATUS_POPULAR", { count: currentSearchResults.length }));
    return;
  }

  const lower = q.toLowerCase();
  const numericMatch = /^#?(\d+)$/.exec(q);
  const exactNumericId = numericMatch ? Number(numericMatch[1]) : null;

  // 1. Synchronous matches from SEED_ITEM_CATALOG
  for (const [idStr, seed] of Object.entries(SEED_ITEM_CATALOG)) {
    const id = Number(idStr);
    if (
      seed.name.toLowerCase().includes(lower) ||
      (exactNumericId !== null && (id === exactNumericId || idStr.startsWith(String(exactNumericId))))
    ) {
      merged.set(id, entryFromSeed(id, seed));
      if (merged.size >= 40) break;
    }
  }

  // 2. Loaded AH snapshot matches
  for (const row of state.rows || []) {
    const id = Number(row.itemId || 0);
    if (id <= 0 || merged.has(id)) continue;
    if (
      String(row.name || "").toLowerCase().includes(lower) ||
      (exactNumericId !== null && id === exactNumericId)
    ) {
      merged.set(id, {
        itemId: id,
        itemKey: row.itemKey || String(id),
        name: row.name,
        quality: Number(row.quality ?? 1),
        category: row.category || "Auction Item",
        subCategory: row.subCategory || "",
        icon: row.icon || DEFAULT_ITEM_ICON,
        iconUrl: resolveItemIconSrc(row),
      });
    }
  }

  currentSearchResults = Array.from(merged.values()).slice(0, 50);
  renderCatalogResults(currentSearchResults, t("GM_STATUS_SEARCHING"));

  // 3. Exact numeric Item ID hydration via Wowhead/Worker
  if (exactNumericId && exactNumericId > 0) {
    try {
      await snapshotClient.hydrateWowheadItems([exactNumericId], state.flavor);
    } catch (_) {}
    if (seq !== itemSearchSeq) return;
    const meta = resolveItemMetadata(exactNumericId, state.flavor);
    if (meta && !meta.isFallback) {
      merged.set(exactNumericId, entryFromMetadata(meta));
    }
    currentSearchResults = Array.from(merged.values()).slice(0, 50);
    renderCatalogResults(
      currentSearchResults,
      currentSearchResults.length > 0
        ? t("GM_STATUS_ID_RESULTS", { id: exactNumericId, count: currentSearchResults.length })
        : t("GM_STATUS_NO_METADATA", { id: exactNumericId }),
    );
    return;
  }

  // 4. All-Game Item Search via GET /api/items/search
  if (q.length >= 2) {
    const res = await apiRequest(
      `/api/items/search?flavor=${encodeURIComponent(state.flavor)}&q=${encodeURIComponent(q)}`,
    );
    if (seq !== itemSearchSeq) return;
    const remoteItems = Array.isArray(res.data?.items) ? res.data.items : [];
    const idsToHydrate = [];
    for (const item of remoteItems) {
      const id = Number(item?.id || 0);
      if (id <= 0) continue;
      if (!merged.has(id)) {
        merged.set(id, {
          itemId: id,
          itemKey: String(id),
          name: String(item.name || `Item #${id}`),
          quality: Number(item.quality ?? 1),
          category: "Azeroth Catalog",
          icon: item.icon || DEFAULT_ITEM_ICON,
          iconUrl: getItemIconUrl(item.icon || DEFAULT_ITEM_ICON),
        });
      }
      idsToHydrate.push(id);
    }

    currentSearchResults = Array.from(merged.values()).slice(0, 50);
    renderCatalogResults(
      currentSearchResults,
      t("GM_STATUS_CATALOG", { count: currentSearchResults.length, flavor: state.flavor }),
    );

    if (idsToHydrate.length > 0) {
      try {
        await snapshotClient.hydrateWowheadItems(idsToHydrate.slice(0, 18), state.flavor);
        if (seq !== itemSearchSeq) return;
        for (const id of idsToHydrate.slice(0, 18)) {
          const meta = resolveItemMetadata(id, state.flavor);
          if (meta && !meta.isFallback) {
            merged.set(id, entryFromMetadata(meta));
          }
        }
        currentSearchResults = Array.from(merged.values()).slice(0, 50);
        renderCatalogResults(
          currentSearchResults,
          t("GM_STATUS_CATALOG", { count: currentSearchResults.length, flavor: state.flavor }),
        );
      } catch (_) {}
    }
  } else {
    renderCatalogResults(
      currentSearchResults,
      t("GM_STATUS_LOCAL", { count: currentSearchResults.length }),
    );
  }
}

export function openItemCatalogModal(targetBag = null) {
  if (isPunished()) return;
  syncCatalogTargetBagOptions(targetBag);
  const modal = document.getElementById("itemCatalogModal");
  const inp = document.getElementById("itemCatalogSearchInput");
  if (modal) modal.hidden = false;
  void runItemCatalogSearch(inp?.value || "");
  if (inp) {
    inp.focus();
    inp.select();
  }
}

export function closeItemCatalogModal() {
  const modal = document.getElementById("itemCatalogModal");
  if (modal) modal.hidden = true;
}

// ==========================================================================
// 5. ADMIN WINDOW
// ==========================================================================
function setAdminStatus(text = "", kind = "") {
  const el = document.getElementById("adminStatusBanner");
  if (!el) return;
  el.textContent = text;
  el.className = `gm-status${kind ? ` ${kind}` : ""}`;
  el.hidden = !text;
}

async function renderAdminReportsTab(bodyEl) {
  bodyEl.innerHTML = `<div class="gm-empty">${t("GM_LOADING_REPORTS")}</div>`;
  const res = await apiRequest(isSuperAdmin() ? "/api/admin/reports" : "/api/admin/reports?status=open");
  if (!bodyEl.isConnected) return;
  if (!res.ok) {
    bodyEl.innerHTML = `<div class="gm-empty">${esc(res.error || t("GM_ERR_LOAD_REPORTS"))}</div>`;
    return;
  }
  const reports = Array.isArray(res.data) ? res.data : (res.data?.reports || []);
  if (reports.length === 0) {
    bodyEl.innerHTML = `<div class="gm-empty">${t("GM_EMPTY_REPORTS")}</div>`;
    return;
  }

  const list = document.createElement("div");
  list.className = "gm-admin-list";
  reports.forEach((rep) => {
    const card = document.createElement("div");
    card.className = `gm-admin-card status-${esc(rep.status || "open")}`;
    const hasTargetUser = Boolean(rep.messageUserId);
    const isResolved = rep.status && rep.status !== "open";
    card.innerHTML = `
      <div class="gm-admin-card-head">
        <span class="gm-pill reason">${esc(rep.reason)}</span>
        <span class="gm-pill status-${esc(rep.status || "open")}">${esc(rep.status || "open")}</span>
        <span class="gm-admin-meta">${t("GM_REPORTED_BY", { reporter: `<b>${esc(rep.reporterBattletag)}</b>`, date: esc(formatIsoDate(rep.createdAt)) })}</span>
      </div>
      <div class="gm-admin-quote">
        <div><b>[${esc(rep.messageAuthor)}]</b>${rep.messageBattletag ? ` <span class="gm-muted">(${esc(rep.messageBattletag)})</span>` : ""} · <span class="gm-muted">${esc(rep.messageFlavor)} / ${esc(rep.messageFaction)}</span></div>
        <div class="gm-quote-text">${esc(rep.messageText)}</div>
        ${rep.details ? `<div class="gm-quote-details">${t("GM_REPORTER_NOTE", { details: esc(rep.details) })}</div>` : ""}
      </div>
      ${isResolved ? "" : `<div class="gm-admin-actions">
        <button type="button" class="gm-xs-btn" data-rep-act="dismiss">${t("GM_BTN_DISMISS")}</button>
        <button type="button" class="gm-xs-btn warn" data-rep-act="delete_message">${t("GM_BTN_DELETE_MSG")}</button>
        <button type="button" class="gm-xs-btn" data-rep-act="mute_1h"${!hasTargetUser ? ` disabled title="${esc(t("GM_TITLE_NO_LINKED_USER"))}"` : ""}>${t("GM_BTN_MUTE_1H")}</button>
        <button type="button" class="gm-xs-btn" data-rep-act="mute_24h"${!hasTargetUser ? ` disabled title="${esc(t("GM_TITLE_NO_LINKED_USER"))}"` : ""}>${t("GM_BTN_MUTE_24H")}</button>
        <button type="button" class="gm-xs-btn danger" data-rep-act="ban"${!hasTargetUser ? ` disabled title="${esc(t("GM_TITLE_NO_LINKED_USER"))}"` : ""}>${t("GM_BTN_BAN")}</button>
      </div>`}
    `;

    const buttons = card.querySelectorAll("[data-rep-act]:not(:disabled)");
    buttons.forEach((button) => button.addEventListener("click", async () => {
      const action = button.dataset.repAct;
      playSfx("click");
      buttons.forEach((control) => { control.disabled = true; });
      const result = await apiRequest(`/api/admin/reports/${encodeURIComponent(rep.id)}/action`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      if (result.data?.messageDeleted) bus.emit("barrens:deleteLocal", rep.messageId);
      if (!bodyEl.isConnected) return;
      if (!result.ok) {
        buttons.forEach((control) => { control.disabled = false; });
        setAdminStatus(result.error || t("GM_ERR_UPDATE_REPORT"), "error");
        return;
      }
      const target = rep.messageBattletag || rep.messageAuthor;
      const status = {
        dismiss: t("GM_REPORT_DISMISSED"),
        delete_message: result.data?.messageDeleted ? t("GM_DELETED_MSG", { id: rep.messageId }) : t("GM_REPORT_RESOLVED"),
        mute_1h: t("GM_MUTED_1H", { target }),
        mute_24h: t("GM_MUTED_24H", { target }),
        ban: t("GM_BANNED_CHAIR", { target }),
      };
      if (action === "delete_message" && result.data?.messageDeleted) {
        logGeneral(t("GM_LOG_ADMIN_DELETED", { id: rep.messageId }));
      }
      setAdminStatus(status[action], "ok");
      void renderAdminReportsTab(bodyEl);
    }));

    list.appendChild(card);
  });

  bodyEl.innerHTML = "";
  bodyEl.appendChild(list);
}

async function renderAdminModerationsTab(bodyEl, history = false) {
  bodyEl.innerHTML = `<div class="gm-empty">${t(history ? "GM_LOADING_MOD_HISTORY" : "GM_LOADING_MOD_ACTIVE")}</div>`;
  const res = await apiRequest(history ? "/api/admin/moderations" : "/api/admin/moderations?activeOnly=1");
  if (!bodyEl.isConnected) return;
  if (!res.ok) {
    bodyEl.innerHTML = `<div class="gm-empty">${esc(res.error || t("GM_ERR_LOAD_MOD"))}</div>`;
    return;
  }
  const mods = Array.isArray(res.data) ? res.data : (res.data?.moderations || []);
  if (mods.length === 0) {
    bodyEl.innerHTML = `<div class="gm-empty">${t(history ? "GM_EMPTY_MOD_HISTORY" : "GM_EMPTY_MOD_ACTIVE")}</div>`;
    return;
  }

  const list = document.createElement("div");
  list.className = "gm-admin-list";
  const now = Date.now();
  mods.forEach((mod) => {
    const card = document.createElement("div");
    card.className = "gm-admin-card";
    const expired = mod.expiresAt != null && Number(mod.expiresAt) <= now;
    const active = !mod.revokedAt && !expired;
    const status = mod.revokedAt ? t("GM_STATUS_REVOKED") : expired ? t("GM_STATUS_EXPIRED") : t("GM_STATUS_ACTIVE");
    const endText = mod.revokedAt ? t("GM_REVOKED_ON", { date: formatIsoDate(mod.revokedAt) })
      : mod.expiresAt ? t(expired ? "GM_EXPIRED_ON" : "GM_EXPIRES_ON", { date: formatIsoDate(mod.expiresAt) })
        : t("GM_PERMANENT");
    card.innerHTML = `
      <div class="gm-admin-card-head">
        <span class="gm-pill ${mod.action === "ban" ? "danger" : "warn"}">${esc(mod.action.toUpperCase())}</span>
        <strong>${esc(mod.targetBattletag || mod.targetUserId)}</strong>
        ${history ? `<span class="gm-pill ${active ? "status-actioned" : "status-dismissed"}">${status}</span>` : ""}
        <span class="gm-admin-meta">${esc(endText)} · ${t("GM_ISSUED_BY", { name: esc(mod.issuedBy) })}${history ? ` · ${esc(formatIsoDate(mod.createdAt))}` : ""}</span>
      </div>
      ${mod.reason ? `<div class="gm-quote-details">${esc(mod.reason)}</div>` : ""}
      ${active ? `<div class="gm-admin-actions">
        <button type="button" class="gm-xs-btn" data-mod-revoke>${t("GM_BTN_REVOKE")}</button>
      </div>` : ""}
    `;
    card.querySelector("[data-mod-revoke]")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      playSfx("click");
      const r = await apiRequest(`/api/admin/moderations/${encodeURIComponent(mod.id)}`, { method: "DELETE" });
      if (!bodyEl.isConnected) return;
      if (!r.ok) {
        button.disabled = false;
        setAdminStatus(r.error || t("GM_ERR_REVOKE_MOD"), "error");
        return;
      }
      setAdminStatus(t("GM_REVOKED_FOR", { action: mod.action, target: mod.targetBattletag || mod.targetUserId }), "ok");
      void renderAdminModerationsTab(bodyEl, history);
    });
    list.appendChild(card);
  });

  bodyEl.innerHTML = "";
  bodyEl.appendChild(list);
}

async function renderAdminAnnouncementsTab(bodyEl) {
  bodyEl.innerHTML = `
    <form class="gm-admin-form" data-ann-form>
      <div class="gm-admin-form-row">
        <input type="text" class="gm-input" data-ann-title maxlength="140" placeholder="${esc(t("GM_PH_ANN_TITLE"))}" required />
        <select class="gm-select" data-ann-cat aria-label="${esc(t("GM_ARIA_CATEGORY"))}">
          ${ANNOUNCEMENT_CATEGORIES.map((c) => `<option value="${esc(c)}">${esc(c.charAt(0).toUpperCase() + c.slice(1))}</option>`).join("")}
        </select>
        <label class="gm-check-inline"><input type="checkbox" data-ann-pin /> ${t("GM_LABEL_PIN")}</label>
      </div>
      <textarea class="gm-textarea" data-ann-body maxlength="2000" rows="3" placeholder="${esc(t("GM_PH_ANN_BODY"))}" required></textarea>
      <div class="gm-admin-form-actions">
        <button type="submit" class="gm-btn-primary">${t("GM_BTN_POST_ANN")}</button>
      </div>
    </form>
    <div class="gm-admin-list" data-ann-list><div class="gm-empty">${t("GM_LOADING_ANN")}</div></div>
  `;

  const form = bodyEl.querySelector("[data-ann-form]");
  const listEl = bodyEl.querySelector("[data-ann-list]");

  const loadList = async () => {
    const res = await apiRequest("/api/announcements");
    if (!res.ok) {
      listEl.innerHTML = `<div class="gm-empty">${esc(res.error || t("GM_ERR_LOAD_ANN"))}</div>`;
      return;
    }
    const items = Array.isArray(res.data) ? res.data : (res.data?.announcements || []);
    if (items.length === 0) {
      listEl.innerHTML = `<div class="gm-empty">${t("GM_EMPTY_ANN")}</div>`;
      return;
    }
    listEl.innerHTML = "";
    items.forEach((ann) => {
      const card = document.createElement("div");
      card.className = "gm-admin-card";
      card.innerHTML = `
        <div class="gm-admin-card-head">
          ${ann.pinned ? `<span class="gm-pill">${t("GM_PILL_PINNED")}</span>` : ""}
          <span class="gm-pill">${esc(ann.category)}</span>
          <strong>${esc(ann.title)}</strong>
          <span class="gm-admin-meta">${esc(ann.authorBattletag)} · ${esc(formatIsoDate(ann.createdAt))}</span>
        </div>
        <div class="gm-quote-details">${esc(ann.body).replace(/\r?\n/g, "<br/>")}</div>
        <div class="gm-admin-actions">
          <button type="button" class="gm-xs-btn danger" data-ann-del>${t("GM_BTN_DELETE")}</button>
        </div>
      `;
      card.querySelector("[data-ann-del]")?.addEventListener("click", async () => {
        playSfx("click");
        const delRes = await apiRequest(`/api/admin/announcements/${encodeURIComponent(ann.id)}`, {
          method: "DELETE",
        });
        if (!delRes.ok) {
          setAdminStatus(delRes.error || t("GM_ERR_DELETE_ANN"), "error");
          return;
        }
        setAdminStatus(t("GM_ANN_DELETED", { title: ann.title }), "ok");
        bus.emit("announcements:changed");
        void loadList();
      });
      listEl.appendChild(card);
    });
  };

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = (form.querySelector("[data-ann-title]")?.value || "").trim();
    const body = (form.querySelector("[data-ann-body]")?.value || "").trim();
    const category = form.querySelector("[data-ann-cat]")?.value || "update";
    const pinned = Boolean(form.querySelector("[data-ann-pin]")?.checked);
    if (!title || !body) return;
    playSfx("coin");
    const res = await apiRequest("/api/admin/announcements", {
      method: "POST",
      body: JSON.stringify({ title, body, category, pinned }),
    });
    if (!res.ok) {
      setAdminStatus(res.error || t("GM_ERR_PUBLISH_ANN"), "error");
      return;
    }
    form.reset();
    setAdminStatus(t("GM_ANN_PUBLISHED", { title }), "ok");
    logGeneral(t("GM_LOG_ANN_POSTED", { title }));
    bus.emit("announcements:changed");
    void loadList();
  });

  void loadList();
}

async function renderAdminUsersTab(bodyEl) {
  bodyEl.innerHTML = `
    <div class="gm-admin-split">
      <div class="gm-admin-section">
        <div class="gm-admin-sec-title">${t("GM_SEC_GRANT_ADMIN")}</div>
        <form class="gm-admin-search-row" data-user-search-form>
          <input type="text" class="gm-input" data-user-q value="${esc(adminUsersQuery)}" placeholder="${esc(t("GM_PH_SEARCH_USERS"))}" />
          <button type="submit" class="gm-xs-btn">${t("AH_SEARCH")}</button>
        </form>
        <div class="gm-admin-list" data-user-results></div>
      </div>
      <div class="gm-admin-section">
        <div class="gm-admin-sec-title">${t("GM_SEC_CURRENT_ADMINS")}</div>
        <div class="gm-admin-list" data-admin-list><div class="gm-empty">${t("GM_LOADING_ADMINS")}</div></div>
      </div>
    </div>
  `;

  const searchForm = bodyEl.querySelector("[data-user-search-form]");
  const searchInp = bodyEl.querySelector("[data-user-q]");
  const resultsEl = bodyEl.querySelector("[data-user-results]");
  const adminsEl = bodyEl.querySelector("[data-admin-list]");

  const renderUserResults = () => {
    if (!adminUsersQuery.trim()) {
      resultsEl.innerHTML = `<div class="gm-empty">${t("GM_EMPTY_ENTER_QUERY")}</div>`;
      return;
    }
    if (adminUsersResults.length === 0) {
      resultsEl.innerHTML = `<div class="gm-empty">${t("GM_EMPTY_NO_USERS")}</div>`;
      return;
    }
    resultsEl.innerHTML = "";
    adminUsersResults.forEach((u) => {
      const row = document.createElement("div");
      row.className = "gm-admin-card compact";
      row.innerHTML = `
        <div class="gm-admin-card-head">
          <strong>${esc(u.battletag)}</strong>
          <span class="gm-admin-meta">${t("GM_BNET_ID_REGION", { id: esc(u.bnetId), region: esc(String(u.region || "us").toUpperCase()) })}</span>
        </div>
        <div class="gm-admin-actions">
          <button type="button" class="gm-xs-btn" data-grant-btn>${t("GM_BTN_GRANT_ADMIN")}</button>
        </div>
      `;
      row.querySelector("[data-grant-btn]")?.addEventListener("click", async () => {
        playSfx("coin");
        const grantRes = await apiRequest("/api/admin/admins", {
          method: "POST",
          body: JSON.stringify({ bnetId: u.bnetId, battletag: u.battletag }),
        });
        if (!grantRes.ok) {
          setAdminStatus(grantRes.error || t("GM_ERR_GRANT_ADMIN"), "error");
          return;
        }
        setAdminStatus(t("GM_GRANTED_ADMIN", { name: u.battletag }), "ok");
        void loadAdmins();
      });
      resultsEl.appendChild(row);
    });
  };

  const loadAdmins = async () => {
    const res = await apiRequest("/api/admin/admins");
    if (!res.ok) {
      adminsEl.innerHTML = `<div class="gm-empty">${esc(res.error || t("GM_ERR_LOAD_ADMINS"))}</div>`;
      return;
    }
    const admins = Array.isArray(res.data) ? res.data : (res.data?.admins || []);
    if (admins.length === 0) {
      adminsEl.innerHTML = `<div class="gm-empty">${t("GM_EMPTY_ADMINS")}</div>`;
      return;
    }
    adminsEl.innerHTML = "";
    admins.forEach((adm) => {
      const isOwner = adm.role === "owner";
      const card = document.createElement("div");
      card.className = "gm-admin-card compact";
      card.innerHTML = `
        <div class="gm-admin-card-head">
          <span class="gm-pill ${isOwner ? "owner" : ""}">${esc(adm.role || "admin")}</span>
          <strong>${esc(adm.battletag)}</strong>
          <span class="gm-admin-meta">${t("GM_ADMIN_META", { id: esc(adm.bnetId), by: esc(adm.grantedBy || t("GM_SYSTEM")) })}</span>
        </div>
        <div class="gm-admin-actions">
          ${isOwner ? `<span class="gm-muted">${t("GM_PROTECTED_OWNER")}</span>` : `<button type="button" class="gm-xs-btn danger" data-revoke-admin>${t("GM_BTN_REVOKE")}</button>`}
        </div>
      `;
      card.querySelector("[data-revoke-admin]")?.addEventListener("click", async () => {
        playSfx("click");
        const delRes = await apiRequest(`/api/admin/admins/${encodeURIComponent(adm.bnetId)}`, {
          method: "DELETE",
        });
        if (!delRes.ok) {
          setAdminStatus(delRes.error || t("GM_ERR_REVOKE_ADMIN"), "error");
          return;
        }
        setAdminStatus(t("GM_REVOKED_ADMIN", { name: adm.battletag }), "ok");
        void loadAdmins();
      });
      adminsEl.appendChild(card);
    });
  };

  searchForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    adminUsersQuery = (searchInp?.value || "").trim();
    if (!adminUsersQuery) {
      adminUsersResults = [];
      renderUserResults();
      return;
    }
    resultsEl.innerHTML = `<div class="gm-empty">${t("GM_SEARCHING_USERS")}</div>`;
    const res = await apiRequest(`/api/admin/users?q=${encodeURIComponent(adminUsersQuery)}`);
    if (!res.ok) {
      resultsEl.innerHTML = `<div class="gm-empty">${esc(res.error || t("GM_ERR_SEARCH_USERS"))}</div>`;
      return;
    }
    adminUsersResults = Array.isArray(res.data) ? res.data : (res.data?.users || []);
    renderUserResults();
  });

  renderUserResults();
  void loadAdmins();
}

function syncAdminSuperTabVisibility() {
  document.querySelectorAll(".ownerAdminTab").forEach((tab) => { tab.hidden = !isSuperAdmin(); });
  document.querySelectorAll(".islandAdminTab").forEach((tab) => { tab.hidden = !hasIslandConsole(); });
  document.getElementById("adminTitle").textContent = hasIslandConsole() ? t("GM_SUPER_ADMIN") : t("GM_ADMIN_PANEL");
}

function renderAdminBadgeTab(bodyEl) {
  const enabled = state.account.chatBadge === "blizz_gm";
  const activeChar = getActiveCharacter();
  const displayName = activeChar
    ? formatCharacterDisplayName(activeChar)
    : state.account.user?.battletag || t("GM_ROLE_OWNER");
  const tagText = state.account.user?.battletag || t("GM_ROLE_OWNER");

  bodyEl.innerHTML = `
    <div class="gm-super-stack">
      <div class="gm-super-card">
        <div class="gm-admin-card-head">
          <span class="gm-pill owner">${t("GM_ROLE_OWNER_SUPER")}</span>
          <strong>${esc(tagText)}</strong>
          <span class="gm-status-pill ${enabled ? "active" : ""}">${enabled ? t("GM_BLIZZ_TAG_ON") : t("GM_BLIZZ_TAG_OFF")}</span>
        </div>
        <p class="gm-modal-note">
          ${t("GM_BADGE_DESC")}
        </p>
        <div class="gm-super-preview ${enabled ? "is-gm" : ""}">
          <span class="gm-super-preview-label">${t("GM_BADGE_PREVIEW_LABEL")}</span>
          <div class="gm-super-preview-row">
            <span class="barrens-ch">[1. Barrens]</span>
            ${enabled ? `<img class="gm-blizz-badge-img" src="${GM_ICON}" alt="GM" draggable="false" />` : ""}
            <span class="${enabled ? "gm-author-preview" : "gm-author-normal"}">[${esc(displayName)}]:</span>
            <span class="${enabled ? "gm-text-preview" : ""}">${t("GM_BADGE_SAMPLE_MSG")}</span>
          </div>
        </div>
        <div class="gm-admin-actions">
          <button type="button" class="gm-menu-btn ${enabled ? "return" : "highlight"}" id="gmSuperBlizzToggleBtn" style="width:auto; min-width:210px;">
            ${enabled ? t("GM_BTN_DISABLE_BLIZZ") : t("GM_BTN_ENABLE_BLIZZ")}
          </button>
        </div>
      </div>
    </div>
  `;

  const toggleBtn = bodyEl.querySelector("#gmSuperBlizzToggleBtn");
  toggleBtn?.addEventListener("click", async () => {
    const nextEnabled = !enabled;
    const userId = state.account.user?.id;
    toggleBtn.disabled = true;
    playSfx("coin");
    const res = await apiRequest("/api/admin/super/chat-tag", {
      method: "PUT",
      body: JSON.stringify({ enabled: nextEnabled }),
    });
    toggleBtn.disabled = false;
    if (state.account.user?.id !== userId) return;
    if (!res.ok) {
      if (bodyEl.isConnected) setAdminStatus(res.error || t("GM_ERR_UPDATE_BADGE"), "error");
      return;
    }
    state.account.chatBadge = res.data?.chatBadge === "blizz_gm" ? "blizz_gm" : null;
    if (res.data?.preferences) state.account.preferences = res.data.preferences;
    bus.emit("account:changed");
    if (bodyEl.isConnected && hasIslandConsole()) {
      renderAdminBadgeTab(bodyEl);
      setAdminStatus(state.account.chatBadge ? t("GM_BADGE_ENABLED") : t("GM_BADGE_DISABLED"), "ok");
    }
  });
}

function renderAdminPresenceTab(bodyEl) {
  bodyEl.innerHTML = `
    <div class="gm-super-stack">
      <div class="gm-super-card" data-super-connected-card>
        <div class="gm-super-conn-head">
          <div class="gm-admin-card-head">
            <strong>${t("GM_PRES_TITLE")}</strong>
            <span class="gm-admin-meta" data-conn-updated>${t("GM_LOADING")}</span>
          </div>
          <div class="gm-admin-actions">
            <label class="gm-check-inline">
              <input type="checkbox" data-conn-auto${superConnectedAuto ? " checked" : ""} />
              ${t("GM_PRES_AUTO")}
            </label>
            <button type="button" class="gm-xs-btn" data-conn-refresh>${t("GM_BTN_REFRESH")}</button>
          </div>
        </div>
        <div class="gm-presence-stats" data-conn-stats></div>
        <div class="gm-presence-list" data-conn-list>
          <div class="gm-empty">${t("GM_SCANNING_SESSIONS")}</div>
        </div>
        <div class="gm-presence-guests" data-conn-guests></div>
      </div>
    </div>
  `;

  const updatedEl = bodyEl.querySelector("[data-conn-updated]");
  const statsEl = bodyEl.querySelector("[data-conn-stats]");
  const listEl = bodyEl.querySelector("[data-conn-list]");
  const guestsEl = bodyEl.querySelector("[data-conn-guests]");
  const autoInp = bodyEl.querySelector("[data-conn-auto]");
  const refreshBtn = bodyEl.querySelector("[data-conn-refresh]");

  const renderPresenceStats = (snap) => {
    if (!statsEl) return;
    const bySurface = snap?.bySurface || { azeroth: 0, classic: 0 };
    const guests = snap?.guests || { total: 0, azeroth: 0, classic: 0 };
    statsEl.innerHTML = `
      <div class="gm-presence-stat">
        <span class="gm-presence-stat-val">${Number(snap?.totalConnections || 0)}</span>
        <span class="gm-presence-stat-lbl">${t("GM_STAT_TOTAL_CONN")}</span>
      </div>
      <div class="gm-presence-stat">
        <span class="gm-presence-stat-val">${Number(snap?.uniqueSignedIn || 0)}</span>
        <span class="gm-presence-stat-lbl">${t("GM_STAT_SIGNED_IN")}</span>
      </div>
      <div class="gm-presence-stat">
        <span class="gm-presence-stat-val">${Number(guests.total || 0)}</span>
        <span class="gm-presence-stat-lbl">${t("GM_STAT_GUESTS", { ae: Number(guests.azeroth || 0), classic: Number(guests.classic || 0) })}</span>
      </div>
      <div class="gm-presence-stat">
        <span class="gm-presence-stat-val">${Number(bySurface.azeroth || 0)} / ${Number(bySurface.classic || 0)}</span>
        <span class="gm-presence-stat-lbl">${t("GM_STAT_SURFACES")}</span>
      </div>
    `;
  };

  const loadConnectedUsers = async (manual = false) => {
    const seq = ++superConnectedSeq;
    if (refreshBtn) refreshBtn.disabled = true;
    const res = await apiRequest("/api/admin/super/connected");
    if (refreshBtn) refreshBtn.disabled = false;
    if (seq !== superConnectedSeq || !bodyEl.isConnected || document.getElementById("adminWindowShell").hidden) return;

    if (!res.ok) {
      if (updatedEl) updatedEl.textContent = t("GM_UNAVAILABLE");
      if (listEl) {
        listEl.innerHTML = `<div class="gm-empty">${esc(res.error || t("GM_ERR_LOAD_CONNECTED"))}</div>`;
      }
      if (guestsEl) guestsEl.textContent = "";
      return;
    }

    const snap = res.data || {};
    if (updatedEl) {
      const timeLabel = formatIsoDate(snap.generatedAt || Date.now());
      updatedEl.textContent = t("GM_UPDATED_AT", { time: timeLabel });
    }

    renderPresenceStats(snap);

    if (snap.available === false) {
      if (listEl) {
        listEl.innerHTML = `<div class="gm-empty">${t("GM_PRES_NEEDS_DO")}</div>`;
      }
      if (guestsEl) guestsEl.textContent = "";
      return;
    }

    const users = Array.isArray(snap.users) ? snap.users : [];
    if (listEl) {
      if (users.length === 0) {
        listEl.innerHTML = `<div class="gm-empty">${t("GM_EMPTY_NO_SIGNED_IN")}</div>`;
      } else {
        listEl.innerHTML = "";
        users.forEach((u) => {
          const card = document.createElement("div");
          card.className = "gm-admin-card";
          const rolePill =
            u.adminRole === "owner"
              ? `<span class="gm-pill owner">${t("GM_ROLE_OWNER")}</span>`
              : u.adminRole === "admin"
                ? `<span class="gm-pill">${t("GM_ROLE_ADMIN")}</span>`
                : "";
          const badgeHtml =
            u.badge === "blizz_gm"
              ? `<img class="gm-blizz-badge-img" src="${GM_ICON}" alt="GM" draggable="false" />`
              : "";
          const surfaces = Array.isArray(u.surfaces) ? u.surfaces : [];
          const surfacePills = surfaces
            .map((surf) =>
              surf === "classic"
                ? `<span class="gm-surface-pill classic">${t("GM_SURFACE_CLASSIC")}</span>`
                : `<span class="gm-surface-pill azeroth">${t("GM_SURFACE_AZEROTH")}</span>`,
            )
            .join("");
          const statusClass =
            u.chatStatus === "banned"
              ? "danger"
              : u.chatStatus === "muted"
                ? "warn"
                : u.chatStatus === "active"
                  ? "status-actioned"
                  : "status-dismissed";
          const statusLabel =
            u.chatStatus === "banned"
              ? t("GM_STATUS_BANNED")
              : u.chatStatus === "muted"
                ? t("GM_STATUS_MUTED")
                : u.chatStatus === "active"
                  ? t("GM_STATUS_ACTIVE")
                  : t("GM_STATUS_NO_CHAR");

          const metaParts = [];
          if (u.author) {
            const fKey =
              u.faction === "horde" || u.faction === "alliance" || u.faction === "neutral"
                ? u.faction
                : "neutral";
            metaParts.push(
              `<span class="gm-faction-dot ${fKey}"></span><strong>[${esc(u.author)}]</strong>`,
            );
          } else {
            metaParts.push(`<span class="gm-muted">${t("GM_NO_ACTIVE_CHAR")}</span>`);
          }
          if (u.flavor) {
            const fl = getFlavorObj(u.flavor);
            metaParts.push(esc(fl?.id === u.flavor ? fl.short : u.flavor));
          }
          if (u.sceneId) {
            const scene = getSceneObj(u.sceneId);
            metaParts.push(esc(scene?.city || u.sceneId));
          }
          metaParts.push(t("GM_CONNECTED", { time: esc(formatDurationSince(u.connectedAt)) }));

          const isSelfOrOwner =
            u.adminRole === "owner" || u.userId === state.account.user?.id;
          const quickActionsHtml = isSelfOrOwner
            ? ""
            : `
              <div class="gm-admin-actions">
                <button type="button" class="gm-xs-btn" data-conn-mod="mute" data-conn-dur="3600000">${t("GM_BTN_MUTE_1H")}</button>
                <button type="button" class="gm-xs-btn warn" data-conn-mod="mute" data-conn-dur="86400000">${t("GM_BTN_MUTE_24H")}</button>
                <button type="button" class="gm-xs-btn danger" data-conn-mod="ban">${t("GM_BTN_BAN")}</button>
              </div>
            `;

          card.innerHTML = `
            <div class="gm-admin-card-head">
              ${rolePill}
              ${badgeHtml}
              <strong>${esc(u.battletag)}</strong>
              ${u.bnetId ? `<span class="gm-muted">ID ${esc(u.bnetId)}</span>` : ""}
              ${Number(u.connections) > 1 ? `<span class="gm-pill">${Number(u.connections)} tabs</span>` : ""}
              <span class="gm-admin-meta">
                ${surfacePills}
                <span class="gm-pill ${statusClass}">${esc(statusLabel)}</span>
              </span>
            </div>
            <div class="gm-quote-details">${metaParts.join(" · ")}</div>
            ${quickActionsHtml}
          `;

          card.querySelectorAll("[data-conn-mod]").forEach((btn) => {
            btn.addEventListener("click", async () => {
              const action = btn.dataset.connMod;
              const dur = Number(btn.dataset.connDur || 0);
              const expiresAt = dur > 0 ? Date.now() + dur : null;
              playSfx("click");
              btn.disabled = true;
              const modRes = await apiRequest("/api/admin/moderations", {
                method: "POST",
                body: JSON.stringify({
                  targetUserId: u.userId,
                  targetBattletag: u.battletag || null,
                  action,
                  reason: `Super Admin live moderation (${action === "ban" ? "ban" : `${Math.round(dur / 3600000)}h mute`})`,
                  expiresAt,
                }),
              });
              btn.disabled = false;
              if (!modRes.ok) {
                setAdminStatus(modRes.error || t("GM_ERR_CONN_ACTION", { action, name: u.battletag }), "error");
                return;
              }
              setAdminStatus(
                action === "ban"
                  ? t("GM_BANNED_CHAIR", { target: u.battletag })
                  : t("GM_MUTED_BARRENS", { name: u.battletag }),
                "ok",
              );
              void loadConnectedUsers();
            });
          });

          listEl.appendChild(card);
        });
      }
    }

    if (guestsEl) {
      const g = snap.guests || { total: 0, azeroth: 0, classic: 0 };
      guestsEl.textContent =
        Number(g.total) > 0
          ? t("GM_GUESTS_LINE", { total: Number(g.total), azeroth: Number(g.azeroth), classic: Number(g.classic) })
          : t("GM_NO_GUESTS");
    }

    if (manual) playSfx("click");
  };

  const syncPolling = () => {
    stopSuperConnectedPolling();
    if (!superConnectedAuto) return;
    superConnectedTimer = setInterval(() => {
      const modal = document.getElementById("adminWindowShell");
      if (modal.hidden || adminActiveTab !== "presence" || !hasIslandConsole()) {
        stopSuperConnectedPolling();
        return;
      }
      void loadConnectedUsers();
    }, 15000);
  };

  autoInp?.addEventListener("change", () => {
    superConnectedAuto = Boolean(autoInp.checked);
    syncPolling();
  });
  refreshBtn?.addEventListener("click", () => {
    void loadConnectedUsers(true);
  });

  syncPolling();
  void loadConnectedUsers();
}

const ADMIN_TAB_RENDERERS = {
  presence: renderAdminPresenceTab,
  badge: renderAdminBadgeTab,
  reports: renderAdminReportsTab,
  moderations: renderAdminModerationsTab,
  history: (panel) => renderAdminModerationsTab(panel, true),
  announcements: renderAdminAnnouncementsTab,
  admins: renderAdminUsersTab,
};

function getAdminTabs() {
  return [...document.querySelectorAll("#adminTabs [data-admin-tab]:not([hidden])")];
}

function renderAdminBody() {
  stopSuperConnectedPolling();
  syncAdminSuperTabVisibility();
  adminHistoryVisible = isSuperAdmin();
  const tabs = getAdminTabs();
  if (!tabs.some((tab) => tab.dataset.adminTab === adminActiveTab)) adminActiveTab = "reports";
  const bodyEl = document.getElementById("adminBody");
  bodyEl.setAttribute("aria-labelledby", `adminTab-${adminActiveTab}`);
  for (const tab of tabs) {
    const active = tab.dataset.adminTab === adminActiveTab;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  }

  setAdminStatus("");
  const panel = document.createElement("div");
  bodyEl.replaceChildren(panel);
  bodyEl.scrollTop = 0;
  void ADMIN_TAB_RENDERERS[adminActiveTab](panel);
}

export function openAdminWindow(tab = "reports") {
  if (!isAdminUser()) return;
  adminActiveTab = tab;
  const shell = document.getElementById("adminWindowShell");
  shell.hidden = false;
  bringToFront("admin");
  layoutHUD();
  renderAdminBody();
  document.getElementById(`adminTab-${adminActiveTab}`)?.focus();
}

export function closeAdminWindow() {
  stopSuperConnectedPolling();
  const shell = document.getElementById("adminWindowShell");
  shell.hidden = true;
  document.getElementById("adminBody").replaceChildren();
}

/** Closes the topmost open Game Menu sub-modal or the Escape Menu itself; returns true if handled. */
export function closeTopmostGameMenuModal() {
  const ordered = [
    ["itemCatalogModal", closeItemCatalogModal],
    ["bagCustomModal", closeBagCustomModal],
    ["gameMenuModal", closeGameMenuModal],
  ];
  for (const [id, closeFn] of ordered) {
    const el = document.getElementById(id);
    if (el && !el.hidden) {
      closeFn();
      playSfx("tab");
      return true;
    }
  }
  return false;
}

export function initGameMenu() {
  initInterfaceTheme();
  // Game Menu button bindings
  document.getElementById("gmSceneBtn")?.addEventListener("click", () => {
    playSfx("click");
    closeGameMenuModal();
    bus.emit("worldMap:open");
  });
  document.getElementById("gmBagCustomBtn")?.addEventListener("click", () => {
    playSfx("click");
    closeGameMenuModal();
    openBagCustomModal();
  });
  document.getElementById("gmItemSearchBtn")?.addEventListener("click", () => {
    playSfx("click");
    closeGameMenuModal();
    openItemCatalogModal();
  });
  document.getElementById("gmChangeCharBtn")?.addEventListener("click", () => {
    playSfx("tab");
    closeGameMenuModal();
    openGlueScreen("char-select");
  });
  document.getElementById("gmLoginBtn")?.addEventListener("click", () => {
    playSfx("coin");
    closeGameMenuModal();
    upgradeWithBattlenet();
  });
  document.getElementById("gmClassicWebBtn")?.addEventListener("click", () => {
    playSfx("tab");
    window.location.assign("/");
  });
  document.getElementById("gmAdminBtn")?.addEventListener("click", () => {
    playSfx("click");
    closeGameMenuModal();
    if (isSuperAdmin()) claimGmItem();
    else openAdminWindow("reports");
  });
  document.getElementById("gmClaimPassBtn")?.addEventListener("click", () => {
    playSfx("click");
    closeGameMenuModal();
    claimGmItem();
  });
  document.getElementById("gmLogoutBtn")?.addEventListener("click", () => {
    playSfx("tab");
    closeGameMenuModal();
    void logoutAccount();
  });
  document.getElementById("gmReturnBtn")?.addEventListener("click", () => {
    playSfx("tab");
    closeGameMenuModal();
  });

  // Bag Customizer controls
  document.getElementById("bagCustomCloseBtn")?.addEventListener("click", closeBagCustomModal);
  document.getElementById("bagCustomDoneBtn")?.addEventListener("click", closeBagCustomModal);
  document.getElementById("bagCustomSfxToggle")?.addEventListener("click", () => {
    state.soundOn = !state.soundOn;
    if (state.soundOn) playSfx("click");
    bus.emit("sfx:changed");
    logGeneral(state.soundOn ? t("GM_LOG_SFX_ON") : t("GM_LOG_SFX_OFF"));
    renderBagCustomModal();
  });
  document.getElementById("bagCustomResetBtn")?.addEventListener("click", () => {
    playSfx("click");
    const bagObj = state.bags[selectedBagCustomKey] || state.bags.backpack;
    if (state.bagIcons && selectedBagCustomKey in state.bagIcons) {
      const next = { ...state.bagIcons };
      delete next[selectedBagCustomKey];
      state.bagIcons = next;
    }
    applyBagIconsToState();
    bus.emit("bagIcons:changed");
    logGeneral(t("GM_LOG_ICON_RESET", { label: bagObj.label }));
    if (isOAuth()) void saveCloudPreferencesNow();
    renderBagCustomModal();
  });

  // Item Catalog Search controls
  document.getElementById("itemCatalogCloseBtn")?.addEventListener("click", closeItemCatalogModal);
  document.getElementById("itemCatalogDoneBtn")?.addEventListener("click", closeItemCatalogModal);
  document.getElementById("itemCatalogTargetBag")?.addEventListener("change", () => {
    renderCatalogResults(currentSearchResults, document.getElementById("itemCatalogStatus")?.textContent || "");
  });
  document.getElementById("itemCatalogSearchForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    if (itemSearchTimer) clearTimeout(itemSearchTimer);
    void runItemCatalogSearch(document.getElementById("itemCatalogSearchInput")?.value || "");
  });
  document.getElementById("itemCatalogSearchInput")?.addEventListener("input", (e) => {
    if (itemSearchTimer) clearTimeout(itemSearchTimer);
    const val = e.target.value;
    itemSearchTimer = setTimeout(() => {
      void runItemCatalogSearch(val);
    }, 240);
  });

  // Admin window controls
  makeDraggable("adminDragHandle", "adminWindowShell", "admin");
  document.getElementById("adminCloseBtn")?.addEventListener("click", closeAdminWindow);
  document.getElementById("adminTabs")?.addEventListener("click", (e) => {
    const tabBtn = e.target.closest("[data-admin-tab]");
    if (!tabBtn) return;
    playSfx("click");
    adminActiveTab = tabBtn.dataset.adminTab || "reports";
    renderAdminBody();
  });

  bindTabKeys(document.getElementById("adminTabs"));

  let wasOnGmIsland = hasIslandConsole();
  bus.on("scene:changed", () => {
    const wasIsland = wasOnGmIsland;
    syncAdminSuperTabVisibility();
    wasOnGmIsland = hasIslandConsole();
    if (wasIsland && !wasOnGmIsland) closeAdminWindow();
  });

  // Cross-module Bus Listeners
  bus.on("gameMenu:toggle", toggleGameMenuModal);
  bus.on("itemCatalog:open", (payload) => {
    openItemCatalogModal(payload?.targetBag || null);
  });
  bus.on("admin:open", (payload) => {
    openAdminWindow(payload?.tab || "reports");
  });
  bus.on("account:changed", () => {
    syncGameMenuState();
    syncAdminSuperTabVisibility();
    const adminWindow = document.getElementById("adminWindowShell");
    if (!adminWindow.hidden) {
      if (!isAdminUser()) closeAdminWindow();
      else if (adminHistoryVisible !== isSuperAdmin()) renderAdminBody();
    }
    const bagModal = document.getElementById("bagCustomModal");
    if (bagModal && !bagModal.hidden) renderBagCustomModal();
    const catModal = document.getElementById("itemCatalogModal");
    if (catModal && !catModal.hidden) {
      syncCatalogTargetBagOptions();
      renderCatalogResults(currentSearchResults, document.getElementById("itemCatalogStatus")?.textContent || "");
    }
  });
  bus.on("bag:changed", () => {
    const catModal = document.getElementById("itemCatalogModal");
    if (catModal && !catModal.hidden) {
      syncCatalogTargetBagOptions();
      renderCatalogResults(currentSearchResults, document.getElementById("itemCatalogStatus")?.textContent || "");
    }
  });
  bus.on("sfx:changed", () => {
    const bagModal = document.getElementById("bagCustomModal");
    if (bagModal && !bagModal.hidden) renderBagCustomModal();
  });

  syncGameMenuState();
}
