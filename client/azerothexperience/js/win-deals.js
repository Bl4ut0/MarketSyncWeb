/* ==========================================================================
   WINDOW 3 MODULE: Standalone MarketSync Advanced Market Analytics Window
   Opened from the Minimap MarketSync Emblem or Action Bar [4]
   Powered directly by MarketSyncWeb's preparedAnalytics + snapshotWorker + moneyMakers
   Tabs: Overview & Block Map | Deals & Surges | Stable & Volume | Money Makers
   ========================================================================== */
import {
  encodeShoppingList,
  formatCopper,
  normalizeItemKey,
  safeDecodeShoppingList,
} from "@marketsync/shared";
import {
  createCloudAlert,
  createCloudList,
  deleteCloudAlert,
  deleteCloudList,
  formatSmartMoneyInput,
  getActiveCharacter,
  getEmailPreviewUrl,
  isGuest,
  isOAuth,
  markAllCloudNotificationsRead,
  markCloudNotificationRead,
  parseFlexibleMoney,
  refreshAccountData,
  resolveItemLabelAndIcon,
  sendCloudTestEmail,
  updateCloudAlert,
  updateCloudList,
  updateCloudNotificationSettings,
  upgradeWithBattlenet,
} from "./account.js";
import { QUALITY_COLOR } from "./data.js";
import { bringToFront, makeDraggable, syncWindowVisibility } from "./layout.js";
import {
  auctionToVendorFlips,
  bestOverall,
  craftForAuction,
  DEFAULT_ITEM_ICON,
  describeVolatility,
  disenchantFlips,
  evaluateAllRecipes,
  getActiveLanguage,
  getCachedWowheadTooltipMeta,
  getItemIconUrl,
  hasFactionMarkets,
  loadCraftData,
  loadMarketAnalytics,
  marketLabel,
  searchQuickItem,
  toWowheadLocale,
  vendorCrafts,
  volumeMoversRanking,
} from "./live-engine.js";
import {
  formatInt,
  formatLocalizedCopper,
  formatPercent,
  localizeFlavorShort,
  localizeMarketLabel,
  localizePartitionLabel,
} from "../../src/i18n/format.ts";
import { localizeCatalogLabel, localizeCategoryId } from "../../src/i18n/catalogLabels.ts";
import { bus, getActivePartitionObj, getFlavorObj, state } from "./state.js";
import { hideTooltip, moveTooltip, showItemTooltip } from "./tooltip.js";
import { formatMoneyHTML, formatMoneyText, playSfx } from "./utils.js";
import { t } from "./i18n.js";

const KIND_LABELS = {
  craft: "DEAL_KIND_CRAFT",
  vendorCraft: "DEAL_KIND_VENDOR_SHUFFLE",
  vendorFlip: "DEAL_KIND_VENDOR_FLIP",
  disenchant: "DEAL_KIND_DISENCHANT",
  buyLow: "DEAL_KIND_UNDERPRICED",
};

function resolveHydratedRow(row) {
  if (!row || row.isPetCage) return row;
  const lang = getActiveLanguage();
  const needsLocalizedName = Boolean(toWowheadLocale(lang));
  if (!needsLocalizedName && row.icon !== DEFAULT_ITEM_ICON) return row;
  const meta = getCachedWowheadTooltipMeta(row.itemId, state.flavor, lang);
  if (!meta) return row;
  return {
    ...row,
    name: (row.isFallback || needsLocalizedName) && meta.name ? meta.name : row.name,
    quality: meta.quality ?? row.quality,
    icon: meta.icon ?? row.icon,
    iconUrl: meta.icon ? getItemIconUrl(meta.icon) : row.iconUrl,
  };
}

function resolveHydratedName(itemId, fallbackName, lang = getActiveLanguage()) {
  if (itemId > 0 && toWowheadLocale(lang)) {
    const cachedName = getCachedWowheadTooltipMeta(itemId, state.flavor, lang)?.name;
    if (cachedName) return cachedName;
  }
  return fallbackName;
}

function rowIconSrc(row) {
  return row.iconUrl || getItemIconUrl(row.icon || DEFAULT_ITEM_ICON);
}

function formatSignedPct(pct, observations) {
  if (observations < 2) return t("DEAL_ONE_SCAN");
  return formatPercent(pct, 1, pct > 0);
}

function getTileTone(pct, observations) {
  if (observations < 2) {
    return {
      bg: "linear-gradient(145deg, rgba(28, 32, 42, 0.96), rgba(18, 20, 28, 0.98))",
      border: "rgba(200, 155, 60, 0.36)",
      badgeColor: "#d7b56d",
    };
  }
  if (pct >= 18) {
    return {
      bg: "linear-gradient(145deg, rgba(18, 86, 54, 0.95), rgba(11, 54, 34, 0.98))",
      border: "rgba(52, 211, 153, 0.65)",
      badgeColor: "#6ee7b7",
    };
  }
  if (pct >= 3.5) {
    return {
      bg: "linear-gradient(145deg, rgba(20, 62, 43, 0.94), rgba(13, 40, 29, 0.98))",
      border: "rgba(34, 197, 94, 0.45)",
      badgeColor: "#86efac",
    };
  }
  if (pct <= -18) {
    return {
      bg: "linear-gradient(145deg, rgba(96, 24, 34, 0.95), rgba(58, 14, 21, 0.98))",
      border: "rgba(248, 113, 113, 0.65)",
      badgeColor: "#fca5a5",
    };
  }
  if (pct <= -3.5) {
    return {
      bg: "linear-gradient(145deg, rgba(69, 24, 32, 0.94), rgba(43, 15, 21, 0.98))",
      border: "rgba(239, 68, 68, 0.45)",
      badgeColor: "#fda4af",
    };
  }
  return {
    bg: "linear-gradient(145deg, rgba(28, 32, 42, 0.95), rgba(17, 20, 28, 0.98))",
    border: "rgba(200, 155, 60, 0.32)",
    badgeColor: "#cbd5e1",
  };
}

/** Bruls-Huizing-van Wijk squarified treemap layout (same algorithm as MarketAnalyticsPanel.tsx) */
function computeSquarifiedTreemap(items, metric, aspectWidth = 600, aspectHeight = 250) {
  const weighted = (items || [])
    .map((item) => {
      const raw = metric === "gold"
        ? Math.max(1, item.marketValueCopper)
        : Math.max(1, item.row.totalQty);
      return { item, weight: Math.pow(raw, 0.56) };
    })
    .filter((d) => d.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 28);

  if (weighted.length === 0) return [];

  const totalWeight = weighted.reduce((sum, d) => sum + d.weight, 0);
  const totalArea = aspectWidth * aspectHeight;
  const nodes = weighted.map((d) => ({
    item: d.item,
    area: (d.weight / totalWeight) * totalArea,
  }));

  const rects = [];
  let rx = 0, ry = 0, rw = aspectWidth, rh = aspectHeight;

  const worstAspect = (row, side) => {
    if (row.length === 0 || side <= 0) return Number.POSITIVE_INFINITY;
    let sum = 0, minA = Number.POSITIVE_INFINITY, maxA = 0;
    for (const n of row) {
      sum += n.area;
      if (n.area < minA) minA = n.area;
      if (n.area > maxA) maxA = n.area;
    }
    const s2 = sum * sum;
    const w2 = side * side;
    return Math.max((w2 * maxA) / s2, s2 / (w2 * minA));
  };

  const layoutRow = (row) => {
    const sum = row.reduce((acc, n) => acc + n.area, 0);
    if (sum <= 0 || rw <= 0 || rh <= 0) return;
    if (rw >= rh) {
      const stripW = sum / rh;
      let cy = ry;
      for (const n of row) {
        const ch = n.area / stripW;
        rects.push({
          item: n.item,
          xPct: (rx / aspectWidth) * 100,
          yPct: (cy / aspectHeight) * 100,
          wPct: (stripW / aspectWidth) * 100,
          hPct: (ch / aspectHeight) * 100,
        });
        cy += ch;
      }
      rx += stripW;
      rw = Math.max(0, rw - stripW);
    } else {
      const stripH = sum / rw;
      let cx = rx;
      for (const n of row) {
        const cw = n.area / stripH;
        rects.push({
          item: n.item,
          xPct: (cx / aspectWidth) * 100,
          yPct: (ry / aspectHeight) * 100,
          wPct: (cw / aspectWidth) * 100,
          hPct: (stripH / aspectHeight) * 100,
        });
        cx += cw;
      }
      ry += stripH;
      rh = Math.max(0, rh - stripH);
    }
  };

  let currentRow = [];
  for (const node of nodes) {
    const shortSide = Math.min(rw, rh);
    if (currentRow.length === 0) {
      currentRow.push(node);
      continue;
    }
    const candidate = [...currentRow, node];
    if (worstAspect(candidate, shortSide) <= worstAspect(currentRow, shortSide)) {
      currentRow = candidate;
    } else {
      layoutRow(currentRow);
      currentRow = [node];
    }
  }
  if (currentRow.length > 0) layoutRow(currentRow);
  return rects;
}

function inspectRowInAHAnalytics(row) {
  playSfx("click");
  bus.emit("ah:inspectItem", row);
}

function renderKpiStrip() {
  const ms = state.marketSync;
  const payload = ms.payload;
  const macro = payload?.macro;
  const winLbl = ms.hours === 24 ? "24h" : (ms.hours === 720 ? "30d" : "7d");
  const locFlavor = localizeFlavorShort(state.flavor);
  const locPart = localizePartitionLabel(getActivePartitionObj().label);
  const locMkt = localizeMarketLabel(marketLabel(state.market));

  document.getElementById("msWinSubtitle").textContent =
    `${locFlavor} · ${locPart} · ${locMkt}`;
  document.getElementById("msKpiBreadthLbl").textContent = t("DEAL_KPI_BREADTH", { window: winLbl });
  document.getElementById("msKpiCapturesSub").textContent = t("DEAL_KPI_SAMPLED", { window: winLbl });

  const rawCatLbl = payload?.categories?.find((c) => c.id === ms.category)?.label || ms.category;
  const activeCatLbl = ms.category === "all"
    ? t("DEAL_KPI_TOTAL_VALUE")
    : t("DEAL_KPI_CATEGORY_VALUE", { category: localizeCategoryId(ms.category, rawCatLbl) });
  document.getElementById("msKpiCapLbl").textContent = activeCatLbl;

  if (!macro) {
    document.getElementById("msKpiCapVal").textContent = ms.loading ? t("DEAL_LOADING") : "—";
    document.getElementById("msKpiOutliers").textContent = "";
    document.getElementById("msKpiSupplyVal").textContent = "—";
    document.getElementById("msKpiSupplySub").textContent = "—";
    document.getElementById("msKpiBreadthVal").textContent = "—";
    document.getElementById("msKpiCapturesVal").textContent = "—";
    return;
  }

  document.getElementById("msKpiCapVal").innerHTML = formatMoneyHTML(macro.totalMarketValue, true);
  const outliers = payload.excludedOutliers || [];
  const outEl = document.getElementById("msKpiOutliers");
  if (outliers.length > 0) {
    outEl.textContent = outliers.length > 1
      ? t("DEAL_OUTLIER_MANY", { count: formatInt(outliers.length), name: outliers[0].name })
      : t("DEAL_OUTLIER_ONE", { name: outliers[0].name });
    outEl.title = outliers.map((o) => `${o.name} (${formatMoneyText(o.minPrice)})`).join(", ");
  } else {
    outEl.textContent = `${locFlavor} · ${locMkt}`;
    outEl.title = "";
  }

  document.getElementById("msKpiSupplyVal").textContent = t("DEAL_UNITS", { count: formatInt(macro.totalUnits) });
  document.getElementById("msKpiSupplySub").textContent =
    t("DEAL_LISTINGS_ITEMS", { listings: formatInt(macro.totalListings), items: formatInt(macro.uniqueItems) });
  document.getElementById("msKpiBreadthVal").innerHTML =
    `<span style="color:#4ade80">▲${formatInt(macro.risingCount)}</span> · <span style="color:#94a3b8">●${formatInt(macro.stableCount)}</span> · <span style="color:#f87171">▼${formatInt(macro.fallingCount)}</span>`;
  document.getElementById("msKpiCapturesVal").textContent =
    macro.sampledCaptures === 1 ? t("DEAL_CAPTURE_ONE", { count: formatInt(macro.sampledCaptures) }) : t("DEAL_CAPTURE_MANY", { count: formatInt(macro.sampledCaptures) });
}

