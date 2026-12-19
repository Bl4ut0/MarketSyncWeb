/* ==========================================================================
   WINDOW 1 MODULE: Classic 832x447 Auction House (Live MarketSync Engine)
   - Left Category Tree mirrors main site's getEraAuctionCategories(flavor) + live counts
   - Browse table powered off-thread by snapshotWorker.ts with Wowhead search & icon hydration
   - Auctions & History tab plots real multi-day historical snapshots via getItemHistory
   ========================================================================== */
import {
  isGuest,
  isOAuth,
  promptLoginModal,
  scheduleCloudPreferencesSync,
} from "./account.js";
import { QUALITY_COLOR, QUALITY_NAME, TAB_ART, TEX } from "./data.js";
import { addChatMessage } from "./chat.js";
import { bringToFront, makeDraggable, syncWindowVisibility } from "./layout.js";
import {
  describeVolatility,
  formatCaptureFreshness,
  getEraAuctionCategories,
  loadItemHistory,
  marketLabel,
  priceVolatilityPct,
  queryLiveAuctions,
  resolveItemIconSrc,
  scheduleNameLookup,
  searchQuickItem,
} from "./live-engine.js";
import { bus, getActiveHallMeta, getActivePartitionObj, getFlavorObj, getSelectedItem, state } from "./state.js";
import { hideTooltip, moveTooltip, showItemTooltip } from "./tooltip.js";
import {
  formatMoneyHTML,
  formatMoneyText,
  makeRowBarSkin,
  playSfx,
  splitCopper,
} from "./utils.js";
import {
  formatDateTime,
  formatInt,
  getLocaleBcp47,
  localizeFlavorShort,
  localizeMarketLabel,
  localizePartitionLabel,
} from "../../src/i18n/format.ts";
import {
  localizeCatalogLabel,
  localizeCategoryNode,
} from "../../src/i18n/catalogLabels.ts";
import { t } from "./i18n.js";

let suppressRowClickAfterSwipe = false;
let pendingModalAction = null;

export function updateWindowTitle() {
  const localizedMkt = localizeMarketLabel(marketLabel(state.market));
  const ahTitle = localizedMkt.endsWith(` ${t("NAV_AUCTION_HOUSE")}`) ? localizedMkt : `${localizedMkt} — ${t("NAV_AUCTION_HOUSE")}`;
  const suffix = state.tab === "browse" ? t("AH_TAB_BROWSE") : (state.tab === "bids" ? t("AH_TAB_BIDS") : t("AH_TAB_ANALYTICS"));
  document.getElementById("ahWindowTitle").textContent = `${ahTitle} — ${suffix}`;
}

export function renderAuctionHouseMoney() {
  document.getElementById("playerMoneyDisplay").innerHTML = formatMoneyHTML(state.playerCopper);
}

export function populateBidInputsFromItem(item) {
  if (!item) return;
  const minVal = (item.minPrice > 0 ? item.minPrice : 0) || item.bidMinPrice || item.bid || 0;
  const { g, s, c } = splitCopper(minVal);
  document.getElementById("bidGoldInput").value = String(g);
  document.getElementById("bidSilverInput").value = String(s).padStart(2, "0");
  document.getElementById("bidCopperInput").value = String(c).padStart(2, "0");
}

function readBidInputCopper() {
  const g = parseInt(document.getElementById("bidGoldInput").value || "0", 10) || 0;
  const s = parseInt(document.getElementById("bidSilverInput").value || "0", 10) || 0;
  const c = parseInt(document.getElementById("bidCopperInput").value || "0", 10) || 0;
  return Math.max(0, g * 10000 + s * 100 + c);
}

export function updateSelectionButtons() {
  const item = getSelectedItem();
  const canAct = Boolean(item && !item.isUserPosted);
  document.getElementById("browseBidBtn").disabled = !canAct;
  document.getElementById("browseBuyoutBtn").disabled = !canAct;
  document.getElementById("browseInspectBtn").disabled = !item;
}

export function switchTab(tabId) {
  state.tab = tabId;
  playSfx("tab");

  document.getElementById("auctionFrame").dataset.tab = tabId;
  const art = TAB_ART[tabId] || TAB_ART.browse;
  document.getElementById("bgTopLeft").src = art.tl;
  document.getElementById("bgTop").src = art.t;
  document.getElementById("bgTopRight").src = art.tr;
  document.getElementById("bgBotLeft").src = art.bl;
  document.getElementById("bgBot").src = art.b;
  document.getElementById("bgBotRightImg").setAttribute("href", art.br);

  document.querySelectorAll(".ah-tab-view").forEach((v) => v.classList.toggle("active", v.dataset.view === tabId));
  document.querySelectorAll(".ah-bottom-tab[data-tab]").forEach((tabBtn) => {
    const act = tabBtn.dataset.tab === tabId;
    tabBtn.classList.toggle("active", act);
    tabBtn.setAttribute("aria-selected", act ? "true" : "false");
  });

  updateWindowTitle();
  bus.emit("tab:changed", tabId);
  if (tabId === "bids") renderBidsTab();
  if (tabId === "auctions") {
    const target = state.analyticsItem || getSelectedItem() || state.rows[0] || null;
    if (target) {
      selectAnalyticsItem(target, false);
    } else {
      renderAnalyticsTab();
    }
  }
}

export function searchItemInAH(itemName) {
  state.windows.ah = true;
  switchTab("browse");
  bringToFront("ah");
  syncWindowVisibility();
  state.filters.category = "all";
  state.filters.sub = "all";
  state.filters.query = itemName;
  document.getElementById("browseNameInput").value = itemName;
  scheduleNameLookup(itemName);
  void queryLiveAuctions(true);
}

export function prepItemForSale(bagItem) {
  if (!bagItem || bagItem.soulbound) return;
  const loadedMatch = state.rows.find((r) => r.name.toLowerCase() === bagItem.name.toLowerCase());
  const target = loadedMatch || {
    itemId: bagItem.itemId || 0,
    itemKey: bagItem.itemKey || String(bagItem.itemId || bagItem.name),
    name: bagItem.name,
    quality: bagItem.quality ?? 1,
    icon: bagItem.icon,
    iconUrl: bagItem.iconUrl,
    category: bagItem.category || "Backpack Item",
    subCategory: bagItem.subCategory || "",
    minPrice: bagItem.minPrice || 0,
    maxPrice: bagItem.maxPrice || bagItem.minPrice || 0,
    totalQty: bagItem.totalQty || bagItem.qty || 1,
    listings: bagItem.listings || 1,
  };
  inspectItemInAnalytics(target);
  addChatMessage(t("AHJ_CHAT_INSPECTING", { name: bagItem.name }), "info");
}

export function inspectItemInAnalytics(item) {
  if (!item) return;
  state.windows.ah = true;
  state.analyticsItem = item;
  recordRecentItem(item);
  switchTab("auctions");
  bringToFront("ah");
  syncWindowVisibility();
}

