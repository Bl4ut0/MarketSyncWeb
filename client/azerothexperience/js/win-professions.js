/* ==========================================================================
   WINDOW 2 MODULE: Classic Professions & Craft Profit (Live MarketSync Engine)
   Powered directly by MarketSyncWeb's loadRecipeCatalog + createCraftEvaluator
   ========================================================================== */
import { addChatMessage } from "./chat.js";
import { bringToFront, makeDraggable, syncWindowVisibility } from "./layout.js";
import {
  createCraftEvaluator,
  DEFAULT_ITEM_ICON,
  getCachedWowheadTooltipMeta,
  getItemIconUrl,
  loadCraftData,
  PROFESSION_ICONS,
  snapshotClient,
  visibleProfessions,
} from "./live-engine.js";
import { bus, state } from "./state.js";
import { formatMoneyHTML, formatMoneyText, playSfx } from "./utils.js";
import { t } from "./i18n.js";

let profHydrateReqSeq = 0;

function resolveProfIcon(itemId, quotes) {
  const cached = getCachedWowheadTooltipMeta(itemId, state.flavor);
  const slug = cached?.icon || quotes?.[itemId]?.icon || DEFAULT_ITEM_ICON;
  return getItemIconUrl(slug);
}

function hydrateSelectedRecipeIcons(sel, quotes) {
  const needed = new Set();
  const check = (id) => {
    if (!id || id <= 0) return;
    if (!getCachedWowheadTooltipMeta(id, state.flavor)?.icon && !quotes?.[id]?.icon) {
      needed.add(id);
    }
  };
  check(sel.recipe.itemId);
  for (const m of sel.materials) check(m.itemId);
  if (needed.size === 0) return;

  const reqId = ++profHydrateReqSeq;
  const flavorAtStart = state.flavor;
  void snapshotClient
    .hydrateWowheadItems([...needed], flavorAtStart)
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

  if (!profs.some((p) => p.id === state.prof.activeId)) {
    state.prof.activeId = profs[0].id;
  }
  const activeProf = profs.find((p) => p.id === state.prof.activeId) || profs[0];
  const profSlug = PROFESSION_ICONS[activeProf.id] || DEFAULT_ITEM_ICON;
  document.getElementById("profEmblemImg").src = getItemIconUrl(profSlug);
  titleEl.textContent = t("CHR_CRAFT_PROFIT_TITLE", { name: activeProf.name });

  // Rebuild live profession pills while keeping the AH/Vendor toggle button intact
  pillsEl.querySelectorAll(".ts-prof-pill").forEach((el) => el.remove());
  profs.slice(0, 7).forEach((p) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ts-prof-pill${p.id === activeProf.id ? " active" : ""}`;
    btn.title = t("CHR_PROF_RECIPE_COUNT", { name: p.name, count: p.recipeCount });
    btn.innerHTML = `<img src="${getItemIconUrl(PROFESSION_ICONS[p.id] || DEFAULT_ITEM_ICON)}" alt="${p.name}" />`;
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
    listEl.innerHTML = `<div style="padding:18px 8px;text-align:center;color:#b8b09c;font-size:11px;">${t("CHR_NO_PRICED_PROF_RECIPES", { name: activeProf.name })}</div>`;
    detName.textContent = activeProf.name;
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
    row.innerHTML = `
      <span class="ts-rec-name ${diffCls}">${est.recipe.name}</span>
      <span class="ts-rec-profit ${pos ? "pos" : "neg"}">
        ${formatMoneyHTML(activeProfit ?? 0, true, true)}
        ${activeRoi !== null ? `<span>(${pos ? "+" : ""}${Math.round(activeRoi)}%)</span>` : ""}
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
  const outQuote = quotes[sel.recipe.itemId];
  const outName = catalog.items[sel.recipe.itemId] || outQuote?.name || sel.recipe.name;

  document.getElementById("profDetIcon").src = resolveProfIcon(sel.recipe.itemId, quotes);
  detName.textContent = sel.output > 1 ? `${sel.recipe.name} (×${sel.output})` : sel.recipe.name;

  const ahColor = (sel.profit ?? -1) >= 0 ? "#1eff00" : "#ff4a4a";
  const venColor = (sel.vendorProfit ?? -1) >= 0 ? "#1eff00" : "#ff4a4a";
  const yieldSuffix = sel.output > 1 ? ` ${t("CHR_EACH_YIELD", { count: sel.output })}` : "";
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
    const rName = catalog.items[m.itemId] || quotes[m.itemId]?.name || t("CHR_ITEM_NUMBER", { id: m.itemId });
    const rIcon = resolveProfIcon(m.itemId, quotes);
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
    if (isCraft && m.craft) {
      const ahNote = directAh ? ` · ${t("CHR_DIRECT_AH", { cost: formatMoneyText(directAh * m.quantity) })}` : "";
      chip.title = t("CHR_SUBCRAFTED_TITLE", { craft: m.craft.name, cost: costTxt, note: ahNote, item: rName });
    } else if (isVendor) {
      chip.title = t("CHR_VENDOR_AVAILABLE_TITLE", { cost: costTxt, qty: m.quantity });
    } else {
      chip.title = t("CHR_TAP_SEARCH", { item: rName });
    }
    chip.innerHTML = `
      <img src="${rIcon}" alt="" />
      <div class="ts-reagent-info">
        <span class="ts-reagent-name">${m.quantity}x ${rName}</span>
        <span class="ts-reagent-src ${srcClass}">${m.source === "missing" ? t("CHR_UNPRICED") : t("CHR_SOURCE_COST", { source: srcLabel, cost: costTxt })}</span>
      </div>
    `;
    chip.addEventListener("click", () => {
      playSfx("click");
      if (isVendor) {
        addChatMessage(t("CHR_VENDOR_AVAILABLE_CHAT", { item: rName, cost: costTxt, qty: m.quantity }), "info");
      } else {
        if (isCraft && m.craft) {
          const ahNote = directAh ? ` (${t("CHR_DIRECT_AH", { cost: formatMoneyText(directAh * m.quantity) })})` : "";
          addChatMessage(t("CHR_SUBCRAFT_PRICED_CHAT", { item: rName, craft: m.craft.name, cost: costTxt, note: ahNote }), "info");
        }
        bus.emit("ah:search", rName);
      }
    });
    grid.appendChild(chip);
  });

  hydrateSelectedRecipeIcons(sel, quotes);

  document.getElementById("profSearchOutputBtn").onclick = () => {
    playSfx("click");
    bus.emit("ah:search", outName);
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
