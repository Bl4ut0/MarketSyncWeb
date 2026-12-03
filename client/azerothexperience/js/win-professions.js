/* ==========================================================================
   WINDOW 2 MODULE: Classic Professions & Craft Profit (Live MarketSync Engine)
   Powered directly by MarketSyncWeb's loadRecipeCatalog + createCraftEvaluator
   ========================================================================== */
import { addChatMessage } from "./chat.js";
import { bringToFront, makeDraggable, syncWindowVisibility } from "./layout.js";
import {
  createCraftEvaluator,
  DEFAULT_ITEM_ICON,
  getActiveLanguage,
  getCachedWowheadTooltipMeta,
  getItemIconUrl,
  loadCraftData,
  PROFESSION_ICONS,
  snapshotClient,
  toWowheadLocale,
  visibleProfessions,
} from "./live-engine.js";
import { formatInt, formatPercent } from "../../src/i18n/format.ts";
import { localizeCatalogLabel } from "../../src/i18n/catalogLabels.ts";
import { bus, state } from "./state.js";
import { formatMoneyHTML, formatMoneyText, playSfx } from "./utils.js";
import { t } from "./i18n.js";

let profHydrateReqSeq = 0;

function resolveProfIcon(itemId, quotes, lang = getActiveLanguage()) {
  const cached = getCachedWowheadTooltipMeta(itemId, state.flavor, lang);
  const slug = cached?.icon || quotes?.[itemId]?.icon || DEFAULT_ITEM_ICON;
  return getItemIconUrl(slug);
}

function resolveProfItemName(itemId, fallbackName, quotes, catalog, lang = getActiveLanguage()) {
  if (itemId > 0 && toWowheadLocale(lang)) {
    const cachedName = getCachedWowheadTooltipMeta(itemId, state.flavor, lang)?.name;
    if (cachedName) return cachedName;
  }
  return quotes?.[itemId]?.name || catalog?.items?.[itemId] || fallbackName || t("CHR_ITEM_NUMBER", { id: itemId });
}

function hydrateSelectedRecipeIcons(sel, quotes, evaluated = []) {
  const lang = getActiveLanguage();
  const needsLocalizedName = Boolean(toWowheadLocale(lang));
  const needed = new Set();
  const check = (id) => {
    if (!id || id <= 0) return;
    const cached = getCachedWowheadTooltipMeta(id, state.flavor, lang);
    if (needsLocalizedName ? !cached?.name : (!cached?.icon && !quotes?.[id]?.icon)) {
      needed.add(id);
    }
  };
  check(sel.recipe.itemId);
  for (const m of sel.materials) check(m.itemId);
  for (const row of evaluated.slice(0, 15)) check(row.est.recipe.itemId);
  if (needed.size === 0) return;

  const reqId = ++profHydrateReqSeq;
  const flavorAtStart = state.flavor;
  void snapshotClient
    .hydrateWowheadItems([...needed].slice(0, 24), flavorAtStart, lang)
    .then((hydrated) => {
      if (
        reqId === profHydrateReqSeq &&
        flavorAtStart === state.flavor &&
        state.windows.prof &&
        Object.keys(hydrated).length > 0
      ) {
        renderProfessionsWindow();
      }
    })
    .catch(() => {});
}

