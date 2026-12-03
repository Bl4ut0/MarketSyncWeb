/* ==========================================================================
   MAIN COORDINATOR MODULE: Bootstraps All Modular HUD & Window Components
   Connected directly to MarketSyncWeb's shared live dataset & Web Worker engine
   ========================================================================== */
import {
  applyPendingDeepLink,
  bootAccount,
  flushCloudPreferencesSync,
  isGuest,
  isOAuth,
  getActiveCharacter,
  logoutAccount,
  promptLoginModal,
  refreshAccountData,
  refreshChatModeration,
  saveCloudPreferencesNow,
  scheduleCloudPreferencesSync,
} from "./account.js";
import {
  AUCTION_MARKET_SPELLS,
  DEFAULT_SCENE_ID,
  getDefaultSceneForFaction,
  getSceneObj,
  GM_ISLAND,
  THE_CHAIR,
  SPELL_HOTKEYS,
} from "./data.js";
import { initGlueScreens, syncGlueScreens } from "./glue-screens.js";
import {
  BAG_KEYS,
  bus,
  canTravelToScene,
  getActiveHallMeta,
  getFlavorObj,
  hasAnyOpenBag,
  isPunished,
  isSuperAdmin,
  state,
} from "./state.js";
import {
  loadCraftData,
  loadDatasetIndex,
  loadFlavorSnapshot,
  loadItemHistory,
  loadMarketAnalytics,
  marketLabel,
  queryLiveAuctions,
  syncPartitionsAndMarkets,
} from "./live-engine.js";
import { playSfx, skinBottomTab, skinSortHeader, skinWowButton } from "./utils.js";
import { hideTooltip, initInterfaceTooltips } from "./tooltip.js";
import { initChat } from "./chat.js";
import { closeChatReportModal, addChatMessage } from "./chat.js";
import { closeAdminWindow, initGameMenu, closeTopmostGameMenuModal, openAdminWindow, toggleGameMenuModal } from "./game-menu.js";
import { closeWorldMapModal, initWorldMap, toggleWorldMapModal } from "./world-map.js";
import { bringToFront, layoutHUD, syncWindowVisibility } from "./layout.js";
import { initUnitFrame } from "./unit-frame.js";
import { initMinimap } from "./minimap.js";
import { getActivePageSpells, initActionBar } from "./action-bar.js";
import { closeConfirmModal, initAuctionHouse, renderBidsTab, switchTab } from "./win-auction-house.js";
import { initProfessions, renderProfessionsWindow } from "./win-professions.js";
import { initDeals, renderDealsWindow } from "./win-deals.js";
import { initBackpack } from "./win-backpack.js";
import { closeHelpWindow, initHelpWindow, toggleHelpWindow } from "./win-help.js";
import { closeCharacterWindow, initCharacterWindow, toggleCharacterWindow } from "./win-character.js";
import { initLanguagePicker } from "./language.js";
import { applyPageLanguage, t } from "./i18n.js";
import { initBackground, initMotionToggle, showBackground } from "./background.js";

let bootComplete = false;
let inChair = false;
let sceneBeforeBan = null;

function syncModeration() {
  const punished = isPunished();
  if (punished === inChair) return;
  inChair = punished;

  document.body.toggleAttribute("data-punished", punished);
  for (const id of ["hudUnitFrame", "hudMinimap", "mainMenuBarWrap", "npcNameplate"]) {
    document.getElementById(id).inert = punished;
  }
  document.getElementById("chairNotice").hidden = !punished;

  if (punished) {
    sceneBeforeBan = state.sceneId;
    state.account.screen = "world";
    state.account.gatePending = false;
    document.querySelectorAll(".modal-backdrop").forEach((modal) => { modal.hidden = true; });
    document.getElementById("bagDragGhost").hidden = true;
    closeChatReportModal();
    closeAdminWindow();
    closeHelpWindow();
    closeCharacterWindow();
    hideTooltip();
    applyScene(THE_CHAIR, false, true);
  } else if (isOAuth()) {
    state.account.screen = getActiveCharacter() ? "world" : "char-select";
    applyScene(sceneBeforeBan || getDefaultSceneForFaction(state.faction), false, true);
    void flushCloudPreferencesSync();
    void refreshAccountData();
    void loadDatasetIndex();
  }
  syncGlueScreens();
  syncWindowVisibility();
}

