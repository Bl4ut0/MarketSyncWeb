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
import { openGlueScreen } from "./glue-screens.js";
import { initInterfaceTheme } from "./interface-theme.js";
import { bringToFront, layoutHUD, makeDraggable, syncWindowVisibility } from "./layout.js";
import { resolveItemIconSrc, snapshotClient } from "./live-engine.js";
import {
  applyBagIconsToState,
  applyBagPresetToState,
  BAG_KEYS,
  bus,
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
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m ago` : `${hrs}h ago`;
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
  return d.toLocaleString(undefined, {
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
    logGeneral("Your bags are full. Free a slot to claim the GM Island Pass.");
    return;
  }
  if (existing) {
    state.openBags[existing] = true;
    bringToFront(existing);
    syncWindowVisibility();
  } else if (!addToActiveBag(GM_ITEM, target)) return;

  logGeneral("Visit GM Island from the world map or use your GM Island Pass to travel there.");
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
      subEl.textContent = "Guest Mode · Starter Backpack";
    }
  }
  if (changeCharBtn) changeCharBtn.hidden = !oauth;
  if (loginBtn) loginBtn.hidden = oauth;
  if (adminBtn) {
    const owner = isSuperAdmin();
    adminBtn.hidden = !isAdminUser();
    adminBtn.textContent = owner ? "Super Admin" : "Admin Panel";
    if (owner) adminBtn.dataset.wowTooltipDetail = "Claim the GM Island Pass. Travel from the map or use the pass in your bag.";
    else delete adminBtn.dataset.wowTooltipDetail;
  }
  if (gmPassBtn) gmPassBtn.hidden = !isAdminUser() || isSuperAdmin();
  if (logoutBtn) logoutBtn.textContent = oauth ? "Log Out" : "Return to Login Gate";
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
    sfxBtn.textContent = state.soundOn ? "Sound Effects: ON" : "Sound Effects: Muted";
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
      btn.title = locked ? "Log in with Battle.net to customize Bags 1–4" : `${bag.label} (${bag.slots} Slots)`;
      btn.innerHTML = `
        <img src="${esc(resolveBagIconSrc(key, state.bagIcons?.[key], bag.defaultIcon))}" alt="" draggable="false" />
        <span>${key === "backpack" ? "Backpack" : `${key.toUpperCase()} (${bag.slots})`}</span>
        ${locked ? `<span class="gm-lock-tag">🔒</span>` : ""}
      `;
      btn.addEventListener("click", () => {
        playSfx("click");
        bagCustomErrorMsg = "";
        if (locked) {
          promptLoginModal("Customize Extra Bags & Icons");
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
      ? `Customizing ${activeBagObj.label} (local session). Log in with Battle.net to equip 14 / 16 / 20 slot bags in Bags 1–4 & sync to cloud.`
      : `Selected: ${activeBagObj.label} (${activeBagObj.items.length}/${activeBagObj.slots} slots used) — synced to your Battle.net preferences.`;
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
      typeGrid.innerHTML = `<div class="gm-bag-fixed-note">Starter Backpack is fixed at 16 slots. ${guest ? "Log in with Battle.net to customize Bags 1–4 sizes." : "Select BAG1–BAG4 above to swap between 14, 16, and 20 slot bags."}</div>`;
    } else {
      BAG_TYPE_PRESETS.forEach((preset) => {
        const isCurrent = activeBagObj.presetId === preset.id;
        const tooSmall = activeBagObj.items.length > preset.slots;
        const card = document.createElement("button");
        card.type = "button";
        card.className = `gm-bag-type-card${isCurrent ? " active" : ""}`;
        card.disabled = tooSmall;
        card.title = tooSmall
          ? `Cannot equip ${preset.slots}-slot bag while ${activeBagObj.items.length} items are inside`
          : `${preset.label} (${preset.slots} Slots)`;
        card.innerHTML = `
          <img src="${esc(preset.iconSrc)}" alt="" draggable="false" />
          <div class="gm-bag-type-meta">
            <div class="gm-bag-type-name">${esc(preset.label)}</div>
            <div class="gm-bag-type-slots">${tooSmall ? `Need ≤${preset.slots} items` : `${preset.slots} Slots`}</div>
          </div>
        `;
        card.addEventListener("click", () => {
          playSfx("click");
          const result = applyBagPresetToState(selectedBagCustomKey, preset.id);
          if (!result.ok) {
            bagCustomErrorMsg = result.error || "Unable to equip bag.";
            renderBagCustomModal();
            return;
          }
          bagCustomErrorMsg = "";
          bus.emit("bag:changed");
          bus.emit("bagIcons:changed");
          logGeneral(`Equipped ${preset.label} (${preset.slots} slots) in ${selectedBagCustomKey.toUpperCase()}.`);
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
        logGeneral(`Updated ${activeBagObj.label} icon to ${preset.label}.`);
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
  const byName = findLoadedItemByName(entry.name);
  if (byName) return byName;
  if (entry.itemId > 0) {
    return state.rows.find((r) => Number(r.itemId) === Number(entry.itemId)) || null;
  }
  return null;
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
    listEl.innerHTML = `<div class="gm-empty">No matching World of Warcraft items found. Try another item name or numeric Item ID.</div>`;
    return;
  }

  listEl.innerHTML = "";
  results.forEach((entry) => {
    const ahMatch = findAhMatchForCatalogItem(entry);
    const qColor = QUALITY_COLOR[ahMatch?.quality ?? entry.quality ?? 1] || "#ffffff";
    const icoSrc = ahMatch ? resolveItemIconSrc(ahMatch) : (entry.iconUrl || resolveItemIconSrc(entry));
    const alreadyInBag = Boolean(targetBag?.items?.some((i) => i.name === entry.name));
    const ahBadgeHtml = ahMatch && ahMatch.minPrice > 0
      ? `<span class="gm-ah-price" title="Current AH Min Price">${formatMoneyHTML(ahMatch.minPrice, true)}</span>`
      : `<span class="gm-ah-unlisted">Not on AH</span>`;

    const row = document.createElement("div");
    row.className = "gm-item-row";
    row.innerHTML = `
      <img class="gm-item-ico" src="${esc(icoSrc)}" alt="" style="border-color:${qColor}" draggable="false" />
      <div class="gm-item-meta">
        <div class="gm-item-name" style="color:${qColor}">${esc(entry.name)}</div>
        <div class="gm-item-sub">ID #${entry.itemId} · ${esc(entry.category || "Item")}</div>
      </div>
      <div class="gm-item-right">
        ${ahBadgeHtml}
        <button type="button" class="gm-add-bag-btn"${alreadyInBag ? " disabled" : ""}>${alreadyInBag ? "In Bag" : "Add to Bag"}</button>
      </div>
    `;

    const addBtn = row.querySelector(".gm-add-bag-btn");
    addBtn?.addEventListener("click", () => {
      const selectedKey = document.getElementById("itemCatalogTargetBag")?.value || "backpack";
      const payload = {
        itemId: entry.itemId,
        itemKey: entry.itemKey || String(entry.itemId),
        name: entry.name,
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
        renderCatalogResults(currentSearchResults, `Added "${entry.name}" to ${state.bags[selectedKey]?.label || "Backpack"}.`);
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
    renderCatalogResults(currentSearchResults, `Popular Azeroth items (${currentSearchResults.length}) — search any WoW item name or ID above.`);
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
  renderCatalogResults(currentSearchResults, "Searching full World of Warcraft item catalog...");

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
        ? `Showing ${currentSearchResults.length} match${currentSearchResults.length === 1 ? "" : "es"} for Item #${exactNumericId}`
        : `No item metadata found for ID #${exactNumericId}.`,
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
      `Found ${currentSearchResults.length} item${currentSearchResults.length === 1 ? "" : "s"} across ${state.flavor} catalog.`,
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
          `Found ${currentSearchResults.length} item${currentSearchResults.length === 1 ? "" : "s"} across ${state.flavor} catalog.`,
        );
      } catch (_) {}
    }
  } else {
    renderCatalogResults(
      currentSearchResults,
      `Showing ${currentSearchResults.length} local matches (enter 2+ characters to search full WoW catalog).`,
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
  bodyEl.innerHTML = `<div class="gm-empty">Loading reports...</div>`;
  const res = await apiRequest(isSuperAdmin() ? "/api/admin/reports" : "/api/admin/reports?status=open");
  if (!bodyEl.isConnected) return;
  if (!res.ok) {
    bodyEl.innerHTML = `<div class="gm-empty">${esc(res.error || "Unable to load reports.")}</div>`;
    return;
  }
  const reports = Array.isArray(res.data) ? res.data : (res.data?.reports || []);
  if (reports.length === 0) {
    bodyEl.innerHTML = `<div class="gm-empty">No chat reports in queue.</div>`;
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
        <span class="gm-admin-meta">Reported by <b>${esc(rep.reporterBattletag)}</b> · ${esc(formatIsoDate(rep.createdAt))}</span>
      </div>
      <div class="gm-admin-quote">
        <div><b>[${esc(rep.messageAuthor)}]</b>${rep.messageBattletag ? ` <span class="gm-muted">(${esc(rep.messageBattletag)})</span>` : ""} · <span class="gm-muted">${esc(rep.messageFlavor)} / ${esc(rep.messageFaction)}</span></div>
        <div class="gm-quote-text">${esc(rep.messageText)}</div>
        ${rep.details ? `<div class="gm-quote-details">Reporter note: ${esc(rep.details)}</div>` : ""}
      </div>
      ${isResolved ? "" : `<div class="gm-admin-actions">
        <button type="button" class="gm-xs-btn" data-rep-act="dismiss">Dismiss</button>
        <button type="button" class="gm-xs-btn warn" data-rep-act="delete_message">Delete Msg</button>
        <button type="button" class="gm-xs-btn" data-rep-act="mute_1h"${!hasTargetUser ? " disabled title=\"No linked user ID\"" : ""}>Mute 1h</button>
        <button type="button" class="gm-xs-btn" data-rep-act="mute_24h"${!hasTargetUser ? " disabled title=\"No linked user ID\"" : ""}>Mute 24h</button>
        <button type="button" class="gm-xs-btn danger" data-rep-act="ban"${!hasTargetUser ? " disabled title=\"No linked user ID\"" : ""}>Ban Account</button>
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
        setAdminStatus(result.error || "Could not update report.", "error");
        return;
      }
      const target = rep.messageBattletag || rep.messageAuthor;
      const status = {
        dismiss: "Report dismissed.",
        delete_message: result.data?.messageDeleted ? `Deleted message #${rep.messageId}.` : "Report resolved.",
        mute_1h: `Muted ${target} for 1 hour.`,
        mute_24h: `Muted ${target} for 24 hours.`,
        ban: `Banned ${target} and sent them to The Chair.`,
      };
      if (action === "delete_message" && result.data?.messageDeleted) {
        logGeneral(`Admin deleted Barrens Chat message #${rep.messageId}.`);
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
  bodyEl.innerHTML = `<div class="gm-empty">Loading ${history ? "moderation history" : "active moderation"}…</div>`;
  const res = await apiRequest(history ? "/api/admin/moderations" : "/api/admin/moderations?activeOnly=1");
  if (!bodyEl.isConnected) return;
  if (!res.ok) {
    bodyEl.innerHTML = `<div class="gm-empty">${esc(res.error || "Unable to load moderations.")}</div>`;
    return;
  }
  const mods = Array.isArray(res.data) ? res.data : (res.data?.moderations || []);
  if (mods.length === 0) {
    bodyEl.innerHTML = `<div class="gm-empty">${history ? "No moderation records." : "No active mutes or bans."}</div>`;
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
    const status = mod.revokedAt ? "Revoked" : expired ? "Expired" : "Active";
    const endText = mod.revokedAt ? `Revoked ${formatIsoDate(mod.revokedAt)}`
      : mod.expiresAt ? `${expired ? "Expired" : "Expires"} ${formatIsoDate(mod.expiresAt)}`
        : "Permanent";
    card.innerHTML = `
      <div class="gm-admin-card-head">
        <span class="gm-pill ${mod.action === "ban" ? "danger" : "warn"}">${esc(mod.action.toUpperCase())}</span>
        <strong>${esc(mod.targetBattletag || mod.targetUserId)}</strong>
        ${history ? `<span class="gm-pill ${active ? "status-actioned" : "status-dismissed"}">${status}</span>` : ""}
        <span class="gm-admin-meta">${esc(endText)} · Issued by ${esc(mod.issuedBy)}${history ? ` · ${esc(formatIsoDate(mod.createdAt))}` : ""}</span>
      </div>
      ${mod.reason ? `<div class="gm-quote-details">${esc(mod.reason)}</div>` : ""}
      ${active ? `<div class="gm-admin-actions">
        <button type="button" class="gm-xs-btn" data-mod-revoke>Revoke</button>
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
        setAdminStatus(r.error || "Could not revoke moderation.", "error");
        return;
      }
      setAdminStatus(`Revoked ${mod.action} for ${mod.targetBattletag || mod.targetUserId}.`, "ok");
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
        <input type="text" class="gm-input" data-ann-title maxlength="140" placeholder="Announcement title..." required />
        <select class="gm-select" data-ann-cat aria-label="Category">
          ${ANNOUNCEMENT_CATEGORIES.map((c) => `<option value="${esc(c)}">${esc(c.charAt(0).toUpperCase() + c.slice(1))}</option>`).join("")}
        </select>
        <label class="gm-check-inline"><input type="checkbox" data-ann-pin /> Pin</label>
      </div>
      <textarea class="gm-textarea" data-ann-body maxlength="2000" rows="3" placeholder="Write announcement details..." required></textarea>
      <div class="gm-admin-form-actions">
        <button type="submit" class="gm-btn-primary">Post Announcement</button>
      </div>
    </form>
    <div class="gm-admin-list" data-ann-list><div class="gm-empty">Loading announcements...</div></div>
  `;

  const form = bodyEl.querySelector("[data-ann-form]");
  const listEl = bodyEl.querySelector("[data-ann-list]");

  const loadList = async () => {
    const res = await apiRequest("/api/announcements");
    if (!res.ok) {
      listEl.innerHTML = `<div class="gm-empty">${esc(res.error || "Could not load announcements.")}</div>`;
      return;
    }
    const items = Array.isArray(res.data) ? res.data : (res.data?.announcements || []);
    if (items.length === 0) {
      listEl.innerHTML = `<div class="gm-empty">No announcements posted yet.</div>`;
      return;
    }
    listEl.innerHTML = "";
    items.forEach((ann) => {
      const card = document.createElement("div");
      card.className = "gm-admin-card";
      card.innerHTML = `
        <div class="gm-admin-card-head">
          ${ann.pinned ? `<span class="gm-pill">Pinned</span>` : ""}
          <span class="gm-pill">${esc(ann.category)}</span>
          <strong>${esc(ann.title)}</strong>
          <span class="gm-admin-meta">${esc(ann.authorBattletag)} · ${esc(formatIsoDate(ann.createdAt))}</span>
        </div>
        <div class="gm-quote-details">${esc(ann.body).replace(/\r?\n/g, "<br/>")}</div>
        <div class="gm-admin-actions">
          <button type="button" class="gm-xs-btn danger" data-ann-del>Delete</button>
        </div>
      `;
      card.querySelector("[data-ann-del]")?.addEventListener("click", async () => {
        playSfx("click");
        const delRes = await apiRequest(`/api/admin/announcements/${encodeURIComponent(ann.id)}`, {
          method: "DELETE",
        });
        if (!delRes.ok) {
          setAdminStatus(delRes.error || "Could not delete announcement.", "error");
          return;
        }
        setAdminStatus(`Deleted announcement "${ann.title}".`, "ok");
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
      setAdminStatus(res.error || "Could not publish announcement.", "error");
      return;
    }
    form.reset();
    setAdminStatus(`Published "${title}".`, "ok");
    logGeneral(`Posted announcement "${title}".`);
    bus.emit("announcements:changed");
    void loadList();
  });

  void loadList();
}

async function renderAdminUsersTab(bodyEl) {
  bodyEl.innerHTML = `
    <div class="gm-admin-split">
      <div class="gm-admin-section">
        <div class="gm-admin-sec-title">Grant Admin Access</div>
        <form class="gm-admin-search-row" data-user-search-form>
          <input type="text" class="gm-input" data-user-q value="${esc(adminUsersQuery)}" placeholder="Search users by BattleTag or Bnet ID..." />
          <button type="submit" class="gm-xs-btn">Search</button>
        </form>
        <div class="gm-admin-list" data-user-results></div>
      </div>
      <div class="gm-admin-section">
        <div class="gm-admin-sec-title">Current Admins</div>
        <div class="gm-admin-list" data-admin-list><div class="gm-empty">Loading admins...</div></div>
      </div>
    </div>
  `;

  const searchForm = bodyEl.querySelector("[data-user-search-form]");
  const searchInp = bodyEl.querySelector("[data-user-q]");
  const resultsEl = bodyEl.querySelector("[data-user-results]");
  const adminsEl = bodyEl.querySelector("[data-admin-list]");

  const renderUserResults = () => {
    if (!adminUsersQuery.trim()) {
      resultsEl.innerHTML = `<div class="gm-empty">Enter a BattleTag or Battle.net ID to find users.</div>`;
      return;
    }
    if (adminUsersResults.length === 0) {
      resultsEl.innerHTML = `<div class="gm-empty">No matching users found.</div>`;
      return;
    }
    resultsEl.innerHTML = "";
    adminUsersResults.forEach((u) => {
      const row = document.createElement("div");
      row.className = "gm-admin-card compact";
      row.innerHTML = `
        <div class="gm-admin-card-head">
          <strong>${esc(u.battletag)}</strong>
          <span class="gm-admin-meta">Bnet ID: ${esc(u.bnetId)} · ${esc(String(u.region || "us").toUpperCase())}</span>
        </div>
        <div class="gm-admin-actions">
          <button type="button" class="gm-xs-btn" data-grant-btn>Grant Admin</button>
        </div>
      `;
      row.querySelector("[data-grant-btn]")?.addEventListener("click", async () => {
        playSfx("coin");
        const grantRes = await apiRequest("/api/admin/admins", {
          method: "POST",
          body: JSON.stringify({ bnetId: u.bnetId, battletag: u.battletag }),
        });
        if (!grantRes.ok) {
          setAdminStatus(grantRes.error || "Could not grant admin access.", "error");
          return;
        }
        setAdminStatus(`Granted admin access to ${u.battletag}.`, "ok");
        void loadAdmins();
      });
      resultsEl.appendChild(row);
    });
  };

  const loadAdmins = async () => {
    const res = await apiRequest("/api/admin/admins");
    if (!res.ok) {
      adminsEl.innerHTML = `<div class="gm-empty">${esc(res.error || "Could not load admin list.")}</div>`;
      return;
    }
    const admins = Array.isArray(res.data) ? res.data : (res.data?.admins || []);
    if (admins.length === 0) {
      adminsEl.innerHTML = `<div class="gm-empty">No admin records returned.</div>`;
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
          <span class="gm-admin-meta">ID ${esc(adm.bnetId)} · Granted by ${esc(adm.grantedBy || "system")}</span>
        </div>
        <div class="gm-admin-actions">
          ${isOwner ? `<span class="gm-muted">Protected Owner</span>` : `<button type="button" class="gm-xs-btn danger" data-revoke-admin>Revoke</button>`}
        </div>
      `;
      card.querySelector("[data-revoke-admin]")?.addEventListener("click", async () => {
        playSfx("click");
        const delRes = await apiRequest(`/api/admin/admins/${encodeURIComponent(adm.bnetId)}`, {
          method: "DELETE",
        });
        if (!delRes.ok) {
          setAdminStatus(delRes.error || "Could not revoke admin.", "error");
          return;
        }
        setAdminStatus(`Revoked admin access for ${adm.battletag}.`, "ok");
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
    resultsEl.innerHTML = `<div class="gm-empty">Searching users...</div>`;
    const res = await apiRequest(`/api/admin/users?q=${encodeURIComponent(adminUsersQuery)}`);
    if (!res.ok) {
      resultsEl.innerHTML = `<div class="gm-empty">${esc(res.error || "Search failed.")}</div>`;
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
  document.getElementById("adminTitle").textContent = hasIslandConsole() ? "Super Admin" : "Admin Panel";
}

function renderAdminBadgeTab(bodyEl) {
  const enabled = state.account.chatBadge === "blizz_gm";
  const activeChar = getActiveCharacter();
  const displayName = activeChar
    ? formatCharacterDisplayName(activeChar)
    : state.account.user?.battletag || "Owner";
  const tagText = state.account.user?.battletag || "Owner";

  bodyEl.innerHTML = `
    <div class="gm-super-stack">
      <div class="gm-super-card">
        <div class="gm-admin-card-head">
          <span class="gm-pill owner">Owner · Super Admin</span>
          <strong>${esc(tagText)}</strong>
          <span class="gm-status-pill ${enabled ? "active" : ""}">${enabled ? "BlizzGM Tag: ACTIVE" : "BlizzGM Tag: OFF"}</span>
        </div>
        <p class="gm-modal-note">
          Show the GM icon and cyan text on your Barrens Chat messages.
        </p>
        <div class="gm-super-preview ${enabled ? "is-gm" : ""}">
          <span class="gm-super-preview-label">Live Barrens Chat Preview</span>
          <div class="gm-super-preview-row">
            <span class="barrens-ch">[1. Barrens]</span>
            ${enabled ? `<img class="gm-blizz-badge-img" src="${GM_ICON}" alt="GM" draggable="false" />` : ""}
            <span class="${enabled ? "gm-author-preview" : "gm-author-normal"}">[${esc(displayName)}]:</span>
            <span class="${enabled ? "gm-text-preview" : ""}">Auction data synced for all realms.</span>
          </div>
        </div>
        <div class="gm-admin-actions">
          <button type="button" class="gm-menu-btn ${enabled ? "return" : "highlight"}" id="gmSuperBlizzToggleBtn" style="width:auto; min-width:210px;">
            ${enabled ? "Disable BlizzGM Tag" : "Enable BlizzGM Tag"}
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
      if (bodyEl.isConnected) setAdminStatus(res.error || "Could not update the GM chat badge.", "error");
      return;
    }
    state.account.chatBadge = res.data?.chatBadge === "blizz_gm" ? "blizz_gm" : null;
    if (res.data?.preferences) state.account.preferences = res.data.preferences;
    bus.emit("account:changed");
    if (bodyEl.isConnected && hasIslandConsole()) {
      renderAdminBadgeTab(bodyEl);
      setAdminStatus(state.account.chatBadge ? "GM chat badge enabled." : "GM chat badge disabled.", "ok");
    }
  });
}

function renderAdminPresenceTab(bodyEl) {
  bodyEl.innerHTML = `
    <div class="gm-super-stack">
      <div class="gm-super-card" data-super-connected-card>
        <div class="gm-super-conn-head">
          <div class="gm-admin-card-head">
            <strong>Live Connected Users</strong>
            <span class="gm-admin-meta" data-conn-updated>Loading...</span>
          </div>
          <div class="gm-admin-actions">
            <label class="gm-check-inline">
              <input type="checkbox" data-conn-auto${superConnectedAuto ? " checked" : ""} />
              Auto (15s)
            </label>
            <button type="button" class="gm-xs-btn" data-conn-refresh>Refresh</button>
          </div>
        </div>
        <div class="gm-presence-stats" data-conn-stats></div>
        <div class="gm-presence-list" data-conn-list>
          <div class="gm-empty">Scanning active WebSocket sessions...</div>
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
        <span class="gm-presence-stat-lbl">Total Connections</span>
      </div>
      <div class="gm-presence-stat">
        <span class="gm-presence-stat-val">${Number(snap?.uniqueSignedIn || 0)}</span>
        <span class="gm-presence-stat-lbl">Signed-In Users</span>
      </div>
      <div class="gm-presence-stat">
        <span class="gm-presence-stat-val">${Number(guests.total || 0)}</span>
        <span class="gm-presence-stat-lbl">Guests (${Number(guests.azeroth || 0)} AE / ${Number(guests.classic || 0)} Classic)</span>
      </div>
      <div class="gm-presence-stat">
        <span class="gm-presence-stat-val">${Number(bySurface.azeroth || 0)} / ${Number(bySurface.classic || 0)}</span>
        <span class="gm-presence-stat-lbl">Surfaces (AE / Classic)</span>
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
      if (updatedEl) updatedEl.textContent = "Unavailable";
      if (listEl) {
        listEl.innerHTML = `<div class="gm-empty">${esc(res.error || "Could not load connected users.")}</div>`;
      }
      if (guestsEl) guestsEl.textContent = "";
      return;
    }

    const snap = res.data || {};
    if (updatedEl) {
      const timeLabel = formatIsoDate(snap.generatedAt || Date.now());
      updatedEl.textContent = `Updated ${timeLabel}`;
    }

    renderPresenceStats(snap);

    if (snap.available === false) {
      if (listEl) {
        listEl.innerHTML = `<div class="gm-empty">Live presence tracking requires the Durable Object binding.</div>`;
      }
      if (guestsEl) guestsEl.textContent = "";
      return;
    }

    const users = Array.isArray(snap.users) ? snap.users : [];
    if (listEl) {
      if (users.length === 0) {
        listEl.innerHTML = `<div class="gm-empty">No signed-in Battle.net users currently connected.</div>`;
      } else {
        listEl.innerHTML = "";
        users.forEach((u) => {
          const card = document.createElement("div");
          card.className = "gm-admin-card";
          const rolePill =
            u.adminRole === "owner"
              ? `<span class="gm-pill owner">Owner</span>`
              : u.adminRole === "admin"
                ? `<span class="gm-pill">Admin</span>`
                : "";
          const badgeHtml =
            u.badge === "blizz_gm"
              ? `<img class="gm-blizz-badge-img" src="${GM_ICON}" alt="GM" draggable="false" />`
              : "";
          const surfaces = Array.isArray(u.surfaces) ? u.surfaces : [];
          const surfacePills = surfaces
            .map((surf) =>
              surf === "classic"
                ? `<span class="gm-surface-pill classic">Classic Web</span>`
                : `<span class="gm-surface-pill azeroth">Azeroth Exp</span>`,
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
              ? "Banned"
              : u.chatStatus === "muted"
                ? "Muted"
                : u.chatStatus === "active"
                  ? "Active"
                  : "No Char";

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
            metaParts.push(`<span class="gm-muted">No active character</span>`);
          }
          if (u.flavor) {
            const fl = getFlavorObj(u.flavor);
            metaParts.push(esc(fl?.id === u.flavor ? fl.short : u.flavor));
          }
          if (u.sceneId) {
            const scene = getSceneObj(u.sceneId);
            metaParts.push(esc(scene?.city || u.sceneId));
          }
          metaParts.push(`Connected ${esc(formatDurationSince(u.connectedAt))}`);

          const isSelfOrOwner =
            u.adminRole === "owner" || u.userId === state.account.user?.id;
          const quickActionsHtml = isSelfOrOwner
            ? ""
            : `
              <div class="gm-admin-actions">
                <button type="button" class="gm-xs-btn" data-conn-mod="mute" data-conn-dur="3600000">Mute 1h</button>
                <button type="button" class="gm-xs-btn warn" data-conn-mod="mute" data-conn-dur="86400000">Mute 24h</button>
                <button type="button" class="gm-xs-btn danger" data-conn-mod="ban">Ban Account</button>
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
                setAdminStatus(modRes.error || `Could not ${action} ${u.battletag}.`, "error");
                return;
              }
              setAdminStatus(
                action === "ban"
                  ? `Banned ${u.battletag} and sent them to The Chair.`
                  : `Muted ${u.battletag} in Barrens Chat.`,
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
          ? `Anonymous Guests: ${Number(g.total)} (${Number(g.azeroth)} Azeroth Experience · ${Number(g.classic)} Classic Web)`
          : "No anonymous guests currently connected.";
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
    logGeneral(`UI Sound Effects: ${state.soundOn ? "Enabled" : "Muted"}.`);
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
    logGeneral(`Reset ${bagObj.label} icon to default.`);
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

  bus.on("scene:changed", () => {
    const wasIsland = document.getElementById("adminTitle").textContent === "Super Admin";
    syncAdminSuperTabVisibility();
    if (wasIsland && !hasIslandConsole()) closeAdminWindow();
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
