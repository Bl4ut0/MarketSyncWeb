/* ==========================================================================
   ACCOUNT & CLOUD SYNC MODULE: Battle.net OAuth, Guest Gate, Preferences,
   Characters, Cloud Shopping Lists, Stock-Style Alerts & Notifications
   ========================================================================== */
import {
  FLAVORS,
  formatCharacterDisplayName,
  formatCopper,
  isFlavorId,
  MAX_COPPER,
  normalizeFaction,
  normalizeItemKey,
  normalizePartitionKey,
  resolveItemMetadata,
} from "@marketsync/shared";
import {
  DEFAULT_BAG_TYPE_BY_SLOT,
  DEFAULT_SCENE_BY_FACTION,
  DEFAULT_SCENE_ID,
  FACTION_META,
  getDefaultSceneForFaction,
  getSceneObj,
  GM_ITEM,
  SCENES,
  THE_CHAIR,
} from "./data.js";
import { searchQuickItem } from "./live-engine.js";
import {
  applyBagIconsToState,
  applyBagPresetToState,
  BAG_KEYS,
  bus,
  canTravelToScene,
  createDefaultBackpackItems,
  GUEST_MODE_STORAGE_KEY,
  isAdminUser,
  isPunished,
  resetAccountBoundState,
  state,
} from "./state.js";
import { t } from "./i18n.js";
import { getLanguagePreference, isLanguagePreference, setLanguagePreference } from "../../src/i18n/core.ts";
import { playSfx } from "./utils.js";

const PREFS_DEBOUNCE_MS = 2500;
const BNET_REGIONS = new Set(["us", "eu", "kr", "tw"]);
const ALLOWED_DEEP_LINK_TABS = new Set([
  "browse",
  "bids",
  "auctions",
  "analytics",
  "deals",
  "overview",
  "movers",
  "stable",
  "money",
  "lists",
  "alerts",
  "prof",
]);
const MARKET_PARAM_MAP = {
  alliance: "Alliance",
  horde: "Horde",
  neutral: "Neutral",
  crossfaction: "CrossFaction",
  commodities: "Commodities",
};

let prefsSyncTimer = null;
let prefsDirty = false;
let prefsInFlight = false;

export function isOAuth() {
  return state.account.mode === "oauth";
}

export function updateChatModeration(moderation) {
  if (!isOAuth() || !moderation) return;
  const previous = state.account.chatModeration;
  if (previous?.banned === moderation.banned && previous?.muted === moderation.muted &&
      previous?.reason === moderation.reason && previous?.expiresAt === moderation.expiresAt) return;
  state.account.chatModeration = moderation;
  bus.emit("account:moderationChanged");
}

let moderationCheckInFlight = false;
export async function refreshChatModeration() {
  if (!isOAuth() || moderationCheckInFlight) return;
  const userId = state.account.user?.id;
  const previous = state.account.chatModeration;
  moderationCheckInFlight = true;
  try {
    const res = await apiRequest("/api/auth/moderation");
    if (res.ok && state.account.user?.id === userId && state.account.chatModeration === previous) {
      updateChatModeration(res.data?.chatModeration);
    }
  } finally {
    moderationCheckInFlight = false;
  }
}

export function isGuest() {
  return state.account.mode !== "oauth";
}

export function getActiveCharacter() {
  const id = state.account.activeCharacterId;
  if (!id) return null;
  return state.account.characters.find((c) => c.id === id) || null;
}

function safeReadGuestFlag() {
  try {
    return window.localStorage?.getItem(GUEST_MODE_STORAGE_KEY) === "1";
  } catch (_) {
    return false;
  }
}

function safeWriteGuestFlag(enabled) {
  try {
    if (!window.localStorage) return;
    if (enabled) window.localStorage.setItem(GUEST_MODE_STORAGE_KEY, "1");
    else window.localStorage.removeItem(GUEST_MODE_STORAGE_KEY);
  } catch (_) {}
}

function escChatText(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function logActivity(text, kind = "info") {
  bus.emit("chat:log", { html: escChatText(text), kind });
}

/** Safe JSON fetch wrapper that handles 401/404/501/offline gracefully without throwing. */
export async function apiRequest(url, init = {}) {
  try {
    const headers = {
      Accept: "application/json",
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    };
    const res = await fetch(url, {
      credentials: "include",
      ...init,
      headers,
    });
    const text = await res.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch (_) {
        parsed = null;
      }
    }
    if (!res.ok) {
      const msg =
        parsed?.message ||
        parsed?.error ||
        (res.status === 401
          ? t("ACC_BNET_AUTH_REQUIRED")
          : res.status === 501
            ? t("ACC_CLOUD_UNAVAILABLE")
            : t("ACC_REQUEST_FAILED", { status: res.status }));
      return {
        ok: false,
        status: res.status,
        data: parsed,
        error: msg,
        unauthorized: res.status === 401,
        persistenceUnavailable:
          res.status === 501 || parsed?.error === "persistence_unavailable",
      };
    }
    return {
      ok: true,
      status: res.status,
      data: parsed,
      error: null,
      unauthorized: false,
      persistenceUnavailable: false,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err instanceof Error ? err.message : t("ACC_NETWORK_UNAVAILABLE"),
      unauthorized: false,
      persistenceUnavailable: false,
    };
  }
}