function renderSectorSidebar() {
  const ms = state.marketSync;
  const sidebar = document.getElementById("msSectorSidebar");
  const listEl = document.getElementById("msSectorList");
  const hideSidebar = ms.tab === "money" || ms.tab === "lists" || ms.tab === "alerts";
  sidebar.hidden = hideSidebar;
  if (hideSidebar) return;

  listEl.innerHTML = "";
  const categories = ms.payload?.categories || [];
  const totalGold = Math.max(1, categories.reduce((acc, c) => acc + c.totalMarketValue, 0));

  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = `ms-sector-btn${ms.category === "all" ? " active" : ""}`;
  allBtn.innerHTML = `<div class="ms-sector-top"><span>${t("DEAL_ALL_SECTORS")}</span><span>${formatPercent(100, 0)}</span></div>`;
  allBtn.addEventListener("click", () => {
    if (ms.category === "all") return;
    ms.category = "all";
    playSfx("click");
    void loadMarketAnalytics(false);
  });
  listEl.appendChild(allBtn);

  categories.forEach((cat) => {
    const share = Math.max(1, Math.round((cat.totalMarketValue / totalGold) * 100));
    const isAct = ms.category === cat.id;
    const chColor = cat.avgChangePct > 2 ? "#4ade80" : (cat.avgChangePct < -2 ? "#f87171" : "#94a3b8");
    const catLabel = localizeCategoryId(cat.id, cat.label);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ms-sector-btn${isAct ? " active" : ""}`;
    btn.innerHTML = `
      <div class="ms-sector-top"><span>${catLabel}</span><span>${formatPercent(share, 0)}</span></div>
      <div class="ms-sector-sub">
        <span>${t("DEAL_QTY", { count: formatInt(cat.totalUnits) })}</span>
        <span style="color:${chColor}">${formatPercent(cat.avgChangePct, 1, cat.avgChangePct > 0)}</span>
      </div>
      <div class="ms-sector-bar"><div style="width:${Math.min(100, share)}%"></div></div>
    `;
    btn.addEventListener("click", () => {
      ms.category = isAct ? "all" : cat.id;
      playSfx("click");
      void loadMarketAnalytics(false);
    });
    listEl.appendChild(btn);
  });
}

function renderBlockMapView(container) {
  const ms = state.marketSync;
  const payload = ms.payload;
  const winLbl = ms.hours === 24 ? "24h" : (ms.hours === 720 ? "30d" : "7d");
  const rawCatLbl = payload.categories.find((c) => c.id === ms.category)?.label || ms.category;
  const catLbl = ms.category === "all"
    ? t("DEAL_ALL_SECTORS")
    : localizeCategoryId(ms.category, rawCatLbl);

  const head = document.createElement("div");
  head.className = "ms-pane-head";
  head.innerHTML = `
    <div>
      <div class="ms-pane-title">${t("DEAL_BLOCK_MAP_TITLE", { category: catLbl })}</div>
      <div class="ms-pane-sub">${t("DEAL_BLOCK_MAP_SUB", { size: ms.mapMetric === "gold" ? t("DEAL_SIZE_GOLD") : t("DEAL_SIZE_UNITS"), window: winLbl })}</div>
    </div>
    <div class="ms-pane-controls">
      <div class="ms-map-legend">
        <span><i style="background:#15803d"></i>${t("DEAL_LEGEND_SURGE")}</span>
        <span><i style="background:#334155"></i>${t("DEAL_LEGEND_STABLE")}</span>
        <span><i style="background:#7f1d1d"></i>${t("DEAL_LEGEND_DEAL")}</span>
      </div>
      <button type="button" class="ms-seg-btn${ms.mapMetric === "gold" ? " active" : ""}" data-map-metric="gold">${t("DEAL_GOLD_CAP")}</button>
      <button type="button" class="ms-seg-btn${ms.mapMetric === "units" ? " active" : ""}" data-map-metric="units">${t("DEAL_UNIT_TRAFFIC")}</button>
    </div>
  `;
  head.querySelectorAll("[data-map-metric]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ms.mapMetric = btn.dataset.mapMetric;
      playSfx("click");
      renderDealsWindow();
    });
  });
  container.appendChild(head);

  const source = ms.mapMetric === "gold" ? payload.blockMapByGold : payload.blockMapByUnits;
  const rects = computeSquarifiedTreemap(source, ms.mapMetric, 610, 260);
  if (rects.length === 0) {
    const empty = document.createElement("div");
    empty.className = "ms-empty-msg";
    empty.textContent = t("DEAL_EMPTY_BLOCK");
    container.appendChild(empty);
    return;
  }

  const mapEl = document.createElement("div");
  mapEl.className = "ms-treemap";
  rects.forEach((rect) => {
    const it = rect.item;
    const row = resolveHydratedRow(it.row);
    const tone = getTileTone(it.priceChangePct, it.observations);
    const qColor = QUALITY_COLOR[row.quality] || "#ffffff";
    const isLarge = rect.wPct >= 16 && rect.hPct >= 20;
    const isMedium = rect.wPct >= 10 && rect.hPct >= 13;
    const isTiny = rect.wPct < 8 || rect.hPct < 11;

    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "ms-tile";
    tile.style.left = `${rect.xPct}%`;
    tile.style.top = `${rect.yPct}%`;
    tile.style.width = `${rect.wPct}%`;
    tile.style.height = `${rect.hPct}%`;
    tile.innerHTML = `
      <div class="ms-tile-inner" style="background:${tone.bg}; border-color:${tone.border};">
        ${isTiny
          ? `<img class="ms-tile-ico solo" src="${rowIconSrc(row)}" alt="${row.name}" style="border-color:${qColor}" loading="lazy" />`
          : `<div class="ms-tile-head">
               <img class="ms-tile-ico" src="${rowIconSrc(row)}" alt="" style="border-color:${qColor}" loading="lazy" />
               <span class="ms-tile-name" style="color:${qColor}">${row.name}</span>
             </div>`
        }
        ${(isLarge || isMedium)
          ? `<div class="ms-tile-foot">
               ${isLarge ? `<span>${formatMoneyHTML(row.minPrice, true)}</span>` : ""}
               <span class="ms-tile-delta" style="color:${tone.badgeColor}">${
                 ms.mapMetric === "units" && !isLarge
                   ? `×${formatInt(row.totalQty)}`
                   : formatSignedPct(it.priceChangePct, it.observations)
               }</span>
             </div>`
          : ""
        }
      </div>
    `;
    tile.addEventListener("click", () => inspectRowInAHAnalytics(row));
    tile.addEventListener("pointerenter", (e) => {
      if (e.pointerType !== "touch") {
        showItemTooltip(
          row,
          e,
          t("DEAL_TILE_TIP", { window: winLbl, change: formatSignedPct(it.priceChangePct, it.observations), cap: formatMoneyText(it.marketValueCopper) }),
        );
      }
    });
    tile.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") moveTooltip(e); });
    tile.addEventListener("pointerleave", hideTooltip);
    mapEl.appendChild(tile);
  });
  container.appendChild(mapEl);
}

function renderRankedTableView(container, mode) {
  const ms = state.marketSync;
  const payload = ms.payload;
  const winLbl = ms.hours === 24 ? "24h" : (ms.hours === 720 ? "30d" : "7d");

  const meta = {
    deals: {
      title: t("DEAL_DEALS_TITLE"),
      sub: t("DEAL_DEALS_SUB", { window: winLbl }),
      items: payload.deals || [],
      col3: t("DEAL_COL_WINDOW_MEDIAN", { window: winLbl }),
      col5: t("DEAL_COL_PCT_MEDIAN"),
      empty: payload.macro.sampledCaptures < 2
        ? t("DEAL_EMPTY_DEALS_NEED")
        : t("DEAL_EMPTY_DEALS"),
    },
    gainers: {
      title: t("DEAL_SURGES_TITLE"),
      sub: t("DEAL_SURGES_SUB", { window: winLbl }),
      items: payload.gainers || [],
      col3: t("DEAL_COL_WINDOW_MEDIAN", { window: winLbl }),
      col5: t("DEAL_COL_WINDOW_SURGE", { window: winLbl }),
      empty: payload.macro.sampledCaptures < 2
        ? t("DEAL_EMPTY_SURGES_NEED")
        : t("DEAL_EMPTY_SURGES"),
    },
    stable: {
      title: t("DEAL_STABLE_TITLE"),
      sub: t("DEAL_STABLE_SUB", { window: winLbl }),
      items: payload.stableAnchors || [],
      col3: t("DEAL_COL_WINDOW_AVG", { window: winLbl }),
      col5: t("DEAL_COL_STABILITY"),
      empty: t("DEAL_EMPTY_STABLE"),
    },
    volume: {
      title: t("DEAL_VOLUME_TITLE"),
      sub: volumeMoversRanking(),
      items: payload.volumeMovers || [],
      col3: t("DEAL_COL_MARKET_CAP"),
      col5: t("DEAL_COL_UNIT_CHANGE"),
      empty: t("DEAL_EMPTY_VOLUME"),
    },
  }[mode];

  const isMoversTab = ms.tab === "movers";
  const head = document.createElement("div");
  head.className = "ms-pane-head";
  head.innerHTML = `
    <div>
      <div class="ms-pane-title">${meta.title}</div>
      <div class="ms-pane-sub">${meta.sub}</div>
    </div>
    <div class="ms-pane-controls">
      ${isMoversTab
        ? `<button type="button" class="ms-seg-btn${ms.moversSub === "deals" ? " active" : ""}" data-sub="deals">${t("DEAL_BTN_DEALS")}</button>
           <button type="button" class="ms-seg-btn${ms.moversSub === "gainers" ? " active" : ""}" data-sub="gainers">${t("DEAL_BTN_SURGES")}</button>`
        : `<button type="button" class="ms-seg-btn${ms.stableSub === "stable" ? " active" : ""}" data-sub="stable">${t("DEAL_BTN_STABLE")}</button>
           <button type="button" class="ms-seg-btn${ms.stableSub === "volume" ? " active" : ""}" data-sub="volume">${t("DEAL_BTN_VOLUME")}</button>`
      }
    </div>
  `;
  head.querySelectorAll("[data-sub]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (isMoversTab) ms.moversSub = btn.dataset.sub;
      else ms.stableSub = btn.dataset.sub;
      playSfx("click");
      renderDealsWindow();
    });
  });
  container.appendChild(head);

  if (meta.items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "ms-empty-msg";
    empty.textContent = meta.empty;
    container.appendChild(empty);
    return;
  }

  const wrap = document.createElement("div");
  wrap.className = "ms-table-wrap";
  const table = document.createElement("table");
  table.className = "ms-rank-table";
  table.innerHTML = `
    <thead>
      <tr>
        <th>${t("AH_COL_ITEM")}</th>
        <th class="num">${t("DEAL_COL_UNIT_PRICE")}</th>
        <th class="num">${meta.col3}</th>
        <th class="num">${t("DEAL_COL_SUPPLY")}</th>
        <th class="num">${meta.col5}</th>
      </tr>
    </thead>
    <tbody></tbody>
  `;
  const tbody = table.querySelector("tbody");

  meta.items.slice(0, 40).forEach((it) => {
    const row = resolveHydratedRow(it.row);
    const qColor = QUALITY_COLOR[row.quality] || "#ffffff";
    const col3Val = mode === "stable"
      ? it.windowAvgPrice
      : (mode === "volume" ? it.marketValueCopper : it.windowMedianPrice);

    let signalHtml = "";
    if (mode === "deals") {
      signalHtml = `<span class="ms-sig-deal">${formatPercent(it.dealPctOfMedian, 0)}</span>`;
    } else if (mode === "gainers") {
      signalHtml = `<span class="ms-sig-surge">${formatSignedPct(it.priceChangePct, it.observations)}</span>`;
    } else if (mode === "stable") {
      const vol = describeVolatility(it.volatilityPct);
      signalHtml = `<span class="ms-sig-stable">${formatPercent(it.stabilityScore, 0)}</span><span class="ms-muted-sm">${t("DEAL_VOL")} <span style="color:${vol.color}">${vol.text}</span></span>`;
    } else {
      signalHtml = `<span class="ms-sig-vol">${
        it.observations >= 2 ? `${it.qtyDelta > 0 ? "+" : ""}${formatInt(it.qtyDelta)}` : "—"
      }</span>`;
    }

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>
        <div class="ms-item-cell">
          <img src="${rowIconSrc(row)}" alt="" style="border-color:${qColor}" loading="lazy" />
          <div>
            <div class="ms-item-name" style="color:${qColor}">${row.name}</div>
            <div class="ms-item-cat">${row.category ? localizeCatalogLabel(row.category) : t("DEAL_MISC")}</div>
          </div>
        </div>
      </td>
      <td class="num">${formatMoneyHTML(row.minPrice, true)}</td>
      <td class="num">${formatMoneyHTML(col3Val, true)}</td>
      <td class="num">${formatInt(row.totalQty)}<span class="ms-muted-sm">${t("DEAL_LOTS", { count: formatInt(row.listings) })}</span></td>
      <td class="num">${signalHtml}</td>
    `;
    tr.addEventListener("click", () => inspectRowInAHAnalytics(row));
    tr.addEventListener("pointerenter", (e) => {
      if (e.pointerType !== "touch") showItemTooltip(row, e, t("DEAL_TIP_INSPECT"));
    });
    tr.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") moveTooltip(e); });
    tr.addEventListener("pointerleave", hideTooltip);
    tbody.appendChild(tr);
  });

  wrap.appendChild(table);
  container.appendChild(wrap);
}