export function renderProfessionsWindow() {
  const pillsEl = document.getElementById("profPills");
  const listEl = document.getElementById("profRecipeList");
  const detName = document.getElementById("profDetName");
  const detMetrics = document.getElementById("profDetMetrics");
  const grid = document.getElementById("profReagentsGrid");
  const titleEl = document.getElementById("profWindowTitle");
  const modeBtn = document.getElementById("profSaleModeBtn");
  const strategyBtn = document.getElementById("profStrategyBtn");

  modeBtn.textContent = state.prof.saleMode === "vendor" ? t("CHR_VENDOR_MODE") : t("CHR_AH_SALE_MODE");
  const strategy = state.prof.strategy === "lowest" ? "lowest" : "buy";
  if (strategyBtn) {
    strategyBtn.textContent = strategy === "lowest" ? t("CHR_SUB_CRAFT") : t("CHR_BUY_AH");
    strategyBtn.classList.toggle("subcraft", strategy === "lowest");
    strategyBtn.title =
      strategy === "lowest"
        ? t("CHR_SUBCRAFT_MODE_TIP")
        : t("CHR_BUY_AH_MODE_TIP");
  }

  if (state.craftLoading) {
    titleEl.textContent = t("CHR_PROF_LOADING_TITLE");
    listEl.innerHTML = `<div style="padding:18px 8px;text-align:center;color:#ffd100;font-size:11px;">${t("CHR_LOADING_RECIPES")}</div>`;
    detName.textContent = t("CHR_LOADING_RECIPES_SHORT");
    detMetrics.innerHTML = "";
    grid.innerHTML = "";
    return;
  }

  if (state.craftError || !state.craftCatalog || !state.craftQuotes) {
    titleEl.textContent = t("CHR_PROF_UNAVAILABLE_TITLE");
    listEl.innerHTML = `<div style="padding:18px 8px;text-align:center;color:#b8b09c;font-size:11px;">${state.craftError || t("CHR_NO_RECIPE_CATALOG")}</div>`;
    detName.textContent = "—";
    detMetrics.innerHTML = "";
    grid.innerHTML = "";
    return;
  }

  const catalog = state.craftCatalog;
  const quotes = state.craftQuotes;
  const profs = visibleProfessions(catalog).filter((p) => p.recipeCount > 0);
  if (profs.length === 0) {
    listEl.innerHTML = `<div style="padding:18px 8px;text-align:center;color:#b8b09c;font-size:11px;">${t("CHR_NO_PRICED_RECIPES")}</div>`;
    return;
  }

  const lang = getActiveLanguage();
  if (!profs.some((p) => p.id === state.prof.activeId)) {
    state.prof.activeId = profs[0].id;
  }
  const activeProf = profs.find((p) => p.id === state.prof.activeId) || profs[0];
  const activeProfLabel = localizeCatalogLabel(activeProf.name, lang);
  const profSlug = PROFESSION_ICONS[activeProf.id] || DEFAULT_ITEM_ICON;
  document.getElementById("profEmblemImg").src = getItemIconUrl(profSlug);
  titleEl.textContent = t("CHR_CRAFT_PROFIT_TITLE", { name: activeProfLabel });

  // Rebuild live profession pills while keeping the AH/Vendor toggle button intact
  pillsEl.querySelectorAll(".ts-prof-pill").forEach((el) => el.remove());
  profs.slice(0, 7).forEach((p) => {
    const profLabel = localizeCatalogLabel(p.name, lang);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ts-prof-pill${p.id === activeProf.id ? " active" : ""}`;
    btn.title = t("CHR_PROF_RECIPE_COUNT", { name: profLabel, count: formatInt(p.recipeCount, lang) });
    btn.innerHTML = `<img src="${getItemIconUrl(PROFESSION_ICONS[p.id] || DEFAULT_ITEM_ICON)}" alt="${profLabel}" />`;
    btn.addEventListener("click", () => {
      state.prof.activeId = p.id;
      state.prof.selectedRecipeId = null;
      playSfx("click");
      renderProfessionsWindow();
    });
    pillsEl.insertBefore(btn, modeBtn);
  });

  const evaluate = createCraftEvaluator(catalog, quotes);
  const mode = state.prof.saleMode;
  const evaluated = catalog.recipes
    .filter((r) => r.profession === activeProf.id)
    .map((r) => {
      const est = evaluate(r, 1, strategy);
      const activeProfit = mode === "vendor" ? est.vendorProfit : est.profit;
      const activeRoi = mode === "vendor" ? est.vendorRoi : est.roi;
      return { est, activeProfit, activeRoi };
    })
    .filter((x) => x.activeProfit !== null)
    .sort((a, b) => (b.activeProfit ?? -Infinity) - (a.activeProfit ?? -Infinity))
    .slice(0, 40);

  if (evaluated.length === 0) {
    listEl.innerHTML = `<div style="padding:18px 8px;text-align:center;color:#b8b09c;font-size:11px;">${t("CHR_NO_PRICED_PROF_RECIPES", { name: activeProfLabel })}</div>`;
    detName.textContent = activeProfLabel;
    detMetrics.innerHTML = "";
    grid.innerHTML = "";
    return;
  }

  if (!evaluated.some((x) => x.est.recipe.id === state.prof.selectedRecipeId)) {
    state.prof.selectedRecipeId = evaluated[0].est.recipe.id;
  }

  listEl.innerHTML = "";
  evaluated.forEach(({ est, activeProfit, activeRoi }) => {
    const row = document.createElement("div");
    row.className = `ts-recipe-row${est.recipe.id === state.prof.selectedRecipeId ? " selected" : ""}`;
    const pos = (activeProfit ?? 0) >= 0;
    const diffCls = pos ? ((activeRoi ?? 0) >= 40 ? "orange" : "yellow") : "green";
    const rowName = resolveProfItemName(est.recipe.itemId, est.recipe.name, quotes, catalog, lang);
    row.innerHTML = `
      <span class="ts-rec-name ${diffCls}">${rowName}</span>
      <span class="ts-rec-profit ${pos ? "pos" : "neg"}">
        ${formatMoneyHTML(activeProfit ?? 0, true, true)}
        ${activeRoi !== null ? `<span>(${formatPercent(activeRoi, 0, activeRoi >= 0, lang)})</span>` : ""}
      </span>
    `;
    row.addEventListener("click", () => {
      playSfx("click");
      state.prof.selectedRecipeId = est.recipe.id;
      renderProfessionsWindow();
    });
    listEl.appendChild(row);
  });

  const selEntry = evaluated.find((x) => x.est.recipe.id === state.prof.selectedRecipeId) || evaluated[0];
  const sel = selEntry.est;
  const outName = resolveProfItemName(sel.recipe.itemId, sel.recipe.name, quotes, catalog, lang);

  document.getElementById("profDetIcon").src = resolveProfIcon(sel.recipe.itemId, quotes, lang);
  detName.textContent = sel.output > 1 ? `${outName} (×${formatInt(sel.output, lang)})` : outName;

  const ahColor = (sel.profit ?? -1) >= 0 ? "#1eff00" : "#ff4a4a";
  const venColor = (sel.vendorProfit ?? -1) >= 0 ? "#1eff00" : "#ff4a4a";
  const yieldSuffix = sel.output > 1 ? ` ${t("CHR_EACH_YIELD", { count: formatInt(sel.output, lang) })}` : "";
  detMetrics.innerHTML = `
    <div>${t("CHR_COST_AH_LINE", {
      cost: sel.cost !== null ? formatMoneyHTML(sel.cost, true) : "—",
      ah: sel.unitSalePrice !== null ? `${formatMoneyHTML(sel.unitSalePrice, true)}${yieldSuffix}` : "—",
    })}</div>
    <div>${t("CHR_PROFIT_LINE", {
      ah: `<b style="color:${ahColor}">${sel.profit !== null ? formatMoneyHTML(sel.profit, true, true) : "—"}</b>`,
      vendor: `<b style="color:${venColor}">${sel.vendorProfit !== null ? formatMoneyHTML(sel.vendorProfit, true, true) : "—"}</b>`,
    })}</div>
  `;

  grid.innerHTML = "";
  sel.materials.forEach((m) => {
    const rName = resolveProfItemName(m.itemId, m.name, quotes, catalog, lang);
    const rIcon = resolveProfIcon(m.itemId, quotes, lang);
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "ts-reagent-chip";
    const isVendor = m.source === "vendor";
    const isCraft = m.source === "craft";
    const isSurplus = m.source === "surplus";
    const costTxt = m.cost !== null ? formatMoneyText(m.cost) : t("CHR_UNPRICED");
    const srcLabel = isVendor
      ? t("CHR_SRC_VENDOR")
      : isCraft
        ? t("CHR_SRC_CRAFT")
        : isSurplus
          ? t("CHR_SRC_SURPLUS")
          : m.source === "missing"
            ? t("CHR_UNPRICED")
            : "AH";
    const srcClass = isVendor ? "vendor" : isCraft ? "craft" : "";
    const directAh = quotes[m.itemId]?.price;
    const subCraftName = m.craft ? resolveProfItemName(m.craft.itemId ?? 0, m.craft.name, quotes, catalog, lang) : "";
    if (isCraft && m.craft) {
      const ahNote = directAh ? ` · ${t("CHR_DIRECT_AH", { cost: formatMoneyText(directAh * m.quantity) })}` : "";
      chip.title = t("CHR_SUBCRAFTED_TITLE", { craft: subCraftName, cost: costTxt, note: ahNote, item: rName });
    } else if (isVendor) {
      chip.title = t("CHR_VENDOR_AVAILABLE_TITLE", { cost: costTxt, qty: formatInt(m.quantity, lang) });
    } else {
      chip.title = t("CHR_TAP_SEARCH", { item: rName });
    }
    chip.innerHTML = `
      <img src="${rIcon}" alt="" />
      <div class="ts-reagent-info">
        <span class="ts-reagent-name">${formatInt(m.quantity, lang)}x ${rName}</span>
        <span class="ts-reagent-src ${srcClass}">${m.source === "missing" ? t("CHR_UNPRICED") : t("CHR_SOURCE_COST", { source: srcLabel, cost: costTxt })}</span>
      </div>
    `;
    chip.addEventListener("click", () => {
      playSfx("click");
      if (isVendor) {
        addChatMessage(t("CHR_VENDOR_AVAILABLE_CHAT", { item: rName, cost: costTxt, qty: formatInt(m.quantity, lang) }), "info");
      } else {
        if (isCraft && m.craft) {
          const ahNote = directAh ? ` (${t("CHR_DIRECT_AH", { cost: formatMoneyText(directAh * m.quantity) })})` : "";
          addChatMessage(t("CHR_SUBCRAFT_PRICED_CHAT", { item: rName, craft: subCraftName, cost: costTxt, note: ahNote }), "info");
        }
        bus.emit("ah:search", m.itemId > 0 ? `#${m.itemId}` : rName);
      }
    });
    grid.appendChild(chip);
  });

  hydrateSelectedRecipeIcons(sel, quotes, evaluated);

  document.getElementById("profSearchOutputBtn").onclick = () => {
    playSfx("click");
    bus.emit("ah:search", sel.recipe.itemId > 0 ? `#${sel.recipe.itemId}` : outName);
  };
}