/**
 * Strictly validates URL deep-link parameters:
 * ?flavor=...&realm=...&market=...&item=...&tab=...&screen=chars (#char-select)
 */
export function parseUrlDeepLink() {
  try {
    const url = new URL(window.location.href);
    const sp = url.searchParams;
    const rawFlavor = sp.get("flavor")?.trim();
    const rawRealm = (sp.get("realm") || sp.get("ruleset") || sp.get("partition"))?.trim();
    const rawMarket = (sp.get("market") || sp.get("faction"))?.trim();
    const rawItem = sp.get("item")?.trim();
    const rawTab = sp.get("tab")?.trim().toLowerCase();
    const forceCharSelect =
      sp.get("screen") === "chars" || url.hash === "#char-select";

    const parsed = {
      flavor: rawFlavor && isFlavorId(rawFlavor) ? rawFlavor : null,
      realm:
        rawRealm && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(rawRealm)
          ? rawRealm.toLowerCase()
          : null,
      market: rawMarket
        ? MARKET_PARAM_MAP[rawMarket.toLowerCase().replace(/[\s_-]+/g, "")] || null
        : null,
      item: rawItem && /^\d+(:\d+)?$/.test(rawItem) ? rawItem : null,
      tab: rawTab && ALLOWED_DEEP_LINK_TABS.has(rawTab) ? rawTab : null,
      forceCharSelect,
    };

    const hasAny = Boolean(
      parsed.flavor || parsed.realm || parsed.market || parsed.item || parsed.tab,
    );
    return {
      deepLink: hasAny ? parsed : null,
      forceCharSelect,
    };
  } catch (_) {
    return { deepLink: null, forceCharSelect: false };
  }
}

/** Smart flexible WoW money parser matching addon parity ("4g 50s", "4g50", "450s", "4.5", "4,5g", "45000c"). */
export function parseFlexibleMoney(raw) {
  const clean = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/(\d),(\d{1,2})(?![0-9,])/g, "$1.$2")
    .replace(/,/g, "");
  if (!clean) return 0;

  if (!/[gsc]/.test(clean)) {
    const gold = Number(clean);
    if (!Number.isFinite(gold) || gold < 0) return -1;
    const copper = Math.round(gold * 10000);
    return copper <= MAX_COPPER ? copper : -1;
  }

  // Handle shorthand "4g50" (gold + implied silver)
  const shorthand = /^(\d+)g(\d{1,2})$/.exec(clean);
  if (shorthand) {
    const copper = Number(shorthand[1]) * 10000 + Number(shorthand[2]) * 100;
    return Number.isFinite(copper) && copper <= MAX_COPPER ? copper : -1;
  }

  // Strip matched tokens and verify no stray garbage remains
  let consumed = clean.replace(/\s+/g, "");
  let g = 0;
  let s = 0;
  let c = 0;
  const gMatch = /^(\d+(?:\.\d+)?)g/.exec(consumed) || /(\d+(?:\.\d+)?)g/.exec(consumed);
  if (gMatch) {
    g = Number(gMatch[1]);
    consumed = consumed.replace(gMatch[0], "");
  }
  const sMatch = /(\d+(?:\.\d+)?)s/.exec(consumed);
  if (sMatch) {
    s = Number(sMatch[1]);
    consumed = consumed.replace(sMatch[0], "");
  }
  const cMatch = /(\d+)c/.exec(consumed);
  if (cMatch) {
    c = Number(cMatch[1]);
    consumed = consumed.replace(cMatch[0], "");
  }

  if (consumed.length > 0 || !Number.isFinite(g) || !Number.isFinite(s) || !Number.isFinite(c)) {
    return -1;
  }
  const total = Math.round(g * 10000 + s * 100 + c);
  return Number.isFinite(total) && total >= 0 && total <= MAX_COPPER ? total : -1;
}

export function formatSmartMoneyInput(copper) {
  const val = Math.max(0, Math.round(Number(copper) || 0));
  if (val <= 0) return "";
  return formatCopper(val, { compact: true });
}

function sanitizeBagItemsForCloud(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((it) => it && typeof it === "object" && typeof it.name === "string")
    .slice(0, 24)
    .map((it) => ({
      name: String(it.name).slice(0, 128),
      ...(it.itemId ? { itemId: Number(it.itemId) || 0 } : {}),
      ...(it.itemKey ? { itemKey: String(it.itemKey) } : {}),
      qty: Math.max(1, Math.trunc(Number(it.qty) || 1)),
      ...(it.icon ? { icon: String(it.icon) } : {}),
      ...(it.iconUrl ? { iconUrl: String(it.iconUrl) } : {}),
      quality: Number.isFinite(Number(it.quality)) ? Number(it.quality) : 1,
      ...(it.minPrice ? { minPrice: Number(it.minPrice) } : {}),
      ...(it.maxPrice ? { maxPrice: Number(it.maxPrice) } : {}),
      ...(it.totalQty ? { totalQty: Number(it.totalQty) } : {}),
      ...(it.listings ? { listings: Number(it.listings) } : {}),
      ...(it.category ? { category: String(it.category) } : {}),
      ...(it.subCategory ? { subCategory: String(it.subCategory) } : {}),
      ...(it.soulbound ? { soulbound: true } : {}),
      ...(it.desc ? { desc: String(it.desc) } : {}),
    }));
}