// =========================================================================
// LEFT SIDEBAR: EXACT ERA AUCTION HOUSE CATEGORIES + LIVE COUNTS
// Matches MarketSyncWeb/client/src/App.tsx + shared/src/items.ts
// =========================================================================
export function renderCategories() {
  const container = document.getElementById("categoryList");
  container.innerHTML = "";

  const eraCategories = [
    ...getEraAuctionCategories(state.flavor),
    { id: "unclassified", label: t("UNCLASSIFIED"), subCategories: [] },
  ];

  // Compute total across top-level categories
  let totalAll = 0;
  for (const [k, v] of Object.entries(state.categoryCounts || {})) {
    if (!k.includes(":")) totalAll += v;
  }

  // "All Categories" root button (matching main site)
  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = `ah-cat-btn${state.filters.category === "all" ? " selected" : ""}`;
  allBtn.innerHTML = `<span class="ah-cat-label">${t("AHJ_ALL_CATEGORIES")}</span>${totalAll > 0 ? `<span class="ah-cat-count">${formatInt(totalAll)}</span>` : ""}`;
  allBtn.addEventListener("click", () => {
    playSfx("click");
    state.filters.category = "all";
    state.filters.sub = "all";
    renderCategories();
    void queryLiveAuctions(true);
  });
  container.appendChild(allBtn);

  eraCategories.forEach((rawCat) => {
    const cat = rawCat.id === "unclassified" ? rawCat : localizeCategoryNode(rawCat);
    const isCatActive = state.filters.category === cat.id;
    const count = state.categoryCounts[cat.id] ?? 0;
    // Show categories that have live items in this AH, or the currently active one
    if (count === 0 && !isCatActive) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ah-cat-btn${isCatActive && state.filters.sub === "all" ? " selected" : ""}`;
    btn.title = cat.label;
    btn.innerHTML = `<span class="ah-cat-label">${cat.label}</span>${count > 0 ? `<span class="ah-cat-count">${formatInt(count)}</span>` : ""}`;
    btn.addEventListener("click", () => {
      playSfx("click");
      if (isCatActive && state.filters.sub === "all") {
        state.filters.category = "all";
        state.filters.sub = "all";
      } else {
        state.filters.category = cat.id;
        state.filters.sub = "all";
      }
      renderCategories();
      void queryLiveAuctions(true);
    });
    container.appendChild(btn);

    if (isCatActive && cat.subCategories && cat.subCategories.length > 0) {
      cat.subCategories.forEach((sub) => {
        const subCount = state.categoryCounts[`${cat.id}:${sub.id}`] ?? 0;
        const isSubActive = state.filters.sub === sub.id;
        if (subCount === 0 && !isSubActive) return;

        const subBtn = document.createElement("button");
        subBtn.type = "button";
        subBtn.className = `ah-cat-btn sub${isSubActive ? " selected" : ""}`;
        subBtn.title = sub.label;
        subBtn.innerHTML = `<span class="ah-cat-label">${sub.label}</span>${subCount > 0 ? `<span class="ah-cat-count">${formatInt(subCount)}</span>` : ""}`;
        subBtn.addEventListener("click", () => {
          playSfx("click");
          state.filters.sub = isSubActive ? "all" : sub.id;
          renderCategories();
          void queryLiveAuctions(true);
        });
        container.appendChild(subBtn);
      });
    }
  });

  // Update Retail vs Classic level header label
  const lvlSortLbl = document.querySelector('#viewBrowse .ah-sort-btn[data-sort="level"] .ah-sort-label');
  if (lvlSortLbl) lvlSortLbl.textContent = state.flavor === "retail" ? t("AH_COL_ILVL") : t("AH_LVL");

  updateCategoryScrollbar();
}

function updateCategoryScrollbar() {
  const list = document.getElementById("categoryList");
  const thumb = document.getElementById("catSbThumb");
  const track = document.getElementById("catSbTrack");
  const maxScroll = Math.max(0, list.scrollHeight - list.clientHeight);
  if (maxScroll <= 1) { thumb.style.top = "0px"; thumb.style.opacity = "0.45"; return; }
  thumb.style.opacity = "1";
  thumb.style.top = `${Math.round((list.scrollTop / maxScroll) * Math.max(0, track.clientHeight - 24))}px`;
}

// =========================================================================
// LIVE BROWSE RESULTS TABLE
// =========================================================================
export function renderBrowseResults() {
  const rowsEl = document.getElementById("browseResultsRows");
  const emptyEl = document.getElementById("browseEmptyState");
  const emptyTitle = emptyEl.querySelector(".ah-empty-title");
  const emptySub = emptyEl.querySelector(".ah-empty-sub");
  const countEl = document.getElementById("browseResultCount");
  rowsEl.innerHTML = "";

  if (state.snapshotLoading || (state.queryLoading && state.rows.length === 0)) {
    emptyEl.hidden = false;
    emptyTitle.textContent = t("AHJ_LOADING_SNAPSHOT");
    emptySub.textContent = `${localizeFlavorShort(state.flavor)} · ${localizePartitionLabel(getActivePartitionObj().label)} (${localizeMarketLabel(marketLabel(state.market))})`;
    countEl.textContent = t("AHJ_LOADING");
    document.getElementById("pageCounterText").textContent = "—";
    updateResultsScrollbar();
    return;
  }

  if (state.snapshotError) {
    emptyEl.hidden = false;
    emptyTitle.textContent = t("AHJ_SNAPSHOT_UNAVAILABLE");
    emptySub.textContent = state.snapshotError;
    countEl.textContent = t("AHJ_ZERO_ITEMS");
    document.getElementById("pageCounterText").textContent = "1 / 1";
    updateResultsScrollbar();
    return;
  }

  const total = state.totalCount;
  const slice = state.rows.slice(state.scrollOffset, state.scrollOffset + state.pageSize);
  emptyEl.hidden = total > 0;
  if (total === 0) {
    emptyTitle.textContent = t("AHJ_NO_AUCTIONS");
    emptySub.textContent = t("AHJ_NO_AUCTIONS_SUB");
  }

  slice.forEach((item) => {
    const row = document.createElement("div");
    row.className = `browse-row${state.selectedKey === item.itemKey ? " selected" : ""}`;
    const qColor = QUALITY_COLOR[item.quality] || "#ffffff";
    const lvl = state.flavor === "retail" ? item.itemLevel : (item.reqLevel ?? item.itemLevel);
    const locCategory = item.category ? localizeCatalogLabel(item.category) : "";
    const locSubCategory = item.subCategory ? localizeCatalogLabel(item.subCategory) : "";
    const subNote = item.variants && item.variants.length > 1
      ? `<span class="row-name-sub">${t("AHJ_SUFFIX_VARIANTS", { count: formatInt(item.variants.length) })}</span>`
      : (locSubCategory ? `<span class="row-name-sub">${locSubCategory}</span>` : "");
    const icoSrc = resolveItemIconSrc(item);
    const maxLine = item.maxPrice > item.minPrice
      ? `<div class="price-line"><span class="price-tag">${t("AHJ_PRICE_HIGH")}</span>${formatMoneyHTML(item.maxPrice, true)}</div>`
      : "";

    row.innerHTML = `
      <div class="row-icon-btn">
        <img class="row-icon-img" src="${icoSrc}" alt="${item.name}" loading="lazy" draggable="false" />
        <img class="row-icon-frame" src="${TEX}/Buttons/UI-Quickslot2.PNG" alt="" draggable="false" />
        ${item.variants && item.variants.length > 1 ? `<span class="row-stack-count">${formatInt(item.variants.length)}</span>` : ""}
      </div>
      <div class="row-bar">
        ${makeRowBarSkin()}
        <div class="row-cell row-name" style="color:${qColor};">${item.name}${subNote}</div>
        <div class="row-cell row-lvl">${lvl && lvl > 1 ? formatInt(lvl) : ""}</div>
        <div class="row-cell row-dur" title="${t("AHJ_UNITS_ACROSS_LISTINGS", { qty: formatInt(item.totalQty), listings: formatInt(item.listings) })}">${formatInt(item.totalQty)} <span style="color:#9e9684;font-size:9.5px;">(${formatInt(item.listings)})</span></div>
        <div class="row-cell row-seller" title="${locCategory}">${locCategory || t("AHJ_MISC")}</div>
        <div class="row-cell row-prices">
          <div class="price-line"><span class="price-tag bid-tag">${t("AHJ_PRICE_MIN")}</span>${formatMoneyHTML(item.minPrice, true)}</div>
          ${maxLine}
        </div>
      </div>
    `;

    row.addEventListener("click", () => {
      if (suppressRowClickAfterSwipe) return;
      playSfx("click");
      state.selectedKey = item.itemKey;
      state.selectedItem = item;
      state.analyticsItem = item;
      recordRecentItem(item);
      populateBidInputsFromItem(item);
      renderBrowseResults();
      updateSelectionButtons();
    });
    // Right-click adds the listing's item to Codex's active bag
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      bus.emit("bag:add", item);
    });
    row.addEventListener("dblclick", () => {
      state.selectedKey = item.itemKey;
      state.selectedItem = item;
      state.analyticsItem = item;
      switchTab("auctions");
    });
    row.addEventListener("pointerenter", (e) => {
      if (e.pointerType !== "touch") {
        showItemTooltip(item, e, t("AHJ_HINT_BAG_HISTORY"));
      }
    });
    row.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") moveTooltip(e); });
    row.addEventListener("pointerleave", hideTooltip);
    rowsEl.appendChild(row);
  });

  const globalBase = (state.workerPage - 1) * state.workerPageSize;
  const startNum = total === 0 ? 0 : globalBase + state.scrollOffset + 1;
  const endNum = Math.min(total, globalBase + state.scrollOffset + slice.length);
  countEl.textContent = total === 0
    ? t("AHJ_ZERO_ITEMS_FOUND")
    : t("AHJ_ITEMS_RANGE", { start: formatInt(startNum), end: formatInt(endNum), total: formatInt(total) });

  const totalScreenPages = Math.max(1, Math.ceil(total / state.pageSize));
  const currentScreenPage = Math.min(totalScreenPages, Math.floor((globalBase + state.scrollOffset) / state.pageSize) + 1);
  document.getElementById("pageCounterText").textContent = `${formatInt(currentScreenPage)} / ${formatInt(totalScreenPages)}`;

  const prevDisabled = state.workerPage <= 1 && state.scrollOffset <= 0;
  const nextDisabled = (globalBase + state.scrollOffset + state.pageSize) >= total;
  document.getElementById("prevPageBtn").disabled = prevDisabled;
  document.getElementById("nextPageBtn").disabled = nextDisabled;
  document.getElementById("prevPageLbl").classList.toggle("disabled", prevDisabled);
  document.getElementById("nextPageLbl").classList.toggle("disabled", nextDisabled);

  updateResultsScrollbar();
}

function updateResultsScrollbar() {
  const thumb = document.getElementById("resSbThumb");
  const track = document.getElementById("resSbTrack");
  const maxOffset = Math.max(0, state.rows.length - state.pageSize);
  if (maxOffset <= 0) { thumb.style.top = "0px"; thumb.style.opacity = "0.4"; return; }
  thumb.style.opacity = "1";
  thumb.style.top = `${Math.round((state.scrollOffset / maxOffset) * Math.max(0, track.clientHeight - 24))}px`;
}

function scrollResultsBy(deltaRows) {
  const maxLocal = Math.max(0, state.rows.length - state.pageSize);
  const rawNext = state.scrollOffset + deltaRows;

  // Cross forward into next 48-row worker page cleanly
  if (rawNext > maxLocal && state.workerPage < state.totalPages) {
    state.workerPage += 1;
    state.scrollOffset = 0;
    void queryLiveAuctions(false);
    return;
  }
  // Cross backward into previous 48-row worker page cleanly
  if (rawNext < 0 && state.workerPage > 1) {
    state.workerPage -= 1;
    state.scrollOffset = Math.max(0, state.workerPageSize - state.pageSize);
    void queryLiveAuctions(false);
    return;
  }

  const clamped = Math.max(0, Math.min(maxLocal, rawNext));
  if (clamped !== state.scrollOffset) {
    state.scrollOffset = clamped;
    renderBrowseResults();
  }
}

export function closeConfirmModal() {
  document.getElementById("confirmModalBackdrop").hidden = true;
  pendingModalAction = null;
}

function openConfirmModal(kind, item) {
  const backdrop = document.getElementById("confirmModalBackdrop");
  const qColor = QUALITY_COLOR[item.quality] || "#ffffff";
  const isBuyout = kind === "buyout";
  const minPrice = item.minPrice ?? item.buyout ?? 0;
  const amount = isBuyout ? minPrice : Math.max(minPrice, readBidInputCopper());

  document.getElementById("confirmTitle").textContent = isBuyout ? t("AHJ_SIMULATE_BUYOUT") : t("AHJ_SIMULATE_BID");
  document.getElementById("confirmItemPreview").innerHTML =
    `<img src="${resolveItemIconSrc(item)}" alt="" /><span style="color:${qColor};">[${item.name}]</span>`;
  document.getElementById("confirmBody").textContent = isBuyout
    ? t("AHJ_CONFIRM_BUYOUT_BODY", { name: item.name })
    : t("AHJ_CONFIRM_BID_BODY", { name: item.name, partition: getActivePartitionObj().label });
  document.getElementById("confirmPrice").innerHTML = formatMoneyHTML(amount);

  pendingModalAction = () => {
    if (amount > state.playerCopper) {
      addChatMessage(t("AHJ_NOT_ENOUGH_GOLD", { amount: formatMoneyText(amount) }), "info");
      return;
    }
    state.playerCopper -= amount;
    bus.emit("money:changed");
    playSfx("coin");

    state.bids.unshift({
      ...item,
      yourBid: amount,
      status: isBuyout ? "AHJ_SIMULATED_BUYOUT" : "AHJ_SIMULATED_BID",
      won: isBuyout,
    });
    addChatMessage(
      t(isBuyout ? "AHJ_CHAT_SIM_BUYOUT" : "AHJ_CHAT_SIM_BID", { item: `<span style="color:${qColor}">[${item.name}]</span>`, amount: formatMoneyText(amount) }),
    );
    renderBidsTab();
  };
  backdrop.hidden = false;
}

export function renderBidsTab() {
  const listEl = document.getElementById("bidsList");
  const emptyEl = document.getElementById("bidsEmptyState");
  document.getElementById("bidsTabBadge").textContent = state.bids.length > 0 ? `(${state.bids.length})` : "";
  listEl.innerHTML = "";
  emptyEl.hidden = state.bids.length > 0;

  state.bids.forEach((b) => {
    const row = document.createElement("div");
    row.className = "bid-row";
    const lvl = state.flavor === "retail" ? b.itemLevel : (b.reqLevel ?? b.itemLevel);
    row.innerHTML = `
      <img src="${resolveItemIconSrc(b)}" alt="" style="width:26px; height:26px; border-radius:2px; border:1px solid #6b5a3d; margin-right:8px;" />
      <div style="width:200px; color:${QUALITY_COLOR[b.quality]}; font-weight:700; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${b.name}</div>
      <div style="width:54px; text-align:center;">${lvl && lvl > 1 ? lvl : ""}</div>
      <div style="width:92px; text-align:center; color:#ded5bd;">${t(b.won ? "AHJ_COMPLETED" : "AHJ_ACTIVE")}</div>
      <div style="width:112px; text-align:center;"><span class="bid-status-pill ${b.won ? "won" : "high"}">${t(b.status)}</span></div>
      <div style="flex:1; text-align:right; padding-right:8px;">${formatMoneyHTML(b.yourBid)}</div>
    `;
    row.addEventListener("pointerenter", (e) => { if (e.pointerType !== "touch") showItemTooltip(b, e); });
    row.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") moveTooltip(e); });
    row.addEventListener("pointerleave", hideTooltip);
    listEl.appendChild(row);
  });
}

// =========================================================================
// TAB 3: MARKETSYNC ANALYTICS (Matches In-Game MarketSync UI_Analytics.lua)
// Left: Recent Scans / Favorites + Search/Drop | Right: Banner, Trend + Filters, Metrics
// =========================================================================
const EVENT_LIMITS = [12, 24, 48, 96, 0];
let anSearchResults = null;
let anSearchTimer = null;

function normalizeTrackItem(item) {
  if (!item) return null;
  return {
    itemKey: item.itemKey || String(item.itemId || item.name),
    itemId: item.itemId || 0,
    name: item.name || "Unknown Item",
    quality: item.quality ?? 1,
    icon: item.icon,
    iconUrl: item.iconUrl,
    category: item.category || "",
    subCategory: item.subCategory || "",
    minPrice: item.minPrice ?? item.buyout ?? 0,
    maxPrice: item.maxPrice ?? item.minPrice ?? 0,
    totalQty: item.totalQty ?? 1,
    listings: item.listings ?? 1,
    variants: item.variants,
  };
}

function recordRecentItem(item) {
  const norm = normalizeTrackItem(item);
  if (!norm) return;
  const list = state.analytics.recentItems.filter((x) => x.itemKey !== norm.itemKey);
  list.unshift(norm);
  state.analytics.recentItems = list.slice(0, 40);
}

function isFavorited(item) {
  if (!item) return false;
  const key = item.itemKey || String(item.itemId || item.name);
  return state.analytics.favorites.some((f) => f.itemKey === key);
}

function toggleFavorite(item) {
  if (isGuest()) {
    promptLoginModal(t("AHJ_LOGIN_FAVORITES"));
    return;
  }
  const norm = normalizeTrackItem(item);
  if (!norm) return;
  if (isFavorited(norm)) {
    state.analytics.favorites = state.analytics.favorites.filter((f) => f.itemKey !== norm.itemKey);
  } else {
    state.analytics.favorites.unshift(norm);
  }
  if (isOAuth()) scheduleCloudPreferencesSync();
  renderAnalyticsList();
  updateFavBannerBtn();
}

function selectAnalyticsItem(item, triggerPlay = true) {
  if (!item) return;
  state.analyticsItem = item;
  recordRecentItem(item);
  if (triggerPlay) playSfx("click");
  renderAnalyticsTab();
  if (!item.isUserPosted) {
    void loadItemHistory(item, state.analytics.hours);
  }
}

function formatAxisMoney(copper) {
  const v = Math.max(0, Math.round(copper || 0));
  const gUnit = t("MSG_COIN_GOLD");
  const sUnit = t("MSG_COIN_SILVER");
  const cUnit = t("MSG_COIN_COPPER");
  if (v >= 100000) return `${formatInt(Math.round(v / 10000))}${gUnit}`;
  if (v >= 10000) return `${(v / 10000).toLocaleString(getLocaleBcp47(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })}${gUnit}`;
  if (v >= 100) {
    const s = Math.floor(v / 100);
    const c = v % 100;
    return c > 0 && s < 10 ? `${formatInt(s)}${sUnit} ${formatInt(c)}${cUnit}` : `${formatInt(s)}${sUnit}`;
  }
  return `${formatInt(v)}${cUnit}`;
}

function unixDayOfTs(tsSec) {
  return Math.floor(tsSec / 86400);
}

function isoDateOfUnixDay(uDay) {
  return new Date(uDay * 86400 * 1000 + 43200000).toISOString().slice(0, 10);
}

function parseIsoDateToUnixDay(str) {
  const m = String(str || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ms) ? Math.floor(ms / 86400000) : null;
}

function mondayWeekIndex(uDay) {
  // 1970-01-01 was Thursday (+3 days from Monday)
  return Math.floor((uDay + 3) / 7);
}

function weekStartUnixDay(weekIdx) {
  return weekIdx * 7 - 3;
}

function listAvailableWeeks(points) {
  const set = new Set();
  for (const p of points) {
    if (p.timestamp > 0) set.add(mondayWeekIndex(unixDayOfTs(p.timestamp)));
  }
  return Array.from(set).sort((a, b) => a - b);
}

function bucketOffsetOfTs(tsSec) {
  const d = new Date(tsSec * 1000);
  return d.getUTCHours() * 2 + (d.getUTCMinutes() >= 30 ? 1 : 0);
}

function formatBucketUtc(bucket) {
  const b = ((bucket % 48) + 48) % 48;
  const h = Math.floor(b / 2);
  const m = b % 2 === 0 ? "00" : "30";
  return `${String(h).padStart(2, "0")}:${m}`;
}

function filterHistoryPoints(allPoints) {
  const valid = (allPoints || []).filter((p) => p && p.minPrice > 0 && p.timestamp > 0);
  const an = state.analytics;
  if (valid.length === 0) return [];

  if (an.filterMode === "events") {
    return an.eventLimit > 0 ? valid.slice(-an.eventLimit) : valid;
  }
  if (an.filterMode === "date") {
    const fromD = parseIsoDateToUnixDay(an.fromDay);
    const toD = parseIsoDateToUnixDay(an.toDay);
    return valid.filter((p) => {
      const d = unixDayOfTs(p.timestamp);
      if (fromD != null && d < fromD) return false;
      if (toD != null && d > toD) return false;
      return true;
    });
  }
  if (an.filterMode === "week") {
    const weeks = listAvailableWeeks(valid);
    if (weeks.length === 0) return [];
    if (an.weekIndex == null || !weeks.includes(an.weekIndex)) {
      an.weekIndex = weeks[weeks.length - 1];
    }
    return valid.filter((p) => mondayWeekIndex(unixDayOfTs(p.timestamp)) === an.weekIndex);
  }
  if (an.filterMode === "time") {
    if (an.timeBucket == null) {
      an.timeBucket = bucketOffsetOfTs(valid[valid.length - 1].timestamp);
    }
    // Match exact 30-min bucket or same UTC hour (hourly captures land on :00 / :30)
    const targetHour = Math.floor(an.timeBucket / 2);
    const exact = valid.filter((p) => bucketOffsetOfTs(p.timestamp) === an.timeBucket);
    return exact.length > 0
      ? exact
      : valid.filter((p) => new Date(p.timestamp * 1000).getUTCHours() === targetHour);
  }
  return valid;
}

function refreshAnalyticsFilterUI() {
  const an = state.analytics;
  document.querySelectorAll("[data-an-hours]").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.anHours) === an.hours);
  });
  document.querySelectorAll("[data-an-fmode]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.anFmode === an.filterMode);
  });
  document.querySelectorAll("[data-an-limit]").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.anLimit) === an.eventLimit);
  });

  document.getElementById("anFilterGroupEvents").hidden = an.filterMode !== "events";
  document.getElementById("anFilterGroupDate").hidden = an.filterMode !== "date";
  document.getElementById("anFilterGroupWeek").hidden = an.filterMode !== "week";
  document.getElementById("anFilterGroupTime").hidden = an.filterMode !== "time";

  const weekLbl = document.getElementById("anWeekLabel");
  if (weekLbl) {
    weekLbl.textContent = an.weekIndex != null
      ? `Week of ${isoDateOfUnixDay(weekStartUnixDay(an.weekIndex))}`
      : "No weeks with data";
  }
  const timeInp = document.getElementById("anTimeInput");
  if (timeInp && document.activeElement !== timeInp) {
    timeInp.value = formatBucketUtc(an.timeBucket ?? 24);
  }
  const fromInp = document.getElementById("anDateFromInput");
  if (fromInp && document.activeElement !== fromInp) fromInp.value = an.fromDay || "";
  const toInp = document.getElementById("anDateToInput");
  if (toInp && document.activeElement !== toInp) toInp.value = an.toDay || "";
}

function updateFavBannerBtn() {
  const btn = document.getElementById("anFavToggleBtn");
  const alertBtn = document.getElementById("anAlertQuickBtn");
  const item = state.analyticsItem;
  if (alertBtn) {
    alertBtn.disabled = !item;
  }
  if (!btn) return;
  if (!item) {
    btn.disabled = true;
    btn.textContent = t("AN_FAV_ADD");
    btn.classList.remove("favorited");
    return;
  }
  btn.disabled = false;
  const fav = isOAuth() && isFavorited(item);
  btn.textContent = fav ? t("AHJ_FAVORITED") : t("AN_FAV_ADD");
  btn.classList.toggle("favorited", fav);
}

function getAnalyticsSidebarItems() {
  const an = state.analytics;
  if (anSearchResults !== null) return anSearchResults;

  if (an.listMode === "favorites") {
    return an.favorites.map((fav) => {
      const live = state.rows.find((r) => r.itemKey === fav.itemKey);
      return live || fav;
    });
  }

  // Recent Scans: inspected items pinned first, filled out with live AH rows (up to 40)
  const seen = new Set();
  const merged = [];
  for (const it of an.recentItems) {
    if (seen.has(it.itemKey)) continue;
    seen.add(it.itemKey);
    const live = state.rows.find((r) => r.itemKey === it.itemKey);
    merged.push(live || it);
  }
  for (const r of state.rows) {
    if (merged.length >= 40) break;
    if (seen.has(r.itemKey)) continue;
    seen.add(r.itemKey);
    merged.push(r);
  }
  return merged;
}

export function renderAnalyticsList() {
  const listEl = document.getElementById("anItemList");
  const favCountEl = document.getElementById("anFavCount");
  const recentBtn = document.getElementById("anModeRecentBtn");
  const favBtn = document.getElementById("anModeFavBtn");
  if (!listEl) return;

  const an = state.analytics;
  if (favCountEl) favCountEl.textContent = an.favorites.length > 0 ? `(${an.favorites.length})` : "";
  recentBtn.classList.toggle("active", an.listMode === "recent");
  favBtn.classList.toggle("active", an.listMode === "favorites");

  const items = getAnalyticsSidebarItems();
  const activeKey = state.analyticsItem?.itemKey || "";
  listEl.innerHTML = "";

  if (items.length === 0) {
    listEl.innerHTML = `<div class="an-list-empty">${
      an.listMode === "favorites"
        ? (isGuest()
          ? t("AHJ_LIST_EMPTY_FAV_GUEST")
          : t("AHJ_LIST_EMPTY_FAV", { add: t("AN_FAV_ADD") }))
        : t("AHJ_LIST_EMPTY_RECENT")
    }</div>`;
    return;
  }

  items.forEach((it) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `an-list-row${it.itemKey === activeKey ? " selected" : ""}`;
    const qColor = QUALITY_COLOR[it.quality] || "#ffffff";
    const price = it.minPrice ?? it.buyout ?? 0;
    btn.innerHTML = `
      <img class="an-list-ico" src="${resolveItemIconSrc(it)}" alt="" loading="lazy" />
      <span class="an-list-name" style="color:${qColor};">${it.name}</span>
      <span class="an-list-price">${price > 0 ? formatAxisMoney(price) : "—"}</span>
    `;
    btn.addEventListener("click", () => selectAnalyticsItem(it));
    btn.addEventListener("pointerenter", (e) => {
      if (e.pointerType !== "touch") showItemTooltip(it, e, t("AHJ_HINT_ANALYTICS"));
    });
    btn.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") moveTooltip(e); });
    btn.addEventListener("pointerleave", hideTooltip);
    listEl.appendChild(btn);
  });
}

export function renderAnalyticsTab() {
  renderAnalyticsList();

  const item = state.analyticsItem || getSelectedItem() || state.rows[0] || null;
  const emptyEl = document.getElementById("anEmptyState");
  const detailEl = document.getElementById("anDetailWrap");
  if (!item) {
    emptyEl.hidden = false;
    detailEl.hidden = true;
    return;
  }
  emptyEl.hidden = true;
  detailEl.hidden = false;

  // 1. Top Detail Banner
  document.getElementById("analyticsItemIcon").src = resolveItemIconSrc(item);
  const nameEl = document.getElementById("analyticsItemName");
  nameEl.textContent = item.name;
  nameEl.style.color = QUALITY_COLOR[item.quality] || "#ffffff";
  const subParts = [];
  if (item.itemId) subParts.push(`${t("AHJ_ITEM_ID_LABEL")} ${item.itemId}`);
  if (item.category) {
    const locCat = localizeCatalogLabel(item.category);
    const locSub = item.subCategory ? localizeCatalogLabel(item.subCategory) : "";
    subParts.push(locSub ? `${locCat} (${locSub})` : locCat);
  }
  document.getElementById("analyticsItemSub").textContent = subParts.join("  |  ") || t("AN_TITLE");
  updateFavBannerBtn();

  // 2. Filter & Plot Historical Price Trend
  const allPts = (state.historyPoints || []).filter((p) => p && p.minPrice > 0);
  const visiblePts = filterHistoryPoints(allPts);
  refreshAnalyticsFilterUI();

  const windowLbl = state.analytics.hours === 24 ? "24h" : (state.analytics.hours === 720 ? "30d" : "7d");
  document.getElementById("chartSubtitle").textContent = state.historyLoading
    ? t("AHJ_READING_SNAPSHOTS")
    : t("AHJ_CHART_SUBTITLE", { flavor: localizeFlavorShort(state.flavor), partition: localizePartitionLabel(getActivePartitionObj().label), market: localizeMarketLabel(marketLabel(state.market)), shown: formatInt(visiblePts.length), total: formatInt(allPts.length), window: windowLbl });
  document.getElementById("anChartHoverReadout").textContent = "";

  const unitNow = item.minPrice ?? item.buyout ?? 0;
  drawPriceHistoryChart(visiblePts, unitNow, allPts.length);

  // 3. Bottom 2-Column Metrics & Insights (Exact UI_Analytics.lua rows)
  document.getElementById("anMetricValue").innerHTML = unitNow > 0 ? formatMoneyHTML(unitNow, true) : `<span style="color:#888">—</span>`;

  const tsSec = state.activeBlockMeta?.timestamp || (allPts[allPts.length - 1]?.timestamp ?? 0);
  const ageHours = tsSec ? Math.max(0, (Date.now() - tsSec * 1000) / 3600000) : 999;
  const isStale = ageHours > 72;
  document.getElementById("anMetricConfidence").innerHTML = tsSec
    ? (isStale ? `<span style="color:#ff4444">${t("AHJ_STALE")}</span>` : `<span style="color:#00ff00">${t("AHJ_GOOD")}</span>`)
    : `<span style="color:#888888">—</span>`;
  document.getElementById("anMetricAge").innerHTML = tsSec
    ? `<span style="color:${isStale ? "#ff4444" : "#00ff00"}">${formatCaptureFreshness(tsSec)}</span>`
    : `<span style="color:#888888">${t("AHJ_UNKNOWN")}</span>`;
  document.getElementById("anMetricSource").textContent =
    t("AHJ_SOURCE_LOTS", { market: localizeMarketLabel(marketLabel(state.market)), lots: formatInt(item.listings ?? 1), qty: formatInt(item.totalQty ?? 1) });

  // Right Column: Intraday Analytics (30-min Buckets)
  const snapEl = document.getElementById("anMetricSnapshots");
  const bestTimeEl = document.getElementById("anMetricBestTime");
  const volEl = document.getElementById("anMetricVolatility");
  const rangeEl = document.getElementById("anMetricRange");

  if (state.historyLoading) {
    snapEl.innerHTML = `<span style="color:#ffd100">${t("AHJ_LOADING")}</span>`;
    bestTimeEl.innerHTML = `<span style="color:#888888">...</span>`;
    volEl.innerHTML = `<span style="color:#888888">...</span>`;
    rangeEl.innerHTML = `<span style="color:#888888">...</span>`;
    return;
  }

  snapEl.innerHTML = allPts.length > 0
    ? t(allPts.length === 1 ? "AHJ_SNAPSHOT_COUNT_ONE" : "AHJ_SNAPSHOT_COUNT", { count: allPts.length })
    : `<span style="color:#888888">${t("AHJ_NONE")}</span>`;

  if (allPts.length >= 3) {
    // Best Buy Time across UTC 30-min buckets (exact UI_Analytics.lua logic)
    const buckets = new Map();
    for (const pt of allPts) {
      const b = bucketOffsetOfTs(pt.timestamp);
      const cur = buckets.get(b) || { sum: 0, count: 0 };
      cur.sum += pt.minPrice;
      cur.count += 1;
      buckets.set(b, cur);
    }
    let bestBucket = null;
    let bestAvg = Infinity;
    for (const [b, d] of buckets.entries()) {
      const avg = d.sum / d.count;
      if (avg < bestAvg) {
        bestAvg = avg;
        bestBucket = b;
      }
    }
    bestTimeEl.innerHTML = bestBucket != null
      ? `<span style="color:#00ff00">${formatBucketUtc(bestBucket)} UTC</span> ${t("AHJ_AVG_PRICE", { price: formatAxisMoney(bestAvg) })}`
      : `<span style="color:#888888">${t("AHJ_INSUFFICIENT_DATA")}</span>`;

    // Exact addon Price Volatility formula: (max - min) / mean * 100
    const volPct = priceVolatilityPct(allPts.map((p) => p.minPrice));
    const volDesc = describeVolatility(volPct);
    volEl.innerHTML = `<span style="color:${volDesc.color}">${volDesc.text}</span>`;
  } else {
    bestTimeEl.innerHTML = `<span style="color:#888888">${t("AHJ_NEED_3_POINTS")}</span>`;
    volEl.innerHTML = `<span style="color:#888888">${t("AHJ_NEED_3_POINTS")}</span>`;
  }

  if (visiblePts.length === 0) {
    rangeEl.innerHTML = `<span style="color:#888888">${t("AHJ_NO_HISTORY")}</span>`;
  } else {
    const low = Math.min(...visiblePts.map((p) => p.minPrice));
    const high = Math.max(...visiblePts.map((p) => p.minPrice));
    rangeEl.textContent = `${formatAxisMoney(low)} - ${formatAxisMoney(high)}`;
  }
}

function drawPriceHistoryChart(pts, fallbackNow, totalCount) {
  const svg = document.getElementById("priceHistorySvg");
  const W = 546, H = 114, padL = 54, padR = 14, padT = 10, padB = 20;
  const cw = W - padL - padR, ch = H - padT - padB;

  if (state.historyLoading) {
    svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" fill="#ffd100" font-size="11" text-anchor="middle">${t("AHJ_LOADING_HISTORY")}</text>`;
    return;
  }

  if (pts.length === 0) {
    const msg = totalCount > 0
      ? t("AHJ_NO_MATCH")
      : (fallbackNow > 0
        ? t("AHJ_CURRENT_LOWEST", { price: formatMoneyText(fallbackNow) })
        : t("AHJ_INSUFFICIENT_HISTORY"));
    svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" fill="#888888" font-size="10.5" text-anchor="middle">${msg}</text>`;
    return;
  }

  if (pts.length === 1) {
    const p = pts[0];
    const y = padT + ch / 2;
    svg.innerHTML = `
      <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(180,155,105,0.2)" stroke-dasharray="3 3" />
      <text x="${padL - 6}" y="${y + 3}" fill="#a89f8c" font-size="9.5" text-anchor="end">${formatAxisMoney(p.minPrice)}</text>
      <circle cx="${padL + cw / 2}" cy="${y}" r="4" fill="#33b2ff" stroke="#111" stroke-width="1" />
      <text x="${padL + cw / 2}" y="${H - 5}" fill="#a89f8c" font-size="9" text-anchor="middle">${t("AHJ_ONE_SNAPSHOT", { price: formatMoneyText(p.minPrice) })}</text>
    `;
    return;
  }

  const prices = pts.map((p) => p.minPrice);
  const rawMin = Math.min(...prices);
  const rawMax = Math.max(...prices);
  const padVal = rawMax === rawMin ? Math.max(1, Math.round(rawMin * 0.1)) : Math.max(1, (rawMax - rawMin) * 0.12);
  const minV = Math.max(0, rawMin - padVal);
  const maxV = rawMax + padVal;
  const span = Math.max(1, maxV - minV);

  const xAt = (i) => padL + (i / (prices.length - 1)) * cw;
  const yAt = (v) => padT + ch - ((v - minV) / span) * ch;

  // Daily trendline (green, matching UI_Analytics.lua)
  const polyDaily = prices.map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(" ");
  const areaPath = `M ${xAt(0).toFixed(1)},${(padT + ch).toFixed(1)} ` +
    prices.map((v, i) => `L ${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(" ") +
    ` L ${xAt(prices.length - 1).toFixed(1)},${(padT + ch).toFixed(1)} Z`;

  const gridLines = [0, 0.5, 1].map((frac) => {
    const y = padT + ch * (1 - frac);
    const val = minV + span * frac;
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(160,140,100,0.2)" stroke-dasharray="3 3" />` +
      `<text x="${padL - 6}" y="${(y + 3).toFixed(1)}" fill="#a49b88" font-size="9" text-anchor="end">${formatAxisMoney(val)}</text>`;
  }).join("");

  const fmtTick = (ts) => formatDateTime(ts * 1000, { month: "short", day: "numeric" });
  const tickIdxs = Array.from(new Set([0, Math.floor(pts.length / 3), Math.floor((2 * pts.length) / 3), pts.length - 1]));
  const xTicks = tickIdxs.map((i) =>
    `<text x="${xAt(i).toFixed(1)}" y="${H - 4}" fill="#9c9380" font-size="9" text-anchor="middle">${i === pts.length - 1 ? t("AHJ_LATEST") : fmtTick(pts[i].timestamp)}</text>`
  ).join("");

  // Cyan granular snapshot squares (matching UI_Analytics.lua) + interactive hover hit targets
  const step = Math.max(1, Math.floor(prices.length / 36));
  const dots = pts
    .map((pt, i) => {
      const cx = xAt(i).toFixed(1);
      const cy = yAt(pt.minPrice).toFixed(1);
      const showMarker = i % step === 0 || i === pts.length - 1;
      const stamp = formatDateTime(pt.timestamp * 1000, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });
      const readout = `${stamp} · ${formatMoneyText(pt.minPrice)}${pt.totalQty ? ` · ${t("AHJ_QTY_ONLY", { qty: formatInt(pt.totalQty) })}` : ""}`;
      return (showMarker
        ? `<rect x="${(Number(cx) - 2.2).toFixed(1)}" y="${(Number(cy) - 2.2).toFixed(1)}" width="4.4" height="4.4" fill="#33b2ff" stroke="#0b0d10" stroke-width="0.8" />`
        : "") +
        `<circle cx="${cx}" cy="${cy}" r="7" fill="transparent" data-readout="${readout.replace(/"/g, "&quot;")}" class="an-hit-pt" style="cursor:crosshair;" />`;
    })
    .join("");

  svg.innerHTML = `
    <defs><linearGradient id="anGreenArea" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#33ff33" stop-opacity="0.22" /><stop offset="100%" stop-color="#33ff33" stop-opacity="0.01" />
    </linearGradient></defs>
    ${gridLines}${xTicks}
    <path d="${areaPath}" fill="url(#anGreenArea)" />
    <polyline points="${polyDaily}" fill="none" stroke="#33ff33" stroke-width="1.8" />
    ${dots}
  `;

  const readoutEl = document.getElementById("anChartHoverReadout");
  svg.querySelectorAll(".an-hit-pt").forEach((el) => {
    el.addEventListener("pointerenter", () => {
      if (readoutEl) readoutEl.textContent = el.dataset.readout || "";
    });
    el.addEventListener("pointerleave", () => {
      if (readoutEl) readoutEl.textContent = "";
    });
  });
}

