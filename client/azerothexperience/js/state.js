/* ==========================================================================
   STATE MODULE: Shared Live MarketSync HUD State, Bags & Event Bus
   ========================================================================== */
import {
  DEFAULT_BAG_ICONS,
  DEFAULT_BAG_TYPE_BY_SLOT,
  DEFAULT_SCENE_BY_FACTION,
  DEFAULT_SCENE_ID,
  FACTION_META,
  GAME_FLAVORS,
  getBagTypePreset,
  getSceneObj,
  INITIAL_BACKPACK,
  isSceneUnlocked,
  LOCAL_CLASSIC,
  THE_CHAIR,
  resolveBagIconSrc,
} from "./data.js";
import { t } from "./i18n.js";

export const BAG_KEYS = ["backpack", "bag1", "bag2", "bag3", "bag4"];
export const GUEST_MODE_STORAGE_KEY = "marketsync.guestMode";

export function createDefaultBackpackItems() {
  return INITIAL_BACKPACK.map((item) => ({ ...item }));
}

export const state = {
  // Multi-bag state (all 5 bags independently openable & draggable; default Backpack opens automatically)
  activeBag: "backpack",
  openBags: {
    backpack: window.innerWidth >= 820,
    bag1: false,
    bag2: false,
    bag3: false,
    bag4: false,
  },
  bagPositions: {
    backpack: null,
    bag1: null,
    bag2: null,
    bag3: null,
    bag4: null,
  },
  bags: {
    backpack: {
      presetId: "starter-16",
      label: "Backpack",
      slots: 16,
      defaultIcon: DEFAULT_BAG_ICONS.backpack,
      icon: DEFAULT_BAG_ICONS.backpack,
      bgTexture: `${LOCAL_CLASSIC}/ContainerFrame/UI-BackpackBackground.PNG`,
      height: 237,
      gridTop: 47,
      leadingSpacers: 0,
      hasMoney: true,
      items: createDefaultBackpackItems(),
    },
    bag1: {
      presetId: "runecloth-14",
      label: "Runecloth Bag",
      slots: 14,
      defaultIcon: DEFAULT_BAG_ICONS.bag1,
      icon: DEFAULT_BAG_ICONS.bag1,
      bgTexture: `${LOCAL_CLASSIC}/ContainerFrame/UI-Bag-3x4+2.PNG`,
      height: 196,
      gridTop: 26,
      leadingSpacers: 2,
      hasMoney: false,
      items: [],
    },
    bag2: {
      presetId: "travelers-16",
      label: "Traveler's Backpack",
      slots: 16,
      defaultIcon: DEFAULT_BAG_ICONS.bag2,
      icon: DEFAULT_BAG_ICONS.bag2,
      bgTexture: `${LOCAL_CLASSIC}/ContainerFrame/UI-Bag-4x4.PNG`,
      height: 217,
      gridTop: 47,
      leadingSpacers: 0,
      hasMoney: false,
      items: [],
    },
    bag3: {
      presetId: "enchanted-20",
      label: "Enchanted Runecloth Bag",
      slots: 20,
      defaultIcon: DEFAULT_BAG_ICONS.bag3,
      icon: DEFAULT_BAG_ICONS.bag3,
      bgTexture: `${LOCAL_CLASSIC}/ContainerFrame/UI-Bag-5x4.PNG`,
      height: 255,
      gridTop: 47,
      leadingSpacers: 0,
      hasMoney: false,
      items: [],
    },
    bag4: {
      presetId: "mooncloth-16",
      label: "Mooncloth Bag",
      slots: 16,
      defaultIcon: DEFAULT_BAG_ICONS.bag4,
      icon: DEFAULT_BAG_ICONS.bag4,
      bgTexture: `${LOCAL_CLASSIC}/ContainerFrame/UI-Bag-4x4.PNG`,
      height: 217,
      gridTop: 47,
      leadingSpacers: 0,
      hasMoney: false,
      items: [],
    },
  },

  // Active Game Flavor, Partition (Realm / Playstyle), Faction Hall, Live Market & Decoupled Scene
  flavor: "forever",
  realm: "pvp",
  faction: "alliance", // visual hall faction
  homeFaction: "Alliance", // "Alliance" | "Horde"
  market: "Alliance", // live MarketSync FactionPartition: Alliance | Horde | Neutral | CrossFaction | Commodities
  sceneId: DEFAULT_SCENE_ID,
  factionScenes: { ...DEFAULT_SCENE_BY_FACTION },
  worldMap: {
    view: "azeroth",
    filter: "all",
    selectedId: DEFAULT_SCENE_ID,
  },
  bagIcons: {},

  // Live MarketSyncWeb Web-Worker dataset state
  datasetIndex: null,
  flavorBlocks: [],
  activeBlockMeta: null,
  snapshotSummary: null,
  snapshotLoading: true,
  snapshotError: null,
  partitions: [],
  availableMarkets: ["Alliance", "Horde", "Neutral"],

  // Live Browse query state (queried off-thread from snapshotWorker)
  rows: [],
  totalCount: 0,
  totalPages: 1,
  workerPage: 1,
  workerPageSize: 48,
  categoryCounts: {},
  queryLoading: false,
  matchingItems: [],

  // Live item history, addon-style Analytics tab & separate MarketSync Window state
  historyPoints: [],
  historyLoading: false,
  analytics: {
    listMode: "recent", // "recent" | "favorites"
    search: "",
    hours: 168,         // 24 | 168 | 720
    filterMode: "events", // "events" | "date" | "week" | "time"
    eventLimit: 48,     // 12 | 24 | 48 | 96 | 0 (All)
    fromDay: "",
    toDay: "",
    weekIndex: null,
    timeBucket: null,
    recentItems: [],
    favorites: [],
  },
  marketSync: {
    tab: "overview",       // "overview" | "movers" | "stable" | "money" | "lists" | "alerts"
    moversSub: "deals",    // "deals" | "gainers"
    stableSub: "stable",   // "stable" | "volume"
    alertsSub: "watchlist",// "watchlist" | "history"
    historyFilter: "all",  // "all" | "unread"
    mapMetric: "gold",     // "gold" | "units"
    hours: 168,            // 24 | 168 | 720
    category: "all",
    payload: null,
    loading: false,
    error: null,
    cacheKey: "",
  },
  account: {
    mode: "loading",       // "loading" | "oauth" | "guest"
    gatePending: false,    // true until guest opts in or oauth signs in
    screen: "world",       // "login" | "char-select" | "char-create" | "world"
    capabilitiesLoaded: false,
    capabilities: {
      mode: "cloudflare",
      persistence: false,
      oauth: false,
      email: false,
      emailProvider: null,
      flavors: ["forever", "classicEra", "anniversary", "classic", "retail"],
    },
    user: null,
    chatModeration: null,
    chatBadge: null,
    unlockedAchievements: [],
    characters: [],
    activeCharacterId: null,
    preferences: null,
    lists: [],
    alerts: [],
    notifications: [],
    unreadCount: 0,
    activeAlertsCount: 0,
    email: "",
    emailEnabled: false,
    onSiteEnabled: true,
    soundAlerts: true,
    region: "us",
    pendingDeepLink: null,
    pendingDeepLinkApplied: false,
    activeListId: null,
    prefillAlert: null,
    loginPromptReason: "",
    statusMessage: null,
  },
  craftCatalog: null,
  craftQuotes: null,
  craftLoading: false,
  craftError: null,
  craftCacheKey: "",

  // UI & Window State
  tab: "browse",
  actionPage: 0,
  uiZoom: 0,
  soundOn: true,
  flavorMenuOpen: false,
  realmMenuOpen: false,
  playerCopper: 14823510,
  selectedKey: null,
  selectedItem: null,
  analyticsItem: null,
  bids: [],
  posted: [],
  nextCustomId: 900000,
  chatChannel: "all",
  chatHistory: [],
  windows: {
    ah: true,
    prof: false,
    deals: false,
  },
  zTop: 26,
  positions: { ah: null, prof: null, deals: null, admin: null, help: null, character: null },
  prof: { activeId: null, saleMode: "ah", strategy: "buy", selectedRecipeId: null },
  filters: {
    query: "",
    minLevel: null,
    maxLevel: null,
    rarity: "all",
    exactMatch: false,
    category: "all",
    sub: "all",
  },
  sort: { field: "minPrice", asc: true },
  scrollOffset: 0,
  pageSize: 8,
};