function sanitizeBagIcons(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const key of BAG_KEYS) {
    const val = raw[key];
    if (typeof val === "string" && val.trim() && val.trim().length <= 200) {
      out[key] = val.trim();
    }
  }
  return out;
}

function buildCloudPreferencesPayload() {
  const bags = {};
  for (const key of BAG_KEYS) {
    const bag = state.bags[key];
    bags[key] = {
      ...(key !== "backpack" && bag?.presetId
        ? { presetId: bag.presetId, label: bag.label, slots: bag.slots }
        : {}),
      items: sanitizeBagItemsForCloud(bag?.items || []),
    };
  }
  const favorites = (state.analytics.favorites || [])
    .filter((f) => f && f.itemKey)
    .slice(0, 60)
    .map((f) => ({
      itemKey: String(f.itemKey),
      itemId: Number(f.itemId) || 0,
      name: String(f.name || `#${f.itemKey}`),
      quality: Number(f.quality ?? 1),
      ...(f.icon ? { icon: String(f.icon) } : {}),
      ...(f.iconUrl ? { iconUrl: String(f.iconUrl) } : {}),
    }));

  const sceneId = state.sceneId === THE_CHAIR
    ? state.account.preferences?.sceneId || getDefaultSceneForFaction(state.faction)
    : state.sceneId;

  return {
    activeCharacterId: state.account.activeCharacterId || null,
    defaultFlavor: isFlavorId(state.flavor) ? state.flavor : "forever",
    defaultPartition: state.realm || null,
    defaultFaction: state.market || null,
    sceneId,
    language: getLanguagePreference(),
    bagIcons: sanitizeBagIcons(state.bagIcons),
    favorites,
    bags,
  };
}

export function hydrateCloudPreferences(prefs) {
  if (!prefs || typeof prefs !== "object") {
    state.account.chatBadge = null;
    state.analytics.favorites = [];
    state.bags.backpack.items = createDefaultBackpackItems();
    for (const k of ["bag1", "bag2", "bag3", "bag4"]) {
      state.bags[k].items = [];
    }
    state.bagIcons = {};
    applyBagIconsToState();
    return;
  }

  state.account.preferences = prefs;
  if (prefs.language && isLanguagePreference(prefs.language)) {
    setLanguagePreference(prefs.language);
  }
  if (Object.values(MARKET_PARAM_MAP).includes(prefs.defaultFaction)) {
    state.market = prefs.defaultFaction;
  }
  state.account.chatBadge =
    prefs.chatBadge === "blizz_gm" && state.account.user?.adminRole === "owner"
      ? "blizz_gm"
      : null;

  if (typeof prefs.sceneId === "string" && SCENES.some((s) => s.id === prefs.sceneId)) {
    const savedScene = getSceneObj(prefs.sceneId);
    if (savedScene.id !== THE_CHAIR && canTravelToScene(savedScene)) {
      state.sceneId = savedScene.id;
      if (
        savedScene.faction === "alliance" ||
        savedScene.faction === "horde" ||
        savedScene.faction === "neutral"
      ) {
        state.factionScenes[savedScene.faction] = savedScene.id;
      }
    }
  }

  state.bagIcons = sanitizeBagIcons(prefs.bagIcons);
  applyBagIconsToState();

  if (Array.isArray(prefs.favorites)) {
    state.analytics.favorites = prefs.favorites
      .filter((f) => f && f.itemKey)
      .slice(0, 60)
      .map((f) => ({ ...f }));
  } else {
    state.analytics.favorites = [];
  }

  if (prefs.bags && typeof prefs.bags === "object") {
    for (const key of BAG_KEYS) {
      const bagMeta = prefs.bags[key];
      if (key !== "backpack") {
        const presetId =
          typeof bagMeta?.presetId === "string" && bagMeta.presetId.trim()
            ? bagMeta.presetId.trim()
            : DEFAULT_BAG_TYPE_BY_SLOT[key];
        applyBagPresetToState(key, presetId, { ignoreCapacity: true });
      }
      const slotCap = state.bags[key]?.slots || 16;
      const incoming = bagMeta?.items;
      if (Array.isArray(incoming)) {
        state.bags[key].items = sanitizeBagItemsForCloud(incoming)
          .filter((item) => item.itemKey !== GM_ITEM.itemKey || isAdminUser())
          .map((item) => item.itemKey === GM_ITEM.itemKey ? { ...GM_ITEM } : item)
          .slice(0, slotCap);
      } else if (key === "backpack") {
        state.bags[key].items = createDefaultBackpackItems();
      } else {
        state.bags[key].items = [];
      }
    }
  } else {
    state.bags.backpack.items = createDefaultBackpackItems();
    for (const k of ["bag1", "bag2", "bag3", "bag4"]) {
      applyBagPresetToState(k, DEFAULT_BAG_TYPE_BY_SLOT[k], { ignoreCapacity: true });
      state.bags[k].items = [];
    }
  }

  if (
    prefs.activeCharacterId &&
    state.account.characters.some((c) => c.id === prefs.activeCharacterId)
  ) {
    state.account.activeCharacterId = prefs.activeCharacterId;
  } else {
    state.account.activeCharacterId = null;
  }
}