function renderMoneyMakersView(container) {
  const head = document.createElement("div");
  head.className = "ms-pane-head";
  head.innerHTML = `
    <div>
      <div class="ms-pane-title">${t("DEAL_MONEY_TITLE")}</div>
      <div class="ms-pane-sub">${t("DEAL_MONEY_SUB")}</div>
    </div>
  `;
  container.appendChild(head);

  if (state.craftLoading) {
    container.innerHTML += `<div class="ms-empty-msg" style="color:#ffd100">${t("DEAL_MONEY_SCANNING")}</div>`;
    return;
  }

  if (!state.craftCatalog || !state.craftQuotes) {
    const msg = document.createElement("div");
    msg.className = "ms-empty-msg";
    msg.textContent = state.craftError || t("DEAL_MONEY_NO_CATALOG");
    container.appendChild(msg);
    return;
  }

  const catalog = state.craftCatalog;
  const quotes = state.craftQuotes;
  const estimates = evaluateAllRecipes(catalog, quotes);
  const topDeals = bestOverall(
    [
      craftForAuction(catalog, quotes, estimates),
      vendorCrafts(catalog, quotes, estimates),
      auctionToVendorFlips(catalog, quotes),
      disenchantFlips(state.flavor, quotes),
    ],
    24,
  );

  if (topDeals.length === 0) {
    const msg = document.createElement("div");
    msg.className = "ms-empty-msg";
    msg.textContent = t("DEAL_MONEY_EMPTY");
    container.appendChild(msg);
    return;
  }

  const listEl = document.createElement("div");
  listEl.className = "deals-list";
  topDeals.forEach((d) => {
    const row = document.createElement("div");
    row.className = "deal-row";
    const ico = d.iconUrl || getItemIconUrl(d.icon || DEFAULT_ITEM_ICON);
    const kindLbl = KIND_LABELS[d.kind] ? t(KIND_LABELS[d.kind]) : d.kind;
    const itemName = resolveHydratedName(d.itemId, d.name);
    row.innerHTML = `
      <img class="d-ico" src="${ico}" alt="" />
      <div class="deal-mid">
        <div class="deal-name" style="color:${QUALITY_COLOR[d.quality ?? 1]}">${itemName}</div>
        <div class="deal-meta">${t("DEAL_MONEY_META", { kind: kindLbl, cost: formatMoneyText(d.cost) })}${d.supply ? ` · ${t("DEAL_LISTED", { count: formatInt(d.supply) })}` : ""}${d.bidMinPrice > 0 ? ` · ${t("AH_BID")}: ${formatMoneyText(d.bidMinPrice)}` : ""}</div>
      </div>
      <div class="deal-right">
        <div>${formatMoneyHTML(d.profit, true, true)}</div>
        <div class="deal-roi">${t("DEAL_ROI", { roi: formatInt(Math.round(d.roi)) })}</div>
      </div>
    `;
    row.addEventListener("click", () => {
      playSfx("click");
      if ((d.kind === "craft" || d.kind === "vendorCraft") && d.profession && d.estimate) {
        bus.emit("prof:openRecipe", { profId: d.profession, recipeId: d.estimate.recipe.id });
      } else {
        bus.emit("ah:search", d.itemId > 0 ? `#${d.itemId}` : itemName);
      }
    });
    listEl.appendChild(row);
  });
  container.appendChild(listEl);
}

// =========================================================================
// TAB 5 & TAB 6 HELPERS: Guest Gate, Cloud Shopping Lists & Stock Alerts
// =========================================================================
const CONDITION_META = {
  below: { label: "DEAL_COND_BELOW", short: "DEAL_COND_BELOW_SHORT", kind: "price", badgeCls: "put" },
  above: { label: "DEAL_COND_ABOVE", short: "DEAL_COND_ABOVE_SHORT", kind: "price", badgeCls: "call" },
  qty_below: { label: "DEAL_COND_QTY_BELOW", short: "DEAL_COND_QTY_BELOW_SHORT", kind: "qty", badgeCls: "squeeze" },
  qty_above: { label: "DEAL_COND_QTY_ABOVE", short: "DEAL_COND_QTY_ABOVE_SHORT", kind: "qty", badgeCls: "flood" },
  sales_above: { label: "DEAL_COND_SALES", short: "DEAL_COND_SALES_SHORT", kind: "sales", badgeCls: "vel" },
};

const listsUiState = {
  importOpen: false,
  importText: "",
  copiedMs1: "",
  status: "",
  error: "",
  itemSearch: "",
  selectedSearchItem: null,
  searchMatches: [],
};

const alertsUiState = {
  targetText: "13468",
  selectedItem: null,
  marketPrice: 0,
  marketSupply: 0,
  condition: "below",
  thresholdText: "",
  scope: "main", // "main" | "neutral"
  urgent: false,
  note: "",
  characterId: "",
  notifyOnsite: true,
  emailEnabled: true,
  soundCue: true,
  ruleSearch: "",
  searchMatches: [],
  status: "",
  error: "",
};

let listsSearchTimer = null;
let alertsSearchTimer = null;

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatRelAgo(isoOrTs) {
  const ms = typeof isoOrTs === "number" ? isoOrTs * 1000 : Date.parse(String(isoOrTs || ""));
  if (!Number.isFinite(ms) || ms <= 0) return t("DEAL_RECENTLY");
  const mins = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (mins < 1) return t("DEAL_JUST_NOW");
  if (mins < 60) return t("DEAL_MINUTES_AGO", { count: mins });
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return t("DEAL_HOURS_AGO", { count: hrs });
  return t("DEAL_DAYS_AGO", { count: Math.floor(hrs / 24) });
}

function renderGuestGateView(container, featureTitle, featureDesc, bullets) {
  const wrap = document.createElement("div");
  wrap.className = "ms-guest-gate";
  wrap.innerHTML = `
    <div class="ms-guest-card">
      <div class="ms-guest-icon">⚔</div>
      <div class="ms-guest-title">${esc(featureTitle)}</div>
      <p class="ms-guest-desc">${esc(featureDesc)}</p>
      <ul class="ms-guest-bullets">
        ${bullets.map((b) => `<li>${esc(b)}</li>`).join("")}
      </ul>
      <div class="ms-guest-actions">
        <select class="ms-select-sm" aria-label="${t("DEAL_REGION_ARIA")}">
          <option value="us"${state.account.region === "us" ? " selected" : ""}>${t("DEAL_REGION_OPT", { region: "US" })}</option>
          <option value="eu"${state.account.region === "eu" ? " selected" : ""}>${t("DEAL_REGION_OPT", { region: "EU" })}</option>
          <option value="kr"${state.account.region === "kr" ? " selected" : ""}>${t("DEAL_REGION_OPT", { region: "KR" })}</option>
          <option value="tw"${state.account.region === "tw" ? " selected" : ""}>${t("DEAL_REGION_OPT", { region: "TW" })}</option>
        </select>
        <button type="button" class="ms-bnet-cta">${t("DEAL_LOGIN_BNET")}</button>
      </div>
      <div class="ms-guest-note" hidden></div>
    </div>
  `;
  const regSel = wrap.querySelector("select");
  const ctaBtn = wrap.querySelector(".ms-bnet-cta");
  const noteEl = wrap.querySelector(".ms-guest-note");
  regSel?.addEventListener("change", () => {
    state.account.region = regSel.value;
  });
  ctaBtn?.addEventListener("click", () => {
    playSfx("coin");
    const ok = upgradeWithBattlenet(regSel?.value || state.account.region);
    if (!ok && noteEl) {
      noteEl.textContent = state.account.statusMessage || t("DEAL_OAUTH_UNAVAILABLE");
      noteEl.hidden = false;
    }
  });
  container.appendChild(wrap);
}

function buildItemPayloadForCloudList(rawItem, resolvedMeta) {
  const parsed = normalizeItemKey(resolvedMeta.itemKey || String(rawItem.itemId || rawItem.id));
  return {
    id: parsed.itemId,
    ...(parsed.suffix > 0 ? { s: parsed.suffix } : {}),
    q: Math.max(1, Math.trunc(Number(rawItem.q) || 1)),
    ...(rawItem.m && Number(rawItem.m) > 0 ? { m: Math.trunc(Number(rawItem.m)) } : {}),
    nm: rawItem.nm || resolvedMeta.name,
    ...(rawItem.nt ? { nt: String(rawItem.nt).slice(0, 256) } : {}),
    ...(rawItem.d === 1 ? { d: 1 } : {}),
    ...(rawItem.a === 1 ? { a: 1 } : {}),
  };
}

function findLiveMarketRow(itemKey) {
  return state.rows.find((r) => r.itemKey === itemKey || String(r.itemId) === String(itemKey)) || null;
}

