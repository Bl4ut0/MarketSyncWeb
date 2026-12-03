/* ==========================================================================
   LIVE ENGINE ADAPTER: Connects Azeroth Experience directly to MarketSyncWeb's
   shared Snapshot Web Worker, IndexedDB Cache, Era Categories & Craft Engine.
   ========================================================================== */
import { isPunished } from "./state.js";
import {
  DEFAULT_ITEM_ICON,
  FLAVORS,
  getCachedWowheadTooltipMeta,
  getEraAuctionCategories,
  getItemIconUrl,
  parseDatasetIndex,
  toWowheadLocale,
} from "@marketsync/shared";
import { getActiveLanguage } from "../../src/i18n/core.ts";
import { fetchDatasetIndexRaw, fetchItemMatches } from "../../src/lib/api.js";
import { snapshotClient } from "../../src/lib/snapshotClient.js";
import {
  hasFactionMarkets,
  marketChoices,
  marketLabel,
  partitionSelectorLabel,
  resolveMarket,
} from "../../src/lib/marketSelection.js";
import { selectHistoryBlocks } from "../../src/lib/priceHistory.js";
import {
  describeVolatility,
  priceVolatilityPct,
  VOLUME_MOVERS_RANKING,
} from "../../src/lib/marketAnalytics.js";
import {
  getCachedAnalytics,
  loadPreparedAnalytics,
} from "../../src/lib/preparedAnalytics.js";
import {
  createCraftEvaluator,
  loadRecipeCatalog,
  PROFESSION_ICONS,
  visibleProfessions,
} from "../../src/lib/craftProfit.js";
import {
  auctionToVendorFlips,
  bestOverall,
  craftForAuction,
  disenchantFlips,
  evaluateAllRecipes,
  vendorCrafts,
} from "../../src/lib/moneyMakers.js";
import { ICON } from "./data.js";
import { bus, state } from "./state.js";
import { t } from "./i18n.js";

export {
  auctionToVendorFlips,
  bestOverall,
  craftForAuction,
  createCraftEvaluator,
  DEFAULT_ITEM_ICON,
  describeVolatility,
  disenchantFlips,
  evaluateAllRecipes,
  FLAVORS,
  getActiveLanguage,
  getCachedWowheadTooltipMeta,
  getEraAuctionCategories,
  getItemIconUrl,
  hasFactionMarkets,
  marketChoices,
  marketLabel,
  partitionSelectorLabel,
  priceVolatilityPct,
  PROFESSION_ICONS,
  snapshotClient,
  toWowheadLocale,
  vendorCrafts,
  visibleProfessions,
  VOLUME_MOVERS_RANKING,
};

let snapshotReqSeq = 0;
let queryReqSeq = 0;
let lookupTimer = null;
let lookupAbort = null;
let historyAbort = null;
let marketAnalyticsAbort = null;
let craftReqSeq = 0;

export function resolveItemIconSrc(item) {
  if (!item) return getItemIconUrl(DEFAULT_ITEM_ICON);
  if (item.iconUrl) return item.iconUrl;
  if (typeof item.icon === "string") {
    if (item.icon.startsWith("http://") || item.icon.startsWith("https://") || item.icon.startsWith("/")) {
      return item.icon;
    }
    if (item.icon.toUpperCase().endsWith(".PNG")) {
      return ICON(item.icon);
    }
    if (item.icon.length > 0) {
      return getItemIconUrl(item.icon);
    }
  }
  return getItemIconUrl(DEFAULT_ITEM_ICON);
}

export function formatCaptureFreshness(timestampSec) {
  if (!timestampSec) return t("ACC_LOADING_ELLIPSIS");
  const diffMin = Math.max(0, Math.round((Date.now() - timestampSec * 1000) / 60000));
  if (diffMin < 1) return t("ACC_SYNCED_JUST_NOW");
  if (diffMin < 60) return t("ACC_SYNCED_MINUTES", { count: diffMin });
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return t("ACC_SYNCED_HOURS", { hours: hrs, minutes: diffMin % 60 });
  const days = Math.floor(hrs / 24);
  return t("ACC_SYNCED_DAYS", { count: days });
}