// Travelling to GM Island (from the pass, the world map, or the bag) is a visit.
// It does not save the island as the home location and does not open the admin
// window, so the next sign-in still returns to the saved location.
function enterGmIsland() {
  if (!canTravelToScene(getSceneObj(GM_ISLAND))) return;
  applyScene(GM_ISLAND, false);
}

export function applyScene(sceneId, persist = true, silent = false) {
  let scene = getSceneObj(sceneId);
  if (isPunished()) scene = getSceneObj(THE_CHAIR);
  if (!canTravelToScene(scene)) {
    scene = getSceneObj(getDefaultSceneForFaction(state.faction) || DEFAULT_SCENE_ID);
  }
  const changed = state.sceneId !== scene.id;
  const arrivingAtIsland = scene.id === GM_ISLAND && document.body.dataset.scene !== GM_ISLAND;
  state.sceneId = scene.id;
  if (
    scene.faction === "alliance" ||
    scene.faction === "horde" ||
    scene.faction === "neutral"
  ) {
    state.faction = scene.faction;
    state.factionScenes[scene.faction] = scene.id;
  }
  document.body.dataset.scene = scene.id;

  showBackground(scene.id, scene.src);

  if (arrivingAtIsland) {
    state.windows.ah = false;
    state.windows.prof = false;
    state.windows.deals = false;
    syncWindowVisibility();
  }
  updateHallChrome();
  bus.emit("scene:changed", scene);

  if (persist && changed && scene.id !== THE_CHAIR) {
    if (!silent) {
      addChatMessage(t("ACC_ARRIVED_AT", { city: scene.city }), "info");
    }
    if (isOAuth()) {
      void saveCloudPreferencesNow();
    }
  }
}

function updateHallChrome() {
  const hall = getActiveHallMeta();
  const onIsland = state.sceneId === GM_ISLAND;
  const adminTitle = isSuperAdmin() ? t("ACC_SUPER_ADMIN") : t("ACC_ADMIN_PANEL");
  document.body.dataset.faction = state.faction;
  document.getElementById("npcNameText").textContent = onIsland ? adminTitle : hall.npc;
  document.getElementById("npcGuildText").textContent = `<${hall.city}>`;
  const nameplate = document.getElementById("npcNameplate");
  const label = onIsland ? t("ACC_OPEN_ADMIN_TITLE", { title: adminTitle }) : t("ACC_OPEN_AUCTION_HOUSE");
  document.getElementById("npcHintText").textContent = onIsland
    ? t("ACC_OPEN_ADMIN_WINDOW_HINT", { title: adminTitle })
    : t("ACC_TAP_AUCTION_HOUSE_HINT");
  nameplate.title = label;
  nameplate.setAttribute("aria-label", label);
}

function selectGameFlavor(flavorId, silent = false) {
  const fl = getFlavorObj(flavorId);
  state.flavor = fl.id;
  document.body.dataset.flavor = fl.id;

  // Reset era-specific category & search filters when switching game flavor
  state.filters.category = "all";
  state.filters.sub = "all";
  state.selectedKey = null;
  state.selectedItem = null;
  state.analyticsItem = null;
  state.matchingItems = [];

  bus.emit("flavor:changed", fl);

  if (!silent) {
    playSfx("tab");
    addChatMessage(t("ACC_LOADING_LIVE_SNAPSHOT", { flavor: fl.name }), "info");
    if (isOAuth()) scheduleCloudPreferencesSync();
  }

  void loadFlavorSnapshot(fl.id);
}