// =========================================================================
// TAB 5: SHOPPING LISTS VIEW
// =========================================================================
function renderShoppingListsView(container) {
  if (isGuest()) {
    renderGuestGateView(
      container,
      t("DEAL_LISTS_GATE_TITLE"),
      t("DEAL_LISTS_GATE_DESC"),
      [
        t("DEAL_LISTS_GATE_1"),
        t("DEAL_LISTS_GATE_2"),
        t("DEAL_LISTS_GATE_3"),
      ],
    );
    return;
  }

  const lists = state.account.lists || [];
  let activeRecord = lists.find((l) => l.id === state.account.activeListId) || lists[0] || null;
  if (activeRecord) state.account.activeListId = activeRecord.id;

  const head = document.createElement("div");
  head.className = "ms-pane-head";
  head.innerHTML = `
    <div>
      <div class="ms-pane-title">${t("DEAL_LISTS_TITLE")}</div>
      <div class="ms-pane-sub">${t("DEAL_LISTS_SUB")}</div>
    </div>
    <div class="ms-pane-controls">
      <button type="button" class="ms-seg-btn${listsUiState.importOpen ? " active" : ""}" data-act="toggle-import">${t("DEAL_BTN_IMPORT")}</button>
      <button type="button" class="ms-seg-btn" data-act="refresh-lists">${t("DEAL_BTN_REFRESH")}</button>
    </div>
  `;
  head.querySelector('[data-act="toggle-import"]')?.addEventListener("click", () => {
    listsUiState.importOpen = !listsUiState.importOpen;
    listsUiState.error = "";
    playSfx("click");
    renderDealsWindow();
  });
  head.querySelector('[data-act="refresh-lists"]')?.addEventListener("click", () => {
    playSfx("click");
    void refreshAccountData();
  });
  container.appendChild(head);

  if (listsUiState.error || listsUiState.status) {
    const banner = document.createElement("div");
    banner.className = `ms-inline-banner ${listsUiState.error ? "err" : "ok"}`;
    banner.textContent = listsUiState.error || listsUiState.status;
    container.appendChild(banner);
  }

  if (listsUiState.importOpen) {
    const impBox = document.createElement("div");
    impBox.className = "ms-ms1-box";
    impBox.innerHTML = `
      <div class="ms-ms1-row">
        <input type="text" class="ms-input ms-mono" placeholder="${t("DEAL_IMPORT_PLACEHOLDER")}" value="${esc(listsUiState.importText)}" />
        <button type="button" class="ms-btn-gold" data-act="do-import">${t("DEAL_BTN_IMPORT_LIST")}</button>
      </div>
    `;
    const impInp = impBox.querySelector("input");
    impInp?.addEventListener("input", () => {
      listsUiState.importText = impInp.value;
    });
    impBox.querySelector('[data-act="do-import"]')?.addEventListener("click", async () => {
      const decoded = safeDecodeShoppingList(listsUiState.importText);
      if (!decoded.ok) {
        listsUiState.error = t("DEAL_ERR_INVALID_MS1", { message: decoded.message });
        listsUiState.status = "";
        renderDealsWindow();
        return;
      }
      playSfx("coin");
      const res = await createCloudList({
        name: decoded.list.n,
        flavor: decoded.list.f || state.flavor,
        partitionKey: decoded.list.r || state.realm,
        faction: decoded.list.fa || state.market,
        list: decoded.list,
        characterId: getActiveCharacter()?.id,
      });
      if (!res.ok) {
        listsUiState.error = res.error;
        renderDealsWindow();
        return;
      }
      listsUiState.importText = "";
      listsUiState.importOpen = false;
      listsUiState.error = "";
      listsUiState.status = t("DEAL_LIST_IMPORTED", { name: decoded.list.n, count: decoded.list.i.length });
      renderDealsWindow();
    });
    container.appendChild(impBox);
  }

  if (listsUiState.copiedMs1) {
    const copyBar = document.createElement("div");
    copyBar.className = "ms-ms1-box";
    copyBar.innerHTML = `
      <div class="ms-ms1-row">
        <span class="ms-ms1-lbl">${t("DEAL_MS1_READY")}</span>
        <input type="text" readonly class="ms-input ms-mono" value="${esc(listsUiState.copiedMs1)}" />
        <button type="button" class="ms-seg-btn" data-act="close-ms1">${t("DEAL_BTN_HIDE")}</button>
      </div>
    `;
    copyBar.querySelector("input")?.addEventListener("focus", (e) => e.currentTarget.select());
    copyBar.querySelector('[data-act="close-ms1"]')?.addEventListener("click", () => {
      listsUiState.copiedMs1 = "";
      renderDealsWindow();
    });
    container.appendChild(copyBar);
  }

  const split = document.createElement("div");
  split.className = "ms-lists-split";

  // Left: Cloud List Selector + Create New List
  const leftCol = document.createElement("div");
  leftCol.className = "ms-lists-rail";
  const charOpts = (state.account.characters || [])
    .map((ch) => `<option value="${esc(ch.id)}">${esc(ch.name)} (${esc(getFlavorObj(ch.flavor).short)})</option>`)
    .join("");

  leftCol.innerHTML = `
    <form class="ms-create-list-form">
      <div class="ms-subhead">${t("DEAL_NEW_LIST")}</div>
      <input type="text" class="ms-input" maxlength="64" placeholder="${t("DEAL_NEW_LIST_PLACEHOLDER")}" data-field="name" />
      <select class="ms-select-sm" data-field="char" aria-label="${t("DEAL_LINK_CHAR_ARIA")}">
        <option value="">${t("DEAL_ACCOUNT_WIDE_UNLINKED")}</option>
        ${charOpts}
      </select>
      <button type="submit" class="ms-btn-gold">${t("DEAL_BTN_CREATE_LIST")}</button>
    </form>
    <div class="ms-subhead">${t("DEAL_SAVED_LISTS", { count: lists.length })}</div>
    <div class="ms-lists-nav"></div>
  `;

  const charSelectEl = leftCol.querySelector('[data-field="char"]');
  if (charSelectEl && state.account.activeCharacterId) {
    charSelectEl.value = state.account.activeCharacterId;
  }

  leftCol.querySelector(".ms-create-list-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nameInp = leftCol.querySelector('[data-field="name"]');
    const name = (nameInp?.value || "").trim();
    if (!name) return;
    playSfx("click");
    const chosenCharId = charSelectEl?.value || undefined;
    const res = await createCloudList({
      name,
      flavor: state.flavor,
      partitionKey: state.realm,
      faction: state.market,
      ...(chosenCharId ? { characterId: chosenCharId } : {}),
      list: {
        v: 1,
        n: name.slice(0, 64),
        f: state.flavor,
        r: state.realm,
        fa: state.market,
        i: [],
      },
    });
    if (!res.ok) {
      listsUiState.error = res.error;
      listsUiState.status = "";
    } else {
      listsUiState.error = "";
      listsUiState.status = t("DEAL_LIST_CREATED", { name });
    }
    renderDealsWindow();
  });

  const navEl = leftCol.querySelector(".ms-lists-nav");
  if (lists.length === 0) {
    navEl.innerHTML = `<div class="ms-muted-box">${t("DEAL_NO_LISTS")}</div>`;
  } else {
    lists.forEach((rec) => {
      const card = document.createElement("div");
      const isAct = activeRecord && rec.id === activeRecord.id;
      const itemCount = rec.list?.i?.length || 0;
      const linkedChar = (state.account.characters || []).find((c) => c.id === rec.characterId);
      card.className = `ms-list-card${isAct ? " active" : ""}`;
      card.innerHTML = `
        <button type="button" class="ms-list-card-btn">
          <div class="ms-list-card-title">${esc(rec.name || rec.list?.n || t("DEAL_UNTITLED"))}</div>
          <div class="ms-list-card-meta">${itemCount === 1 ? t("DEAL_ITEM_ONE") : t("DEAL_ITEM_MANY", { count: itemCount })} · ${esc(rec.flavor || state.flavor)}${linkedChar ? ` · ${esc(linkedChar.name)}` : ""}</div>
        </button>
        <button type="button" class="ms-mini-del" title="${t("DEAL_DELETE_LIST")}" aria-label="${t("DEAL_DELETE_LIST")}">×</button>
      `;
      card.querySelector(".ms-list-card-btn")?.addEventListener("click", () => {
        playSfx("click");
        state.account.activeListId = rec.id;
        listsUiState.error = "";
        listsUiState.status = "";
        renderDealsWindow();
      });
      card.querySelector(".ms-mini-del")?.addEventListener("click", async (e) => {
        e.stopPropagation();
        playSfx("click");
        const res = await deleteCloudList(rec.id);
        if (!res.ok) listsUiState.error = res.error;
        else listsUiState.status = t("DEAL_LIST_DELETED", { name: rec.name });
        renderDealsWindow();
      });
      navEl.appendChild(card);
    });
  }

  // Right: Active List Editor
  const rightCol = document.createElement("div");
  rightCol.className = "ms-lists-editor";

  if (!activeRecord) {
    rightCol.innerHTML = `<div class="ms-empty-msg">${t("DEAL_SELECT_LIST")}</div>`;
  } else {
    const shoppingList = activeRecord.list || { v: 1, n: activeRecord.name, i: [] };
    const items = shoppingList.i || [];

    const editorHead = document.createElement("div");
    editorHead.className = "ms-editor-head";
    editorHead.innerHTML = `
      <div>
        <div class="ms-editor-title">${esc(shoppingList.n || activeRecord.name)}</div>
        <div class="ms-editor-sub">${esc(activeRecord.flavor || shoppingList.f || state.flavor)} · ${esc(activeRecord.partitionKey || shoppingList.r || state.realm)} · ${esc(activeRecord.faction || shoppingList.fa || state.market)}</div>
      </div>
      <div class="ms-pane-controls">
        <select class="ms-select-sm" data-act="link-char" title="${t("DEAL_LINK_LIST_TITLE")}">
          <option value="">${t("DEAL_UNLINKED")}</option>
          ${charOpts}
        </select>
        <button type="button" class="ms-btn-gold" data-act="copy-ms1">${t("DEAL_BTN_COPY_MS1")}</button>
      </div>
    `;
    const linkSel = editorHead.querySelector('[data-act="link-char"]');
    if (linkSel) {
      linkSel.value = activeRecord.characterId || "";
      linkSel.addEventListener("change", async () => {
        const nextCharId = linkSel.value || undefined;
        const res = await updateCloudList(activeRecord.id, {
          name: shoppingList.n || activeRecord.name,
          flavor: activeRecord.flavor || state.flavor,
          partitionKey: activeRecord.partitionKey || state.realm,
          faction: activeRecord.faction || state.market,
          ...(nextCharId ? { characterId: nextCharId } : {}),
          list: shoppingList,
        });
        if (!res.ok) listsUiState.error = res.error;
        else listsUiState.status = nextCharId ? t("DEAL_LINKED_CHAR") : t("DEAL_UNLINKED_CHAR");
        renderDealsWindow();
      });
    }
    editorHead.querySelector('[data-act="copy-ms1"]')?.addEventListener("click", async () => {
      playSfx("click");
      try {
        const ms1 = encodeShoppingList({
          v: 1,
          n: shoppingList.n || activeRecord.name,
          f: activeRecord.flavor || shoppingList.f || state.flavor,
          r: activeRecord.partitionKey || shoppingList.r || state.realm,
          fa: activeRecord.faction || shoppingList.fa || state.market,
          i: items,
        });
        listsUiState.copiedMs1 = ms1;
        try {
          await navigator.clipboard?.writeText(ms1);
          listsUiState.status = t("DEAL_MS1_COPIED");
        } catch (_) {
          listsUiState.status = t("DEAL_MS1_GENERATED");
        }
        listsUiState.error = "";
      } catch (err) {
        listsUiState.error = err instanceof Error ? err.message : t("DEAL_ERR_ENCODE");
      }
      renderDealsWindow();
    });
    rightCol.appendChild(editorHead);

    // Quick-add Item Form
    const addForm = document.createElement("form");
    addForm.className = "ms-list-add-form";
    addForm.innerHTML = `
      <div class="ms-suggest-wrap">
        <input type="text" class="ms-input" data-field="item" placeholder="${t("DEAL_ITEM_PLACEHOLDER")}" value="${esc(listsUiState.itemSearch)}" autocomplete="off" />
        <div class="ms-suggest-menu" hidden></div>
      </div>
      <input type="number" min="1" class="ms-input sm" data-field="qty" value="1" title="${t("DEAL_QUANTITY")}" />
      <input type="text" class="ms-input md" data-field="max" placeholder="${t("DEAL_MAX_PLACEHOLDER")}" title="${t("DEAL_MAX_PRICE_TIP")}" />
      <button type="submit" class="ms-btn-gold">${t("DEAL_BTN_ADD")}</button>
    `;
    const itemInp = addForm.querySelector('[data-field="item"]');
    const suggestMenu = addForm.querySelector(".ms-suggest-menu");
    const renderListSuggest = () => {
      const matches = listsUiState.searchMatches || [];
      if (matches.length === 0 || document.activeElement !== itemInp) {
        suggestMenu.hidden = true;
        return;
      }
      suggestMenu.innerHTML = "";
      matches.slice(0, 6).forEach((row) => {
        const opt = document.createElement("button");
        opt.type = "button";
        opt.className = "ms-suggest-opt";
        opt.innerHTML = `<span style="color:${QUALITY_COLOR[row.quality] || "#fff"}">${esc(row.name)}</span><span>${row.minPrice > 0 ? formatMoneyText(row.minPrice) : `#${row.itemId}`}</span>`;
        opt.addEventListener("mousedown", (e) => {
          e.preventDefault();
          listsUiState.selectedSearchItem = row;
          listsUiState.itemSearch = row.name;
          listsUiState.searchMatches = [];
          itemInp.value = row.name;
          suggestMenu.hidden = true;
        });
        suggestMenu.appendChild(opt);
      });
      suggestMenu.hidden = false;
    };
    itemInp?.addEventListener("input", () => {
      listsUiState.itemSearch = itemInp.value;
      listsUiState.selectedSearchItem = null;
      const q = itemInp.value.trim();
      if (listsSearchTimer) clearTimeout(listsSearchTimer);
      if (!q) {
        listsUiState.searchMatches = [];
        renderListSuggest();
        return;
      }
      listsSearchTimer = setTimeout(async () => {
        const found = await searchQuickItem(q);
        listsUiState.searchMatches = found;
        renderListSuggest();
      }, 180);
    });
    itemInp?.addEventListener("blur", () => {
      setTimeout(() => { suggestMenu.hidden = true; }, 140);
    });

    const saveUpdatedListItems = async (nextItems, msg) => {
      const nextList = {
        v: 1,
        n: shoppingList.n || activeRecord.name,
        f: activeRecord.flavor || shoppingList.f || state.flavor,
        r: activeRecord.partitionKey || shoppingList.r || state.realm,
        fa: activeRecord.faction || shoppingList.fa || state.market,
        i: nextItems,
      };
      const res = await updateCloudList(activeRecord.id, {
        name: nextList.n,
        flavor: nextList.f,
        partitionKey: nextList.r,
        faction: nextList.fa,
        ...(activeRecord.characterId ? { characterId: activeRecord.characterId } : {}),
        list: nextList,
      });
      if (!res.ok) listsUiState.error = res.error;
      else {
        listsUiState.error = "";
        listsUiState.status = msg;
      }
      renderDealsWindow();
    };

    addForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const rawTarget = (itemInp?.value || "").trim();
      if (!rawTarget) return;
      const qtyVal = Math.max(1, Math.trunc(Number(addForm.querySelector('[data-field="qty"]')?.value) || 1));
      const rawMax = addForm.querySelector('[data-field="max"]')?.value?.trim() || "";
      const maxCopper = rawMax ? parseFlexibleMoney(rawMax) : 0;
      if (rawMax && maxCopper < 0) {
        listsUiState.error = t("DEAL_ERR_MAX_PRICE");
        renderDealsWindow();
        return;
      }

      let resolvedRow = listsUiState.selectedSearchItem;
      if (!resolvedRow && !/^\d+(:\d+)?$/.test(rawTarget)) {
        const matches = await searchQuickItem(rawTarget);
        resolvedRow = matches[0] || null;
      }

      let itemKey = resolvedRow?.itemKey || rawTarget;
      let meta;
      try {
        const parsed = normalizeItemKey(itemKey);
        meta = resolveItemLabelAndIcon(parsed.canonicalKey, state.flavor);
        if (resolvedRow?.name) meta = { ...meta, name: resolvedRow.name };
      } catch (_) {
        listsUiState.error = t("DEAL_ERR_NO_MATCH");
        renderDealsWindow();
        return;
      }

      const newEntry = buildItemPayloadForCloudList(
        { id: meta.itemId, q: qtyVal, m: maxCopper > 0 ? maxCopper : undefined, nm: meta.name },
        meta,
      );
      playSfx("coin");
      listsUiState.itemSearch = "";
      listsUiState.selectedSearchItem = null;
      await saveUpdatedListItems([...items, newEntry], t("DEAL_ITEM_ADDED", { qty: qtyVal, name: meta.name }));
    });
    rightCol.appendChild(addForm);

    // Items Table
    const wrap = document.createElement("div");
    wrap.className = "ms-table-wrap";
    if (items.length === 0) {
      wrap.innerHTML = `<div class="ms-empty-msg">${t("DEAL_NO_ITEMS")}</div>`;
    } else {
      const table = document.createElement("table");
      table.className = "ms-rank-table";
      table.innerHTML = `
        <thead>
          <tr>
            <th style="width:28px;">✓</th>
            <th>${t("AH_COL_ITEM")}</th>
            <th class="num" style="width:52px;">${t("DEAL_COL_QTY")}</th>
            <th class="num">${t("DEAL_COL_MAX_BUDGET")}</th>
            <th class="num">${t("DEAL_COL_LIVE_AH")}</th>
            <th class="num" style="width:110px;">${t("DEAL_COL_ACTIONS")}</th>
          </tr>
        </thead>
        <tbody></tbody>
      `;
      const tbody = table.querySelector("tbody");
      items.forEach((it, idx) => {
        const key = it.s && it.s > 0 ? `${it.id}:${it.s}` : String(it.id);
        const meta = resolveItemLabelAndIcon(key, activeRecord.flavor || state.flavor);
        const live = findLiveMarketRow(key);
        const displayName = it.nm || live?.name || meta.name;
        const iconUrl = live?.iconUrl || meta.iconUrl;
        const qColor = QUALITY_COLOR[live?.quality ?? meta.quality ?? 1] || "#ffffff";
        const underBudget = live?.minPrice > 0 && it.m > 0 && live.minPrice <= it.m;

        const tr = document.createElement("tr");
        if (it.d === 1) tr.className = "ms-row-done";
        tr.innerHTML = `
          <td><input type="checkbox" ${it.d === 1 ? "checked" : ""} aria-label="${t("DEAL_MARK_DONE")}" /></td>
          <td>
            <div class="ms-item-cell">
              <img src="${iconUrl}" alt="" style="border-color:${qColor}" />
              <div>
                <div class="ms-item-name" style="color:${qColor}">${esc(displayName)}</div>
                <div class="ms-item-cat">#${esc(key)}</div>
              </div>
            </div>
          </td>
          <td class="num"><input type="number" min="1" class="ms-qty-inline" value="${it.q}" /></td>
          <td class="num">${it.m > 0 ? formatMoneyHTML(it.m, true) : `<span class="ms-muted-sm">${t("DEAL_NO_LIMIT")}</span>`}</td>
          <td class="num">${live?.minPrice > 0 ? `<span style="color:${underBudget ? "#4ade80" : "#e6decb"}">${formatMoneyHTML(live.minPrice, true)}</span>` : `<span class="ms-muted-sm">—</span>`}</td>
          <td class="num">
            <div class="ms-row-actions">
              <button type="button" class="ms-xs-btn" data-act="alert" title="${t("DEAL_TIP_CREATE_ALERT")}">${t("DEAL_BTN_ALERT")}</button>
              <button type="button" class="ms-xs-btn" data-act="ah" title="${t("DEAL_TIP_SEARCH_AH")}">AH</button>
              <button type="button" class="ms-xs-btn del" data-act="rm" title="${t("DEAL_TIP_REMOVE")}">×</button>
            </div>
          </td>
        `;
        tr.querySelector('input[type="checkbox"]')?.addEventListener("change", (e) => {
          const next = items.map((x, i) => (i === idx ? { ...x, d: e.target.checked ? 1 : 0 } : x));
          void saveUpdatedListItems(next, t("DEAL_UPDATED_STATUS"));
        });
        tr.querySelector(".ms-qty-inline")?.addEventListener("change", (e) => {
          const q = Math.max(1, Math.trunc(Number(e.target.value) || 1));
          const next = items.map((x, i) => (i === idx ? { ...x, q } : x));
          void saveUpdatedListItems(next, t("DEAL_UPDATED_QTY"));
        });
        tr.querySelector('[data-act="alert"]')?.addEventListener("click", (e) => {
          e.stopPropagation();
          playSfx("click");
          state.account.prefillAlert = {
            item: live || { itemKey: key, itemId: it.id, name: displayName, quality: meta.quality, iconUrl, minPrice: it.m || 0 },
            marketPrice: live?.minPrice || it.m || 0,
            thresholdCopper: it.m || live?.minPrice || 0,
            condition: "below",
          };
          state.marketSync.tab = "alerts";
          state.marketSync.alertsSub = "watchlist";
          renderDealsWindow();
        });
        tr.querySelector('[data-act="ah"]')?.addEventListener("click", (e) => {
          e.stopPropagation();
          playSfx("click");
          bus.emit("ah:search", it.id > 0 ? `#${it.id}` : displayName);
        });
        tr.querySelector('[data-act="rm"]')?.addEventListener("click", (e) => {
          e.stopPropagation();
          playSfx("click");
          const next = items.filter((_, i) => i !== idx);
          void saveUpdatedListItems(next, t("DEAL_REMOVED", { name: displayName }));
        });
        tbody.appendChild(tr);
      });
      wrap.appendChild(table);
    }
    rightCol.appendChild(wrap);
  }

  split.appendChild(leftCol);
  split.appendChild(rightCol);
  container.appendChild(split);
}