export function syncPartitionsAndMarkets() {
  const cfg = FLAVORS[state.flavor] || FLAVORS.forever;
  const summaryParts = state.snapshotSummary?.partitions ?? [];
  const counts = new Map();
  const factionsByKey = new Map();
  for (const sp of summaryParts) {
    counts.set(sp.key, sp.entryCount ?? 0);
    factionsByKey.set(sp.key, sp.factions ?? []);
  }

  const map = new Map();
  for (const kp of cfg.knownPartitions) {
    map.set(kp.slug, {
      key: kp.slug,
      label: kp.label,
      entryCount: counts.get(kp.slug) ?? 0,
      factions: factionsByKey.get(kp.slug) ?? [],
    });
  }
  for (const sp of summaryParts) {
    if (!map.has(sp.key)) {
      map.set(sp.key, {
        key: sp.key,
        label: sp.label,
        entryCount: sp.entryCount ?? 0,
        factions: sp.factions ?? [],
      });
    }
  }

  state.partitions = Array.from(map.values());
  if (state.partitions.length > 0 && !state.partitions.some((p) => p.key === state.realm)) {
    const nonEmpty = state.partitions.find((p) => p.entryCount > 0);
    state.realm = (nonEmpty || state.partitions[0]).key;
  }

  // Merge defaultFactions + partition factions exactly like App.tsx
  const mSet = new Set(cfg.defaultFactions);
  const activePart = state.partitions.find((p) => p.key === state.realm);
  for (const f of activePart?.factions ?? []) mSet.add(f);
  state.availableMarkets = Array.from(mSet);

  if (!mSet.has(state.market)) {
    state.market = resolveMarket(state.availableMarkets, state.homeFaction, state.market)
      ?? state.availableMarkets[0]
      ?? "Alliance";
  }
}

export async function loadDatasetIndex() {
  if (isPunished()) return;
  state.snapshotLoading = true;
  state.snapshotError = null;
  bus.emit("snapshot:loading");

  const res = await fetchDatasetIndexRaw();
  if (!res.ok || !res.data) {
    state.snapshotLoading = false;
    state.snapshotError = res.error || t("ACC_DATASET_INDEX_FAILED");
    bus.emit("snapshot:error", state.snapshotError);
    return;
  }

  try {
    state.datasetIndex = parseDatasetIndex(res.data, { includeSimulated: true });
  } catch (err) {
    state.snapshotLoading = false;
    state.snapshotError = err instanceof Error ? err.message : t("ACC_DATASET_INDEX_INVALID");
    bus.emit("snapshot:error", state.snapshotError);
    return;
  }

  await loadFlavorSnapshot(state.flavor);
}

export async function loadFlavorSnapshot(flavor = state.flavor) {
  if (isPunished()) return;
  const reqId = ++snapshotReqSeq;
  state.flavor = flavor;
  state.snapshotLoading = true;
  state.snapshotError = null;
  state.rows = [];
  state.totalCount = 0;
  state.totalPages = 1;
  state.workerPage = 1;
  state.scrollOffset = 0;
  state.categoryCounts = {};
  state.craftCatalog = null;
  state.craftQuotes = null;
  state.craftCacheKey = "";
  state.marketSync.payload = null;
  state.marketSync.cacheKey = "";
  state.marketSync.category = "all";

  const idx = state.datasetIndex;
  if (!idx) {
    syncPartitionsAndMarkets();
    bus.emit("snapshot:loading");
    return;
  }

  state.flavorBlocks = idx.blocks.filter((b) => b.flavor === flavor);
  const block = idx.latestLiveByFlavor[flavor] ?? idx.latestByFlavor[flavor] ?? null;
  state.activeBlockMeta = block;

  if (!block) {
    state.snapshotSummary = null;
    state.snapshotLoading = false;
    state.snapshotError = t("ACC_NO_CAPTURE");
    syncPartitionsAndMarkets();
    bus.emit("snapshot:ready");
    bus.emit("auctions:updated");
    return;
  }

  bus.emit("snapshot:loading");

  try {
    const summary = await snapshotClient.loadSnapshot(block.path, flavor);
    if (reqId !== snapshotReqSeq) return;
    state.snapshotSummary = summary;
    state.snapshotLoading = false;
    syncPartitionsAndMarkets();
    bus.emit("snapshot:ready");
    await queryLiveAuctions(true);
    if (state.windows.prof || state.windows.deals) {
      void loadCraftData();
    }
    if (state.windows.deals) {
      void loadMarketAnalytics(true);
    }
  } catch (err) {
    if (reqId !== snapshotReqSeq) return;
    state.snapshotSummary = null;
    state.snapshotLoading = false;
    state.snapshotError = err instanceof Error ? err.message : t("ACC_SNAPSHOT_FAILED");
    syncPartitionsAndMarkets();
    bus.emit("snapshot:error", state.snapshotError);
  }
}

