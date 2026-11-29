/* ==========================================================================
   WINDOW 2 MODULE: Classic Professions & Craft Profit (Live MarketSync Engine)
   Powered directly by MarketSyncWeb's loadRecipeCatalog + createCraftEvaluator
   ========================================================================== */
import { addChatMessage } from "./chat.js";
import { bringToFront, makeDraggable, syncWindowVisibility } from "./layout.js";
import {
  createCraftEvaluator,
  DEFAULT_ITEM_ICON,
  getItemIconUrl,
  loadCraftData,
  PROFESSION_ICONS,
  visibleProfessions,
} from "./live-engine.js";
import { bus, state } from "./state.js";
import { formatMoneyHTML, formatMoneyText, playSfx } from "./utils.js";

export function renderProfessionsWindow() {
  const pillsEl = document.getElementById("profPills");
  const listEl = document.getElementById("profRecipeList");
  const detName = document.getElementById("profDetName");
  const detMetrics = document.getElementById("profDetMetrics");
  const grid = document.getElementById("profReagentsGrid");
  const titleEl = document.getElementById("profWindowTitle");
  const modeBtn = document.getElementById("profSaleModeBtn");

  modeBtn.textContent = state.prof.saleMode === "vendor" ? "Vendor (0%)" : "AH Sale (-5%)";

  if (state.craftLoading) {
    titleEl.textContent = "Professions — Loading...";
    listEl.innerHTML = `<div style="padding:18px 8px;text-align:center;color:#ffd100;font-size:11px;">Loading live recipe catalog &amp; market quotes...</div>`;
    detName.textContent = "Loading recipes...";
    detMetrics.innerHTML = "";
    grid.innerHTML = "";
    return;
  }

  if (state.craftError || !state.craftCatalog || !state.craftQuotes) {
    titleEl.textContent = "Professions — Unavailable";
    listEl.innerHTML = `<div style="padding:18px 8px;text-align:center;color:#b8b09c;font-size:11px;">${state.craftError || "No live recipe catalog available for this edition yet."}</div>`;
    detName.textContent = "—";
    detMetrics.innerHTML = "";
    grid.innerHTML = "";
    return;
  }

  const catalog = state.craftCatalog;
  const quotes = state.craftQuotes;
  const profs = visibleProfessions(catalog).filter((p) => p.recipeCount > 0);
  if (profs.length === 0) {
    listEl.innerHTML = `<div style="padding:18px 8px;text-align:center;color:#b8b09c;font-size:11px;">No priced recipes found in this catalog.</div>`;
    return;
  }

  if (!profs.some((p) => p.id === state.prof.activeId)) {
    state.prof.activeId = profs[0].id;
  }
  const activeProf = profs.find((p) => p.id === state.prof.activeId) || profs[0];
  const profSlug = PROFESSION_ICONS[activeProf.id] || DEFAULT_ITEM_ICON;
  document.getElementById("profEmblemImg").src = getItemIconUrl(profSlug);
  titleEl.textContent = `${activeProf.name} — Craft Profit`;

  // Rebuild live profession pills while keeping the AH/Vendor toggle button intact
  pillsEl.querySelectorAll(".ts-prof-pill").forEach((el) => el.remove());
  profs.slice(0, 7).forEach((p) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ts-prof-pill${p.id === activeProf.id ? " active" : ""}`;
    btn.title = `${p.name} (${p.recipeCount} recipes)`;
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
      const est = evaluate(r, 1, "lowest");
      const activeProfit = mode === "vendor" ? est.vendorProfit : est.profit;
      const activeRoi = mode === "vendor" ? est.vendorRoi : est.roi;
      return { est, activeProfit, activeRoi };
    })
    .filter((x) => x.activeProfit !== null)
    .sort((a, b) => (b.activeProfit ?? -Infinity) - (a.activeProfit ?? -Infinity))
    .slice(0, 40);

  if (evaluated.length === 0) {
    listEl.innerHTML = `<div style="padding:18px 8px;text-align:center;color:#b8b09c;font-size:11px;">No priced ${activeProf.name} recipes on this market right now.</div>`;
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

  document.getElementById("profDetIcon").src = getItemIconUrl(outQuote?.icon || DEFAULT_ITEM_ICON);
  detName.textContent = sel.recipe.name;

  const ahColor = (sel.profit ?? -1) >= 0 ? "#1eff00" : "#ff4a4a";
  const venColor = (sel.vendorProfit ?? -1) >= 0 ? "#1eff00" : "#ff4a4a";
  detMetrics.innerHTML = `
    <div>Cost: ${sel.cost !== null ? formatMoneyHTML(sel.cost, true) : "—"} · AH: ${sel.unitSalePrice !== null ? formatMoneyHTML(sel.unitSalePrice, true) : "—"}</div>
    <div>AH Profit: <b style="color:${ahColor}">${sel.profit !== null ? formatMoneyHTML(sel.profit, true, true) : "—"}</b> · Vendor: <b style="color:${venColor}">${sel.vendorProfit !== null ? formatMoneyHTML(sel.vendorProfit, true, true) : "—"}</b></div>
  `;

  grid.innerHTML = "";
  sel.materials.slice(0, 4).forEach((m) => {
    const rName = catalog.items[m.itemId] || quotes[m.itemId]?.name || `Item #${m.itemId}`;
    const rIcon = getItemIconUrl(quotes[m.itemId]?.icon || DEFAULT_ITEM_ICON);
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "ts-reagent-chip";
    const isVendor = m.source === "vendor";
    const costTxt = m.cost !== null ? formatMoneyText(m.cost) : "Unpriced";
    chip.innerHTML = `
      <img src="${rIcon}" alt="" />
      <div class="ts-reagent-info">
        <span class="ts-reagent-name">${m.quantity}x ${rName}</span>
        <span class="ts-reagent-src ${isVendor ? "vendor" : ""}">${isVendor ? "Vendor" : "AH"}: ${costTxt}</span>
      </div>
    `;
    chip.addEventListener("click", () => {
      playSfx("click");
      if (isVendor) {
        addChatMessage(`${rName} is available from vendors (${costTxt} for ${m.quantity}x).`, "info");
      } else {
        bus.emit("ah:search", rName);
      }
    });
    grid.appendChild(chip);
  });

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