// =========================================================================
// TAB 6: STOCK-STYLE ALERTS & NOTIFICATIONS VIEW
// =========================================================================
function consumePrefillAlertIfAny() {
  const pf = state.account.prefillAlert;
  if (!pf) return;
  state.account.prefillAlert = null;
  const it = pf.item;
  alertsUiState.selectedItem = it;
  alertsUiState.targetText = it?.name || it?.itemKey || "";
  alertsUiState.marketPrice = Number(pf.marketPrice ?? it?.minPrice ?? 0);
  alertsUiState.marketSupply = Number(it?.totalQty ?? 0);
  alertsUiState.condition = pf.condition || "below";
  const seedCopper = Number(pf.thresholdCopper || alertsUiState.marketPrice || 0);
  alertsUiState.thresholdText = seedCopper > 0 ? formatSmartMoneyInput(seedCopper) : "";
  alertsUiState.error = "";
}

function getSelectedAlertMarket() {
  if (alertsUiState.scope === "neutral" && state.availableMarkets.includes("Neutral")) {
    return "Neutral";
  }
  if (!hasFactionMarkets(state.availableMarkets)) {
    return state.market;
  }
  return state.homeFaction === "Horde" ? "Horde" : "Alliance";
}

function formatRuleThreshold(rule) {
  const cond = rule.condition || "below";
  if (cond === "qty_below" || cond === "qty_above") {
    const val = Math.round(Number(rule.thresholdValue ?? rule.maxPriceCopper ?? 0));
    return t("DEAL_UNITS", { count: formatInt(val) });
  }
  if (cond === "sales_above") {
    const val = Number(rule.thresholdValue ?? 0);
    return t("DEAL_PER_DAY", { count: val });
  }
  const copper = Number(rule.maxPriceCopper ?? rule.thresholdCopper ?? rule.thresholdValue ?? 0);
  return formatMoneyHTML(copper, true);
}