export async function queryLiveAuctions(resetScroll = false) {
  if (isPunished()) return;
  const blockPath = state.activeBlockMeta?.path;
  if (!blockPath || !state.snapshotSummary || state.snapshotSummary.path !== blockPath) {
    bus.emit("auctions:updated");
    return;
  }

  if (resetScroll) {
    state.workerPage = 1;
    state.scrollOffset = 0;
  }

  const reqId = ++queryReqSeq;
  state.queryLoading = true;
  bus.emit("auctions:loading");

  const f = state.filters;
  const sortField = state.sort.field;
  const sortDir = state.sort.asc ? "asc" : "desc";

  try {
    const res = await snapshotClient.queryEntries({
      path: blockPath,
      flavor: state.flavor,
      partitionKey: state.realm,
      faction: state.market,
      search: f.query,
      matchingItems: state.matchingItems,
      exactMatch: f.exactMatch,
      quality: f.rarity,
      ahCategory: f.category,
      ahSubcategory: f.sub,
      ...(f.minLevel && Number.isFinite(f.minLevel) ? { minLevel: f.minLevel } : {}),
      ...(f.maxLevel && Number.isFinite(f.maxLevel) ? { maxLevel: f.maxLevel } : {}),
      sortBy: sortField,
      sortDir,
      page: state.workerPage,
      pageSize: state.workerPageSize,
    });
    if (reqId !== queryReqSeq) return;

    state.rows = res.rows;
    state.totalCount = res.totalCount;
    state.totalPages = res.totalPages;
    state.workerPage = res.page;
    state.categoryCounts = res.categoryCounts;
    state.queryLoading = false;

    const maxLocalOffset = Math.max(0, state.rows.length - state.pageSize);
    state.scrollOffset = resetScroll ? 0 : Math.min(state.scrollOffset, maxLocalOffset);

    if (state.selectedKey) {
      const updatedSel = state.rows.find((r) => r.itemKey === state.selectedKey);
      if (updatedSel) state.selectedItem = updatedSel;
    }
    if (!state.analyticsItem && state.rows.length > 0) {
      state.analyticsItem = state.rows[0];
    }

    bus.emit("auctions:updated");

    // Progressive Wowhead icon & tooltip hydration for uncached visible items (just like App.tsx!)
    if (f.category !== "unclassified") {
      const activeLocale = getActiveLanguage();
      const needsLocalizedName = Boolean(toWowheadLocale(activeLocale));
      const fallbackIds = Array.from(
        new Set(
          res.rows
            .filter(
              (r) =>
                !r.isPetCage &&
                r.itemId > 0 &&
                !getCachedWowheadTooltipMeta(r.itemId, state.flavor, activeLocale) &&
                (needsLocalizedName || (r.icon === DEFAULT_ITEM_ICON && !r.tooltipHtml)),
            )
            .map((r) => r.itemId),
        ),
      );
      if (fallbackIds.length > 0) {
        const flavorAtStart = state.flavor;
        void snapshotClient
          .hydrateWowheadItems(fallbackIds.slice(0, 24), flavorAtStart, activeLocale)
          .then((hydrated) => {
            if (
              reqId === queryReqSeq &&
              flavorAtStart === state.flavor &&
              Object.keys(hydrated).length > 0
            ) {
              void queryLiveAuctions(false);
            }
          })
          .catch(() => {});
      }
    }
  } catch (err) {
    if (reqId !== queryReqSeq) return;
    state.rows = [];
    state.totalCount = 0;
    state.totalPages = 1;
    state.queryLoading = false;
    bus.emit("auctions:updated");
  }
}