export async function saveCloudPreferencesNow() {
  if (!isOAuth()) return { ok: true };
  prefsDirty = true;
  return flushCloudPreferencesSync();
}

export async function flushCloudPreferencesSync({ keepalive = false } = {}) {
  if (prefsSyncTimer) {
    clearTimeout(prefsSyncTimer);
    prefsSyncTimer = null;
  }
  if (!isOAuth() || isPunished() || !prefsDirty) return { ok: true };
  if (prefsInFlight && !keepalive) return { ok: true };

  prefsDirty = false;
  prefsInFlight = true;
  const payload = buildCloudPreferencesPayload();
  const res = await apiRequest("/api/preferences", {
    method: "PUT",
    body: JSON.stringify(payload),
    ...(keepalive ? { keepalive: true } : {}),
  });
  prefsInFlight = false;
  if (res.ok && res.data?.preferences) {
    state.account.preferences = res.data.preferences;
  }
  if (prefsDirty && !keepalive) void flushCloudPreferencesSync();
  return res;
}

/** Debounced (2500ms) cloud preference sync; strictly a no-op in Guest Mode. */
export function scheduleCloudPreferencesSync() {
  if (!isOAuth()) return;
  prefsDirty = true;
  if (prefsSyncTimer) clearTimeout(prefsSyncTimer);
  prefsSyncTimer = setTimeout(() => {
    void flushCloudPreferencesSync();
  }, PREFS_DEBOUNCE_MS);
}

function applyMarketContextFromCharacter(char, { initializeMarket = false } = {}) {
  if (!char) return;
  const dl = state.account.pendingDeepLink;
  if (!dl?.flavor && isFlavorId(char.flavor)) {
    state.flavor = char.flavor;
  }
  const partRaw = char.ruleset || char.realmSlug;
  if (!dl?.realm && partRaw) {
    state.realm = normalizePartitionKey(state.flavor, partRaw).key;
  }
  if (char.faction) {
    const faction = normalizeFaction(char.faction);
    if (faction === "Alliance" || faction === "Horde") state.homeFaction = faction;
    if (initializeMarket && !dl?.market &&
        !Object.values(MARKET_PARAM_MAP).includes(state.account.preferences?.defaultFaction) &&
        (faction === "Alliance" || faction === "Horde" || faction === "Neutral")) {
      state.market = faction;
    }
  }
}

export async function refreshAccountData() {
  if (!isOAuth() || isPunished()) return;
  const [listsRes, alertsRes, notifsRes] = await Promise.all([
    apiRequest("/api/lists"),
    apiRequest("/api/alerts"),
    apiRequest("/api/notifications"),
  ]);

  if (listsRes.ok && listsRes.data) {
    const rawLists = Array.isArray(listsRes.data)
      ? listsRes.data
      : listsRes.data.lists || [];
    state.account.lists = rawLists;
    if (
      !state.account.activeListId ||
      !rawLists.some((l) => l.id === state.account.activeListId)
    ) {
      state.account.activeListId = rawLists[0]?.id || null;
    }
  }

  if (alertsRes.ok && alertsRes.data) {
    const rawAlerts = Array.isArray(alertsRes.data)
      ? alertsRes.data
      : alertsRes.data.alerts || [];
    state.account.alerts = rawAlerts;
    state.account.activeAlertsCount = rawAlerts.filter((a) => a.enabled).length;
  }

  if (notifsRes.ok && notifsRes.data) {
    const prevUnread = Number(state.account.unreadCount || 0);
    const rawNotifs = Array.isArray(notifsRes.data)
      ? notifsRes.data
      : notifsRes.data.notifications || [];
    state.account.notifications = rawNotifs;
    const nextUnread = rawNotifs.filter((n) => !n.read).length;
    state.account.unreadCount = nextUnread;
    if (nextUnread > prevUnread && state.account.soundAlerts && state.account.screen === "world") {
      playSfx("coin");
    }
  }

  bus.emit("account:dataUpdated");
  bus.emit("account:changed");
}