// Lightweight Pub/Sub Event Bus so individual widgets stay decoupled
const listeners = new Map();
export const bus = {
  on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, []);
    listeners.get(event).push(fn);
  },
  emit(event, payload) {
    const list = listeners.get(event);
    if (!list) return;
    for (const fn of list) fn(payload);
  },
};

export function isPunished() {
  return state.account.mode === "oauth" && state.account.chatModeration?.banned === true;
}

export function isAdminUser() {
  return state.account.mode === "oauth" && state.account.user?.isAdmin === true && !isPunished();
}

export function isSuperAdmin() {
  return state.account.mode === "oauth" && state.account.user?.adminRole === "owner" && !isPunished();
}

export function canTravelToScene(scene) {
  if (isPunished()) return scene.id === THE_CHAIR;
  if (scene.ownerOnly) return isSuperAdmin();
  if (scene.adminOnly) return isAdminUser();
  return isAdminUser() || isSceneUnlocked(scene, state.account.unlockedAchievements);
}

export function hasAnyOpenBag() {
  return BAG_KEYS.some((k) => Boolean(state.openBags[k]));
}

export function getFlavorObj(id = state.flavor) {
  return GAME_FLAVORS.find((f) => f.id === id) || GAME_FLAVORS[0];
}

/** Returns merged Auctioneer/hall metadata for the active World Map city & faction. */
export function getActiveHallMeta() {
  const fMeta = FACTION_META[state.faction] || FACTION_META.alliance;
  const scene = getSceneObj(state.sceneId);
  const compatible =
    scene && (scene.faction === "universal" || scene.faction === state.faction);
  if (compatible) {
    return {
      ...fMeta,
      id: scene.id,
      label: scene.label,
      shortTag: scene.shortTag,
      city: scene.city,
      zone: scene.zone,
      npc: scene.npc,
      portrait: scene.portrait,
      endcap: scene.endcap || fMeta.endcap,
      faction: scene.faction,
    };
  }
  const fallbackScene = getSceneObj(
    state.factionScenes?.[state.faction] || DEFAULT_SCENE_BY_FACTION[state.faction],
  );
  return {
    ...fMeta,
    id: fallbackScene.id,
    label: fallbackScene.label,
    shortTag: fallbackScene.shortTag,
    city: fallbackScene.city,
    zone: fallbackScene.zone,
    npc: fallbackScene.npc,
    portrait: fallbackScene.portrait,
    endcap: fallbackScene.endcap,
    faction: state.faction,
  };
}