function selectAuctionHouseMarket(market) {
  if (isPunished() || state.account.screen !== "world" ||
      market === state.market || !state.availableMarkets.includes(market)) return;

  state.market = market;
  state.selectedKey = null;
  state.selectedItem = null;
  state.analyticsItem = null;
  state.rows = [];
  state.totalCount = 0;
  state.totalPages = 1;
  state.categoryCounts = {};
  state.craftCacheKey = "";
  state.marketSync.cacheKey = "";
  state.marketSync.payload = null;
  closeConfirmModal();
  void loadItemHistory(null);
  void queryLiveAuctions(true).then(() => {
    if (state.market === market && state.tab === "auctions" && state.analyticsItem && !state.historyLoading) {
      void loadItemHistory(state.analyticsItem, state.analytics.hours);
    }
  });
  if (state.windows.prof || state.windows.deals) void loadCraftData();
  if (state.windows.deals) void loadMarketAnalytics(true);
  bus.emit("market:changed", market);
  playSfx("tab");
  if (isOAuth()) scheduleCloudPreferencesSync();
  addChatMessage(t("ACC_BROWSING_MARKET", { market: marketLabel(market) }), "info");
}

function travelToLocation(sceneId) {
  if (isPunished()) return;
  if (sceneId === GM_ISLAND) {
    enterGmIsland();
    return;
  }
  const scene = getSceneObj(sceneId);
  if (!canTravelToScene(scene)) {
    playSfx("click");
    addChatMessage(scene.unlockRequirement || t("ACC_CITY_LOCKED", { city: scene.city }), "info");
    return;
  }

  const sceneChanged = state.sceneId !== scene.id;
  applyScene(scene.id, true, true);

  if (scene.id === THE_CHAIR) {
    state.windows.ah = false;
    state.windows.prof = false;
    state.windows.deals = false;
    syncWindowVisibility();
    playSfx("tab");
    return;
  }

  if (sceneChanged) {
    playSfx("tab");
    addChatMessage(t("ACC_TRAVELED_TO", { city: scene.city }), "info");
  }
}

function castSpell(id) {
  if (isPunished()) return;
  hideTooltip();
  const market = AUCTION_MARKET_SPELLS[id]?.market;
  if (market) {
    selectAuctionHouseMarket(market);
  } else if (id === "ah") {
    if (state.windows.ah && state.tab === "browse") {
      state.windows.ah = false;
      addChatMessage(t("ACC_CLOSED_AUCTION_HOUSE"), "info");
    } else {
      state.windows.ah = true;
      switchTab("browse");
      bringToFront("ah");
      addChatMessage(t("ACC_OPENED_AUCTION_HOUSE_BROWSE"), "info");
    }
    playSfx("tab");
    syncWindowVisibility();
  } else if (id === "prof") {
    state.windows.prof = !state.windows.prof;
    if (state.windows.prof) {
      renderProfessionsWindow();
      bringToFront("prof");
      void loadCraftData();
      addChatMessage(t("ACC_OPENED_PROFESSIONS"), "info");
    } else {
      addChatMessage(t("ACC_CLOSED_PROFESSIONS"), "info");
    }
    playSfx("tab");
    syncWindowVisibility();
  } else if (id === "analytics") {
    state.windows.ah = true;
    switchTab("auctions");
    bringToFront("ah");
    syncWindowVisibility();
    addChatMessage(t("ACC_OPENED_ANALYTICS"), "info");
  } else if (id === "deals") {
    state.windows.deals = !state.windows.deals;
    if (state.windows.deals) {
      renderDealsWindow();
      bringToFront("deals");
      void loadMarketAnalytics(false);
      void loadCraftData();
      addChatMessage(t("ACC_OPENED_INTEL"), "info");
    } else {
      addChatMessage(t("ACC_CLOSED_INTEL"), "info");
    }
    playSfx("tab");
    syncWindowVisibility();
  } else if (id === "bids") {
    state.windows.ah = true;
    switchTab("bids");
    bringToFront("ah");
    syncWindowVisibility();
    addChatMessage(t("ACC_OPENED_BIDS"), "info");
  } else if (id === "quickSearch") {
    state.windows.ah = true;
    switchTab("browse");
    bringToFront("ah");
    syncWindowVisibility();
    const inp = document.getElementById("browseNameInput");
    inp.focus();
    inp.select();
  } else if (id === "resetFilters") {
    document.getElementById("browseResetBtn").click();
  } else if (id === "sfx") {
    state.soundOn = !state.soundOn;
    if (state.soundOn) playSfx("click");
    bus.emit("sfx:changed");
    addChatMessage(state.soundOn ? t("ACC_SFX_ENABLED") : t("ACC_SFX_MUTED"), "info");
  } else if (id === "hearth") {
    const anyOpen = state.windows.ah || state.windows.prof || state.windows.deals;
    if (anyOpen) {
      state.windows.ah = false;
      state.windows.prof = false;
      state.windows.deals = false;
    } else {
      state.windows.ah = true;
      bringToFront("ah");
    }
    playSfx("tab");
    syncWindowVisibility();
  } else if (id === "worldMap" || id === "toggleFlavor") {
    toggleWorldMapModal();
  } else if (id === "character") {
    toggleCharacterWindow();
  } else if (id === "help") {
    toggleHelpWindow();
  } else if (id === "gameMenu") {
    toggleGameMenuModal();
  }
}