export async function bootAccount() {
  state.account.mode = "loading";
  state.account.statusMessage = null;

  const { deepLink, forceCharSelect } = parseUrlDeepLink();
  state.account.pendingDeepLink = deepLink;
  state.account.pendingDeepLinkApplied = false;
  if (deepLink?.flavor) {
    state.flavor = deepLink.flavor;
  }

  const [capRes, meRes] = await Promise.all([
    apiRequest("/api/capabilities"),
    apiRequest("/api/auth/me"),
  ]);

  if (capRes.ok && capRes.data) {
    state.account.capabilitiesLoaded = true;
    state.account.capabilities = {
      ...state.account.capabilities,
      ...capRes.data,
    };
  }

  if (meRes.ok && meRes.data?.authenticated) {
    safeWriteGuestFlag(false);
    const user = meRes.data.user || null;
    const chars = Array.isArray(meRes.data.characters) ? meRes.data.characters : [];

    state.account.mode = "oauth";
    state.account.user = user;
    state.account.chatModeration = meRes.data.chatModeration || user?.chatModeration || null;
    state.account.characters = chars;
    state.account.email = user?.notificationEmail || user?.email || "";
    state.account.emailEnabled = Boolean(user?.emailEnabled);
    state.account.onSiteEnabled =
      user?.onSiteEnabled !== undefined ? Boolean(user.onSiteEnabled) : true;
    state.account.region = BNET_REGIONS.has(user?.region) ? user.region : "us";
    state.account.activeAlertsCount = Number(meRes.data.activeAlertsCount ?? 0);
    state.account.unreadCount = Number(meRes.data.unreadNotificationsCount ?? 0);

    let prefs = meRes.data.preferences || null;
    if (!prefs) {
      const prefRes = await apiRequest("/api/preferences");
      if (prefRes.ok && prefRes.data?.preferences) {
        prefs = prefRes.data.preferences;
      }
    }
    hydrateCloudPreferences(prefs);

    await refreshAccountData();

    const savedChar = getActiveCharacter();
    if (isPunished() || (savedChar && !forceCharSelect)) {
      applyMarketContextFromCharacter(savedChar, { initializeMarket: true });
      state.account.screen = "world";
      state.account.gatePending = false;
    } else {
      if (!savedChar && prefs?.defaultFlavor && !deepLink?.flavor && isFlavorId(prefs.defaultFlavor)) {
        state.flavor = prefs.defaultFlavor;
      }
      state.account.screen = "char-select";
      state.account.gatePending = false;
    }

    bus.emit("account:changed");
    bus.emit("bag:changed");
    bus.emit("bagIcons:changed");
    bus.emit("scene:hydrate", state.sceneId);
    bus.emit("favorites:changed");
    bus.emit("account:ready");
    return;
  }

  // Guest / Unauthenticated flow
  resetAccountBoundState();
  state.account.mode = "guest";
  state.account.user = null;
  state.account.chatModeration = null;
  state.account.chatBadge = null;
  state.account.characters = [];
  state.account.email = "";
  state.account.emailEnabled = false;

  const hasGuestOptIn = safeReadGuestFlag();
  if (hasGuestOptIn) {
    state.account.gatePending = false;
    state.account.screen = "world";
  } else {
    state.account.gatePending = true;
    state.account.screen = "login";
  }

  bus.emit("account:changed");
  bus.emit("bag:changed");
  bus.emit("bagIcons:changed");
  bus.emit("scene:hydrate", state.sceneId);
  bus.emit("favorites:changed");
  bus.emit("account:ready");
}

export function enterGuestMode() {
  safeWriteGuestFlag(true);
  resetAccountBoundState();
  state.account.mode = "guest";
  state.account.gatePending = false;
  state.account.screen = "world";
  state.account.statusMessage = null;
  bus.emit("account:changed");
  bus.emit("bag:changed");
  bus.emit("favorites:changed");
  bus.emit("account:enterWorld");
}

export function upgradeWithBattlenet(region = state.account.region || "us") {
  const normRegion = BNET_REGIONS.has(String(region || "").toLowerCase())
    ? String(region).toLowerCase()
    : "us";
  state.account.region = normRegion;

  if (state.account.capabilitiesLoaded && !state.account.capabilities.oauth) {
    state.account.statusMessage =
      t("ACC_BNET_OAUTH_DISABLED");
    state.account.screen = "login";
    bus.emit("account:changed");
    return false;
  }

  const search = window.location.search || "";
  const redirectTarget = `/azerothexperience/${search}`;
  window.location.assign(
    `/api/auth/login?region=${encodeURIComponent(normRegion)}&redirect=${encodeURIComponent(redirectTarget)}`,
  );
  return true;
}

export async function logoutAccount() {
  if (prefsDirty) {
    await flushCloudPreferencesSync();
  }
  await apiRequest("/api/auth/logout", { method: "POST", body: JSON.stringify({}) });
  safeWriteGuestFlag(false);
  resetAccountBoundState();
  state.account.mode = "guest";
  state.account.user = null;
  state.account.chatModeration = null;
  state.account.chatBadge = null;
  state.account.characters = [];
  state.account.email = "";
  state.account.emailEnabled = false;
  state.account.unlockedAchievements = [];
  state.sceneId = DEFAULT_SCENE_ID;
  state.factionScenes = { ...DEFAULT_SCENE_BY_FACTION };
  state.worldMap = { view: "azeroth", filter: "all", selectedId: DEFAULT_SCENE_ID };
  state.account.gatePending = true;
  state.account.screen = "login";
  state.account.statusMessage = null;
  bus.emit("account:changed");
  bus.emit("bag:changed");
  bus.emit("bagIcons:changed");
  bus.emit("scene:hydrate", state.sceneId);
  bus.emit("favorites:changed");
}