function renderAlertsWatchlist(container) {
  consumePrefillAlertIfAny();

  const split = document.createElement("div");
  split.className = "ms-alerts-split";

  // Left: Watchlist Rule Composer + Notification Settings
  const rail = document.createElement("div");
  rail.className = "ms-alerts-rail";

  const condMeta = CONDITION_META[alertsUiState.condition] || CONDITION_META.below;
  const isPriceCond = condMeta.kind === "price";
  const isQtyCond = condMeta.kind === "qty";
  const hasNeutral = state.availableMarkets.includes("Neutral");
  const charOpts = (state.account.characters || [])
    .map((ch) => `<option value="${esc(ch.id)}">${esc(ch.name)} (${esc(getFlavorObj(ch.flavor).short)})</option>`)
    .join("");

  const previewUrl = getEmailPreviewUrl(alertsUiState.condition);
  const quickChips = isPriceCond
    ? (alertsUiState.condition === "below"
      ? [{ lbl: t("DEAL_CHIP_NOW"), mult: 1.0 }, { lbl: "-10%", mult: 0.9 }, { lbl: "-20%", mult: 0.8 }]
      : [{ lbl: t("DEAL_CHIP_NOW"), mult: 1.0 }, { lbl: "+10%", mult: 1.1 }, { lbl: "+20%", mult: 1.2 }])
    : isQtyCond
      ? (alertsUiState.condition === "qty_below"
        ? [{ lbl: t("DEAL_CHIP_NOW"), mult: 1.0 }, { lbl: "-25%", mult: 0.75 }, { lbl: "-50%", mult: 0.5 }]
        : [{ lbl: t("DEAL_CHIP_NOW"), mult: 1.0 }, { lbl: "+25%", mult: 1.25 }, { lbl: "+50%", mult: 1.5 }])
      : [{ lbl: t("DEAL_CHIP_PER_DAY", { count: 1 }), abs: 1 }, { lbl: t("DEAL_CHIP_PER_DAY", { count: 5 }), abs: 5 }, { lbl: t("DEAL_CHIP_PER_DAY", { count: 10 }), abs: 10 }];

  rail.innerHTML = `
    <form class="ms-alert-form">
      <div class="ms-subhead">${t("DEAL_CREATE_ALERT_HEAD")}</div>
      <div class="ms-suggest-wrap">
        <input type="text" class="ms-input" data-field="target" placeholder="${t("DEAL_TARGET_PLACEHOLDER")}" value="${esc(alertsUiState.targetText)}" autocomplete="off" />
        <div class="ms-suggest-menu" hidden></div>
      </div>
      <div class="ms-item-preview-pill" data-role="item-preview"></div>

      <label class="ms-lbl">${t("DEAL_CONDITION_LABEL")}</label>
      <select class="ms-select-sm" data-field="condition">
        ${Object.entries(CONDITION_META)
          .map(([k, m]) => `<option value="${k}"${alertsUiState.condition === k ? " selected" : ""}>${esc(t(m.label))}</option>`)
          .join("")}
      </select>

      <label class="ms-lbl">${isPriceCond ? t("DEAL_THRESH_PRICE") : (isQtyCond ? t("DEAL_THRESH_QTY") : t("DEAL_THRESH_SALES"))}</label>
      <div class="ms-thresh-row">
        <input type="text" class="ms-input" data-field="threshold" placeholder="${isPriceCond ? t("DEAL_PH_PRICE") : (isQtyCond ? t("DEAL_PH_QTY") : t("DEAL_PH_SALES"))}" value="${esc(alertsUiState.thresholdText)}" />
        <span class="ms-thresh-parsed" data-role="parsed-preview"></span>
      </div>
      <div class="ms-quick-chips">
        ${quickChips.map((c, idx) => `<button type="button" class="ms-seg-btn" data-chip="${idx}">${c.lbl}</button>`).join("")}
      </div>

      <div class="ms-scope-row">
        <div class="ms-scope-pills" role="group" aria-label="${t("DEAL_SCOPE_ARIA")}">
          <button type="button" class="ms-seg-btn${alertsUiState.scope !== "neutral" ? " active" : ""}" data-scope="main">${hasFactionMarkets(state.availableMarkets) ? t("DEAL_SCOPE_MAIN", { faction: state.homeFaction }) : localizeMarketLabel(marketLabel(state.market))}</button>
          ${hasNeutral ? `<button type="button" class="ms-seg-btn${alertsUiState.scope === "neutral" ? " active" : ""}" data-scope="neutral">${t("DEAL_SCOPE_NEUTRAL")}</button>` : ""}
        </div>
        <label class="ms-check-inline urgent"><input type="checkbox" data-field="urgent"${alertsUiState.urgent ? " checked" : ""} /> ${t("DEAL_URGENT")}</label>
      </div>

      <div class="ms-inline-2">
        <select class="ms-select-sm" data-field="char" aria-label="${t("DEAL_LINK_CHAR_ARIA")}">
          <option value="">${t("DEAL_ACCOUNT_WIDE")}</option>
          ${charOpts}
        </select>
        <input type="text" class="ms-input" data-field="note" maxlength="120" placeholder="${t("DEAL_NOTE_PLACEHOLDER")}" value="${esc(alertsUiState.note)}" />
      </div>

      <div class="ms-delivery-row">
        <label class="ms-check-inline"><input type="checkbox" data-field="onsite"${alertsUiState.notifyOnsite ? " checked" : ""} /> ${t("DEAL_CHECK_ONSITE")}</label>
        <label class="ms-check-inline"><input type="checkbox" data-field="emailOn"${alertsUiState.emailEnabled ? " checked" : ""} /> ${t("DEAL_CHECK_EMAIL")}</label>
        <label class="ms-check-inline"><input type="checkbox" data-field="sound"${alertsUiState.soundCue ? " checked" : ""} /> ${t("DEAL_CHECK_SOUND")}</label>
      </div>

      <button type="submit" class="ms-btn-gold full">${t("DEAL_BTN_ADD_RULE")}</button>
    </form>

    <div class="ms-email-settings-box">
      <div class="ms-subhead">${t("DEAL_EMAIL_SETTINGS")}</div>
      <div class="ms-ms1-row">
        <input type="email" class="ms-input" data-field="notif-email" placeholder="alerts@example.com" value="${esc(state.account.email || "")}" />
        <button type="button" class="ms-seg-btn" data-act="save-email">${t("DEAL_BTN_SAVE")}</button>
      </div>
      <div class="ms-email-tools">
        <button type="button" class="ms-seg-btn" data-act="test-email">${t("DEAL_BTN_TEST_EMAIL")}</button>
        <a class="ms-preview-link" href="${esc(previewUrl)}" target="_blank" rel="noopener noreferrer">${t("DEAL_PREVIEW_EMAIL")}</a>
      </div>
    </div>
  `;

  const targetInp = rail.querySelector('[data-field="target"]');
  const suggestMenu = rail.querySelector(".ms-suggest-menu");
  const itemPreview = rail.querySelector('[data-role="item-preview"]');
  const condSel = rail.querySelector('[data-field="condition"]');
  const threshInp = rail.querySelector('[data-field="threshold"]');
  const parsedPreview = rail.querySelector('[data-role="parsed-preview"]');
  const charSel = rail.querySelector('[data-field="char"]');

  if (charSel) {
    charSel.value = alertsUiState.characterId || state.account.activeCharacterId || "";
    charSel.addEventListener("change", () => {
      alertsUiState.characterId = charSel.value;
    });
  }

  const updateItemPreviewPill = () => {
    const sel = alertsUiState.selectedItem;
    if (sel) {
      const mktP = alertsUiState.marketPrice || sel.minPrice || 0;
      const mktQ = alertsUiState.marketSupply || sel.totalQty || 0;
      itemPreview.innerHTML = `
        <span style="color:${QUALITY_COLOR[sel.quality ?? 1] || "#fff"}; font-weight:700;">${esc(sel.name)}</span>
        <span>${mktP > 0 ? formatMoneyText(mktP) : `#${esc(sel.itemKey)}`} · ${formatInt(mktQ)}</span>
      `;
      itemPreview.hidden = false;
    } else {
      itemPreview.hidden = true;
    }
  };
  updateItemPreviewPill();

  const updateParsedHint = () => {
    const raw = (threshInp?.value || "").trim();
    if (!raw) {
      parsedPreview.textContent = "";
      return;
    }
    if (isPriceCond) {
      const c = parseFlexibleMoney(raw);
      parsedPreview.textContent = c > 0 ? `= ${formatLocalizedCopper(c)}` : t("DEAL_INVALID");
      parsedPreview.style.color = c > 0 ? "#86efac" : "#fca5a5";
    } else {
      const num = Number(raw.replace(",", "."));
      const valid = Number.isFinite(num) && num > 0;
      parsedPreview.textContent = valid
        ? (isQtyCond ? `= ${t("DEAL_UNITS", { count: formatInt(Math.round(num)) })}` : `= ${t("DEAL_CHIP_PER_DAY", { count: Number(num.toFixed(1)) })}`)
        : t("DEAL_INVALID");
      parsedPreview.style.color = valid ? "#86efac" : "#fca5a5";
    }
  };
  updateParsedHint();

  const renderAlertSuggest = () => {
    const matches = alertsUiState.searchMatches || [];
    if (matches.length === 0 || document.activeElement !== targetInp) {
      suggestMenu.hidden = true;
      return;
    }
    suggestMenu.innerHTML = "";
    matches.slice(0, 6).forEach((row) => {
      const opt = document.createElement("button");
      opt.type = "button";
      opt.className = "ms-suggest-opt";
      opt.innerHTML = `<span style="color:${QUALITY_COLOR[row.quality] || "#fff"}">${esc(row.name)}</span><span>${row.minPrice > 0 ? formatMoneyText(row.minPrice) : `#${row.itemId}`}</span>`;
      opt.addEventListener("mousedown", (e) => {
        e.preventDefault();
        alertsUiState.selectedItem = row;
        alertsUiState.targetText = row.name;
        alertsUiState.marketPrice = row.minPrice || 0;
        alertsUiState.marketSupply = row.totalQty || 0;
        alertsUiState.searchMatches = [];
        targetInp.value = row.name;
        suggestMenu.hidden = true;
        updateItemPreviewPill();
        if (isPriceCond && row.minPrice > 0 && !threshInp.value.trim()) {
          alertsUiState.thresholdText = formatSmartMoneyInput(row.minPrice);
          threshInp.value = alertsUiState.thresholdText;
          updateParsedHint();
        }
      });
      suggestMenu.appendChild(opt);
    });
    suggestMenu.hidden = false;
  };

  targetInp?.addEventListener("input", () => {
    alertsUiState.targetText = targetInp.value;
    alertsUiState.selectedItem = null;
    updateItemPreviewPill();
    const q = targetInp.value.trim();
    if (alertsSearchTimer) clearTimeout(alertsSearchTimer);
    if (!q) {
      alertsUiState.searchMatches = [];
      renderAlertSuggest();
      return;
    }
    alertsSearchTimer = setTimeout(async () => {
      const found = await searchQuickItem(q);
      alertsUiState.searchMatches = found;
      renderAlertSuggest();
    }, 180);
  });
  targetInp?.addEventListener("blur", () => {
    setTimeout(() => { suggestMenu.hidden = true; }, 140);
  });

  condSel?.addEventListener("change", () => {
    alertsUiState.condition = condSel.value;
    alertsUiState.thresholdText = "";
    playSfx("click");
    renderDealsWindow();
  });

  threshInp?.addEventListener("input", () => {
    alertsUiState.thresholdText = threshInp.value;
    updateParsedHint();
  });
  threshInp?.addEventListener("blur", () => {
    if (isPriceCond) {
      const c = parseFlexibleMoney(threshInp.value);
      if (c > 0) {
        alertsUiState.thresholdText = formatSmartMoneyInput(c);
        threshInp.value = alertsUiState.thresholdText;
        updateParsedHint();
      }
    }
  });

  rail.querySelectorAll("[data-chip]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const chip = quickChips[Number(btn.dataset.chip)];
      if (!chip) return;
      playSfx("click");
      if (chip.abs !== undefined) {
        alertsUiState.thresholdText = String(chip.abs);
      } else if (isPriceCond) {
        const base = alertsUiState.marketPrice || findLiveMarketRow(alertsUiState.targetText)?.minPrice || 0;
        if (base <= 0) {
          alertsUiState.error = t("DEAL_ERR_NEED_PRICE");
          renderDealsWindow();
          return;
        }
        alertsUiState.thresholdText = formatSmartMoneyInput(Math.max(1, Math.round(base * chip.mult)));
      } else if (isQtyCond) {
        const baseQ = alertsUiState.marketSupply || findLiveMarketRow(alertsUiState.targetText)?.totalQty || 20;
        alertsUiState.thresholdText = String(Math.max(1, Math.round(baseQ * chip.mult)));
      }
      threshInp.value = alertsUiState.thresholdText;
      updateParsedHint();
    });
  });

  rail.querySelectorAll("[data-scope]").forEach((btn) => {
    btn.addEventListener("click", () => {
      alertsUiState.scope = btn.dataset.scope;
      playSfx("click");
      renderDealsWindow();
    });
  });

  rail.querySelector('[data-field="urgent"]')?.addEventListener("change", (e) => {
    alertsUiState.urgent = e.target.checked;
  });
  rail.querySelector('[data-field="note"]')?.addEventListener("input", (e) => {
    alertsUiState.note = e.target.value;
  });
  rail.querySelector('[data-field="onsite"]')?.addEventListener("change", (e) => {
    alertsUiState.notifyOnsite = e.target.checked;
  });
  rail.querySelector('[data-field="emailOn"]')?.addEventListener("change", (e) => {
    alertsUiState.emailEnabled = e.target.checked;
  });
  rail.querySelector('[data-field="sound"]')?.addEventListener("change", (e) => {
    alertsUiState.soundCue = e.target.checked;
    state.account.soundAlerts = e.target.checked;
    if (e.target.checked) playSfx("coin");
  });

  rail.querySelector(".ms-alert-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const rawTarget = (targetInp?.value || "").trim();
    if (!rawTarget) {
      alertsUiState.error = t("DEAL_ERR_ENTER_ITEM");
      renderDealsWindow();
      return;
    }

    let item = alertsUiState.selectedItem;
    if (!item && !/^\d+(:\d+)?$/.test(rawTarget)) {
      const found = await searchQuickItem(rawTarget);
      item = found[0] || null;
    }

    let canonicalKey;
    try {
      canonicalKey = normalizeItemKey(item?.itemKey || rawTarget).canonicalKey;
    } catch (_) {
      alertsUiState.error = t("DEAL_ERR_BAD_ITEM");
      renderDealsWindow();
      return;
    }

    let maxPriceCopper;
    let thresholdValue;
    if (isPriceCond) {
      const c = parseFlexibleMoney(threshInp?.value || "");
      if (c <= 0) {
        alertsUiState.error = t("DEAL_ERR_PRICE");
        renderDealsWindow();
        return;
      }
      maxPriceCopper = c;
      thresholdValue = c;
    } else {
      const num = Number((threshInp?.value || "").trim());
      if (!Number.isFinite(num) || num <= 0) {
        alertsUiState.error = t("DEAL_ERR_THRESHOLD");
        renderDealsWindow();
        return;
      }
      thresholdValue = isQtyCond ? Math.max(1, Math.round(num)) : Number(num.toFixed(1));
      maxPriceCopper = 0;
    }

    playSfx("coin");
    const res = await createCloudAlert({
      ...(alertsUiState.characterId ? { characterId: alertsUiState.characterId } : {}),
      flavor: state.flavor,
      partitionKey: state.realm,
      faction: getSelectedAlertMarket(),
      itemKey: canonicalKey,
      condition: alertsUiState.condition,
      ...(isPriceCond ? { maxPriceCopper } : { maxPriceCopper: 0 }),
      thresholdValue,
      urgent: alertsUiState.urgent,
      ...(alertsUiState.note.trim() ? { note: alertsUiState.note.trim() } : {}),
      notifyOnsite: alertsUiState.notifyOnsite,
      emailEnabled: alertsUiState.emailEnabled,
    });

    if (!res.ok) {
      alertsUiState.error = res.error;
      alertsUiState.status = "";
    } else {
      alertsUiState.error = "";
      alertsUiState.status = t("DEAL_ALERT_ADDED", { name: item?.name || `#${canonicalKey}` });
      alertsUiState.note = "";
    }
    renderDealsWindow();
  });

  rail.querySelector('[data-act="save-email"]')?.addEventListener("click", async () => {
    const emailInp = rail.querySelector('[data-field="notif-email"]');
    const emailVal = (emailInp?.value || "").trim();
    playSfx("click");
    const res = await updateCloudNotificationSettings({
      notificationEmail: emailVal || null,
      emailEnabled: Boolean(emailVal) && alertsUiState.emailEnabled,
      onSiteEnabled: alertsUiState.notifyOnsite,
    });
    if (!res.ok) {
      alertsUiState.error = res.error;
      alertsUiState.status = "";
    } else {
      alertsUiState.error = "";
      alertsUiState.status = emailVal
        ? t("DEAL_EMAIL_SAVED", { email: emailVal })
        : t("DEAL_EMAIL_CLEARED");
    }
    renderDealsWindow();
  });

  rail.querySelector('[data-act="test-email"]')?.addEventListener("click", async () => {
    const emailInp = rail.querySelector('[data-field="notif-email"]');
    const to = (emailInp?.value || state.account.email || "").trim();
    playSfx("click");
    const res = await sendCloudTestEmail({
      condition: alertsUiState.condition,
      urgent: alertsUiState.urgent,
      to: to || undefined,
    });
    if (!res.ok) {
      alertsUiState.error = res.error;
      alertsUiState.status = "";
    } else {
      alertsUiState.error = "";
      alertsUiState.status = to ? t("DEAL_TEST_QUEUED_TO", { email: to }) : t("DEAL_TEST_QUEUED");
    }
    renderDealsWindow();
  });

  // Right: Watchlist Rules Table
  const rightPane = document.createElement("div");
  rightPane.className = "ms-alerts-list-pane";

  const rules = (state.account.alerts || []).filter((r) => {
    if (!alertsUiState.ruleSearch.trim()) return true;
    const q = alertsUiState.ruleSearch.trim().toLowerCase();
    const meta = resolveItemLabelAndIcon(r.itemKey, r.flavor);
    return (
      meta.name.toLowerCase().includes(q) ||
      String(r.itemKey).includes(q) ||
      String(r.note || "").toLowerCase().includes(q)
    );
  });

  rightPane.innerHTML = `
    <div class="ms-watchlist-toolbar">
      <span class="ms-subhead">${t("DEAL_TRACKED_WATCHLIST", { count: rules.length })}</span>
      <input type="text" class="ms-input sm-w" data-field="rule-filter" placeholder="${t("DEAL_FILTER_WATCHLIST")}" value="${esc(alertsUiState.ruleSearch)}" />
    </div>
    <div class="ms-table-wrap"></div>
  `;
  const filterInp = rightPane.querySelector('[data-field="rule-filter"]');
  filterInp?.addEventListener("input", () => {
    alertsUiState.ruleSearch = filterInp.value;
    renderDealsWindow();
  });

  const tableWrap = rightPane.querySelector(".ms-table-wrap");
  if (rules.length === 0) {
    tableWrap.innerHTML = `<div class="ms-empty-msg">${t("DEAL_NO_RULES")}</div>`;
  } else {
    const table = document.createElement("table");
    table.className = "ms-rank-table";
    table.innerHTML = `
      <thead>
        <tr>
          <th>${t("AH_COL_ITEM")}</th>
          <th>${t("DEAL_COL_SIGNAL")}</th>
          <th class="num">${t("DEAL_COL_TARGET")}</th>
          <th class="num">${t("DEAL_COL_ACTIONS")}</th>
        </tr>
      </thead>
      <tbody></tbody>
    `;
    const tbody = table.querySelector("tbody");
    rules.forEach((rule) => {
      const meta = resolveItemLabelAndIcon(rule.itemKey, rule.flavor);
      const live = findLiveMarketRow(rule.itemKey);
      const cMeta = CONDITION_META[rule.condition] || CONDITION_META.below;
      const qColor = QUALITY_COLOR[live?.quality ?? meta.quality ?? 1] || "#fff";

      const tr = document.createElement("tr");
      if (!rule.enabled) tr.className = "ms-row-paused";
      tr.innerHTML = `
        <td>
          <div class="ms-item-cell">
            <img src="${live?.iconUrl || meta.iconUrl}" alt="" style="border-color:${qColor}" />
            <div>
              <div class="ms-item-name" style="color:${qColor}">${esc(live?.name || meta.name)}</div>
              <div class="ms-item-cat">${esc(rule.flavor)} · ${esc(rule.partitionKey)} · ${esc(rule.faction)}${rule.urgent ? ` · <span class="ms-urg-tag">${t("DEAL_URGENT_TAG")}</span>` : ""}</div>
            </div>
          </div>
        </td>
        <td><span class="ms-cond-pill ${cMeta.badgeCls}">${esc(t(cMeta.short))}</span></td>
        <td class="num">${formatRuleThreshold(rule)}<span class="ms-muted-sm">${rule.notifyOnsite !== false ? t("DEAL_SITE") : ""}${rule.emailEnabled ? ` · ${t("DEAL_CHECK_EMAIL")}` : ""}</span></td>
        <td class="num">
          <div class="ms-row-actions">
            <button type="button" class="ms-xs-btn" data-act="toggle">${rule.enabled ? t("DEAL_BTN_PAUSE") : t("DEAL_BTN_RESUME")}</button>
            <button type="button" class="ms-xs-btn del" data-act="del">×</button>
          </div>
        </td>
      `;
      tr.querySelector(".ms-item-cell")?.addEventListener("click", () => {
        playSfx("click");
        bus.emit("ah:inspectItem", live || { itemKey: rule.itemKey, itemId: meta.itemId, name: meta.name, quality: meta.quality, iconUrl: meta.iconUrl });
      });
      tr.querySelector('[data-act="toggle"]')?.addEventListener("click", async (e) => {
        e.stopPropagation();
        playSfx("click");
        await updateCloudAlert(rule.id, { enabled: !rule.enabled });
        renderDealsWindow();
      });
      tr.querySelector('[data-act="del"]')?.addEventListener("click", async (e) => {
        e.stopPropagation();
        playSfx("click");
        await deleteCloudAlert(rule.id);
        renderDealsWindow();
      });
      tbody.appendChild(tr);
    });
    tableWrap.appendChild(table);
  }

  split.appendChild(rail);
  split.appendChild(rightPane);
  container.appendChild(split);
}