export function initProfessions() {
  makeDraggable("profDragHandle", "profWindowShell", "prof");

  document.getElementById("profSaleModeBtn").addEventListener("click", () => {
    state.prof.saleMode = state.prof.saleMode === "ah" ? "vendor" : "ah";
    playSfx("click");
    renderProfessionsWindow();
  });

  document.getElementById("profStrategyBtn")?.addEventListener("click", () => {
    state.prof.strategy = state.prof.strategy === "lowest" ? "buy" : "lowest";
    playSfx("click");
    renderProfessionsWindow();
  });

  const closeProf = () => {
    state.windows.prof = false;
    playSfx("tab");
    syncWindowVisibility();
  };
  document.getElementById("profCloseBtn").addEventListener("click", closeProf);
  document.getElementById("profCloseFooterBtn").addEventListener("click", closeProf);

  bus.on("craft:updated", () => {
    if (state.windows.prof) renderProfessionsWindow();
  });
  bus.on("prof:openRecipe", ({ profId, recipeId } = {}) => {
    if (profId) state.prof.activeId = profId;
    if (recipeId) state.prof.selectedRecipeId = recipeId;
    state.windows.prof = true;
    bringToFront("prof");
    syncWindowVisibility();
    renderProfessionsWindow();
    void loadCraftData();
  });
}