export async function selectCharacter(id, { enterWorld = true } = {}) {
  const char = state.account.characters.find((c) => c.id === id);
  if (!char) return false;

  const prevFlavor = state.flavor;
  const prevRealm = state.realm;

  state.account.activeCharacterId = char.id;
  applyMarketContextFromCharacter(char);
  prefsDirty = true;
  void flushCloudPreferencesSync();

  if (enterWorld) {
    state.account.screen = "world";
    state.account.gatePending = false;
  }

  bus.emit("account:changed");

  if (enterWorld) {
    if (state.flavor !== prevFlavor) {
      bus.emit("flavor:change", state.flavor);
    } else if (state.realm !== prevRealm) {
      bus.emit("realm:change", {
        realmId: state.realm,
        label: char.ruleset || char.realmSlug || state.realm,
      });
    }
    bus.emit("scene:hydrate", state.sceneId);
    logActivity(t("ACC_SWITCHED_CHARACTER", { name: formatCharacterDisplayName(char), faction: char.faction || t("HELP_FACTION_ALLIANCE") }));
    bus.emit("account:enterWorld", char);
  }
  return true;
}

export async function refreshCharacters() {
  const res = await apiRequest("/api/characters/refresh", {
    method: "POST",
    body: JSON.stringify({}),
  });
  if (!res.ok || !Array.isArray(res.data?.characters)) {
    return { ok: false, error: res.error || t("ACC_COULD_NOT_REFRESH_CHARACTERS") };
  }
  const chars = res.data.characters;
  state.account.characters = chars;
  if (
    state.account.activeCharacterId &&
    !chars.some((c) => c.id === state.account.activeCharacterId)
  ) {
    state.account.activeCharacterId = chars[0]?.id || null;
    prefsDirty = true;
    void flushCloudPreferencesSync();
  }
  logActivity(t("ACC_REFRESHED_ROSTER", { count: chars.length }));
  bus.emit("account:changed");
  return { ok: true, characters: chars };
}