export function scheduleNameLookup(rawQuery) {
  if (lookupTimer) {
    clearTimeout(lookupTimer);
    lookupTimer = null;
  }
  if (lookupAbort) {
    lookupAbort.abort();
    lookupAbort = null;
  }

  const lookupName = String(rawQuery || "")
    .trim()
    .replace(/^["“]|["”]$/g, "")
    .trim()
    .toLowerCase();

  const shouldLookup =
    lookupName.length >= 2 &&
    lookupName.length <= 100 &&
    !/^#?\d+(?::|-)?\d*$/.test(lookupName);

  if (!shouldLookup) {
    state.matchingItems = [];
    return;
  }

  const flavor = state.flavor;
  lookupTimer = setTimeout(() => {
    const controller = new AbortController();
    lookupAbort = controller;
    void fetchItemMatches(lookupName, flavor, controller.signal)
      .then(async (results) => {
        if (controller.signal.aborted || state.flavor !== flavor) return;
        state.matchingItems = results;
        if (results.length > 0) {
          try {
            await snapshotClient.hydrateWowheadItems(
              results.slice(0, 12).map((item) => item.id),
              flavor,
            );
          } catch (_) {}
        }
        if (!controller.signal.aborted && state.flavor === flavor) {
          void queryLiveAuctions(true);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          state.matchingItems = [];
        }
      });
  }, 240);
}

export async function loadItemHistory(item, hours = 168) {
  if (isPunished()) return;
  if (historyAbort) {
    historyAbort.abort();
    historyAbort = null;
  }
  if (!item || !state.activeBlockMeta || state.flavorBlocks.length === 0) {
    state.historyPoints = [];
    state.historyLoading = false;
    bus.emit("history:updated");
    return;
  }

  const controller = new AbortController();
  historyAbort = controller;
  state.historyLoading = true;
  state.historyPoints = [];
  bus.emit("history:updated");

  const blocks = selectHistoryBlocks(state.flavorBlocks, state.activeBlockMeta, hours).map((b) => ({
    path: b.path,
    flavor: b.flavor,
  }));

  try {
    const { points } = await snapshotClient.getItemHistory(
      {
        blocks,
        partitionKey: state.realm,
        faction: state.market,
        itemKey: item.itemKey,
        groupedItemId: item.variants ? item.itemId : undefined,
      },
      controller.signal,
    );
    if (controller.signal.aborted) return;
    state.historyPoints = points;
    state.historyLoading = false;
    bus.emit("history:updated");
  } catch (_) {
    if (controller.signal.aborted) return;
    state.historyPoints = [];
    state.historyLoading = false;
    bus.emit("history:updated");
  }
}

export async function loadCraftData() {
  if (isPunished()) return;
  const path = state.activeBlockMeta?.path;
  if (!path || !state.snapshotSummary) return;

  const key = `${state.flavor}|${path}|${state.realm}|${state.market}`;
  if (state.craftCacheKey === key && state.craftCatalog && state.craftQuotes) {
    bus.emit("craft:updated");
    return;
  }

  const reqId = ++craftReqSeq;
  state.craftLoading = true;
  state.craftError = null;
  bus.emit("craft:updated");

  try {
    const [catalog, quotes] = await Promise.all([
      loadRecipeCatalog(state.flavor),
      snapshotClient.getCraftQuotes({
        path,
        flavor: state.flavor,
        partitionKey: state.realm,
        faction: state.market,
      }),
    ]);
    if (reqId !== craftReqSeq) return;
    state.craftCatalog = catalog;
    state.craftQuotes = quotes;
    state.craftCacheKey = key;
    state.craftLoading = false;
    state.craftError = null;

    const profs = visibleProfessions(catalog);
    if (profs.length > 0 && !profs.some((p) => p.id === state.prof.activeId)) {
      state.prof.activeId = profs[0].id;
    }
    bus.emit("craft:updated");
  } catch (err) {
    if (reqId !== craftReqSeq) return;
    state.craftCatalog = null;
    state.craftQuotes = null;
    state.craftLoading = false;
    state.craftError = err instanceof Error ? err.message : t("ACC_CRAFT_DATA_FAILED");
    bus.emit("craft:updated");
  }
}