function renderAlertsHistory(container) {
  const ms = state.marketSync;
  const allNotifs = state.account.notifications || [];
  const visible = ms.historyFilter === "unread" ? allNotifs.filter((n) => !n.read) : allNotifs;

  const toolbar = document.createElement("div");
  toolbar.className = "ms-history-toolbar";
  toolbar.innerHTML = `
    <div class="ms-pane-controls">
      <button type="button" class="ms-seg-btn${ms.historyFilter !== "unread" ? " active" : ""}" data-hf="all">${t("DEAL_FILTER_ALL", { count: allNotifs.length })}</button>
      <button type="button" class="ms-seg-btn${ms.historyFilter === "unread" ? " active" : ""}" data-hf="unread">${t("DEAL_FILTER_UNREAD", { count: state.account.unreadCount || 0 })}</button>
    </div>
    <div class="ms-pane-controls">
      <button type="button" class="ms-seg-btn" data-act="mark-all">${t("DEAL_BTN_MARK_ALL_READ")}</button>
      <button type="button" class="ms-seg-btn" data-act="refresh">${t("DEAL_BTN_REFRESH")}</button>
    </div>
  `;
  toolbar.querySelectorAll("[data-hf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ms.historyFilter = btn.dataset.hf;
      playSfx("click");
      renderDealsWindow();
    });
  });
  toolbar.querySelector('[data-act="mark-all"]')?.addEventListener("click", async () => {
    playSfx("click");
    await markAllCloudNotificationsRead();
    renderDealsWindow();
  });
  toolbar.querySelector('[data-act="refresh"]')?.addEventListener("click", () => {
    playSfx("click");
    void refreshAccountData();
  });
  container.appendChild(toolbar);

  const wrap = document.createElement("div");
  wrap.className = "ms-table-wrap";
  if (visible.length === 0) {
    wrap.innerHTML = `<div class="ms-empty-msg">${ms.historyFilter === "unread" ? t("DEAL_NO_UNREAD") : t("DEAL_NO_HISTORY")}</div>`;
    container.appendChild(wrap);
    return;
  }

  const list = document.createElement("div");
  list.className = "ms-notif-list";
  visible.forEach((n) => {
    const meta = resolveItemLabelAndIcon(n.itemKey, n.flavor);
    const live = findLiveMarketRow(n.itemKey);
    const cMeta = CONDITION_META[n.condition] || CONDITION_META.below;
    const isQtyOrSales = n.condition === "qty_below" || n.condition === "qty_above" || n.condition === "sales_above";

    const row = document.createElement("div");
    row.className = `ms-notif-row${n.read ? " read" : " unread"}`;
    const observedStr = isQtyOrSales
      ? formatInt(Number(n.observedValue ?? 0))
      : formatMoneyHTML(n.observedPriceCopper || 0, true);
    const targetStr = isQtyOrSales
      ? formatInt(Number(n.thresholdValue ?? 0))
      : formatMoneyHTML(n.thresholdPriceCopper || 0, true);

    row.innerHTML = `
      <img class="ms-notif-ico" src="${live?.iconUrl || meta.iconUrl}" alt="" />
      <div class="ms-notif-body">
        <div class="ms-notif-top">
          ${!n.read ? `<span class="ms-unread-dot" title="${t("DEAL_UNREAD_TITLE")}"></span>` : ""}
          <span class="ms-notif-item">${esc(n.itemName || meta.name)}</span>
          <span class="ms-cond-pill ${cMeta.badgeCls}">${esc(t(cMeta.short))}</span>
          ${n.urgent ? `<span class="ms-urg-tag">${t("DEAL_URGENT_TAG")}</span>` : ""}
          <span class="ms-notif-time">${formatRelAgo(n.createdAt || n.snapshotTimestamp)}</span>
        </div>
        <div class="ms-notif-sub">
          ${t("DEAL_OBSERVED_LINE", { observed: observedStr, target: targetStr, flavor: esc(localizeFlavorShort(n.flavor)), partition: esc(localizePartitionLabel(n.partitionKey)), faction: esc(localizeMarketLabel(n.faction)) })}
        </div>
      </div>
      <div class="ms-row-actions">
        ${!n.read ? `<button type="button" class="ms-xs-btn" data-act="read">${t("DEAL_BTN_MARK_READ")}</button>` : `<span class="ms-muted-sm">${t("DEAL_READ")}</span>`}
      </div>
    `;
    row.addEventListener("click", (e) => {
      if (e.target.closest('[data-act="read"]')) return;
      playSfx("click");
      if (!n.read) void markCloudNotificationRead(n.id);
      bus.emit("ah:inspectItem", live || {
        itemKey: n.itemKey,
        itemId: meta.itemId,
        name: n.itemName || meta.name,
        quality: meta.quality,
        iconUrl: meta.iconUrl,
        minPrice: n.observedPriceCopper || 0,
      });
    });
    row.querySelector('[data-act="read"]')?.addEventListener("click", async (e) => {
      e.stopPropagation();
      playSfx("click");
      await markCloudNotificationRead(n.id);
      renderDealsWindow();
    });
    list.appendChild(row);
  });
  wrap.appendChild(list);
  container.appendChild(wrap);
}