export async function createCharacter(payload) {
  const res = await apiRequest("/api/characters", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (!res.ok || !res.data?.character) {
    return { ok: false, error: res.error || t("ACC_COULD_NOT_CREATE_CHARACTER") };
  }
  const created = res.data.character;
  state.account.characters = [
    created,
    ...state.account.characters.filter((c) => c.id !== created.id),
  ];
  state.account.activeCharacterId = created.id;
  prefsDirty = true;
  void flushCloudPreferencesSync();
  logActivity(t("ACC_CREATED_CHARACTER", { name: formatCharacterDisplayName(created) }));
  bus.emit("account:changed");
  return { ok: true, character: created };
}

export async function deleteCharacter(id) {
  const res = await apiRequest(`/api/characters/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    return { ok: false, error: res.error || t("ACC_COULD_NOT_DELETE_CHARACTER") };
  }
  state.account.characters = state.account.characters.filter((c) => c.id !== id);
  if (state.account.activeCharacterId === id) {
    state.account.activeCharacterId = state.account.characters[0]?.id || null;
    prefsDirty = true;
    void flushCloudPreferencesSync();
  }
  bus.emit("account:changed");
  return { ok: true };
}

// --------------------------------------------------------------------------
// Cloud Shopping Lists REST Helpers
// --------------------------------------------------------------------------

export async function createCloudList(payload) {
  const res = await apiRequest("/api/lists", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    return { ok: false, error: res.error || t("ACC_FAILED_SAVE_LIST") };
  }
  const created = res.data?.list || res.data;
  if (created?.id) {
    state.account.lists = [
      created,
      ...state.account.lists.filter((l) => l.id !== created.id),
    ];
    state.account.activeListId = created.id;
  } else {
    await refreshAccountData();
  }
  bus.emit("account:dataUpdated");
  logActivity(t("ACC_SAVED_LIST", { name: created?.name || payload?.name || t("ACC_SHOPPING_LIST_DEFAULT") }));
  return { ok: true, list: created };
}

export async function updateCloudList(existingId, payload) {
  const createRes = await apiRequest("/api/lists", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (!createRes.ok) {
    return { ok: false, error: createRes.error || t("ACC_FAILED_UPDATE_LIST") };
  }
  const replacement = createRes.data?.list || createRes.data;
  if (existingId && replacement?.id && replacement.id !== existingId) {
    await apiRequest(`/api/lists/${encodeURIComponent(existingId)}`, {
      method: "DELETE",
    });
  }
  await refreshAccountData();
  if (replacement?.id) state.account.activeListId = replacement.id;
  bus.emit("account:dataUpdated");
  logActivity(t("ACC_UPDATED_LIST", { name: replacement?.name || payload?.name || t("ACC_SHOPPING_LIST_DEFAULT") }));
  return { ok: true, list: replacement };
}

export async function deleteCloudList(id) {
  const target = state.account.lists.find((l) => l.id === id);
  const res = await apiRequest(`/api/lists/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    return { ok: false, error: res.error || t("ACC_FAILED_DELETE_LIST") };
  }
  state.account.lists = state.account.lists.filter((l) => l.id !== id);
  if (state.account.activeListId === id) {
    state.account.activeListId = state.account.lists[0]?.id || null;
  }
  bus.emit("account:dataUpdated");
  logActivity(t("ACC_DELETED_LIST", { name: target?.name || id }));
  return { ok: true };
}

// --------------------------------------------------------------------------
// Cloud Alerts, Notifications & Email Settings REST Helpers
// --------------------------------------------------------------------------

export async function createCloudAlert(payload) {
  const res = await apiRequest("/api/alerts", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    return { ok: false, error: res.error || t("ACC_FAILED_CREATE_ALERT") };
  }
  const created = res.data?.alert || res.data;
  if (created?.id) {
    state.account.alerts = [created, ...state.account.alerts];
    state.account.activeAlertsCount = state.account.alerts.filter((a) => a.enabled).length;
  } else {
    await refreshAccountData();
  }
  const itemMeta = resolveItemLabelAndIcon(payload?.itemKey || created?.itemKey || "", payload?.flavor || state.flavor);
  logActivity(t("ACC_SAVED_PRICE_ALERT", { item: itemMeta.name }));
  bus.emit("account:dataUpdated");
  bus.emit("account:changed");
  return { ok: true, alert: created };
}

export async function updateCloudAlert(id, patch) {
  const res = await apiRequest(`/api/alerts/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    return { ok: false, error: res.error || t("ACC_FAILED_UPDATE_ALERT") };
  }
  const updated = res.data?.alert;
  if (updated?.id) {
    state.account.alerts = state.account.alerts.map((a) =>
      a.id === updated.id ? updated : a,
    );
    state.account.activeAlertsCount = state.account.alerts.filter((a) => a.enabled).length;
  }
  logActivity(updated?.enabled === false ? t("ACC_UPDATED_ALERT_PAUSED") : t("ACC_UPDATED_ALERT_ACTIVE"));
  bus.emit("account:dataUpdated");
  bus.emit("account:changed");
  return { ok: true, alert: updated };
}

export async function deleteCloudAlert(id) {
  const res = await apiRequest(`/api/alerts/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    return { ok: false, error: res.error || t("ACC_FAILED_DELETE_ALERT") };
  }
  state.account.alerts = state.account.alerts.filter((a) => a.id !== id);
  state.account.activeAlertsCount = state.account.alerts.filter((a) => a.enabled).length;
  logActivity(t("ACC_REMOVED_ALERT_RULE"));
  bus.emit("account:dataUpdated");
  bus.emit("account:changed");
  return { ok: true };
}

export async function updateCloudNotificationSettings({
  notificationEmail,
  emailEnabled,
  onSiteEnabled,
}) {
  const body = JSON.stringify({
    notificationEmail,
    email: notificationEmail,
    emailEnabled,
    onSiteEnabled,
  });
  let res = await apiRequest("/api/settings/notifications", {
    method: "PATCH",
    body,
  });
  // Graceful fallback for older servers expecting PUT
  if (!res.ok && (res.status === 404 || res.status === 405)) {
    res = await apiRequest("/api/settings/notifications", {
      method: "PUT",
      body,
    });
  }
  if (!res.ok) {
    return { ok: false, error: res.error || t("ACC_COULD_NOT_UPDATE_NOTIFICATIONS") };
  }
  const settings = res.data?.settings || res.data;
  state.account.email =
    settings?.notificationEmail ?? settings?.email ?? notificationEmail ?? "";
  state.account.emailEnabled = Boolean(
    settings?.emailEnabled ?? emailEnabled,
  );
  state.account.onSiteEnabled =
    settings?.onSiteEnabled !== undefined
      ? Boolean(settings.onSiteEnabled)
      : Boolean(onSiteEnabled);
  logActivity(t("ACC_SAVED_NOTIFICATIONS"));
  bus.emit("account:dataUpdated");
  return { ok: true, settings };
}

export async function markCloudNotificationRead(id) {
  const res = await apiRequest(
    `/api/notifications/${encodeURIComponent(id)}/read`,
    { method: "POST", body: JSON.stringify({}) },
  );
  if (!res.ok) {
    return { ok: false, error: res.error || t("ACC_COULD_NOT_MARK_READ") };
  }
  state.account.notifications = state.account.notifications.map((n) =>
    n.id === id ? { ...n, read: true } : n,
  );
  state.account.unreadCount = state.account.notifications.filter((n) => !n.read).length;
  bus.emit("account:dataUpdated");
  bus.emit("account:changed");
  return { ok: true };
}

export async function markAllCloudNotificationsRead() {
  const unread = state.account.notifications.filter((n) => !n.read);
  if (unread.length === 0) return { ok: true };
  await Promise.allSettled(
    unread.map((n) =>
      apiRequest(`/api/notifications/${encodeURIComponent(n.id)}/read`, {
        method: "POST",
        body: JSON.stringify({}),
      }),
    ),
  );
  state.account.notifications = state.account.notifications.map((n) => ({
    ...n,
    read: true,
  }));
  state.account.unreadCount = 0;
  bus.emit("account:dataUpdated");
  bus.emit("account:changed");
  return { ok: true };
}

export async function sendCloudTestEmail({ condition = "below", urgent = false, to } = {}) {
  const res = await apiRequest("/api/notifications/test-email", {
    method: "POST",
    body: JSON.stringify({
      condition,
      urgent: Boolean(urgent),
      to: to || state.account.email || undefined,
    }),
  });
  if (!res.ok) {
    return { ok: false, error: res.error || t("ACC_FAILED_TEST_EMAIL") };
  }
  return { ok: true, data: res.data };
}

export function getEmailPreviewUrl(condition = "below") {
  return `/api/notifications/email-preview?kind=${encodeURIComponent(condition || "below")}`;
}

export function promptLoginModal(featureLabel = t("ACC_THIS_FEATURE")) {
  state.account.loginPromptReason = featureLabel;
  bus.emit("auth:promptLogin", featureLabel);
}

export function closeLoginPromptModal() {
  bus.emit("auth:closePromptLogin");
}

/**
 * Applies pending URL deep-link parameters once snapshot & rows have loaded.
 */
export function applyPendingDeepLink() {
  if (isPunished()) return;
  const dl = state.account.pendingDeepLink;
  if (!dl || state.account.pendingDeepLinkApplied) return;
  if (state.account.screen !== "world") return;
  if (state.snapshotLoading || !state.snapshotSummary) return;

  // 1. Align realm/partition if needed
  if (dl.realm && state.partitions.some((p) => p.key === dl.realm) && state.realm !== dl.realm) {
    const part = state.partitions.find((p) => p.key === dl.realm);
    bus.emit("realm:change", { realmId: dl.realm, label: part?.label || dl.realm });
    return;
  }

  // 2. Align market/faction if needed
  if (dl.market && state.availableMarkets.includes(dl.market) && state.market !== dl.market) {
    bus.emit("market:select", dl.market);
    return;
  }

  state.account.pendingDeepLinkApplied = true;

  // 3. Open target tab or item Analytics
  if (dl.item) {
    const existing = state.rows.find((r) => r.itemKey === dl.item);
    if (existing) {
      bus.emit("ah:inspectItem", existing);
    } else {
      void (async () => {
        const matches = await searchQuickItem(dl.item);
        if (isPunished()) return;
        const matched = matches.find((r) => r.itemKey === dl.item) || matches[0];
        if (matched) {
          bus.emit("ah:inspectItem", matched);
          return;
        }
        const parsed = normalizeItemKey(dl.item);
        const meta = resolveItemMetadata(parsed.canonicalKey, state.flavor);
        bus.emit("ah:inspectItem", {
          itemKey: meta.itemKey,
          itemId: meta.itemId,
          name: meta.name,
          quality: meta.quality,
          icon: meta.icon,
          iconUrl: meta.iconUrl,
          category: meta.category,
          subCategory: meta.subCategory || "",
          minPrice: 0,
          maxPrice: 0,
          totalQty: 0,
          listings: 0,
        });
      })();
    }
  }

  if (dl.tab === "alerts" || dl.tab === "lists" || dl.tab === "overview" || dl.tab === "movers" || dl.tab === "stable" || dl.tab === "money" || dl.tab === "deals") {
    const targetMsTab = dl.tab === "deals" ? "overview" : dl.tab;
    bus.emit("ms:openTab", targetMsTab);
  } else if (dl.tab === "prof") {
    bus.emit("prof:openRecipe", {});
  } else if (dl.tab === "bids") {
    bus.emit("spell:cast", "bids");
  } else if ((dl.tab === "analytics" || dl.tab === "auctions") && !dl.item) {
    bus.emit("spell:cast", "analytics");
  } else if (dl.tab === "browse") {
    bus.emit("spell:cast", "ah");
  }
}

export function resolveItemLabelAndIcon(itemKey, flavor = state.flavor) {
  try {
    const meta = resolveItemMetadata(itemKey, flavor);
    return meta;
  } catch (_) {
    return {
      itemKey: String(itemKey),
      itemId: 0,
      name: t("ACC_ITEM_FALLBACK_NAME", { id: itemKey }),
      quality: 1,
      icon: "inv_misc_questionmark",
      iconUrl: "https://wow.zamimg.com/images/wow/icons/medium/inv_misc_questionmark.jpg",
    };
  }
}

export function getCharacterFactionHall(char) {
  const f = String(char?.faction || "").toLowerCase();
  if (f === "horde") return "horde";
  if (f === "neutral") return "neutral";
  return "alliance";
}

export function getFlavorDisplayName(flavorId) {
  return FLAVORS[flavorId]?.label || FACTION_META[flavorId]?.city || flavorId;
}

window.addEventListener("pagehide", () => {
  if (prefsDirty && isOAuth()) {
    void flushCloudPreferencesSync({ keepalive: true });
  }
});
