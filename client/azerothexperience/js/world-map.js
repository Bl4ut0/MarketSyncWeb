/* ==========================================================================
   CLASSIC AZEROTH WORLD MAP MODAL: Continents, City/Goblin Pins & Travel
   ========================================================================== */
import {
  GM_ICON,
  SCENES,
  TEX,
  WORLD_MAPS,
} from "./data.js";
import { marketLabel } from "./live-engine.js";
import { bus, canTravelToScene, isPunished, state } from "./state.js";
import { playSfx } from "./utils.js";
import { t } from "./i18n.js";

const FACTION_FILTERS = [
  { id: "all", label: "AH_ALL" },
  { id: "alliance", label: "HELP_FACTION_ALLIANCE" },
  { id: "horde", label: "HELP_FACTION_HORDE" },
  { id: "neutral", label: "MAP_FILTER_NEUTRAL_GOBLIN" },
  { id: "universal", label: "MAP_FILTER_UNIVERSAL" },
];

const FACTION_ICON_URL = {
  alliance: `${TEX}/WorldStateFrame/AllianceIcon.PNG`,
  horde: `${TEX}/WorldStateFrame/HordeIcon.PNG`,
  neutral: `${TEX}/ICONS/INV_Misc_Coin_02.PNG`,
  universal: `${TEX}/ICONS/INV_Misc_Map_01.PNG`,
};

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getSelectedLocation() {
  const locations = getAvailableLocations();
  return (
    locations.find((s) => s.id === state.worldMap.selectedId) ||
    locations.find((s) => s.id === state.sceneId) ||
    locations[0]
  );
}

function renderScopeTabs() {
  const wrap = document.getElementById("wmScopeTabs");
  if (!wrap) return;
  wrap.innerHTML = "";

  WORLD_MAPS.forEach((mapDef) => {
    const btn = document.createElement("button");
    btn.type = "button";
    const active = state.worldMap.view === mapDef.id;
    btn.className = `wm-scope-tab${active ? " active" : ""}${mapDef.comingSoon ? " coming-soon" : ""}`;
    btn.textContent = mapDef.comingSoon ? t("MAP_COMING_SOON", { label: mapDef.label }) : mapDef.label;
    btn.title = mapDef.subtitle;
    btn.disabled = Boolean(mapDef.comingSoon);
    if (!mapDef.comingSoon) {
      btn.addEventListener("click", () => {
        if (state.worldMap.view === mapDef.id) return;
        playSfx("click");
        state.worldMap.view = mapDef.id;
        renderWorldMap();
      });
    }
    wrap.appendChild(btn);
  });
}

function renderFilterBar() {
  const wrap = document.getElementById("wmFilters");
  if (!wrap) return;
  wrap.innerHTML = "";

  const locations = getAvailableLocations();
  FACTION_FILTERS.forEach((flt) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `wm-filter-btn${state.worldMap.filter === flt.id ? " active" : ""}`;
    const count =
      flt.id === "all"
        ? locations.length
        : locations.filter((s) => s.faction === flt.id).length;
    btn.textContent = t("MAP_FILTER_COUNT", { label: t(flt.label), count });
    btn.addEventListener("click", () => {
      playSfx("click");
      state.worldMap.filter = flt.id;
      const filtered = getFilteredLocations();
      if (filtered.length > 0 && !filtered.some((l) => l.id === state.worldMap.selectedId)) {
        state.worldMap.selectedId = filtered[0].id;
      }
      renderWorldMap();
    });
    wrap.appendChild(btn);
  });
}

function getAvailableLocations() {
  return SCENES.filter((loc) => !(loc.ownerOnly || loc.adminOnly) || canTravelToScene(loc));
}

function getFilteredLocations() {
  const filter = state.worldMap.filter;
  return getAvailableLocations().filter((loc) => filter === "all" || loc.faction === filter);
}