export async function loadMarketAnalytics(force = false) {
  if (isPunished()) return;
  const block = state.activeBlockMeta;
  const ms = state.marketSync;
  if (!block || !state.snapshotSummary) return;

  const key = `${state.flavor}|${block.path}|${state.realm}|${state.market}|${ms.hours}|${ms.category}`;
  if (!force && ms.cacheKey === key && ms.payload) {
    bus.emit("marketAnalytics:updated");
    return;
  }

  if (marketAnalyticsAbort) {
    marketAnalyticsAbort.abort();
    marketAnalyticsAbort = null;
  }

  const cached = getCachedAnalytics(block, state.realm, state.market, ms.hours, ms.category);
  if (cached) {
    ms.payload = cached;
    ms.cacheKey = key;
    ms.loading = false;
    ms.error = null;
    bus.emit("marketAnalytics:updated");
    hydrateAnalyticsPayloadIcons(cached, state.flavor, key);
    return;
  }

  const controller = new AbortController();
  marketAnalyticsAbort = controller;
  ms.loading = true;
  ms.error = null;
  bus.emit("marketAnalytics:updated");

  const flavorAtStart = state.flavor;
  try {
    let payload = await loadPreparedAnalytics(
      block,
      state.realm,
      state.market,
      ms.hours,
      ms.category,
      controller.signal,
    );
    if (!payload) {
      controller.signal.throwIfAborted();
      const blocks = selectHistoryBlocks(state.flavorBlocks, block, ms.hours);
      payload = await snapshotClient.computeMarketAnalytics(
        {
          currentPath: block.path,
          flavor: flavorAtStart,
          blocks,
          partitionKey: state.realm,
          faction: state.market,
          ahCategory: ms.category,
        },
        controller.signal,
      );
    }
    if (controller.signal.aborted) return;
    ms.payload = payload;
    ms.cacheKey = key;
    ms.loading = false;
    ms.error = null;
    bus.emit("marketAnalytics:updated");
    hydrateAnalyticsPayloadIcons(payload, flavorAtStart, key);
  } catch (err) {
    if (controller.signal.aborted) return;
    ms.loading = false;
    ms.error = err instanceof Error ? err.message : t("ACC_ANALYTICS_FAILED");
    bus.emit("marketAnalytics:updated");
  }
}

function hydrateAnalyticsPayloadIcons(payload, flavor, expectedKey) {
  if (!payload) return;
  const activeLocale = getActiveLanguage();
  const needsLocalizedName = Boolean(toWowheadLocale(activeLocale));
  const items = [
    ...(payload.blockMapByGold || []).slice(0, 32),
    ...(payload.deals || []).slice(0, 16),
    ...(payload.gainers || []).slice(0, 16),
    ...(payload.stableAnchors || []).slice(0, 16),
    ...(payload.volumeMovers || []).slice(0, 16),
  ];
  const ids = Array.from(
    new Set(
      items
        .map((it) => it?.row)
        .filter(
          (row) =>
            row &&
            row.itemId > 0 &&
            !row.isPetCage &&
            !getCachedWowheadTooltipMeta(row.itemId, flavor, activeLocale) &&
            (needsLocalizedName || row.icon === DEFAULT_ITEM_ICON),
        )
        .map((row) => row.itemId),
    ),
  );
  if (ids.length === 0) return;

  void (async () => {
    for (let i = 0; i < ids.length; i += 12) {
      if (state.marketSync.cacheKey !== expectedKey || state.flavor !== flavor) return;
      try {
        const hydrated = await snapshotClient.hydrateWowheadItems(ids.slice(i, i + 12), flavor, activeLocale);
        if (state.marketSync.cacheKey === expectedKey && Object.keys(hydrated).length > 0) {
          bus.emit("marketAnalytics:updated");
        }
      } catch (_) {}
    }
  })();
}

export async function searchQuickItem(rawQuery) {
  if (isPunished()) return [];
  const blockPath = state.activeBlockMeta?.path;
  if (!blockPath || !state.snapshotSummary) return [];
  const q = String(rawQuery || "").trim();
  if (!q) return state.rows.slice(0, 40);

  let matchingItems = [];
  if (q.length >= 2 && !/^#?\d+(?::|-)?\d*$/.test(q)) {
    try {
      const controller = new AbortController();
      matchingItems = await fetchItemMatches(q.toLowerCase(), state.flavor, controller.signal);
    } catch (_) {}
  }

  try {
    const res = await snapshotClient.queryEntries({
      path: blockPath,
      flavor: state.flavor,
      partitionKey: state.realm,
      faction: state.market,
      locale: getActiveLanguage(),
      search: q,
      matchingItems,
      exactMatch: false,
      quality: "all",
      ahCategory: "all",
      ahSubcategory: "all",
      sortBy: "minPrice",
      sortDir: "asc",
      page: 1,
      pageSize: 30,
    });
    return res.rows || [];
  } catch (_) {
    return [];
  }
}