function renderAlertsView(container) {
  if (isGuest()) {
    renderGuestGateView(
      container,
      t("DEAL_ALERTS_GATE_TITLE"),
      t("DEAL_ALERTS_GATE_DESC"),
      [
        t("DEAL_ALERTS_GATE_1"),
        t("DEAL_ALERTS_GATE_2"),
        t("DEAL_ALERTS_GATE_3"),
      ],
    );
    return;
  }

  const ms = state.marketSync;
  const head = document.createElement("div");
  head.className = "ms-pane-head";
  head.innerHTML = `
    <div>
      <div class="ms-pane-title">${t("DEAL_ALERTS_TITLE")}</div>
      <div class="ms-pane-sub">${t("DEAL_ALERTS_SUB")}</div>
    </div>
    <div class="ms-pane-controls">
      <button type="button" class="ms-seg-btn${ms.alertsSub !== "history" ? " active" : ""}" data-asub="watchlist">${t("DEAL_WATCHLIST_TAB", { count: (state.account.alerts || []).length })}</button>
      <button type="button" class="ms-seg-btn${ms.alertsSub === "history" ? " active" : ""}" data-asub="history">${state.account.unreadCount > 0 ? t("DEAL_HISTORY_NEW", { count: state.account.unreadCount }) : t("HISTORY")}</button>
    </div>
  `;
  head.querySelectorAll("[data-asub]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ms.alertsSub = btn.dataset.asub;
      playSfx("click");
      renderDealsWindow();
    });
  });
  container.appendChild(head);

  if (alertsUiState.error || alertsUiState.status) {
    const banner = document.createElement("div");
    banner.className = `ms-inline-banner ${alertsUiState.error ? "err" : "ok"}`;
    banner.textContent = alertsUiState.error || alertsUiState.status;
    container.appendChild(banner);
  }

  if (ms.alertsSub === "history") {
    renderAlertsHistory(container);
  } else {
    renderAlertsWatchlist(container);
  }
}

export function renderDealsWindow() {
  const ms = state.marketSync;
  const isAccountTab = ms.tab === "lists" || ms.tab === "alerts";

  document.querySelectorAll("[data-ms-tab]").forEach((btn) => {
    const act = btn.dataset.msTab === ms.tab;
    btn.classList.toggle("active", act);
    btn.setAttribute("aria-selected", act ? "true" : "false");
  });
  document.querySelectorAll("[data-ms-hours]").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.msHours) === ms.hours);
  });

  const tabBadge = document.getElementById("msAlertsTabBadge");
  if (tabBadge) {
    const unread = isOAuth() ? Number(state.account.unreadCount || 0) : 0;
    tabBadge.hidden = unread <= 0;
    tabBadge.textContent = unread > 99 ? "99+" : String(unread);
  }

  const kpiStrip = document.getElementById("msKpiStrip");
  const horizonEl = document.getElementById("msWinHorizon");
  if (kpiStrip) kpiStrip.hidden = isAccountTab;
  if (horizonEl) horizonEl.hidden = isAccountTab;

  renderKpiStrip();
  renderSectorSidebar();

  const content = document.getElementById("msWinContent");
  content.innerHTML = "";

  if (ms.tab === "lists") {
    renderShoppingListsView(content);
    return;
  }
  if (ms.tab === "alerts") {
    renderAlertsView(content);
    return;
  }
  if (ms.tab === "money") {
    renderMoneyMakersView(content);
    return;
  }

  if (ms.loading && !ms.payload) {
    const winLbl = ms.hours === 24 ? "24h" : (ms.hours === 720 ? "30d" : "7d");
    content.innerHTML = `<div class="ms-empty-msg" style="color:#ffd100">${t("DEAL_LOADING_ANALYTICS", { window: winLbl })}</div>`;
    return;
  }
  if (ms.error) {
    content.innerHTML = `<div class="ms-empty-msg">${ms.error}</div>`;
    return;
  }
  if (!ms.payload) {
    content.innerHTML = `<div class="ms-empty-msg">${t("DEAL_NO_SNAPSHOT")}</div>`;
    return;
  }

  if (ms.tab === "overview") {
    renderBlockMapView(content);
  } else if (ms.tab === "movers") {
    renderRankedTableView(content, ms.moversSub);
  } else {
    renderRankedTableView(content, ms.stableSub);
  }
}

export function initDeals() {
  makeDraggable("dealsDragHandle", "dealsWindowShell", "deals");
  document.getElementById("dealsCloseBtn").addEventListener("click", () => {
    state.windows.deals = false;
    playSfx("tab");
    syncWindowVisibility();
  });

  document.querySelectorAll("[data-ms-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.marketSync.tab = btn.dataset.msTab || "overview";
      playSfx("click");
      if (state.marketSync.tab === "money") void loadCraftData();
      else if (state.marketSync.tab === "lists" || state.marketSync.tab === "alerts") {
        if (isOAuth()) void refreshAccountData();
      } else {
        void loadMarketAnalytics(false);
      }
      renderDealsWindow();
    });
  });

  document.querySelectorAll("[data-ms-hours]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const hrs = Number(btn.dataset.msHours) || 168;
      if (state.marketSync.hours === hrs) return;
      state.marketSync.hours = hrs;
      playSfx("click");
      void loadMarketAnalytics(false);
    });
  });

  bus.on("ms:openTab", (tabId) => {
    state.marketSync.tab = tabId || "overview";
    state.windows.deals = true;
    bringToFront("deals");
    syncWindowVisibility();
    if (state.marketSync.tab === "money") void loadCraftData();
    else if (state.marketSync.tab === "lists" || state.marketSync.tab === "alerts") {
      if (isOAuth()) void refreshAccountData();
    } else {
      void loadMarketAnalytics(false);
    }
    renderDealsWindow();
  });

  bus.on("marketAnalytics:updated", () => {
    if (state.windows.deals) renderDealsWindow();
  });
  bus.on("craft:updated", () => {
    if (state.windows.deals && state.marketSync.tab === "money") renderDealsWindow();
  });
  bus.on("account:changed", () => {
    if (state.windows.deals) renderDealsWindow();
  });
  bus.on("account:dataUpdated", () => {
    if (state.windows.deals) renderDealsWindow();
  });
}