function renderMapTilesAndStage() {
  const view = state.worldMap.view;
  const mapDef = WORLD_MAPS.find((m) => m.id === view && !m.comingSoon) || WORLD_MAPS[0];

  const stage = document.getElementById("wmMapStage");
  const grid = document.getElementById("wmTileGrid");
  const zones = document.getElementById("wmContinentZones");
  const zoomOutBtn = document.getElementById("wmZoomOutBtn");
  const pinLayer = document.getElementById("wmPinLayer");
  if (!stage || !grid || !pinLayer) return;

  stage.dataset.view = mapDef.id;
  if (zones) zones.hidden = mapDef.id !== "azeroth";
  if (zoomOutBtn) zoomOutBtn.hidden = mapDef.id === "azeroth";

  if (grid.dataset.renderedPrefix !== mapDef.tilePrefix) {
    grid.innerHTML = "";
    for (let i = 1; i <= mapDef.tileCount; i++) {
      const img = document.createElement("img");
      img.className = "wm-tile-img";
      img.alt = "";
      img.draggable = false;
      img.src = `${TEX}/WorldMap/${mapDef.tilePrefix}${i}.PNG`;
      grid.appendChild(img);
    }
    grid.dataset.renderedPrefix = mapDef.tilePrefix;
  }

  pinLayer.innerHTML = "";
  const visibleLocs = getFilteredLocations().filter(
    (loc) => mapDef.id === "azeroth" || loc.continent === mapDef.id,
  );

  visibleLocs.forEach((loc) => {
    const coords =
      mapDef.id === "azeroth" ? loc.mapCoords?.azeroth : loc.mapCoords?.continent;
    if (!coords) return;

    const unlocked = canTravelToScene(loc);
    const isCurrent = loc.id === state.sceneId;
    const isSelected = loc.id === state.worldMap.selectedId;

    const pin = document.createElement("button");
    pin.type = "button";
    pin.className = `wm-pin ${loc.faction}${unlocked ? "" : " locked"}${isCurrent ? " current" : ""}${isSelected ? " selected" : ""}`;
    pin.style.left = `${coords.x}%`;
    pin.style.top = `${coords.y}%`;
    pin.dataset.locId = loc.id;
    pin.dataset.labelPos = loc.labelPos || "bottom";
    pin.setAttribute("aria-label", t("MAP_PIN_ARIA", { city: loc.city, badge: loc.badge }));
    pin.title = unlocked
      ? t("MAP_PIN_OPEN_TITLE", { city: loc.city })
      : t("MAP_PIN_LOCKED_TITLE", { city: loc.city, requirement: loc.unlockRequirement || t("MAP_LOCKED") });

    const iconSrc = loc.ownerOnly || loc.adminOnly ? GM_ICON : FACTION_ICON_URL[loc.faction] || FACTION_ICON_URL.neutral;
    pin.innerHTML = `
      <span class="wm-pin-orb">
        <img src="${esc(iconSrc)}" alt="" draggable="false" />
        ${unlocked ? "" : `<span class="wm-pin-lock-tag" aria-hidden="true">★</span>`}
      </span>
      <span class="wm-pin-label">${esc(loc.label)}</span>
    `;

    pin.addEventListener("click", (e) => {
      e.stopPropagation();
      playSfx("click");
      state.worldMap.selectedId = loc.id;
      pinLayer.querySelectorAll(".wm-pin.selected").forEach((item) => item.classList.remove("selected"));
      pin.classList.add("selected");
      renderInspector();
      renderDirectory();
    });

    pin.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      if (!unlocked) {
        playSfx("click");
        state.worldMap.selectedId = loc.id;
        renderInspector();
        return;
      }
      bus.emit("worldMap:travel", loc.id);
      closeWorldMapModal();
    });

    pinLayer.appendChild(pin);
  });
}

function describeTravel(loc) {
  if (loc.ownerOnly || loc.adminOnly) return loc.zone;
  if (!canTravelToScene(loc)) {
    return loc.unlockRequirement || t("MAP_ACHIEVEMENT_SOON");
  }
  return t("MAP_MARKET_STAYS", { market: marketLabel(state.market) });
}

function renderInspector() {
  const wrap = document.getElementById("wmInspector");
  if (!wrap) return;
  const loc = getSelectedLocation();
  const unlocked = canTravelToScene(loc);
  const isCurrent = loc.id === state.sceneId;

  const previewHtml =
    unlocked && loc.src
      ? `<img src="${esc(loc.src)}" alt="${esc(loc.city)}" draggable="false" />`
      : `<div class="wm-preview-locked">
           <span>${unlocked ? "" : "★ "}${esc(loc.city)}</span>
           <small>${esc(unlocked ? t("MAP_NO_PREVIEW") : loc.unlockRequirement || t("MAP_UNLOCK_FALLBACK"))}</small>
         </div>`;

  let actionBtnText = t("MAP_TRAVEL_TO", { location: loc.label });
  let actionDisabled = false;
  if (!unlocked) {
    actionBtnText = t("MAP_LOCKED_SOON");
    actionDisabled = true;
  } else if (isCurrent) {
    actionBtnText = t("MAP_CURRENT_LOCATION", { location: loc.label });
    actionDisabled = true;
  }

  wrap.innerHTML = `
    <div class="wm-preview-box">
      ${previewHtml}
      <span class="wm-preview-badge">${esc(loc.badge)}</span>
    </div>
    <div class="wm-npc-row">
      <img class="wm-npc-portrait" src="${esc(loc.portrait)}" alt="${esc(loc.npc)}" draggable="false" />
      <div class="wm-npc-meta">
        <div class="wm-loc-title">${esc(loc.city)}</div>
        <div class="wm-loc-npc">${esc(loc.npc)}</div>
        <div class="wm-loc-zone">${esc(loc.zone)}</div>
      </div>
    </div>
    <p class="wm-loc-desc">${esc(loc.subtitle)}</p>
    <div class="wm-market-note${unlocked ? "" : " locked"}">${esc(describeTravel(loc))}</div>
    <button type="button" class="gm-menu-btn wm-travel-btn" ${actionDisabled ? "disabled" : ""}>
      ${esc(actionBtnText)}
    </button>
  `;

  wrap.querySelector(".wm-travel-btn")?.addEventListener("click", () => {
    if (!unlocked) return;
    bus.emit("worldMap:travel", loc.id);
    closeWorldMapModal();
  });
}