export function initAuctionHouse() {
  makeDraggable("ahDragHandle", "ahWindowShell", "ah");
  renderAuctionHouseMoney();

  // Search & filters
  const nameInput = document.getElementById("browseNameInput");
  const minLvl = document.getElementById("browseMinLvl");
  const maxLvl = document.getElementById("browseMaxLvl");
  const syncInputsAndSearch = () => {
    state.filters.query = nameInput.value;
    state.filters.minLevel = minLvl.value.trim() ? parseInt(minLvl.value, 10) : null;
    state.filters.maxLevel = maxLvl.value.trim() ? parseInt(maxLvl.value, 10) : null;
    scheduleNameLookup(nameInput.value);
    void queryLiveAuctions(true);
  };
  nameInput.addEventListener("input", syncInputsAndSearch);
  nameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { playSfx("click"); syncInputsAndSearch(); } });
  minLvl.addEventListener("input", syncInputsAndSearch);
  maxLvl.addEventListener("input", syncInputsAndSearch);
  document.getElementById("browseSearchBtn").addEventListener("click", () => { playSfx("click"); syncInputsAndSearch(); });

  const rarityDD = document.getElementById("rarityDropdown");
  const rarityLbl = document.getElementById("rarityDropdownLabel");
  function updateRarityUI(val) {
    const isAll = val === "all" || val === "-1";
    rarityLbl.textContent = isAll ? t("AH_ALL") : (QUALITY_NAME[String(val)] || t("AH_ALL"));
    rarityLbl.style.color = isAll ? "#ffffff" : (QUALITY_COLOR[Number(val)] || "#ffffff");
    document.querySelectorAll(".wow-dropdown-opt").forEach((o) =>
      o.classList.toggle("selected", (isAll && o.dataset.rarity === "-1") || o.dataset.rarity === String(val))
    );
  }

  document.getElementById("browseResetBtn").addEventListener("click", () => {
    playSfx("click");
    nameInput.value = ""; minLvl.value = ""; maxLvl.value = "";
    document.getElementById("exactMatchCheck").checked = false;
    state.filters = { query: "", minLevel: null, maxLevel: null, rarity: "all", exactMatch: false, category: "all", sub: "all" };
    state.matchingItems = [];
    updateRarityUI("all");
    renderCategories();
    void queryLiveAuctions(true);
  });

  document.getElementById("rarityDropdownBtn").addEventListener("click", (e) => {
    e.stopPropagation(); playSfx("click"); rarityDD.classList.toggle("open");
  });
  document.querySelectorAll(".wow-dropdown-opt").forEach((opt) => {
    opt.addEventListener("click", () => {
      const raw = opt.dataset.rarity;
      state.filters.rarity = raw === "-1" ? "all" : String(raw);
      updateRarityUI(state.filters.rarity);
      rarityDD.classList.remove("open");
      playSfx("click");
      void queryLiveAuctions(true);
    });
  });

  document.getElementById("exactMatchCheck").addEventListener("change", (e) => {
    state.filters.exactMatch = e.target.checked;
    playSfx("click");
    void queryLiveAuctions(true);
  });

  document.querySelectorAll("#viewBrowse .ah-sort-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const field = btn.dataset.sort;
      if (!field) return;
      playSfx("click");
      if (state.sort.field === field) state.sort.asc = !state.sort.asc;
      else { state.sort.field = field; state.sort.asc = field !== "quality" && field !== "totalQty"; }
      document.querySelectorAll("#viewBrowse .ah-sort-btn").forEach((b) => {
        const act = b.dataset.sort === state.sort.field;
        b.classList.toggle("active", act);
        b.classList.toggle("asc", act && state.sort.asc);
      });
      void queryLiveAuctions(true);
    });
  });

  // Pagination + Wheel + Touch-Swipe + Pointer Scrollbars
  document.getElementById("prevPageBtn").addEventListener("click", () => { playSfx("click"); scrollResultsBy(-state.pageSize); });
  document.getElementById("nextPageBtn").addEventListener("click", () => { playSfx("click"); scrollResultsBy(state.pageSize); });
  document.getElementById("resSbUp").addEventListener("click", () => scrollResultsBy(-1));
  document.getElementById("resSbDown").addEventListener("click", () => scrollResultsBy(1));

  const resultsVP = document.getElementById("browseResultsViewport");
  resultsVP.addEventListener("wheel", (e) => { e.preventDefault(); scrollResultsBy(e.deltaY > 0 ? 2 : -2); }, { passive: false });

  let swipePid = null, swipeStartY = 0, swipeStartOffset = 0, swipeMoved = false;
  resultsVP.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch") return;
    swipePid = e.pointerId;
    swipeStartY = e.clientY;
    swipeStartOffset = state.scrollOffset;
    swipeMoved = false;
  });
  resultsVP.addEventListener("pointermove", (e) => {
    if (swipePid !== e.pointerId) return;
    const dy = swipeStartY - e.clientY;
    if (Math.abs(dy) > 10) swipeMoved = true;
    if (swipeMoved) {
      const rowDelta = Math.round(dy / 34);
      const maxOffset = Math.max(0, state.rows.length - state.pageSize);
      const next = Math.max(0, Math.min(maxOffset, swipeStartOffset + rowDelta));
      if (next !== state.scrollOffset) {
        state.scrollOffset = next;
        renderBrowseResults();
      }
    }
  });
  const endSwipe = (e) => {
    if (swipePid !== e.pointerId) return;
    swipePid = null;
    if (swipeMoved) {
      suppressRowClickAfterSwipe = true;
      setTimeout(() => { suppressRowClickAfterSwipe = false; }, 120);
    }
  };
  resultsVP.addEventListener("pointerup", endSwipe);
  resultsVP.addEventListener("pointercancel", endSwipe);

  const resThumb = document.getElementById("resSbThumb");
  const resTrack = document.getElementById("resSbTrack");
  let resSbPid = null;
  resThumb.addEventListener("pointerdown", (e) => {
    resSbPid = e.pointerId;
    try { resThumb.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
  });
  resThumb.addEventListener("pointermove", (e) => {
    if (resSbPid !== e.pointerId) return;
    const rect = resTrack.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientY - rect.top - 12) / Math.max(1, rect.height - 24)));
    const next = Math.round(pct * Math.max(0, state.rows.length - state.pageSize));
    if (next !== state.scrollOffset) { state.scrollOffset = next; renderBrowseResults(); }
  });
  const endResSb = (e) => { if (resSbPid === e.pointerId) { resSbPid = null; try { resThumb.releasePointerCapture(e.pointerId); } catch (_) {} } };
  resThumb.addEventListener("pointerup", endResSb);
  resThumb.addEventListener("pointercancel", endResSb);

  const catList = document.getElementById("categoryList");
  const catThumb = document.getElementById("catSbThumb");
  const catTrack = document.getElementById("catSbTrack");
  catList.addEventListener("scroll", updateCategoryScrollbar);
  document.getElementById("catSbUp").addEventListener("click", () => { catList.scrollTop -= 40; });
  document.getElementById("catSbDown").addEventListener("click", () => { catList.scrollTop += 40; });
  let catSbPid = null;
  catThumb.addEventListener("pointerdown", (e) => {
    catSbPid = e.pointerId;
    try { catThumb.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
  });
  catThumb.addEventListener("pointermove", (e) => {
    if (catSbPid !== e.pointerId) return;
    const rect = catTrack.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientY - rect.top - 12) / Math.max(1, rect.height - 24)));
    catList.scrollTop = Math.round(pct * Math.max(0, catList.scrollHeight - catList.clientHeight));
  });
  const endCatSb = (e) => { if (catSbPid === e.pointerId) { catSbPid = null; try { catThumb.releasePointerCapture(e.pointerId); } catch (_) {} } };
  catThumb.addEventListener("pointerup", endCatSb);
  catThumb.addEventListener("pointercancel", endCatSb);

  // Bid / Buyout / Analytics & Confirm Modal
  document.getElementById("browseBidBtn").addEventListener("click", () => { const item = getSelectedItem(); if (item) { playSfx("click"); openConfirmModal("bid", item); } });
  document.getElementById("browseBuyoutBtn").addEventListener("click", () => { const item = getSelectedItem(); if (item) { playSfx("click"); openConfirmModal("buyout", item); } });
  document.getElementById("browseInspectBtn").addEventListener("click", () => { const item = getSelectedItem(); if (item) inspectItemInAnalytics(item); });
  document.getElementById("confirmAcceptBtn").addEventListener("click", () => { const fn = pendingModalAction; closeConfirmModal(); if (fn) fn(); });
  document.getElementById("confirmCancelBtn").addEventListener("click", () => { playSfx("click"); closeConfirmModal(); });

  // Analytics Tab (UI_Analytics.lua) interactive controls
  document.getElementById("anModeRecentBtn").addEventListener("click", () => {
    state.analytics.listMode = "recent";
    anSearchResults = null;
    document.getElementById("anSearchInput").value = "";
    playSfx("click");
    renderAnalyticsList();
  });
  document.getElementById("anModeFavBtn").addEventListener("click", () => {
    state.analytics.listMode = "favorites";
    anSearchResults = null;
    document.getElementById("anSearchInput").value = "";
    playSfx("click");
    renderAnalyticsList();
  });

  const anSearchInput = document.getElementById("anSearchInput");
  const runAnSearch = async (autoSelectFirst = false) => {
    const q = anSearchInput.value.trim();
    if (!q) {
      anSearchResults = null;
      renderAnalyticsList();
      return;
    }
    const found = await searchQuickItem(q);
    anSearchResults = found;
    renderAnalyticsList();
    if (autoSelectFirst && found.length > 0) {
      selectAnalyticsItem(found[0]);
    }
  };
  anSearchInput.addEventListener("input", () => {
    if (anSearchTimer) clearTimeout(anSearchTimer);
    anSearchTimer = setTimeout(() => void runAnSearch(false), 200);
  });
  anSearchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (anSearchTimer) clearTimeout(anSearchTimer);
      void runAnSearch(true);
    }
  });

  // Allow dropping any item from Bags directly onto Analytics panel (just like in-game UI_Analytics.lua)
  ["anLeftInset", "anRightInset"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("dragover", (e) => {
      e.preventDefault();
      el.classList.add("drop-over");
    });
    el.addEventListener("dragleave", () => el.classList.remove("drop-over"));
    el.addEventListener("drop", async (e) => {
      e.preventDefault();
      el.classList.remove("drop-over");
      const name = e.dataTransfer?.getData("text/plain")?.trim();
      if (!name) return;
      const found = await searchQuickItem(name);
      if (found.length > 0) {
        selectAnalyticsItem(found[0]);
        return;
      }
      for (const bag of Object.values(state.bags)) {
        const hit = bag.items.find((i) => i.name.toLowerCase() === name.toLowerCase());
        if (hit) { prepItemForSale(hit); return; }
      }
    });
  });

  document.getElementById("anFavToggleBtn").addEventListener("click", () => {
    if (!state.analyticsItem) return;
    playSfx("click");
    toggleFavorite(state.analyticsItem);
  });
  document.getElementById("anAlertQuickBtn")?.addEventListener("click", () => {
    if (!state.analyticsItem) return;
    playSfx("click");
    if (isGuest()) {
      promptLoginModal(t("AHJ_LOGIN_ALERTS"));
      return;
    }
    const it = state.analyticsItem;
    state.account.prefillAlert = {
      item: it,
      marketPrice: it.minPrice ?? it.buyout ?? 0,
      condition: "below",
    };
    state.marketSync.alertsSub = "watchlist";
    bus.emit("ms:openTab", "alerts");
  });
  document.getElementById("anSearchAhBtn").addEventListener("click", () => {
    if (!state.analyticsItem) return;
    playSfx("click");
    searchItemInAH(state.analyticsItem.name);
  });
  document.getElementById("openMarketSyncWinBtn").addEventListener("click", () => {
    bus.emit("spell:cast", "deals");
  });

  document.querySelectorAll("[data-an-hours]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const hrs = Number(btn.dataset.anHours) || 168;
      if (state.analytics.hours === hrs) return;
      state.analytics.hours = hrs;
      playSfx("click");
      refreshAnalyticsFilterUI();
      if (state.analyticsItem) void loadItemHistory(state.analyticsItem, hrs);
    });
  });

  document.querySelectorAll("[data-an-fmode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.analytics.filterMode = btn.dataset.anFmode || "events";
      playSfx("click");
      renderAnalyticsTab();
    });
  });

  document.querySelectorAll("[data-an-limit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.analytics.filterMode = "events";
      state.analytics.eventLimit = Number(btn.dataset.anLimit) || 0;
      playSfx("click");
      renderAnalyticsTab();
    });
  });

  document.getElementById("anChartBox").addEventListener("wheel", (e) => {
    if (state.analytics.filterMode !== "events") return;
    e.preventDefault();
    const curIdx = Math.max(0, EVENT_LIMITS.indexOf(state.analytics.eventLimit));
    const nextIdx = Math.max(0, Math.min(EVENT_LIMITS.length - 1, curIdx + (e.deltaY > 0 ? 1 : -1)));
    if (nextIdx !== curIdx) {
      state.analytics.eventLimit = EVENT_LIMITS[nextIdx];
      renderAnalyticsTab();
    }
  }, { passive: false });

  document.getElementById("anDate7dBtn").addEventListener("click", () => {
    const today = unixDayOfTs(Math.floor(Date.now() / 1000));
    state.analytics.filterMode = "date";
    state.analytics.fromDay = isoDateOfUnixDay(today - 6);
    state.analytics.toDay = isoDateOfUnixDay(today);
    playSfx("click");
    renderAnalyticsTab();
  });
  document.getElementById("anDate30dBtn").addEventListener("click", () => {
    const today = unixDayOfTs(Math.floor(Date.now() / 1000));
    state.analytics.filterMode = "date";
    state.analytics.fromDay = isoDateOfUnixDay(today - 29);
    state.analytics.toDay = isoDateOfUnixDay(today);
    playSfx("click");
    if (state.analytics.hours < 720 && state.analyticsItem) {
      state.analytics.hours = 720;
      void loadItemHistory(state.analyticsItem, 720);
    } else {
      renderAnalyticsTab();
    }
  });
  document.getElementById("anDateAllBtn").addEventListener("click", () => {
    state.analytics.fromDay = "";
    state.analytics.toDay = "";
    playSfx("click");
    renderAnalyticsTab();
  });
  document.getElementById("anDateFromInput").addEventListener("change", (e) => {
    state.analytics.fromDay = e.target.value.trim();
    renderAnalyticsTab();
  });
  document.getElementById("anDateToInput").addEventListener("change", (e) => {
    state.analytics.toDay = e.target.value.trim();
    renderAnalyticsTab();
  });

  const stepWeek = (delta) => {
    const weeks = listAvailableWeeks((state.historyPoints || []).filter((p) => p.minPrice > 0));
    if (weeks.length === 0) return;
    let idx = weeks.indexOf(state.analytics.weekIndex);
    if (idx < 0) idx = weeks.length - 1;
    state.analytics.weekIndex = weeks[Math.max(0, Math.min(weeks.length - 1, idx + delta))];
    playSfx("click");
    renderAnalyticsTab();
  };
  document.getElementById("anWeekPrevBtn").addEventListener("click", () => stepWeek(-1));
  document.getElementById("anWeekNextBtn").addEventListener("click", () => stepWeek(1));

  const stepTime = (delta) => {
    state.analytics.timeBucket = (((state.analytics.timeBucket ?? 24) + delta) % 48 + 48) % 48;
    playSfx("click");
    renderAnalyticsTab();
  };
  document.getElementById("anTimePrevBtn").addEventListener("click", () => stepTime(-1));
  document.getElementById("anTimeNextBtn").addEventListener("click", () => stepTime(1));
  document.getElementById("anTimeInput").addEventListener("change", (e) => {
    const m = e.target.value.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (m) {
      const h = Math.max(0, Math.min(23, Number(m[1])));
      const half = Number(m[2]) >= 30 ? 1 : 0;
      state.analytics.timeBucket = h * 2 + half;
      renderAnalyticsTab();
    } else {
      refreshAnalyticsFilterUI();
    }
  });

  // Bottom tabs & Close buttons
  document.querySelectorAll(".ah-bottom-tab[data-tab]").forEach((tabBtn) => tabBtn.addEventListener("click", () => switchTab(tabBtn.dataset.tab)));
  document.getElementById("ahProfTabShortcut").addEventListener("click", () => {
    bus.emit("prof:openRecipe", {});
    playSfx("tab");
  });

  const closeAH = () => { state.windows.ah = false; playSfx("tab"); syncWindowVisibility(); };
  document.getElementById("ahTopCloseBtn").addEventListener("click", closeAH);
  document.getElementById("browseCloseBtn").addEventListener("click", closeAH);
  document.getElementById("bidsCloseBtn").addEventListener("click", closeAH);
  document.getElementById("auctionsCloseBtn").addEventListener("click", closeAH);
  document.getElementById("bidsReturnBrowseBtn").addEventListener("click", () => switchTab("browse"));
  document.getElementById("auctionsReturnBrowseBtn").addEventListener("click", () => switchTab("browse"));

  // Cross-module bus hooks
  bus.on("money:changed", renderAuctionHouseMoney);
  bus.on("ah:search", searchItemInAH);
  bus.on("ah:prepSell", prepItemForSale);
  bus.on("ah:inspectItem", inspectItemInAnalytics);
  bus.on("faction:changed", () => {
    const hall = getActiveHallMeta();
    document.getElementById("auctioneerPortrait").src = hall.portrait;
    updateWindowTitle();
  });
  bus.on("scene:changed", () => {
    const hall = getActiveHallMeta();
    document.getElementById("auctioneerPortrait").src = hall.portrait;
    updateWindowTitle();
  });
  bus.on("market:changed", () => {
    updateWindowTitle();
    renderCategories();
    renderBrowseResults();
    updateSelectionButtons();
  });
  bus.on("snapshot:loading", () => {
    renderCategories();
    renderBrowseResults();
  });
  bus.on("snapshot:error", () => {
    renderCategories();
    renderBrowseResults();
  });
  bus.on("snapshot:ready", () => {
    const hall = getActiveHallMeta();
    document.getElementById("auctioneerPortrait").src = hall.portrait;
    updateWindowTitle();
    renderCategories();
  });
  bus.on("auctions:updated", () => {
    renderCategories();
    renderBrowseResults();
    updateSelectionButtons();
    const sel = getSelectedItem();
    if (sel) populateBidInputsFromItem(sel);
    if (state.tab === "auctions") renderAnalyticsTab();
  });
  bus.on("history:updated", () => {
    if (state.tab === "auctions") renderAnalyticsTab();
  });
  bus.on("favorites:changed", () => {
    renderAnalyticsList();
    updateFavBannerBtn();
  });
  bus.on("account:changed", () => {
    renderAnalyticsList();
    updateFavBannerBtn();
  });
}