function init() {
  initInterfaceTooltips();
  document.querySelectorAll(".wow-btn").forEach(skinWowButton);
  document.querySelectorAll(".ah-sort-btn").forEach(skinSortHeader);
  document.querySelectorAll(".ah-bottom-tab").forEach(skinBottomTab);

  initChat();
  initUnitFrame();
  initMinimap();
  initActionBar();
  initAuctionHouse();
  initProfessions();
  initDeals();
  initBackpack();
  initGlueScreens();
  initGameMenu();
  initWorldMap();
  applyPageLanguage();
  initLanguagePicker(document.getElementById("helpLanguagePicker"));
  initMotionToggle(document.getElementById("helpLanguagePicker"));
  initBackground();
  initHelpWindow();
  initCharacterWindow();
  document.getElementById("chairLogoutBtn").addEventListener("click", () => void logoutAccount());
  bus.on("gm:enterIsland", enterGmIsland);
  bus.on("account:changed", () => {
    syncModeration();
    const scene = getSceneObj(state.sceneId);
    if (!canTravelToScene(scene)) applyScene(scene.id, false, true);
    else if (scene.id === GM_ISLAND) updateHallChrome();
  });
  bus.on("account:moderationChanged", syncModeration);
  window.setInterval(() => {
    if (!document.hidden) void refreshChatModeration();
  }, 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void refreshChatModeration();
  });

  bus.on("scene:apply", (payload) => {
    const nextId = typeof payload === "string" ? payload : payload?.sceneId;
    const persist = typeof payload === "string" ? true : payload?.persist !== false;
    applyScene(nextId, persist);
  });
  // The world scene starts hidden in index.html, so the default scene (which the
  // body's data-scene class also paints) never shows before the saved one. It is
  // revealed once the account has loaded.
  const showBackdrop = () => {
    const world = document.getElementById("worldScene");
    if (world) world.style.visibility = "";
  };
  bus.on("scene:hydrate", (sceneId) => {
    applyScene(sceneId, false, true);
    showBackdrop();
  });
  // Safety net: never leave the backdrop hidden if the account request stalls.
  setTimeout(showBackdrop, 8000);
  bus.on("worldMap:travel", (locId) => travelToLocation(locId));
  bus.on("tab:changed", (tabId) => {
    if (!bootComplete) return;
    const lbl = tabId === "browse" ? t("AH_TAB_BROWSE") : (tabId === "bids" ? t("AH_TAB_BIDS") : t("AH_TAB_ANALYTICS"));
    addChatMessage(t("ACC_SWITCHED_AH_TAB", { tab: lbl }), "info");
  });
  bus.on("ms:openTab", (tabKey) => {
    if (!bootComplete || !tabKey) return;
    addChatMessage(t("ACC_NAVIGATED_MARKETSYNC", { tab: String(tabKey) }), "info");
  });

  bus.on("flavor:change", (id) => selectGameFlavor(id));
  bus.on("faction:change", (fac) => travelToLocation(state.factionScenes[fac] || getDefaultSceneForFaction(fac)));
  bus.on("market:select", selectAuctionHouseMarket);
  bus.on("spell:cast", (id) => castSpell(id));
  bus.on("realm:change", ({ realmId, label }) => {
    state.realm = realmId;
    state.selectedKey = null;
    state.selectedItem = null;
    state.craftCacheKey = "";
    state.marketSync.cacheKey = "";
    state.marketSync.payload = null;
    playSfx("click");
    syncPartitionsAndMarkets();
    updateHallChrome();
    if (isOAuth()) scheduleCloudPreferencesSync();
    bus.emit("realm:changed", realmId);
    bus.emit("faction:changed", state.faction);
    void queryLiveAuctions(true);
    if (state.windows.prof || state.windows.deals) void loadCraftData();
    if (state.windows.deals) void loadMarketAnalytics(true);
    addChatMessage(t("ACC_SWITCHED_REALM", { realm: label, market: marketLabel(state.market) }), "info");
  });
  bus.on("zoom:delta", (delta) => {
    state.uiZoom = Math.max(-0.22, Math.min(0.24, state.uiZoom + delta));
    playSfx("click");
    layoutHUD();
  });
  bus.on("window:toggle", (winKey) => {
    state.windows[winKey] = !state.windows[winKey];
    if (state.windows[winKey]) bringToFront(winKey);
    playSfx("tab");
    syncWindowVisibility();
  });
  bus.on("bag:select", (bagKey) => {
    const key = state.bags[bagKey] ? bagKey : "backpack";
    if (key !== "backpack" && isGuest()) {
      playSfx("click");
      addChatMessage(t("ACC_LOG_IN_BAG_SLOTS"), "info");
      promptLoginModal(t("ACC_CUSTOM_BAG_SLOTS"));
      return;
    }
    const nextOpen = !state.openBags[key];
    state.openBags[key] = nextOpen;
    if (nextOpen) {
      state.activeBag = key;
      bringToFront(key);
    }
    playSfx("tab");
    syncWindowVisibility();
  });
  bus.on("bags:toggle", (openAll) => {
    if (isGuest()) {
      state.openBags.backpack = !state.openBags.backpack;
      if (state.openBags.backpack) {
        state.activeBag = "backpack";
        bringToFront("backpack");
      }
      playSfx("tab");
      syncWindowVisibility();
      return;
    }
    if (openAll) {
      const allOpen = BAG_KEYS.every((k) => state.openBags[k]);
      BAG_KEYS.forEach((k) => {
        state.openBags[k] = !allOpen;
        if (!allOpen) bringToFront(k);
      });
    } else if (hasAnyOpenBag()) {
      BAG_KEYS.forEach((k) => { state.openBags[k] = false; });
    } else {
      state.openBags.backpack = true;
      state.activeBag = "backpack";
      bringToFront("backpack");
    }
    playSfx("tab");
    syncWindowVisibility();
  });
  bus.on("snapshot:ready", () => {
    updateHallChrome();
    applyPendingDeepLink();
  });
  bus.on("auctions:updated", () => {
    applyPendingDeepLink();
  });
  bus.on("account:ready", () => {
    syncGlueScreens();
    if (isPunished()) return;
    const targetFl = getFlavorObj(state.flavor);
    if (document.body.dataset.flavor !== targetFl.id) {
      selectGameFlavor(targetFl.id, true);
    } else {
      syncPartitionsAndMarkets();
      updateHallChrome();
      bus.emit("faction:changed", state.faction);
      bus.emit("realm:changed", state.realm);
      void queryLiveAuctions(true);
    }
    applyPendingDeepLink();
  });
  bus.on("account:enterWorld", () => {
    syncGlueScreens();
    syncWindowVisibility();
    updateHallChrome();
    applyPendingDeepLink();
  });

  // Boot account & deep-link state first so initial flavor is set before dataset load
  const bootPromise = bootAccount();
  const initialFlavor = getFlavorObj(state.flavor);
  document.body.dataset.flavor = initialFlavor.id;
  applyScene(state.sceneId, false);
  updateHallChrome();
  bus.emit("flavor:changed", initialFlavor);
  switchTab("browse");
  renderBidsTab();
  syncWindowVisibility();
  void bootPromise.then(() => {
    if (!isPunished()) void loadDatasetIndex();
  });

  window.addEventListener("resize", layoutHUD);

  addChatMessage(t("ACC_WELCOME"), "info");
  bootComplete = true;

  document.getElementById("npcNameplate").addEventListener("click", () => {
    if (isPunished()) return;
    if (state.sceneId === GM_ISLAND) {
      openAdminWindow(isSuperAdmin() ? "presence" : "reports");
      return;
    }
    state.windows.ah = true;
    switchTab("browse");
    bringToFront("ah");
    syncWindowVisibility();
  });

  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest("#hudMinimap")) bus.emit("minimapMenus:close");
    if (!e.target.closest("#rarityDropdown")) document.getElementById("rarityDropdown").classList.remove("open");
    if (e.pointerType === "touch") hideTooltip();
  });

  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || isPunished()) return;
    if (e.key === "Escape") {
      const reportModal = document.getElementById("chatReportModal");
      if (reportModal && !reportModal.hidden) { closeChatReportModal(); playSfx("tab"); return; }
      const wmModal = document.getElementById("worldMapModal");
      if (wmModal && !wmModal.hidden) { closeWorldMapModal(); playSfx("tab"); return; }
      if (closeTopmostGameMenuModal()) return;
      const uploadModal = document.getElementById("glueUploadModal");
      if (uploadModal && !uploadModal.hidden) { uploadModal.hidden = true; return; }
      const authModal = document.getElementById("glueAuthPromptModal");
      if (authModal && !authModal.hidden) { authModal.hidden = true; return; }
      const delModal = document.getElementById("glueDeleteCharModal");
      if (delModal && !delModal.hidden) { delModal.hidden = true; return; }
      if (state.account.screen !== "world") return;
      if (state.flavorMenuOpen || state.realmMenuOpen) { bus.emit("minimapMenus:close"); return; }
      const confirmBackdrop = document.getElementById("confirmModalBackdrop");
      if (confirmBackdrop && !confirmBackdrop.hidden) { closeConfirmModal(); return; }
      const utilityWindows = [
        ["adminWindowShell", closeAdminWindow],
        ["helpWindowShell", closeHelpWindow],
        ["characterWindowShell", closeCharacterWindow],
      ];
      const topmost = utilityWindows
        .map(([id, close]) => ({ shell: document.getElementById(id), close }))
        .filter(({ shell }) => !shell.hidden)
        .sort((a, b) => Number(b.shell.style.zIndex) - Number(a.shell.style.zIndex))[0];
      if (topmost) {
        topmost.close();
        playSfx("tab");
        return;
      }
      toggleGameMenuModal();
      return;
    }

    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    const anyModalOpen = [
      "chatReportModal",
      "worldMapModal",
      "itemCatalogModal",
      "bagCustomModal",
      "gameMenuModal",
      "confirmModalBackdrop",
      "glueUploadModal",
      "glueAuthPromptModal",
      "glueDeleteCharModal",
    ].some((id) => {
      const el = document.getElementById(id);
      return Boolean(el && !el.hidden);
    });
    if (anyModalOpen) return;

    if (e.key.toLowerCase() === "c" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      toggleCharacterWindow();
      return;
    }
    if (e.key.toLowerCase() === "m") {
      e.preventDefault();
      toggleWorldMapModal();
      return;
    }
    if (e.key.toLowerCase() === "b") {
      bus.emit("bags:toggle", Boolean(e.shiftKey));
      return;
    }
    const idx = SPELL_HOTKEYS.indexOf(e.key);
    if (idx >= 0) {
      const sp = getActivePageSpells()[idx];
      if (sp) { e.preventDefault(); castSpell(sp.id); }
    }
  });
}

document.addEventListener("DOMContentLoaded", init);