function renderDirectory() {
  const list = document.getElementById("wmDirectory");
  if (!list) return;
  list.innerHTML = "";

  getFilteredLocations().forEach((loc) => {
    const unlocked = canTravelToScene(loc);
    const isCurrent = loc.id === state.sceneId;
    const isSelected = loc.id === state.worldMap.selectedId;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `wm-dir-item${isSelected ? " selected" : ""}${unlocked ? "" : " locked"}`;
    const statusText = isCurrent
      ? t("MAP_HERE")
      : unlocked
        ? loc.shortTag
        : t("MAP_LOCKED");

    btn.innerHTML = `
      <span class="wm-dir-left">
        <span class="wm-dir-dot ${esc(loc.faction)}"></span>
        <span class="wm-dir-name">${esc(loc.label)}</span>
      </span>
      <span class="wm-dir-tag">${esc(statusText)}</span>
    `;

    btn.addEventListener("click", () => {
      playSfx("click");
      state.worldMap.selectedId = loc.id;
      if (state.worldMap.view !== "azeroth" && loc.continent !== state.worldMap.view) {
        state.worldMap.view = loc.continent;
      }
      renderWorldMap();
    });

    btn.addEventListener("dblclick", () => {
      if (!unlocked) return;
      bus.emit("worldMap:travel", loc.id);
      closeWorldMapModal();
    });

    list.appendChild(btn);
  });
}

export function renderWorldMap() {
  const curLoc = SCENES.find((s) => s.id === state.sceneId) || SCENES[0];
  const badge = document.getElementById("wmCurrentBadge");
  if (badge) {
    badge.textContent = t("MAP_CURRENT_BADGE", { city: curLoc.city });
  }
  renderScopeTabs();
  renderFilterBar();
  renderMapTilesAndStage();
  renderInspector();
  renderDirectory();
}

export function openWorldMapModal() {
  if (isPunished()) return;
  const modal = document.getElementById("worldMapModal");
  if (!modal) return;
  state.worldMap.selectedId = state.sceneId;
  const location = getSelectedLocation();
  if (!location.continent || location.continent !== state.worldMap.view) {
    state.worldMap.view = "azeroth";
  }
  if (state.worldMap.filter !== "all" && state.worldMap.filter !== location.faction) {
    state.worldMap.filter = "all";
  }
  modal.hidden = false;
  renderWorldMap();
  playSfx("tab");
}

export function closeWorldMapModal() {
  const modal = document.getElementById("worldMapModal");
  if (modal) modal.hidden = true;
}

export function toggleWorldMapModal() {
  const modal = document.getElementById("worldMapModal");
  if (!modal) return;
  if (modal.hidden) {
    openWorldMapModal();
  } else {
    closeWorldMapModal();
    playSfx("tab");
  }
}

export function initWorldMap() {
  document.getElementById("wmCloseBtn")?.addEventListener("click", closeWorldMapModal);
  document.getElementById("wmZoomOutBtn")?.addEventListener("click", () => {
    playSfx("click");
    state.worldMap.view = "azeroth";
    renderWorldMap();
  });

  document.getElementById("wmZoneKalimdor")?.addEventListener("click", (e) => {
    e.stopPropagation();
    playSfx("click");
    state.worldMap.view = "kalimdor";
    renderWorldMap();
  });
  document.getElementById("wmZoneEK")?.addEventListener("click", (e) => {
    e.stopPropagation();
    playSfx("click");
    state.worldMap.view = "eastern-kingdoms";
    renderWorldMap();
  });

  const stage = document.getElementById("wmMapStage");
  if (stage) {
    stage.addEventListener("click", (e) => {
      if (state.worldMap.view !== "azeroth") return;
      if (e.target.closest(".wm-pin, .wm-zoom-out-btn, .wm-zone-hotspot")) return;
      const rect = stage.getBoundingClientRect();
      const xPct = ((e.clientX - rect.left) / rect.width) * 100;
      playSfx("click");
      state.worldMap.view = xPct < 48 ? "kalimdor" : "eastern-kingdoms";
      renderWorldMap();
    });
    stage.addEventListener("contextmenu", (e) => {
      if (state.worldMap.view !== "azeroth") {
        e.preventDefault();
        playSfx("click");
        state.worldMap.view = "azeroth";
        renderWorldMap();
      }
    });
  }

  document.getElementById("worldMapModal")?.addEventListener("click", (e) => {
    if (e.target.id === "worldMapModal") closeWorldMapModal();
  });

  const refreshIfOpen = () => {
    const modal = document.getElementById("worldMapModal");
    if (modal && !modal.hidden) renderWorldMap();
  };
  bus.on("scene:changed", refreshIfOpen);
  bus.on("faction:changed", refreshIfOpen);
  bus.on("market:changed", refreshIfOpen);
  bus.on("flavor:changed", refreshIfOpen);
  bus.on("account:changed", refreshIfOpen);
  bus.on("worldMap:open", openWorldMapModal);
  bus.on("worldMap:toggle", toggleWorldMapModal);
}