export function getActivePartitionObj() {
  if (state.partitions.length > 0) {
    return state.partitions.find((p) => p.key === state.realm) || state.partitions[0];
  }
  const fl = getFlavorObj();
  const fallback = fl.realms.find((r) => r.id === state.realm) || fl.realms[0];
  return { key: fallback.id, label: fallback.label, entryCount: 0, factions: [] };
}

export function getSelectedItem() {
  if (state.selectedItem) return state.selectedItem;
  if (!state.selectedKey) return null;
  return state.rows.find((r) => r.itemKey === state.selectedKey) || null;
}

export function findLoadedItemByName(name) {
  const lower = String(name || "").toLowerCase();
  return state.rows.find((r) => r.name.toLowerCase() === lower) || null;
}

export function findLoadedItemById(itemId, itemKey) {
  if (itemKey) {
    const exact = state.rows.find((r) => r.itemKey === itemKey);
    if (exact) return exact;
  }
  const numId = Number(itemId);
  if (Number.isFinite(numId) && numId > 0) {
    return state.rows.find((r) => r.itemId === numId) || null;
  }
  return null;
}

export function applyBagIconsToState() {
  for (const key of BAG_KEYS) {
    if (!state.bags[key]) continue;
    const raw = state.bagIcons?.[key];
    const fallback = state.bags[key].defaultIcon || DEFAULT_BAG_ICONS[key] || DEFAULT_BAG_ICONS.backpack;
    state.bags[key].icon = raw
      ? resolveBagIconSrc(key, raw, fallback)
      : fallback;
  }
}

export function applyBagPresetToState(bagKey, presetId, { ignoreCapacity = false } = {}) {
  if (bagKey === "backpack" || !state.bags[bagKey]) {
    return { ok: false, error: t("ACC_BACKPACK_FIXED_SLOTS") };
  }
  const bag = state.bags[bagKey];
  const preset = getBagTypePreset(presetId, bagKey);
  if (!ignoreCapacity && bag.items.length > preset.slots) {
    return {
      ok: false,
      error: t("ACC_CANNOT_EQUIP_BAG", { preset: preset.label, slots: preset.slots, bag: bag.label, count: bag.items.length }),
    };
  }
  bag.presetId = preset.id;
  bag.label = preset.label;
  bag.slots = preset.slots;
  bag.bgTexture = preset.bgTexture;
  bag.height = preset.height;
  bag.gridTop = preset.gridTop;
  bag.leadingSpacers = preset.leadingSpacers;
  bag.defaultIcon = preset.iconSrc;
  applyBagIconsToState();
  return { ok: true, preset };
}

export function resetAccountBoundState() {
  state.analytics.favorites = [];
  state.bags.backpack.items = createDefaultBackpackItems();
  for (const key of ["bag1", "bag2", "bag3", "bag4"]) {
    if (state.bags[key]) state.bags[key].items = [];
    state.openBags[key] = false;
    applyBagPresetToState(key, DEFAULT_BAG_TYPE_BY_SLOT[key], { ignoreCapacity: true });
  }
  state.bagIcons = {};
  applyBagIconsToState();
  state.account.activeCharacterId = null;
  state.account.preferences = null;
  state.account.chatModeration = null;
  state.account.chatBadge = null;
  state.account.lists = [];
  state.account.alerts = [];
  state.account.notifications = [];
  state.account.unreadCount = 0;
  state.account.activeAlertsCount = 0;
  state.account.activeListId = null;
  state.account.prefillAlert = null;
}
