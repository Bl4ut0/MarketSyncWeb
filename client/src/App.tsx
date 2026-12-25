import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  FLAVORS,
  FLAVOR_IDS,
  DEFAULT_ITEM_ICON,
  getCachedWowheadTooltipMeta,
  getEraAuctionCategories,
  getItemIconUrl,
  getWowheadItemUrl,
  hasCachedWowheadTooltipMeta,
  isFlavorId,
  normalizeFaction,
  normalizeFlavorId,
  normalizeItemKey,
  normalizePartitionKey,
  parseDatasetIndex,
  resolveItemMetadata,
  toWowheadLocale,
  type AlertCondition,
  type AlertRule,
  type Capabilities,
  type CustomCharacterInput,
  type DatasetBlockMeta,
  type DatasetIndex,
  type FactionPartition,
  type FlavorId,
  type LinkedCharacter,
  type NotificationItem,
  type PriceHistoryPoint,
  type ShoppingList,
  type UserPreferences,
  type WowheadItemMatch,
} from '@marketsync/shared';
import { AlertsPanel } from './components/AlertsPanel.js';
import { CopperDisplay } from './components/CopperDisplay.js';
import { DataPacksButton } from './components/DataPacks.js';
import { CraftProfitPanel } from './components/CraftProfitPanel.js';
import { LanguageSelect } from './components/LanguageSelect.js';
import {
  fmt,
  isLanguagePreference,
  setLanguagePreference,
  t,
  useLanguage,
  type LanguagePreference,
  getActiveLanguage,
} from './i18n/index.js';
import {
  formatCaptureDate,
  formatCheckedDate,
  formatInt,
  localizeFactionName,
  localizeFactionTab,
  localizeFlavorShort,
  localizePartitionLabel,
  localizeThemeMeta,
} from './i18n/format.js';
import { localizeCatalogLabel, localizeCategoryNode } from './i18n/catalogLabels.js';
import { MoneyMakersPanel } from './components/MoneyMakersPanel.js';
import { ItemBadge } from './components/ItemBadge.js';
import { ItemAnalyticsPage } from './components/ItemAnalyticsPage.js';
import { ItemDetailModal } from './components/ItemDetailModal.js';
import { HarborPanel, harborUrl } from './components/HarborPanel.js';
import { MarketAnalyticsPanel } from './components/MarketAnalyticsPanel.js';
import { MobileApp, type MobileAppProps } from './components/MobileApp.js';
import { ShoppingListsPanel } from './components/ShoppingListsPanel.js';
import {
  createAlertRule,
  createCustomCharacter,
  DEFAULT_CAPABILITIES,
  deleteAlertRule,
  deleteCustomCharacter,
  evaluateNotificationsNow,
  fetchAlerts,
  fetchAuthMe,
  fetchCapabilities,
  fetchDatasetIndexRaw,
  fetchItemMatches,
  fetchNotifications,
  fetchPreferences,
  logoutAuth,
  markNotificationRead,
  savePreferences,
  sendTestEmail,
  syncCloudList,
  toggleAlertRule,
  updateNotificationSettings,
  type AuthMeResponse,
  type CreateAlertInput,
  type TestEmailResult,
} from './lib/api.js';
import {
  createDefaultList,
  loadActiveListId,
  loadShoppingLists,
  saveActiveListId,
  saveShoppingLists,
  upsertItemInList,
  type StoredShoppingList,
} from './lib/shoppingListStore.js';
import {
  snapshotClient,
  type EnrichedAuctionRow,
  type MarketAnalyticsPayload,
  type SnapshotSummary,
  type SortDir,
  type SortField,
} from './lib/snapshotClient.js';
import { selectHistoryBlocks, type HistoryHours } from './lib/priceHistory.js';
import { selectRecentBlocks, type MarketStats } from './lib/marketStats.js';
import { buildDeepLink, parseDeepLink } from './lib/deepLink.js';
import {
  HOME_FACTIONS, hasFactionMarkets, initialHomeFaction, isHomeFaction, marketChoices, partitionSelectorLabel, resolveMarket,
  saveHomeFaction, type HomeFaction,
} from './lib/marketSelection.js';
import type { ItemAnalyticsDetails } from './lib/marketAnalytics.js';
import { getCachedAnalytics, loadPreparedAnalytics } from './lib/preparedAnalytics.js';
import { loadTimingReport } from './lib/timingReports.js';
import type { TimingReport } from './lib/timingAnalytics.js';
import { loadRecipeCatalog, type RecipeCatalog } from './lib/craftProfit.js';
import { loadVendorSellPrices } from './lib/vendorPrices.js';
import { craftTimingForKey } from './components/TimingWindows.js';
import { useClassicPresence } from './lib/presence.js';
import { ERA_THEMES } from './themes/themes.js';

type MainViewTab = 'ah' | 'analytics' | 'craft' | 'lists' | 'alerts' | 'explore';

const PAGE_SIZE = 50;
const NO_ITEM_MATCHES: WowheadItemMatch[] = [];
const harborAuction = document.body.hasAttribute('data-harbor-auction');
const exploreOrigin = 'https://explore.bl4ut0.dev';
const CURSEFORGE_ADDON_URL = 'https://www.curseforge.com/wow/addons/marketsync';
const ANALYTICS_WINDOW_LABELS: Record<number, string> = { 24: '24-hour', 168: '7-day', 720: '30-day' };
const REGION_LABELS: Record<string, string> = {
  us: 'US — United States',
  eu: 'EU — Europe',
  kr: 'KR — Korea',
  tw: 'TW — Taiwan',
};
const regionLabel = (id: string) => REGION_LABELS[id] ?? id.toUpperCase();
// In-game PvP crest icons, served from the same icon CDN as item icons.
const FACTION_CREST_ICONS: Record<HomeFaction, string> = {
  Alliance: 'achievement_pvp_a_a',
  Horde: 'achievement_pvp_h_h',
};
const mobileLayoutQuery = '(hover: none) and (pointer: coarse)';
const mobileSortOptions = {
  price_asc: ['minPrice', 'asc'],
  high_desc: ['maxPrice', 'desc'],
  qty_desc: ['totalQty', 'desc'],
  name_asc: ['name', 'asc'],
} satisfies Record<Parameters<MobileAppProps['onSortChange']>[0], [SortField, SortDir]>;

// Read once at load: a deep link such as /item/forever/pvp/alliance/13464/2026-11-25/17
// sets the flavor, ruleset, faction, view, snapshot hour and item before data arrives.
const initialRoute = typeof window === 'undefined' ? null : parseDeepLink(window.location.pathname);

interface InitialQueryState {
  tab?: MainViewTab;
  flavor?: FlavorId;
  partition?: string;
  faction?: FactionPartition;
  region?: string;
  itemKey?: string;
}

const QUERY_TABS = new Set<MainViewTab>(['ah', 'analytics', 'craft', 'lists', 'alerts']);
const QUERY_FACTIONS = new Set<string>([
  'Alliance',
  'Horde',
  'Neutral',
  'CrossFaction',
  'Commodities',
]);

function parseInitialQueryParams(search: string): InitialQueryState {
  const params = new URLSearchParams(search);
  const out: InitialQueryState = {};

  const rawTab = params.get('tab')?.trim();
  if (rawTab && QUERY_TABS.has(rawTab as MainViewTab)) {
    out.tab = rawTab as MainViewTab;
  }

  const rawFlavor = params.get('flavor')?.trim();
  if (rawFlavor) {
    if (isFlavorId(rawFlavor)) {
      out.flavor = rawFlavor;
    } else {
      try {
        out.flavor = normalizeFlavorId(rawFlavor);
      } catch {
        // Ignore unrecognized flavor query values
      }
    }
  }

  const rawPartition = params.get('partition')?.trim();
  if (rawPartition) {
    out.partition = rawPartition;
  }

  const rawFaction = params.get('faction')?.trim();
  if (rawFaction) {
    const normalized = normalizeFaction(rawFaction);
    if (QUERY_FACTIONS.has(normalized)) {
      out.faction = normalized;
    }
  }

  const rawItem = params.get('item')?.trim();
  if (rawItem) {
    try {
      out.itemKey = normalizeItemKey(rawItem).canonicalKey;
    } catch {
      // Ignore invalid item query values
    }
  }

  const rawRegion = params.get('region')?.trim().toLowerCase();
  if (rawRegion && /^[a-z]{2}$/.test(rawRegion)) out.region = rawRegion;

  return out;
}

const initialQuery: InitialQueryState =
  typeof window === 'undefined' ? {} : parseInitialQueryParams(window.location.search);

const initialTab: MainViewTab =
  initialQuery.tab ?? (initialRoute?.action === 'analytics' ? 'analytics' : 'ah');
const initialMobileTab: MobileAppProps['activeTab'] =
  initialTab === 'alerts'
    ? 'alerts'
    : initialTab === 'lists'
      ? 'shopping'
      : initialTab === 'analytics'
        ? 'analytics'
        : initialTab === 'craft'
          ? 'craft'
          : 'market';
const initialFlavor: FlavorId = initialRoute?.flavor ?? initialQuery.flavor ?? 'forever';
const initialPartition: string =
  initialRoute?.ruleset ??
  (initialQuery.partition
    ? normalizePartitionKey(initialFlavor, initialQuery.partition).key
    : 'pvp');
const initialMarketFaction: FactionPartition | undefined =
  initialRoute?.faction ?? initialQuery.faction;
const initialBrowseItemKey =
  initialRoute?.itemKey ?? (initialTab !== 'alerts' ? initialQuery.itemKey : undefined);
const initialItemDetails = Boolean(
  initialRoute?.action === 'item' && initialRoute.details,
);
const initialAlertItemKey =
  initialTab === 'alerts' ? (initialQuery.itemKey ?? initialRoute?.itemKey) : undefined;
const hasExplicitUrlFlavor = Boolean(initialRoute?.flavor || initialQuery.flavor);
const hasExplicitUrlPartition = Boolean(initialRoute?.ruleset || initialQuery.partition);
const hasExplicitUrlFaction = Boolean(initialRoute?.faction || initialQuery.faction);

export function App() {
  const lang = useLanguage();
  const [activeTab, setActiveTab] = useState<MainViewTab>(initialTab);
  const [mapOpened, setMapOpened] = useState(false);
  const [mobileLayout, setMobileLayout] = useState(() => window.matchMedia(mobileLayoutQuery).matches);
  const [mobileTab, setMobileTab] = useState<MobileAppProps['activeTab']>(initialMobileTab);
  const mobileRealmPicker = useRef<HTMLDialogElement>(null);
  const [flavor, setFlavor] = useState<FlavorId>(initialFlavor);
  const [region, setRegion] = useState<string>(initialQuery.region ?? 'us');
  const headerRef = useRef<HTMLElement>(null);

  const [capabilities, setCapabilities] = useState<Capabilities>(
    DEFAULT_CAPABILITIES,
  );
  const [auth, setAuth] = useState<AuthMeResponse>({ authenticated: false });
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [presenceReady, setPresenceReady] = useState(false);
  const preferencesAppliedRef = useRef(false);

  // Dataset index & snapshot state
  const [datasetIndex, setDatasetIndex] = useState<DatasetIndex | null>(null);
  const [indexError, setIndexError] = useState<string | null>(null);
  const [archivePath, setArchivePath] = useState('');
  const [refreshingIndex, setRefreshingIndex] = useState(false);
  const [indexCheckedAt, setIndexCheckedAt] = useState<number>();
  const indexRequest = useRef(0);
  const [loadedSnapshot, setSnapshotSummary] =
    useState<SnapshotSummary | null>(null);
  const [snapshotLoading, setSnapshotLoading] = useState<boolean>(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);

  // Market selectors & filters
  const [partitionKey, setPartitionKey] = useState<string>(initialPartition);
  // The player's own faction (remembered) and the market being browsed, which
  // is that faction's AH or a shared market such as Neutral.
  const [homeFaction, setHomeFaction] = useState<HomeFaction>(() => initialHomeFaction(initialMarketFaction));
  const [faction, setFaction] = useState<FactionPartition>(() => initialMarketFaction ?? homeFaction);
  // Item named in a deep link, opened once its snapshot is ready.
  // Autofill the search box with the linked item key so the table focuses right on it.
  const pendingItemKey = useRef<string | undefined>(initialBrowseItemKey);
  const pendingItemDetails = useRef<boolean>(initialItemDetails);
  const [itemRestored, setItemRestored] = useState(!initialBrowseItemKey);
  const [search, setSearch] = useState<string>(initialBrowseItemKey ?? '');
  const [exactMatch, setExactMatch] = useState<boolean>(false);
  const [qualityFilter, setQualityFilter] = useState<string>('all');
  const [ahCategory, setAhCategory] = useState<string>('all');
  const [ahSubcategory, setAhSubcategory] = useState<string>('all');
  const [minLevel, setMinLevel] = useState<string>('');
  const [maxLevel, setMaxLevel] = useState<string>('');
  const [sortBy, setSortBy] = useState<SortField>('minPrice');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [page, setPage] = useState<number>(1);
  const [hydrateVersion, setHydrateVersion] = useState<number>(0);
  const [nameLookup, setNameLookup] = useState<{
    flavor: FlavorId;
    lang: string;
    name: string;
    results: WowheadItemMatch[];
    failed?: boolean;
  } | null>(null);

  // Queried rows from Web Worker
  const [rows, setRows] = useState<EnrichedAuctionRow[]>([]);
  const [rowsReadyPath, setRowsReadyPath] = useState<string>('');
  const [totalCount, setTotalCount] = useState<number>(0);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [categoryCounts, setCategoryCounts] = useState<Record<string, number>>(
    {},
  );
  const [mobileCategoriesOpen, setMobileCategoriesOpen] = useState(false);

  // Item detail & price history view (compact modal or full-page analytics)
  const [inspected, setInspected] = useState<{
    item: EnrichedAuctionRow;
    capture: DatasetBlockMeta;
    headerBottom: number;
    viewMode: 'modal' | 'page';
    comparison?: ItemAnalyticsDetails;
    parentItem?: EnrichedAuctionRow;
  } | null>(
    null,
  );
  const [historyPoints, setHistoryPoints] = useState<PriceHistoryPoint[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [historyHours, setHistoryHours] = useState<HistoryHours>(24);
  const [historyFailures, setHistoryFailures] = useState(0);
  const selectedItem = inspected?.item ?? null;
  const closeItem = useCallback(() => setInspected(null), []);

  useEffect(() => {
    const media = window.matchMedia(mobileLayoutQuery);
    const updateLayout = () => {
      setMobileLayout(media.matches);
      if (media.matches) {
        setMapOpened(false);
        setActiveTab((tab) => tab === 'explore' ? 'ah' : tab);
      }
    };
    media.addEventListener('change', updateLayout);
    return () => media.removeEventListener('change', updateLayout);
  }, []);

  // Shopping lists (login-free, browser-persisted)
  const [lists, setLists] = useState<StoredShoppingList[]>(() =>
    loadShoppingLists(),
  );
  const [activeListId, setActiveListId] = useState<string>(() =>
    loadActiveListId(loadShoppingLists()),
  );

  // Alerts & Notifications (when persistence + OAuth active)
  const [notificationEmail, setNotificationEmail] = useState<string>('');
  const [alerts, setAlerts] = useState<AlertRule[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [alertsStatus, setAlertsStatus] = useState<string | null>(null);

  const flavorConfig = FLAVORS[flavor];
  const themeMeta = localizeThemeMeta(flavor);
  const eraCategories = useMemo(
    () => getEraAuctionCategories(flavor).map((node) => localizeCategoryNode(node)),
    [flavor, lang],
  );

  const loadIndex = useCallback(async () => {
    const request = ++indexRequest.current;
    setRefreshingIndex(true);
    setIndexError(null);
    const res = await fetchDatasetIndexRaw();
    if (request !== indexRequest.current) return;
    setIndexCheckedAt(Date.now());
    setRefreshingIndex(false);
    if (!res.ok || !res.data) {
      setIndexError(res.error ?? t('WEB_AH_ERR_LOAD_INDEX'));
      return;
    }
    try {
      const parsed = parseDatasetIndex(res.data, { includeSimulated: true });
      setDatasetIndex(parsed);
    } catch (err) {
      setIndexError(
        err instanceof Error ? err.message : t('WEB_AH_ERR_INVALID_INDEX'),
      );
    }
  }, []);

  const applyPreferencesOnBoot = useCallback(
    (prefs: UserPreferences | null, characters: LinkedCharacter[]) => {
      if (preferencesAppliedRef.current || !prefs) return;
      preferencesAppliedRef.current = true;

      const activeChar = prefs.activeCharacterId
        ? characters.find((c) => c.id === prefs.activeCharacterId)
        : undefined;

      const prefFlavor = prefs.defaultFlavor ?? activeChar?.flavor ?? null;
      const effectiveFlavor =
        !hasExplicitUrlFlavor && prefFlavor && isFlavorId(prefFlavor)
          ? prefFlavor
          : initialFlavor;

      if (!hasExplicitUrlFlavor && prefFlavor && isFlavorId(prefFlavor) && prefFlavor !== initialFlavor) {
        setFlavor(prefFlavor);
      }

      const prefPartition =
        prefs.defaultPartition ?? activeChar?.ruleset ?? activeChar?.realmSlug ?? null;
      const sameFlavorContext =
        !hasExplicitUrlFlavor || !prefFlavor || prefFlavor === effectiveFlavor;
      if (!hasExplicitUrlPartition && prefPartition && sameFlavorContext) {
        setPartitionKey(normalizePartitionKey(effectiveFlavor, prefPartition).key);
      }

      const prefFaction = prefs.defaultFaction ?? activeChar?.faction ?? null;
      if (!hasExplicitUrlFaction && prefFaction) {
        const normalizedFaction = normalizeFaction(prefFaction);
        if (isHomeFaction(normalizedFaction)) {
          saveHomeFaction(normalizedFaction);
          setHomeFaction(normalizedFaction);
        }
        setFaction(normalizedFaction);
      }

      if (prefs.language && isLanguagePreference(prefs.language)) {
        setLanguagePreference(prefs.language);
      }
    },
    [],
  );

  const handleSelectLanguagePreference = useCallback(
    (next: LanguagePreference): Promise<void> | undefined => {
      setPreferences((prev) => (prev ? { ...prev, language: next } : prev));
      if (auth.authenticated && capabilities.persistence) {
        return savePreferences({ language: next }).then(() => undefined, () => undefined);
      }
      return undefined;
    },
    [auth.authenticated, capabilities.persistence],
  );

  const refreshAccountData = useCallback(async (caps: Capabilities) => {
    if (!caps.oauth && !caps.persistence) {
      setAuth({ authenticated: false });
      setPreferences(null);
      return;
    }
    const me = await fetchAuthMe();
    setAuth(me);
    const initialEmail =
      me.notificationEmail ?? me.user?.notificationEmail ?? me.user?.email ?? '';
    if (initialEmail) {
      setNotificationEmail(initialEmail);
    }
    if (me.authenticated && caps.persistence) {
      const [alertsRes, notifRes, fetchedPrefs] = await Promise.all([
        fetchAlerts(),
        fetchNotifications(),
        me.preferences
          ? Promise.resolve(me.preferences)
          : fetchPreferences()
              .then((r) => r.preferences)
              .catch(() => null),
      ]);
      if (alertsRes.ok && alertsRes.data) setAlerts(alertsRes.data);
      if (notifRes.ok && notifRes.data) setNotifications(notifRes.data);
      if (fetchedPrefs) {
        setPreferences(fetchedPrefs);
        applyPreferencesOnBoot(fetchedPrefs, me.characters ?? []);
      }
    }
  }, [applyPreferencesOnBoot]);

  // Initial mount: capabilities + auth + dataset index
  useEffect(() => {
    if (harborAuction) {
      void loadIndex();
      return;
    }
    let active = true;
    void (async () => {
      const [caps] = await Promise.all([fetchCapabilities(), loadIndex()]);
      if (!active) return;
      setCapabilities(caps);
      await refreshAccountData(caps);
      if (active) setPresenceReady(true);
    })();
  return () => {
      active = false;
    };
  }, [loadIndex, refreshAccountData]);

  useClassicPresence({
    enabled: !harborAuction && presenceReady,
    identityKey: `${auth.authenticated ? (auth.user?.id ?? 'auth') : 'guest'}:${preferences?.activeCharacterId ?? ''}`,
    flavor,
  });

  useEffect(() => {
    if (!harborAuction || window.parent === window || selectedItem) return;
    const closeAuction = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const targetOrigin = document.referrer.startsWith(`${exploreOrigin}/`) ? exploreOrigin : window.location.origin;
      window.parent.postMessage({ type: 'marketsync:close-auction' }, targetOrigin);
    };
    window.addEventListener('keydown', closeAuction);

  return () => window.removeEventListener('keydown', closeAuction);
  }, [selectedItem]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadIndex();
    }, 5 * 60 * 1000);

  return () => window.clearInterval(timer);
  }, [loadIndex]);

  // Blocks for current flavor
  const allFlavorBlocks: DatasetBlockMeta[] = useMemo(() => {
    if (!datasetIndex) return [];
    return datasetIndex.blocks.filter((b) => b.flavor === flavor);
  }, [datasetIndex, flavor]);

  const regionOptions = useMemo(() => {
    const found = new Set(allFlavorBlocks.map((block) => block.region));
    if (found.size === 0) found.add(region);
    return Array.from(found).sort((a, b) => a.localeCompare(b));
  }, [allFlavorBlocks, region]);
  const activeRegion = regionOptions.includes(region) ? region : regionOptions[0]!;
  const flavorBlocks = useMemo(
    () => allFlavorBlocks.filter((block) => block.region === activeRegion),
    [allFlavorBlocks, activeRegion],
  );

  const archivedBlock = archivePath ? flavorBlocks.find((b) => b.path === archivePath) : undefined;
  const activeBlockMeta = archivedBlock ?? datasetIndex?.latestLiveByFlavorRegion[flavor]?.[activeRegion] ??
    datasetIndex?.latestByFlavorRegion[flavor]?.[activeRegion] ??
    datasetIndex?.latestLiveByFlavor[flavor] ?? datasetIndex?.latestByFlavor[flavor];
  const selectedBlockPath = activeBlockMeta?.path ?? '';
  const snapshotSummary = loadedSnapshot?.path === selectedBlockPath ? loadedSnapshot : null;
  const isAnalyticsVisible =
    (!mobileLayout && activeTab === 'analytics') || (mobileLayout && mobileTab === 'analytics');
  const isCraftVisible = mobileLayout && !harborAuction ? mobileTab === 'craft' : activeTab === 'craft';
  const shouldLoadSnapshot = !isAnalyticsVisible || !activeBlockMeta?.analytics;
  const marketLoading = snapshotLoading || (!datasetIndex && refreshingIndex) ||
    Boolean(selectedBlockPath && !snapshotSummary && !snapshotError);

  // Load selected snapshot off-thread in Web Worker
  useEffect(() => {
    if (!shouldLoadSnapshot) return;
    if (!selectedBlockPath) {
      setSnapshotSummary(null);
      setRows([]);
      setRowsReadyPath('');
      setTotalCount(0);
      setTotalPages(1);
      setCategoryCounts({});
      setSnapshotLoading(false);
      setSnapshotError(null);
      return;
    }

    let cancelled = false;
    setSnapshotLoading(true);
    setSnapshotError(null);
    setRows([]);
    setRowsReadyPath('');

    void snapshotClient
      .loadSnapshot(selectedBlockPath, flavor)
      .then((summary) => {
        if (cancelled) return;
        setSnapshotSummary(summary);
        setSnapshotLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setSnapshotSummary(null);
        setSnapshotLoading(false);
        setSnapshotError(
          err instanceof Error ? err.message : t('WEB_AH_ERR_LOAD_SNAPSHOT'),
        );
      });


  return () => {
      cancelled = true;
    };
  }, [selectedBlockPath, flavor, shouldLoadSnapshot]);

  const selectedPartitions = isAnalyticsVisible && activeBlockMeta?.analytics
    ? activeBlockMeta.analytics.partitions
    : snapshotSummary?.partitions;

  // Available partitions (merge knownPartitions + snapshot partitions)
  const partitionOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const sp of selectedPartitions ?? []) {
      counts.set(sp.key, sp.entryCount ?? 0);
    }
    const map = new Map<string, { key: string; label: string; entryCount: number }>();
    for (const kp of flavorConfig.knownPartitions) {
      if (kp.region && kp.region !== activeRegion) continue;
      map.set(kp.slug, {
        key: kp.slug,
        label: kp.label,
        entryCount: counts.get(kp.slug) ?? 0,
      });
    }
    for (const sp of selectedPartitions ?? []) {
      if (!map.has(sp.key)) {
        map.set(sp.key, {
          key: sp.key,
          label: sp.label,
          entryCount: sp.entryCount ?? 0,
        });
      }
    }
    return Array.from(map.values());
  }, [flavorConfig, selectedPartitions, activeRegion]);

  // Keep partitionKey valid for the active flavor once snapshot partitions load
  useEffect(() => {
    if (!selectedPartitions || partitionOptions.length === 0) return;
    if (!partitionOptions.some((p) => p.key === partitionKey)) {
      const nonEmpty = selectedPartitions.find(
        (p) => p.entryCount > 0,
      );
      setPartitionKey(nonEmpty?.key ?? partitionOptions[0]!.key);
      setPage(1);
    }
  }, [partitionOptions, partitionKey, selectedPartitions]);

  const activePartitionLabel = useMemo(() => {
    const rawLabel = partitionOptions.find((p) => p.key === partitionKey)?.label ?? partitionKey;
    return localizePartitionLabel(rawLabel);
  }, [partitionOptions, partitionKey, lang]);

  // Available markets/factions (merge defaultFactions + partition factions)
  const marketOptions: FactionPartition[] = useMemo(() => {
    const set = new Set<FactionPartition>(flavorConfig.defaultFactions);
    const sp = selectedPartitions?.find((p) => p.key === partitionKey);
    if (sp) {
      for (const f of sp.factions) {
        set.add(f);
      }
    }
    return Array.from(set);
  }, [flavorConfig, selectedPartitions, partitionKey]);

  const marketChoiceList = useMemo(
    () =>
      marketChoices(marketOptions, homeFaction).map((choice) => ({
        ...choice,
        label: localizeFactionTab(choice.market),
      })),
    [marketOptions, homeFaction, lang],
  );
  const factionMarketsAvailable = hasFactionMarkets(marketOptions);
  const partitionLabel = themeMeta.partitionLabel;

  // Keep the market valid for the active faction, flavor and partition
  useEffect(() => {
    if (marketOptions.length === 0) return;
    const next = resolveMarket(marketOptions, homeFaction, faction) ?? marketOptions[0]!;
    if (next !== faction) {
      setFaction(next);
      setPage(1);
    }
  }, [marketOptions, homeFaction, faction]);

  const lookupName = search.trim().replace(/^["“]|["”]$/g, '').trim().toLowerCase();
  const shouldLookupName = lookupName.length >= 2 && lookupName.length <= 100 &&
    !/^#?\d+(?::|-)?\d*$/.test(lookupName);
  const currentLookup = nameLookup?.name === lookupName && nameLookup.flavor === flavor && nameLookup.lang === lang ? nameLookup : null;
  const matchingItems = currentLookup?.results ?? NO_ITEM_MATCHES;
  const nameLookupPending = shouldLookupName && !currentLookup;

  useEffect(() => {
    if (!shouldLookupName) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetchItemMatches(lookupName, flavor, controller.signal).then((results) => {
        if (controller.signal.aborted) return;
        setNameLookup({ flavor, lang, name: lookupName, results });
        if (results.length > 0) {
          void snapshotClient.hydrateWowheadItems(results.slice(0, 12).map((item) => item.id), flavor)
            .then((hydrated) => {
              if (!controller.signal.aborted && Object.keys(hydrated).length > 0) {
                setHydrateVersion((version) => version + 1);
              }
            }).catch(() => undefined);
        }
      }).catch(() => {
        if (!controller.signal.aborted) {
          setNameLookup({ flavor, lang, name: lookupName, results: NO_ITEM_MATCHES, failed: true });
        }
      });
    }, 250);

  return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [flavor, lang, lookupName, shouldLookupName]);

  // Query paginated entries from Web Worker
  useEffect(() => {
    if (isAnalyticsVisible || isCraftVisible || !snapshotSummary || snapshotSummary.path !== selectedBlockPath) {
      return;
    }
    let cancelled = false;
    const minLvlNum = minLevel.trim() ? Number(minLevel.trim()) : undefined;
    const maxLvlNum = maxLevel.trim() ? Number(maxLevel.trim()) : undefined;
    void snapshotClient
      .queryEntries({
        path: selectedBlockPath,
        flavor,
        partitionKey,
        faction,
        search,
        matchingItems,
        exactMatch,
        quality: qualityFilter,
        ahCategory,
        ahSubcategory,
        ...(minLvlNum && Number.isFinite(minLvlNum) ? { minLevel: minLvlNum } : {}),
        ...(maxLvlNum && Number.isFinite(maxLvlNum) ? { maxLevel: maxLvlNum } : {}),
        sortBy,
        sortDir,
        page,
        pageSize: PAGE_SIZE,
      })
      .then((res) => {
        if (cancelled) return;
        setRows(res.rows);
        setRowsReadyPath(selectedBlockPath);
        setTotalCount(res.totalCount);
        setTotalPages(res.totalPages);
        setCategoryCounts(res.categoryCounts);
        if (res.page !== page) {
          setPage(res.page);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setRows([]);
        setRowsReadyPath(selectedBlockPath);
        setTotalCount(0);
        setTotalPages(1);
        setCategoryCounts({});
      });

  return () => {
      cancelled = true;
    };
  }, [
    isAnalyticsVisible,
    isCraftVisible,
    snapshotSummary,
    selectedBlockPath,
    flavor,
    partitionKey,
    faction,
    search,
    matchingItems,
    exactMatch,
    qualityFilter,
    ahCategory,
    ahSubcategory,
    minLevel,
    maxLevel,
    sortBy,
    sortDir,
    page,
    hydrateVersion,
    lang,
  ]);

  // Progressive Wowhead Tooltip & Icon Hydration for visible uncached items (including localized item names)
  useEffect(() => {
    if (rows.length === 0 || rowsReadyPath !== selectedBlockPath || ahCategory === 'unclassified') return;
    const needsLocalizedName = Boolean(toWowheadLocale(lang));
    const fallbackIds = Array.from(
      new Set(
        rows
          .filter((r) => !r.isPetCage && r.itemId > 0 && (
            (r.icon === DEFAULT_ITEM_ICON && !r.tooltipHtml && !getCachedWowheadTooltipMeta(r.itemId, flavor, lang))
            || (needsLocalizedName && !hasCachedWowheadTooltipMeta(r.itemId, flavor, lang))
          ))
          .map((r) => r.itemId),
      ),
    );
    if (fallbackIds.length === 0) return;

    let cancelled = false;
    void snapshotClient
      .hydrateWowheadItems(fallbackIds, flavor)
      .then((hydrated) => {
        if (cancelled) return;
        if (Object.keys(hydrated).length > 0) {
          setHydrateVersion((v) => v + 1);
        }
      })
      .catch(() => {
        // Ignore background hydration errors
      });


  return () => {
      cancelled = true;
    };
  }, [rows, flavor, lang, rowsReadyPath, selectedBlockPath, ahCategory]);

  useEffect(() => {
    if (!inspected) return;
    const controller = new AbortController();
    setHistoryPoints([]);
    setHistoryFailures(0);
    setHistoryLoading(true);
    const blocksForHistory = selectHistoryBlocks(flavorBlocks, inspected.capture, historyHours).map((b) => ({
      path: b.path,
      flavor: b.flavor,
    }));
    void snapshotClient
      .getItemHistory({
        blocks: blocksForHistory,
        partitionKey,
        faction,
        itemKey: inspected.item.itemKey,
        groupedItemId: inspected.item.variants ? inspected.item.itemId : undefined,
        region: activeRegion,
      }, controller.signal)
      .then(({ points, failedBlocks }) => {
        if (controller.signal.aborted) return;
        setHistoryPoints(points);
        setHistoryFailures(failedBlocks);
        setHistoryLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setHistoryFailures(blocksForHistory.length);
        setHistoryLoading(false);
      });


  return () => controller.abort();
  }, [inspected, flavorBlocks, partitionKey, faction, historyHours, activeRegion]);

  const [analyticsHours, setAnalyticsHours] = useState<HistoryHours>(24);
  const [analyticsCategory, setAnalyticsCategory] = useState<string>('all');
  const [loadedAnalytics, setLoadedAnalytics] =
    useState<{ key: string; payload: MarketAnalyticsPayload } | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState<boolean>(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const analyticsKey = JSON.stringify([
    selectedBlockPath, activeBlockMeta?.timestamp, activeBlockMeta?.analytics?.revision,
    partitionKey, faction, analyticsHours, analyticsCategory,
  ]);
  const marketAnalytics = useMemo(() => {
    if (loadedAnalytics?.key === analyticsKey) return loadedAnalytics.payload;
    return activeBlockMeta
      ? getCachedAnalytics(activeBlockMeta, partitionKey, faction, analyticsHours, analyticsCategory)
      : null;
  }, [loadedAnalytics, analyticsKey, activeBlockMeta, partitionKey, faction, analyticsHours, analyticsCategory]);

  useEffect(() => {
    setAnalyticsCategory('all');
  }, [flavor]);

  // Sales speed and typical prices for the selected market, from the last day of
  // consecutive hourly scans. Shared by Craft, Money Makers and the item view.
  const [marketStatsState, setMarketStatsState] = useState<{ key: string; stats: MarketStats } | null>(null);
  const marketStatsKey = JSON.stringify([selectedBlockPath, partitionKey, faction]);
  const marketStats = marketStatsState?.key === marketStatsKey ? marketStatsState.stats : null;
  const wantsMarketStats = isAnalyticsVisible || isCraftVisible || Boolean(inspected);
  useEffect(() => {
    if (!wantsMarketStats || !activeBlockMeta || !selectedBlockPath) return;
    if (marketStatsState?.key === marketStatsKey) return;
    const controller = new AbortController();
    const blocks = selectRecentBlocks(flavorBlocks, activeBlockMeta).map((b) => ({
      path: b.path, flavor: b.flavor, timestamp: b.timestamp, analyticsReady: b.analyticsReady,
    }));
    void snapshotClient.getMarketStats({
      currentPath: selectedBlockPath, flavor, blocks, partitionKey, faction,
    }, controller.signal)
      .then(({ stats }) => {
        if (!controller.signal.aborted) setMarketStatsState({ key: marketStatsKey, stats });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [wantsMarketStats, activeBlockMeta, selectedBlockPath, flavorBlocks, flavor, partitionKey, faction,
    marketStatsKey, marketStatsState?.key]);

  // Best buy and sell hours per item, from the whole archive of this market. One file per
  // market, loaded once for Item, Professions and Analytics. The report is null when the
  // backfill has not written this market yet.
  const [timingState, setTimingState] = useState<{ key: string; report: TimingReport | null } | null>(null);
  const timingKey = JSON.stringify([activeRegion, flavor, partitionKey, faction]);
  const timingLoaded = timingState?.key === timingKey;
  const timingReport = timingLoaded ? timingState!.report : null;
  // The item picked in Analytics > Timing is carried in the address bar as ?item=<key>.
  const [focusItemKey, setFocusItemKey] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('item'));
  const timingProp = { report: timingReport, loaded: timingLoaded, selectedKey: focusItemKey, onSelectKey: setFocusItemKey };
  const timingProfileFor = (itemKey?: string) =>
    (itemKey && timingReport ? timingReport.items[itemKey] ?? null : null);
  const wantsTiming = isAnalyticsVisible || isCraftVisible || Boolean(inspected);
  // Recipes, so the item view can show when to buy a crafted item's materials.
  const [recipeState, setRecipeState] = useState<{ flavor: string; catalog: RecipeCatalog | null } | null>(null);
  const recipeCatalog = recipeState?.flavor === flavor ? recipeState.catalog : null;
  useEffect(() => {
    if (!inspected || recipeState?.flavor === flavor) return;
    let current = true;
    void loadRecipeCatalog(flavor)
      .then((catalog) => { if (current) setRecipeState({ flavor, catalog }); })
      .catch(() => { if (current) setRecipeState({ flavor, catalog: null }); });
    return () => { current = false; };
  }, [inspected, flavor, recipeState?.flavor]);
  const timingCraft = craftTimingForKey(timingReport, recipeCatalog, selectedItem?.itemKey);
  // What vendors pay, from the locally built vendor.json (Forever only for now).
  const [vendorState, setVendorState] = useState<{ flavor: string; prices: Record<number, number> | null } | null>(null);
  useEffect(() => {
    if (vendorState?.flavor === flavor) return;
    let current = true;
    void loadVendorSellPrices(flavor).then((prices) => { if (current) setVendorState({ flavor, prices }); });
    return () => { current = false; };
  }, [flavor, vendorState?.flavor]);
  const vendorSellPrice = vendorState?.flavor === flavor && selectedItem
    ? vendorState.prices?.[selectedItem.itemId] ?? null
    : null;
  useEffect(() => {
    if (!wantsTiming || timingState?.key === timingKey) return;
    const controller = new AbortController();
    void loadTimingReport(activeRegion, flavor, partitionKey, faction, controller.signal)
      .then((report) => {
        if (!controller.signal.aborted) setTimingState({ key: timingKey, report });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [wantsTiming, activeRegion, flavor, partitionKey, faction, timingKey, timingState?.key]);

  useEffect(() => {
    if (!isAnalyticsVisible || !activeBlockMeta || !selectedBlockPath) {
      return;
    }
    const controller = new AbortController();
    setAnalyticsLoading(true);
    setAnalyticsError(null);

    void loadPreparedAnalytics(activeBlockMeta, partitionKey, faction, analyticsHours,
      analyticsCategory, controller.signal)
      .then((prepared) => {
        if (prepared) return prepared;
        controller.signal.throwIfAborted();
        const blocks = selectHistoryBlocks(flavorBlocks, activeBlockMeta, analyticsHours);
        return snapshotClient.computeMarketAnalytics({
          currentPath: selectedBlockPath,
          flavor,
          blocks,
          partitionKey,
          faction,
          ahCategory: analyticsCategory,
        }, controller.signal);
      })
      .then((res) => {
        if (controller.signal.aborted) return;
        setLoadedAnalytics({ key: analyticsKey, payload: res });
        setAnalyticsLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setAnalyticsError(
          err instanceof Error ? err.message : t('WEB_AH_ERR_ANALYTICS'),
        );
        setAnalyticsLoading(false);
      });

    return () => controller.abort();
  }, [
    isAnalyticsVisible,
    activeBlockMeta,
    selectedBlockPath,
    flavorBlocks,
    flavor,
    partitionKey,
    faction,
    analyticsHours,
    analyticsCategory,
    analyticsKey,
  ]);

  // Shopping list persistence handlers
  const updateListsState = (
    updater: (prev: StoredShoppingList[]) => StoredShoppingList[],
    nextActiveId?: string,
  ) => {
    setLists((prev) => {
      const next = updater(prev);
      saveShoppingLists(next);
      if (nextActiveId !== undefined) {
        setActiveListId(nextActiveId);
        saveActiveListId(nextActiveId);
      } else if (!next.some((l) => l.id === activeListId)) {
        const fallbackId = next[0]?.id ?? '';
        setActiveListId(fallbackId);
        saveActiveListId(fallbackId);
      }
      return next;
    });
  };

  const handleSelectList = (id: string) => {
    setActiveListId(id);
    saveActiveListId(id);
  };

  const handleCreateList = (name: string) => {
    const created = createDefaultList(name);
    created.list.f = flavor;
    created.list.r = partitionKey;
    created.list.fa = faction;
    updateListsState((prev) => [...prev, created], created.id);
  };

  const handleDeleteList = (id: string) => {
    updateListsState((prev) => {
      const filtered = prev.filter((l) => l.id !== id);
      if (filtered.length === 0) {
        return [createDefaultList('My Shopping List')];
      }
      return filtered;
    });
  };

  const handleUpdateList = (id: string, nextList: ShoppingList) => {
    updateListsState((prev) =>
      prev.map((l) =>
        l.id === id
          ? { ...l, list: nextList, updatedAt: new Date().toISOString() }
          : l,
      ),
    );
  };

  const handleImportList = (decoded: ShoppingList) => {
    const imported: StoredShoppingList = {
      id: createDefaultList(decoded.n).id,
      list: decoded,
      updatedAt: new Date().toISOString(),
    };
    updateListsState((prev) => [...prev, imported], imported.id);
  };

  const handleAddToShoppingList = (
    item: EnrichedAuctionRow,
    qty: number,
    maxPriceCopper?: number,
  ) => {
    updateListsState((prev) => {
      const targetList =
        prev.find((l) => l.id === activeListId) ?? prev[0] ?? createDefaultList();
      const exists = prev.some((l) => l.id === targetList.id);
      const updated = upsertItemInList(targetList.list, {
        id: item.itemId,
        ...(item.suffixId > 0 ? { s: item.suffixId } : {}),
        q: Math.max(1, qty),
        ...(maxPriceCopper && maxPriceCopper > 0 ? { m: maxPriceCopper } : {}),
        nm: item.name,
      });
      if (!exists) {
        return [
          ...prev,
          { ...targetList, list: updated, updatedAt: new Date().toISOString() },
        ];
      }
      return prev.map((l) =>
        l.id === targetList.id
          ? { ...l, list: updated, updatedAt: new Date().toISOString() }
          : l,
      );
    });
  };

  // Account / Alerts handlers
  const handleLogout = async () => {
    await logoutAuth();
    setAuth({ authenticated: false });
    setPreferences(null);
    setNotificationEmail('');
    setAlerts([]);
    setNotifications([]);
    preferencesAppliedRef.current = false;
  };

  const handleSaveEmail = async (email: string) => {
    const res = await updateNotificationSettings(email, true);
    if (res.ok) {
      setNotificationEmail(email);
      setAlertsStatus(t('WEB_AH_EMAIL_UPDATED'));
    } else {
      setAlertsStatus(res.error ?? t('WEB_AH_ERR_UPDATE_NOTIFICATIONS'));
    }
  };

  const handleSendTestEmail = async (input: {
    condition: AlertCondition;
    urgent: boolean;
    to?: string;
  }): Promise<TestEmailResult> => {
    const res = await sendTestEmail(input);
    if (res.sent) {
      setAlertsStatus(res.message ?? fmt('WEB_AH_TEST_EMAIL_SENT', { provider: res.provider }));
    } else if (!res.configured) {
      setAlertsStatus(
        res.message ??
          t('WEB_AH_EMAIL_PROVIDER_PENDING'),
      );
    } else if (!res.ok) {
      setAlertsStatus(res.error ?? res.message ?? t('ACC_FAILED_TEST_EMAIL'));
    }
    return res;
  };

  const handleToggleFavoriteCharacter = async (id: string) => {
    const current = preferences?.favoriteCharacters ?? [];
    const next = current.includes(id) ? current.filter((other) => other !== id) : [...current, id];
    try {
      const { preferences: updated } = await savePreferences({ favoriteCharacters: next });
      setPreferences(updated);
    } catch (err) {
      setAlertsStatus(err instanceof Error ? err.message : t('WEB_MISC_ERR_SAVE_PREFERENCES'));
    }
  };

  const handleSelectCharacter = async (character: LinkedCharacter) => {
    const nextFlavor = character.flavor;
    const rawPartition = character.ruleset ?? character.realmSlug;
    const fallbackPartition =
      FLAVORS[nextFlavor].knownPartitions[0]?.slug ??
      (nextFlavor === 'retail' ? 'region' : partitionKey);
    const nextPartition = rawPartition
      ? normalizePartitionKey(nextFlavor, rawPartition).key
      : fallbackPartition;

    const candidateFaction = character.faction
      ? normalizeFaction(character.faction)
      : homeFaction;
    if (isHomeFaction(candidateFaction)) {
      saveHomeFaction(candidateFaction);
      setHomeFaction(candidateFaction);
    }

    setFlavor(nextFlavor);
    setArchivePath('');
    setPartitionKey(nextPartition);
    setFaction(candidateFaction);
    setRowsReadyPath('');
    setPage(1);
    closeItem();

    if (capabilities.persistence && auth.authenticated) {
      try {
        const { preferences: updated } = await savePreferences({
          activeCharacterId: character.id,
          defaultFlavor: nextFlavor,
          defaultPartition: nextPartition,
          defaultFaction: candidateFaction,
        });
        setPreferences(updated);
      } catch (err) {
        setAlertsStatus(
          err instanceof Error
            ? err.message
            : t('WEB_AH_PERSIST_CHARACTER_FAILED'),
        );
        return;
      }
    }

    setAlertsStatus(
      fmt('WEB_AH_CHARACTER_SELECTED', {
        name: character.name,
        flavor: localizeFlavorShort(nextFlavor),
        partition: nextPartition,
        faction: localizeFactionName(candidateFaction),
      }),
    );
  };

  const handleCreateCustomCharacter = async (input: CustomCharacterInput) => {
    const { character } = await createCustomCharacter(input);
    setAuth((prev) => ({
      ...prev,
      characters: [...(prev.characters ?? []), character],
    }));
    setAlertsStatus(fmt('WEB_AH_CUSTOM_CHARACTER_ADDED', { name: character.name }));
  };

  const handleDeleteCharacter = async (id: string) => {
    try {
      await deleteCustomCharacter(id);
      setAuth((prev) => ({
        ...prev,
        characters: (prev.characters ?? []).filter((ch) => ch.id !== id),
      }));
      if (preferences?.activeCharacterId === id) {
        const { preferences: updated } = await savePreferences({
          activeCharacterId: null,
        });
        setPreferences(updated);
      }
      setAlertsStatus(t('WEB_AH_CUSTOM_CHARACTER_DELETED'));
    } catch (err) {
      setAlertsStatus(
        err instanceof Error ? err.message : t('WEB_AH_ERR_DELETE_CHARACTER'),
      );
    }
  };

  const handleCreateAlert = async (payload: CreateAlertInput) => {
    const res = await createAlertRule(payload);
    if (res.ok) {
      setAlertsStatus(
        fmt(payload.urgent ? 'WEB_AH_ALERT_CREATED_URGENT' : 'WEB_AH_ALERT_CREATED', {
          name: resolveItemMetadata(payload.itemKey, payload.flavor).name,
        }),
      );
      const refreshed = await fetchAlerts();
      if (refreshed.ok && refreshed.data) setAlerts(refreshed.data);
    } else {
      setAlertsStatus(res.error ?? t('WEB_AH_ERR_CREATE_ALERT'));
    }
  };

  const handleToggleAlert = async (id: string, enabled: boolean) => {
    const res = await toggleAlertRule(id, enabled);
    if (res.ok) {
      setAlerts((prev) =>
        prev.map((a) => (a.id === id ? { ...a, enabled } : a)),
      );
    }
  };

  const handleDeleteAlert = async (id: string) => {
    const res = await deleteAlertRule(id);
    if (res.ok) {
      setAlerts((prev) => prev.filter((a) => a.id !== id));
    }
  };

  const handleMarkRead = async (id: string) => {
    const res = await markNotificationRead(id);
    if (res.ok) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, read: true } : n)),
      );
    }
  };

  const handleEvaluateNow = async () => {
    setAlertsStatus(t('WEB_AH_EVALUATING'));
    const res = await evaluateNotificationsNow();
    if (res.ok) {
      const notifRes = await fetchNotifications();
      if (notifRes.ok && notifRes.data) setNotifications(notifRes.data);
      setAlertsStatus(t('WEB_AH_EVALUATION_COMPLETE'));
    } else {
      setAlertsStatus(res.error ?? t('WEB_AH_ERR_EVALUATION'));
    }
  };

  const handleQuickAlert = async (
    item: EnrichedAuctionRow,
    maxPriceCopper: number,
  ) => {
    await handleCreateAlert({
      flavor,
      partitionKey,
      faction,
      itemKey: item.itemKey,
      condition: 'below',
      maxPriceCopper,
      thresholdValue: maxPriceCopper,
      emailEnabled: true,
    });
    setActiveTab('alerts');
    closeItem();
  };

  const isSimulated = Boolean(
    activeBlockMeta?.simulated || snapshotSummary?.simulated,
  );
  const marketCapture = snapshotSummary?.partitions.find((partition) => partition.key === partitionKey)?.marketStates?.[faction];
  const marketEmptyMessage = marketCapture?.status === 'unavailable'
    ? t('WEB_AH_EMPTY_MARKET_FAILED')
    : marketCapture?.status === 'empty'
      ? t('WEB_AH_EMPTY_MARKET_ZERO')
      : t('WEB_AH_EMPTY_MARKET_NONE');
  const activeListItemCount =
    lists.find((l) => l.id === activeListId)?.list.i.length ?? 0;
  const unreadNotifCount = notifications.filter((n) => !n.read).length;

  const toggleColumnSort = (field: SortField, defaultDir: SortDir = 'asc') => {
    if (sortBy === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortDir(defaultDir);
    }
    setPage(1);
  };

  const resetAhFilters = () => {
    setSearch('');
    setExactMatch(false);
    setQualityFilter('all');
    setAhCategory('all');
    setAhSubcategory('all');
    setMinLevel('');
    setMaxLevel('');
    setPage(1);
  };

  const hasActiveFilters =
    search.trim() !== '' ||
    exactMatch ||
    qualityFilter !== 'all' ||
    ahCategory !== 'all' ||
    ahSubcategory !== 'all' ||
    minLevel.trim() !== '' ||
    maxLevel.trim() !== '';

  const clearItemHistory = () => {
    setHistoryPoints([]);
    setHistoryFailures(0);
    setHistoryLoading(true);
  };

  const openItem = useCallback((
    item: EnrichedAuctionRow,
    comparison?: ItemAnalyticsDetails,
    options?: {
      viewMode?: 'modal' | 'page';
      parentItem?: EnrichedAuctionRow;
      force?: boolean;
    },
  ) => {
    if (!activeBlockMeta || (!options?.force && !isAnalyticsVisible && rowsReadyPath !== selectedBlockPath)) return;
    setHistoryHours(comparison?.hours ?? 24);
    clearItemHistory();
    setInspected({
      item,
      capture: activeBlockMeta,
      headerBottom: Math.max(0, headerRef.current?.getBoundingClientRect().bottom ?? 0),
      viewMode: options?.viewMode ?? 'modal',
      comparison,
      parentItem: options?.parentItem,
    });
  }, [activeBlockMeta, isAnalyticsVisible, rowsReadyPath, selectedBlockPath]);

  // Deep link: date without an hour picks that day's latest snapshot.
  const dateRestored = useRef(!initialRoute?.date);
  useEffect(() => {
    if (dateRestored.current || !initialRoute?.date || flavorBlocks.length === 0) return;
    dateRestored.current = true;
    const capture = flavorBlocks
      .filter((block) => block.date === initialRoute.date && (!initialRoute.hour || block.hour === initialRoute.hour))
      .sort((a, b) => b.timestamp - a.timestamp)[0];
    if (capture) setArchivePath(capture.path);
  }, [flavorBlocks]);

  // Deep link & cross-market switch: resolve the exact itemKey from the active snapshot
  // regardless of pagination or sort order, while keeping the search box autofilled.
  useEffect(() => {
    if (itemRestored || !pendingItemKey.current) return;
    if (!dateRestored.current || !activeBlockMeta || !selectedBlockPath) return;
    if (snapshotSummary?.path !== selectedBlockPath) return;
    const targetKey = pendingItemKey.current;
    const wantDetails = pendingItemDetails.current;
    let cancelled = false;

    void snapshotClient
      .getItemEntry({
        path: selectedBlockPath,
        flavor,
        partitionKey,
        faction,
        itemKey: targetKey,
      })
      .then((res) => {
        if (cancelled) return;
        pendingItemKey.current = undefined;
        pendingItemDetails.current = false;
        setItemRestored(true);
        if (!res.item) {
          setInspected(null);
          return;
        }

        openItem(res.item, undefined, {
          viewMode: wantDetails && !mobileLayout && !harborAuction ? 'page' : 'modal',
          parentItem: res.parentItem,
          force: true,
        });

        // Ensure icon & tooltip metadata hydrate immediately for direct-linked items
        if (
          res.item.icon === DEFAULT_ITEM_ICON &&
          !res.item.isPetCage &&
          res.item.itemId > 0 &&
          !getCachedWowheadTooltipMeta(res.item.itemId, flavor)
        ) {
          void snapshotClient
            .hydrateWowheadItems([res.item.itemId], flavor)
            .then((hydrated) => {
              if (cancelled || Object.keys(hydrated).length === 0) return;
              const meta = hydrated[res.item!.itemId];
              if (!meta) return;
              setHydrateVersion((v) => v + 1);
              setInspected((prev) => {
                if (!prev || prev.item.itemId !== res.item!.itemId) return prev;
                return {
                  ...prev,
                  item: {
                    ...prev.item,
                    ...(meta.name && prev.item.isFallback ? { name: meta.name, isFallback: false } : {}),
                    ...(meta.icon ? { icon: meta.icon, iconUrl: getItemIconUrl(meta.icon) } : {}),
                    ...(meta.tooltipHtml ? { tooltipHtml: meta.tooltipHtml } : {}),
                  },
                };
              });
            })
            .catch(() => undefined);
        }
      })
      .catch(() => {
        if (cancelled) return;
        pendingItemKey.current = undefined;
        pendingItemDetails.current = false;
        setItemRestored(true);
      });

    return () => {
      cancelled = true;
    };
  }, [
    itemRestored,
    activeBlockMeta,
    selectedBlockPath,
    snapshotSummary?.path,
    flavor,
    partitionKey,
    faction,
    mobileLayout,
    openItem,
  ]);

  const buildItemLink = useCallback((itemKey: string, details = false) => {
    return buildDeepLink({
      action: 'item',
      flavor,
      ruleset: partitionKey,
      faction,
      itemKey,
      ...(details ? { details: true } : {}),
      ...(archivedBlock && activeBlockMeta ? { date: activeBlockMeta.date, hour: activeBlockMeta.hour } : {}),
    });
  }, [flavor, partitionKey, faction, archivedBlock, activeBlockMeta]);

  // Keep the address bar in sync so the current view can be shared as a link.
  // Omit date/hour when viewing the latest live scan so shared links always pull the newest data.
  useEffect(() => {
    if (!itemRestored || !activeBlockMeta) return;
    const isPage = Boolean(inspected && inspected.viewMode === 'page' && !mobileLayout && !harborAuction);
    const route = {
      action: (inspected ? 'item' : activeTab === 'analytics' ? 'analytics' : 'ah') as 'ah' | 'analytics' | 'item',
      flavor,
      ruleset: partitionKey,
      faction,
      itemKey: inspected?.item.itemKey,
      ...(isPage ? { details: true } : {}),
      ...(archivedBlock ? { date: activeBlockMeta.date, hour: activeBlockMeta.hour } : {}),
    };
    if (route.action === 'item' && !route.itemKey) return;
    const link = buildDeepLink(route);
    const params = new URLSearchParams(window.location.search);
    params.set('region', activeRegion);
    if (focusItemKey && activeTab === 'analytics' && !inspected) params.set('item', focusItemKey);
    else params.delete('item');
    const searchPart = `?${params.toString()}`;
    const nextUrl = `${link}${searchPart}`;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState(null, '', nextUrl);
    }
  }, [itemRestored, activeBlockMeta, archivedBlock, activeTab, flavor, partitionKey, faction, inspected, mobileLayout, activeRegion, focusItemKey]);

  // Support browser Back/Forward between full-page /details, compact /item popup, and /ah search
  useEffect(() => {
    const onPopState = () => {
      const parsed = parseDeepLink(window.location.pathname);
      if (!parsed || parsed.action !== 'item' || !parsed.itemKey) {
        setInspected(null);
        return;
      }
      setInspected((prev) => {
        if (prev && prev.item.itemKey === parsed.itemKey) {
          return { ...prev, viewMode: parsed.details ? 'page' : 'modal' };
        }
        return prev;
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const expandItemToPage = useCallback(() => {
    if (!inspected) return;
    const detailsLink = buildItemLink(inspected.item.itemKey, true);
    if (window.location.pathname !== detailsLink) {
      window.history.pushState(null, '', detailsLink + window.location.search);
    }
    setInspected((prev) => (prev ? { ...prev, viewMode: 'page' } : prev));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [inspected, buildItemLink]);

  const collapseItemToModal = useCallback(() => {
    setInspected((prev) =>
      prev
        ? {
            ...prev,
            viewMode: 'modal',
            headerBottom: Math.max(0, headerRef.current?.getBoundingClientRect().bottom ?? 0),
          }
        : prev,
    );
  }, []);

  const switchInspectedMarket = useCallback((nextPartition: string, nextFaction: FactionPartition) => {
    if (!inspected) return;
    const targetKey = inspected.item.itemKey;
    const keepPage = inspected.viewMode === 'page';
    if (isHomeFaction(nextFaction)) {
      saveHomeFaction(nextFaction);
      setHomeFaction(nextFaction);
    }
    if (nextPartition !== partitionKey) {
      setPartitionKey(nextPartition);
    }
    if (nextFaction !== faction) {
      setFaction(nextFaction);
    }
    setRowsReadyPath('');
    setPage(1);
    if (!search.trim()) {
      setSearch(targetKey);
    }
    pendingItemKey.current = targetKey;
    pendingItemDetails.current = keepPage;
    setItemRestored(false);
    clearItemHistory();
  }, [inspected, partitionKey, faction, search]);

  const isFullItemPage = Boolean(
    inspected && inspected.viewMode === 'page' && !mobileLayout && !harborAuction,
  );

  const viewVariant = (variant: EnrichedAuctionRow) => {
    if (!inspected) return;
    clearItemHistory();
    setInspected({ ...inspected, item: variant, parentItem: inspected.item });
  };

  const viewParentItem = () => {
    if (!inspected?.parentItem) return;
    clearItemHistory();
    setInspected({ ...inspected, item: inspected.parentItem, parentItem: undefined });
  };

  const clickItemLink = (event: MouseEvent<HTMLAnchorElement>, item: EnrichedAuctionRow) => {
    event.stopPropagation();
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openItem(item);
  };

  const selectFlavor = (nextFlavor: FlavorId) => {
    if (nextFlavor === flavor) return;
    setFlavor(nextFlavor);
    setArchivePath('');
    resetAhFilters();
    closeItem();
  };

  const shoppingPanel = (
    <ShoppingListsPanel
      lists={lists}
      activeListId={activeListId}
      activeFlavor={flavor}
      activePartition={partitionKey}
      activeFaction={faction}
      canCloudSync={Boolean(
        capabilities.persistence && auth.authenticated,
      )}
      onSelectList={handleSelectList}
      onCreateList={handleCreateList}
      onDeleteList={handleDeleteList}
      onUpdateList={handleUpdateList}
      onImportList={handleImportList}
      onSyncListToCloud={async (stored) => {
        return syncCloudList({
          name: stored.list.n,
          list: stored.list,
        });
      }}
    />
  );

  const alertsPanel = (
    <AlertsPanel
      capabilities={capabilities}
      auth={auth}
      activeFlavor={flavor}
      activePartition={partitionKey}
      activeFaction={faction}
      activeCharacterId={preferences?.activeCharacterId ?? null}
      favoriteCharacterIds={preferences?.favoriteCharacters ?? []}
      onToggleFavoriteCharacter={handleToggleFavoriteCharacter}
      initialItemKey={initialAlertItemKey}
      notificationEmail={notificationEmail}
      alerts={alerts}
      notifications={notifications}
      statusMessage={alertsStatus}
      onSaveEmail={handleSaveEmail}
      onSendTestEmail={handleSendTestEmail}
      onSelectCharacter={handleSelectCharacter}
      onCreateCustomCharacter={handleCreateCustomCharacter}
      onDeleteCharacter={handleDeleteCharacter}
      onCreateAlert={handleCreateAlert}
      onToggleAlert={handleToggleAlert}
      onDeleteAlert={handleDeleteAlert}
      onMarkRead={handleMarkRead}
      onEvaluateNow={handleEvaluateNow}
    />
  );

  const itemReturnLabel = inspected?.comparison?.source === 'block'
    ? t('WEB_AH_BACK_TO_BLOCK_MAP')
    : isAnalyticsVisible
      ? t('WEB_AH_BACK_TO_ANALYTICS')
      : t('WEB_AH_BACK_TO_SEARCH');

  const currentItemDirectLink = selectedItem
    ? buildItemLink(selectedItem.itemKey, inspected?.viewMode === 'page')
    : undefined;
  const currentItemDetailsLink = selectedItem
    ? buildItemLink(selectedItem.itemKey, true)
    : '';

  const resolvedSelectedItem = useMemo(() => {
    if (!selectedItem) return null;
    const meta = resolveItemMetadata(selectedItem.itemKey, flavor, lang);
    const localizedName = toWowheadLocale(lang) && hasCachedWowheadTooltipMeta(selectedItem.itemId, flavor, lang)
      ? meta.name
      : selectedItem.name;
    return {
      ...selectedItem,
      name: localizedName || selectedItem.name,
      category: localizeCatalogLabel(selectedItem.category, lang),
    };
  }, [selectedItem, flavor, lang, hydrateVersion]);

  const itemDetails = (
    <ItemDetailModal
      item={resolvedSelectedItem}
      flavor={flavor}
      partitionKey={partitionKey}
      partitionLabel={activePartitionLabel}
      faction={faction}
      historyPoints={historyPoints}
      historyLoading={historyLoading}
      historyFailures={historyFailures}
      historyHours={historyHours}
      onHistoryHoursChange={setHistoryHours}
      captureTimestamp={inspected?.capture.timestamp}
      headerBottom={inspected?.headerBottom}
      onClose={closeItem}
      mobile={mobileLayout && !harborAuction}
      returnLabel={itemReturnLabel}
      comparison={inspected?.parentItem ? undefined : inspected?.comparison}
      onViewVariant={viewVariant}
      onViewParent={inspected?.parentItem ? viewParentItem : undefined}
      onAddToShoppingList={harborAuction ? undefined : handleAddToShoppingList}
      showAnalyticsTitle={harborAuction}
      canCreateAlert={Boolean(capabilities.persistence && auth.authenticated)}
      onQuickAlert={handleQuickAlert}
      snapshotPath={selectedBlockPath}
      marketStats={marketStats}
      onExpandFullPage={!mobileLayout && !harborAuction ? expandItemToPage : undefined}
      directLinkUrl={currentItemDirectLink}
      timingProfile={timingProfileFor(selectedItem?.itemKey)}
      timingLoaded={timingLoaded}
      timingCraft={timingCraft}
      vendorSellPrice={vendorSellPrice}
    />
  );

  const itemAnalyticsPage = isFullItemPage && resolvedSelectedItem ? (
    <ItemAnalyticsPage
      item={resolvedSelectedItem}
      flavor={flavor}
      partitionKey={partitionKey}
      partitionLabel={activePartitionLabel}
      faction={faction}
      historyPoints={historyPoints}
      historyLoading={historyLoading}
      historyFailures={historyFailures}
      historyHours={historyHours}
      onHistoryHoursChange={setHistoryHours}
      captureTimestamp={inspected?.capture.timestamp}
      isArchive={Boolean(archivedBlock)}
      returnLabel={itemReturnLabel}
      onBack={closeItem}
      onCollapseToModal={collapseItemToModal}
      detailsUrl={currentItemDetailsLink}
      comparison={inspected?.parentItem ? undefined : inspected?.comparison}
      onViewVariant={viewVariant}
      onViewParent={inspected?.parentItem ? viewParentItem : undefined}
      onAddToShoppingList={handleAddToShoppingList}
      canCreateAlert={Boolean(capabilities.persistence && auth.authenticated)}
      onQuickAlert={handleQuickAlert}
      onSwitchMarket={switchInspectedMarket}
      snapshotPath={selectedBlockPath}
      marketStats={marketStats}
      timingProfile={timingProfileFor(selectedItem?.itemKey)}
      timingLoaded={timingLoaded}
      timingCraft={timingCraft}
      vendorSellPrice={vendorSellPrice}
    />
  ) : null;
  const craftPanel = <CraftProfitPanel flavor={flavor} path={selectedBlockPath} partitionKey={partitionKey} faction={faction} marketStats={marketStats} timing={timingProp} />;
  // Shared by the desktop and mobile Analytics, so both layouts offer Money Makers.
  const moneyMakersPanel = (
    <MoneyMakersPanel
      flavor={flavor}
      path={selectedBlockPath}
      partitionKey={partitionKey}
      faction={faction}
      analytics={marketAnalytics}
      windowLabel={ANALYTICS_WINDOW_LABELS[analyticsHours] ?? `${analyticsHours}-hour`}
      onSelectItem={(row) => openItem(row)}
      marketStats={marketStats}
    />
  );

  const toggleExplore = () => {
    closeItem();
    if (activeTab === 'explore') {
      setActiveTab('ah');
      return;
    }
    setMapOpened(true);
    setActiveTab('explore');
  };

  const choosePartition = (next: string) => {
    if (next === partitionKey) return;
    setPartitionKey(next);
    setRowsReadyPath('');
    setPage(1);
  };

  const chooseRegion = (next: string) => {
    if (next === region) return;
    setRegion(next);
    setArchivePath('');
    setPage(1);
    setRowsReadyPath('');
  };

  const chooseMarket = (next: FactionPartition) => {
    if (next === faction) return;
    setFaction(next);
    setRowsReadyPath('');
    setPage(1);
  };

  // The faction switch selects that faction's own AH; Neutral stays one tap away.
  const chooseHomeFaction = (next: HomeFaction) => {
    const resolved = resolveMarket(marketOptions, next, next) ?? faction;
    if (isFullItemPage && inspected && resolved !== faction) {
      switchInspectedMarket(partitionKey, resolved);
      return;
    }
    saveHomeFaction(next);
    setHomeFaction(next);
    chooseMarket(resolved);
  };

  // With no prefix (the auction browser) the faction buttons keep the
  // market-tab-<Faction> test ids the e2e suite selects markets with.
  const factionSwitch = (idPrefix: string) => (
    <div
      className="ms-faction-switch"
      role="group"
      aria-label={t('INSIGHTS_COL_MARKET')}
      title={factionMarketsAvailable ? undefined : t('MARKET_CROSS_FACTION')}
    >
      {HOME_FACTIONS.map((f) => {
        const label = localizeFactionName(f);
        return (
          <button
            key={f}
            type="button"
            aria-pressed={homeFaction === f}
            aria-label={label}
            title={factionMarketsAvailable ? label : `${label} (${t('MARKET_CROSS_FACTION')})`}
            disabled={!factionMarketsAvailable}
            data-testid={idPrefix ? `${idPrefix}faction-${f}` : `market-tab-${f}`}
            className={`ms-faction-btn is-${f.toLowerCase()} ${homeFaction === f ? 'is-active' : ''}`}
            onClick={() => chooseHomeFaction(f)}
          >
            <img
              className="ms-faction-crest"
              src={getItemIconUrl(FACTION_CREST_ICONS[f], 'large')}
              alt=""
              width={40}
              height={40}
            />
          </button>
        );
      })}
    </div>
  );

  const marketTabs = (idPrefix: string, ariaLabel: string) => (
    <div className="ms-market-tabs" role="tablist" aria-label={ariaLabel}>
      {marketChoiceList.map((choice) => {
        const isActive = choice.market === faction;
        return (
          <button
            key={choice.market}
            type="button"
            role="tab"
            aria-selected={isActive}
            data-testid={choice.kind === 'faction'
              ? `${idPrefix}market-home`
              : `${idPrefix}market-tab-${choice.market}`}
            className={`ms-market-tab ${isActive ? 'is-active' : ''}`}
            onClick={() => chooseMarket(choice.market)}
          >
            {choice.label}
          </button>
        );
      })}
    </div>
  );

  if (mobileLayout && !harborAuction) {
    const readyRows = rowsReadyPath === selectedBlockPath ? rows : [];
    const mobileSort = Object.entries(mobileSortOptions).find(([, [field, direction]]) =>
      field === sortBy && direction === sortDir)?.[0] ?? '';
    const mobileCategories = [...eraCategories, { id: 'unclassified', label: t('UNCLASSIFIED') }]
      .map(({ id, label }) => ({ id, label, count: categoryCounts[id] ?? 0 }))
      .filter(({ id, count }) => count > 0 || id === ahCategory);

    return (
      <div className="ms-mobile-root" data-flavor={flavor}>
        <MobileApp
          eraLabel={localizeFlavorShort(flavor)}
          activeFlavor={flavor}
          eras={FLAVOR_IDS.map((id) => ({ id, label: localizeFlavorShort(id) }))}
          onSelectFlavor={(id) => {
            if (isFlavorId(id)) selectFlavor(id);
          }}
          realmLabel={activePartitionLabel}
          regionLabel={regionLabel(activeRegion)}
          activeRegion={activeRegion}
          regions={regionOptions.map((id) => ({ id, label: regionLabel(id) }))}
          onSelectRegion={chooseRegion}
          partitionLabel={partitionLabel}
          realms={partitionOptions.map((p) => ({
            id: p.key,
            label: localizePartitionLabel(p.label),
            count: p.entryCount,
          }))}
          onSelectRealm={choosePartition}
          homeFaction={homeFaction}
          onSelectHomeFaction={chooseHomeFaction}
          factionMarketsAvailable={factionMarketsAvailable}
          market={faction}
          markets={marketChoiceList}
          onSelectMarket={chooseMarket}
          searchQuery={search}
          onSearchChange={(value) => { setSearch(value); setPage(1); }}
          sortBy={mobileSort}
          onSortChange={(key) => {
            const [field, direction] = mobileSortOptions[key];
            setSortBy(field);
            setSortDir(direction);
            setPage(1);
          }}
          rows={readyRows.map((row) => ({
            itemKey: row.itemKey,
            name: row.name,
            quality: row.quality,
            iconUrl: row.iconUrl || getItemIconUrl(row.icon ?? DEFAULT_ITEM_ICON),
            categoryLabel: row.variants
              ? `${localizeCatalogLabel(row.category, lang)} · ${fmt('AH_VARIANTS_COUNT', { count: row.variants.length }).replace(/^\+/, '')}`
              : localizeCatalogLabel(row.category, lang),
            itemLevel: flavor === 'retail' ? row.itemLevel : row.reqLevel ?? row.itemLevel,
            unitPrice: row.minPrice,
            quantity: row.totalQty,
          }))}
          loading={marketLoading || Boolean(snapshotSummary && rowsReadyPath !== selectedBlockPath && !snapshotError)}
          marketError={indexError || snapshotError}
          page={page}
          totalPages={totalPages}
          onPageChange={setPage}
          categories={mobileCategories}
          activeCategory={ahCategory}
          onSelectCategory={(id) => { setAhCategory(id); setAhSubcategory('all'); setPage(1); }}
          activeQuality={qualityFilter}
          onSelectQuality={(q) => { setQualityFilter(q); setPage(1); }}
          onSelectItem={(key) => {
            const item = readyRows.find((row) => row.itemKey === key);
            if (item) openItem(item);
          }}
          activeTab={mobileTab}
          onTabChange={(tab) => { closeItem(); setMobileTab(tab); }}
          shoppingCount={activeListItemCount}
          alertsCount={unreadNotifCount}
          toolsSlot={
            <>
              <LanguageSelect onSelectPreference={handleSelectLanguagePreference} />
              <a
                href="/dv2"
                className="ms-btn ms-btn-ghost ms-btn-xs"
                data-testid="dv2-studio-link"
              >
                DV2
              </a>
              {auth.authenticated && auth.user ? (
                <>
                  <span className="ms-user-pill" data-testid="user-battletag">{auth.user.battletag}</span>
                  <button
                    type="button"
                    className="ms-btn ms-btn-ghost ms-btn-xs"
                    data-testid="logout-btn"
                    onClick={() => void handleLogout()}
                  >
                    {t('HUD_LOG_OUT')}
                  </button>
                </>
              ) : capabilities.oauth ? (
                <a
                  href="/api/auth/login?region=us"
                  className="ms-btn ms-btn-bnet"
                  data-testid="bnet-login-btn"
                >
                  {t('DEAL_LOGIN_BNET')}
                </a>
              ) : null}
            </>
          }
          renderSecondaryTab={() => {
            if (mobileTab === 'shopping') return shoppingPanel;
            if (mobileTab === 'alerts') return alertsPanel;
            if (mobileTab === 'craft') return craftPanel;
            return (
              <MarketAnalyticsPanel
                variant="mobile"
                flavor={flavor}
                eraLabel={localizeFlavorShort(flavor)}
                marketLabel={activePartitionLabel}
                faction={faction}
                analytics={marketAnalytics}
                loading={analyticsLoading || (!activeBlockMeta && marketLoading)}
                error={indexError || analyticsError}
                windowHours={analyticsHours}
                onWindowHoursChange={setAnalyticsHours}
                activeCategory={analyticsCategory}
                onCategoryChange={setAnalyticsCategory}
                onSelectItem={openItem}
                moneyMakers={moneyMakersPanel}
                timing={timingProp}
              />
            );
          }}
        />
        <dialog ref={mobileRealmPicker} className="ms-modal ms-m-realm-picker" aria-labelledby="mobile-realm-title">
          <h2 id="mobile-realm-title">{partitionLabel}</h2>
          <label htmlFor="mobile-edition">{t('GAME_ERA_ARIA')}</label>
          <select id="mobile-edition" className="ms-select" value={flavor} onChange={(event) => {
            if (isFlavorId(event.target.value)) selectFlavor(event.target.value);
          }}>
            {FLAVOR_IDS.map((id) => <option key={id} value={id}>{localizeFlavorShort(id)}</option>)}
          </select>
          <label htmlFor="mobile-region">{t('THEME_PARTITION_REGION')}</label>
          <select id="mobile-region" className="ms-select" value={activeRegion} onChange={(event) => chooseRegion(event.target.value)}>
            {regionOptions.map((id) => <option key={id} value={id}>{regionLabel(id)}</option>)}
          </select>
          <label htmlFor="mobile-market">{partitionLabel}</label>
          <select id="mobile-market" className="ms-select" value={partitionKey} onChange={(event) => choosePartition(event.target.value)}>
            {partitionOptions.map(({ key, label }) => <option key={key} value={key}>{localizePartitionLabel(label)}</option>)}
          </select>
          <button type="button" className="ms-btn ms-btn-primary" onClick={() => mobileRealmPicker.current?.close()}>{t('AH_CLOSE')}</button>
        </dialog>
        {itemDetails}
      </div>
    );
  }

  return (
    <div
      className="ms-shell"
      data-testid="app-shell"
      data-flavor={flavor}
    >
      {!harborAuction && <header ref={headerRef} className="ms-header">
        <div className="ms-header-inner">
          <div className="ms-header-top">
            <div className="ms-brand">
              <div className="ms-era-logo-box">
                <img
                  src={flavorConfig.localLogoFallback}
                  alt={fmt('WEB_AH_LOGO_ALT', { name: flavorConfig.label })}
                  className="ms-era-logo"
                  data-testid="era-logo"
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallbackApplied) {
                      img.dataset.fallbackApplied = '1';
                      img.src = '/assets/blizzard-trademarks/wow-logo.png';
                    }
                  }}
                />
              </div>
              <div className="ms-brand-text">
                <span className="ms-brand-kicker">{themeMeta.eraBadge}</span>
                <h1 className="ms-brand-title">
                  MarketSync — {themeMeta.armoryTitle}
                </h1>
                <span className="ms-brand-sub">{themeMeta.subtitle}</span>
              </div>
            </div>

            {/* One faction choice for the whole site: every tab reads homeFaction. */}
            <div className="ms-header-faction">
              {factionSwitch('')}
            </div>

            <div className="ms-header-actions">
              <div className="ms-header-cta-row">
                <a
                  href={CURSEFORGE_ADDON_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ms-btn ms-btn-curseforge"
                  data-testid="curseforge-download-btn"
                  title={t('DOWNLOAD_TITLE')}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M18.326 9.2045C19.6608 8.4418 21.3999 7.8256 23.5 7.625H16.25L15.1562 5.375H2.5L4.0312 8.1875C5.9062 8.5312 7.2188 9.6875 7.5938 11.4062C5.9062 11.75 4.6562 12.6875 3.9688 14.125H9.1875L10.375 18.625H14.6875L15.8438 14.125H20.0625C19.5312 12.875 18.5938 11.9688 17.25 11.5312C17.4688 10.6562 17.826 9.8608 18.326 9.2045Z" />
                  </svg>
                  <span>{t('DL_ADDON')}</span>
                </a>
                <DataPacksButton />
                <LanguageSelect onSelectPreference={handleSelectLanguagePreference} />
                {harborUrl && (
                  <button type="button" className="ms-btn ms-btn-primary ms-enter-azeroth" onClick={toggleExplore}>
                    {activeTab === 'explore' ? t('PROF_EXIT') : t('HARBOR_MAP_ARIA')}
                  </button>
                )}
              </div>
              <div className="ms-auth-bar">
                <a
                  href="/dv2"
                  className="ms-btn ms-btn-ghost ms-btn-xs"
                  data-testid="dv2-studio-link"
                >
                  DV2
                </a>
                <a
                  href="/azerothexperience/"
                  className="ms-btn ms-btn-ghost ms-btn-xs"
                  data-testid="azeroth-experience-link"
                  title={t('SWITCH_TO_AZEROTH')}
                >
                  {t('SWITCH_TO_AZEROTH')}
                </a>
                {auth.authenticated && auth.user ? (
                <>
                  <span className="ms-user-pill" data-testid="user-battletag">
                    {auth.user.battletag}
                  </span>
                  <button
                    type="button"
                    className="ms-btn ms-btn-ghost ms-btn-xs"
                    data-testid="logout-btn"
                    onClick={() => void handleLogout()}
                  >
                    {t('HUD_LOG_OUT')}
                  </button>
                </>
              ) : capabilities.oauth ? (
                <a
                  href="/api/auth/login?region=us"
                  className="ms-btn ms-btn-bnet"
                  data-testid="bnet-login-btn"
                >
                  {t('DEAL_LOGIN_BNET')}
                </a>
              ) : null}
              </div>
            </div>
          </div>

          <div className="ms-header-nav-row">
            <div
              className="ms-flavor-tabs"
              role="tablist"
              aria-label={t('GAME_ERA_ARIA')}
            >
              {FLAVOR_IDS.map((fId) => {
                const isActive = fId === flavor;

  const isWip = fId === 'anniversary' || fId === 'classicEra';
  return (
                  <button
                    key={fId}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    data-testid={`flavor-tab-${fId}`}
                    className={`ms-flavor-tab ${isActive ? 'is-active' : ''} ${isWip ? 'is-wip' : ''}`}
                    onClick={() => selectFlavor(fId)}
                  >
                    {localizeFlavorShort(fId)}
                  </button>
                );
              })}
            </div>

            <nav className="ms-main-nav" aria-label={t('NAV_WORKSPACE')}>
              <button
                type="button"
                data-testid="nav-auction-house"
                className={`ms-nav-tab ${activeTab === 'ah' ? 'is-active' : ''}`}
                onClick={() => {
                  setActiveTab('ah');
                  closeItem();
                }}
              >
                {t('NAV_AUCTION_HOUSE')}
              </button>
              <button
                type="button"
                data-testid="nav-analytics"
                className={`ms-nav-tab ${activeTab === 'analytics' ? 'is-active' : ''}`}
                onClick={() => {
                  setActiveTab('analytics');
                  closeItem();
                }}
              >
                {t('NAV_ANALYTICS')}
              </button>
              <button
                type="button"
                data-testid="nav-professions"
                className={`ms-nav-tab ${activeTab === 'craft' ? 'is-active' : ''}`}
                onClick={() => { setActiveTab('craft'); closeItem(); }}
              >
                {t('NAV_PROFESSIONS')}
              </button>
              <button
                type="button"
                data-testid="nav-shopping-lists"
                className={`ms-nav-tab ${activeTab === 'lists' ? 'is-active' : ''}`}
                onClick={() => {
                  setActiveTab('lists');
                  closeItem();
                }}
              >
                {t('NAV_SHOPPING_LISTS')}
                <span className="ms-nav-count">{activeListItemCount}</span>
              </button>
              <button
                type="button"
                data-testid="nav-alerts"
                className={`ms-nav-tab ${activeTab === 'alerts' ? 'is-active' : ''}`}
                onClick={() => {
                  setActiveTab('alerts');
                  closeItem();
                }}
              >
                {t('NAV_ALERTS')}
                {unreadNotifCount > 0 && (
                  <span className="ms-nav-count">{unreadNotifCount}</span>
                )}
              </button>
            </nav>
          </div>
        </div>
      </header>}

      <main className="ms-main" inert={harborAuction && Boolean(selectedItem)}>
        {harborUrl && mapOpened && (
          <HarborPanel url={harborUrl} active={activeTab === 'explore'} />
        )}
        {indexError && activeTab !== 'explore' && (
          <div className="ms-alert-error" role="alert">
            {fmt('AH_UNABLE_LOAD_INDEX', { error: indexError })}{' '}
            <button
              type="button"
              className="ms-btn ms-btn-ghost ms-btn-xs"
              onClick={() => void loadIndex()}
            >
              {t('AH_RETRY_BTN')}
            </button>
          </div>
        )}

        {isFullItemPage ? (
          itemAnalyticsPage
        ) : (
        <>
        {activeTab === 'ah' && (
          <>
            <div className="ms-panel ms-controls-bar">
              <div className="ms-field-group">
                <label htmlFor="region-select">{t('THEME_PARTITION_REGION')}</label>
                <select id="region-select" className="ms-select" value={activeRegion} onChange={(e) => chooseRegion(e.target.value)}>
                  {regionOptions.map((id) => <option key={id} value={id}>{regionLabel(id)}</option>)}
                </select>
              </div>
              <div className="ms-field-group ms-field-ruleset">
                <label htmlFor="ruleset-select">{partitionLabel}</label>
                <select
                  id="ruleset-select"
                  data-testid="ruleset-select"
                  className="ms-select"
                  value={partitionKey}
                  onChange={(e) => choosePartition(e.target.value)}
                >
                  {partitionOptions.map((p) => (
                    <option key={p.key} value={p.key}>
                      {flavor === 'forever' || p.label === p.key
                        ? `${localizePartitionLabel(p.label)} (${formatInt(p.entryCount, lang)})`
                        : `${localizePartitionLabel(p.label)} (${p.key}) (${formatInt(p.entryCount, lang)})`}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ms-field-group ms-field-search">
                <label htmlFor="auction-search-input">{t('SEARCH_LABEL')}</label>
                <div className="ms-inline-row">
                  <input
                    id="auction-search-input"
                    data-testid="auction-search-input"
                    type="search"
                    className="ms-input"
                    placeholder={t('SEARCH_PLACEHOLDER')}
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                  />
                  <label
                    className="ms-exact-toggle"
                    title={t('SEARCH_EXACT_TITLE')}
                  >
                    <input
                      type="checkbox"
                      checked={exactMatch}
                      onChange={(e) => {
                        setExactMatch(e.target.checked);
                        setPage(1);
                      }}
                    />
                    <span>{t('SEARCH_EXACT')}</span>
                  </label>
                </div>
              </div>

              <div className="ms-field-group ms-field-levels">
                <label htmlFor="min-level-input">{flavor === 'retail' ? t('LEVEL_ITEM') : t('AH_LEVEL_RANGE')}</label>
                <div className="ms-inline-row">
                  <input
                    id="min-level-input"
                    data-testid="min-level-input"
                    type="number"
                    min={1}
                    max={999}
                    placeholder={t('LEVEL_MIN')}
                    aria-label={t('LEVEL_MIN_ARIA')}
                    className="ms-input ms-input-lvl"
                    value={minLevel}
                    onChange={(e) => {
                      setMinLevel(e.target.value);
                      setPage(1);
                    }}
                  />
                  <span className="ms-lvl-sep">-</span>
                  <input
                    id="max-level-input"
                    data-testid="max-level-input"
                    type="number"
                    min={1}
                    max={999}
                    placeholder={t('LEVEL_MAX')}
                    aria-label={t('LEVEL_MAX_ARIA')}
                    className="ms-input ms-input-lvl"
                    value={maxLevel}
                    onChange={(e) => {
                      setMaxLevel(e.target.value);
                      setPage(1);
                    }}
                  />
                </div>
              </div>

              <div className="ms-field-group">
                <label htmlFor="quality-filter">{t('RARITY')}</label>
                <select
                  id="quality-filter"
                  data-testid="quality-filter"
                  className="ms-select"
                  value={qualityFilter}
                  onChange={(e) => {
                    setQualityFilter(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="all">{t('RARITY_ALL')}</option>
                  <option value="0">{t('RARITY_POOR')}</option>
                  <option value="1">{t('RARITY_COMMON')}</option>
                  <option value="2">{t('RARITY_UNCOMMON')}</option>
                  <option value="3">{t('RARITY_RARE')}</option>
                  <option value="4">{t('RARITY_EPIC')}</option>
                  <option value="5">{t('RARITY_LEGENDARY')}</option>
                </select>
              </div>

              <div className="ms-field-group ms-field-sort">
                <label htmlFor="sort-select">{t('SORT_BY')}</label>
                <div className="ms-inline-row">
                  <select
                    id="sort-select"
                    data-testid="sort-select"
                    className="ms-select"
                    value={sortBy}
                    onChange={(e) => {
                      setSortBy(e.target.value as SortField);
                      setPage(1);
                    }}
                  >
                    <option value="minPrice">{t('SORT_UNIT_PRICE')}</option>
                    <option value="maxPrice">{t('SORT_MAX_PRICE')}</option>
                    <option value="quality">{t('RARITY')}</option>
                    <option value="level">{flavor === 'retail' ? t('SORT_ITEM_LEVEL') : t('SORT_LEVEL')}</option>
                    <option value="totalQty">{t('SORT_AVAILABLE')}</option>
                    <option value="listings">{t('SORT_LISTINGS')}</option>
                    <option value="name">{t('SORT_NAME')}</option>
                    <option value="category">{t('SORT_CATEGORY')}</option>
                  </select>
                  <button
                    type="button"
                    className="ms-btn ms-btn-secondary"
                    aria-label={sortDir === 'asc' ? t('SORT_DIR_ASC') : t('SORT_DIR_DESC')}
                    onClick={() =>
                      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
                    }
                  >
                    {sortDir === 'asc' ? '↑' : '↓'}
                  </button>
                  <button
                    type="button"
                    className="ms-btn ms-btn-ghost"
                    data-testid="reset-filters-btn"
                    onClick={resetAhFilters}
                    disabled={!hasActiveFilters}
                  >
                    {t('AH_RESET')}
                  </button>
                </div>
              </div>
            </div>

          <section className="ms-panel ms-auction-panel" aria-label={t('BROWSER_LABEL')}>
            <div className="ms-market-bar">
              {marketTabs('', t('INSIGHTS_COL_MARKET'))}

              <div className="ms-stats-strip">
                {activeBlockMeta && (
                  <span className="ms-capture-time">
                    <time dateTime={new Date(activeBlockMeta.timestamp * 1000).toISOString()}>
                      {fmt('TIMESTAMP_UPDATED', { date: formatCaptureDate(activeBlockMeta.timestamp * 1000, lang) })}
                    </time>
                  </span>
                )}
                {isSimulated && <span className="ms-badge ms-badge-simulated">{t('SIMULATED')}</span>}
                <button type="button" className="ms-btn ms-btn-ghost ms-btn-xs"
                  title={t('REFRESH_MARKET_TITLE')}
                  disabled={refreshingIndex} onClick={() => void loadIndex()}>
                  {refreshingIndex ? t('GLS_REFRESHING') : t('GLS_REFRESH')}
                </button>
                {indexCheckedAt && (
                  <span className="ms-capture-time">
                    <time data-testid="dataset-checked-at" dateTime={new Date(indexCheckedAt).toISOString()}>
                      {fmt('TIMESTAMP_CHECKED', { date: formatCheckedDate(indexCheckedAt, lang) })}
                    </time>
                  </span>
                )}
                <details className="ms-capture-history" key={flavor}>
                  <summary className="ms-btn ms-btn-ghost ms-btn-xs">{t('HISTORY')}</summary>
                  <div className="ms-capture-menu ms-field-group">
                    <label htmlFor="snapshot-select">{t('MARKET_CAPTURE')}</label>
                    <select id="snapshot-select" className="ms-select" value={archivedBlock?.path ?? ''}
                      onChange={(event) => {
                        setArchivePath(event.target.value);
                        setPage(1);
                        closeItem();
                        event.currentTarget.closest('details')?.removeAttribute('open');
                      }}>
                      <option value="">{t('LATEST_MARKET')}</option>
                      {flavorBlocks.map((block) => (
                        <option key={block.path} value={block.path}>
                          {formatCheckedDate(block.timestamp * 1000, lang)}{block.simulated ? ` · ${t('SIMULATED')}` : ''}
                          {block.isLegacyPath ? ` · ${t('WEB_AH_LEGACY_TAG')}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </details>
              </div>
            </div>

            <div className="ms-ah-workspace">
              {/* Era-Specific In-Game Auction House Category Tree Sidebar */}
              <aside
                className="ms-ah-sidebar"
                aria-label={t('CATEGORIES_ARIA')}
                data-testid="ah-category-sidebar"
                data-expanded={mobileCategoriesOpen}
              >
                <div className="ms-ah-sidebar-head">
                  <span className="ms-category-label">{t('CATEGORIES_LABEL')}</span>
                  <button type="button" className="ms-category-toggle" aria-controls="auction-categories"
                    aria-expanded={mobileCategoriesOpen} onClick={() => setMobileCategoriesOpen((open) => !open)}>
                    {ahCategory === 'all' ? t('CATEGORIES_LABEL') : eraCategories.find((category) => category.id === ahCategory)?.label ?? t('UNCLASSIFIED')}
                  </button>
                  {ahCategory !== 'all' && (
                    <button
                      type="button"
                      className="ms-ah-clear-cat"
                      onClick={() => {
                        setAhCategory('all');
                        setAhSubcategory('all');
                        setPage(1);
                      }}
                    >
                      {t('AH_ALL')}
                    </button>
                  )}
                </div>
                <ul className="ms-ah-cat-list" id="auction-categories">
                  <li>
                    <button
                      type="button"
                      data-testid="ah-category-all"
                      className={`ms-ah-cat-btn ${ahCategory === 'all' ? 'is-active' : ''}`}
                      onClick={() => {
                        setAhCategory('all');
                        setAhSubcategory('all');
                        setPage(1);
                      }}
                    >
                      <span>{t('AHJ_ALL_CATEGORIES')}</span>
                    </button>
                  </li>
                  {[...eraCategories, { id: 'unclassified', label: t('UNCLASSIFIED'), subCategories: [] }].map((cat) => {
                    const isCatActive = ahCategory === cat.id;
                    const count = categoryCounts[cat.id] ?? 0;
                    if (count === 0 && !isCatActive) return null;

  return (
                      <li key={cat.id} className="ms-ah-cat-node">
                        <button
                          type="button"
                          data-testid={`ah-category-${cat.id}`}
                          aria-pressed={isCatActive && ahSubcategory === 'all'}
                          className={`ms-ah-cat-btn ${isCatActive && ahSubcategory === 'all' ? 'is-active' : ''} ${isCatActive ? 'is-expanded' : ''}`}
                          onClick={() => {
                            if (isCatActive && ahSubcategory === 'all') {
                              setAhCategory('all');
                              setAhSubcategory('all');
                            } else {
                              setAhCategory(cat.id);
                              setAhSubcategory('all');
                            }
                            setPage(1);
                          }}
                        >
                          <span>{cat.label}</span>
                          {count > 0 && (
                            <span className="ms-ah-cat-count">{formatInt(count, lang)}</span>
                          )}
                        </button>
                        {isCatActive &&
                          cat.subCategories &&
                          cat.subCategories.length > 0 && (
                            <ul className="ms-ah-subcat-list">
                              {cat.subCategories.map((sub) => {
                                const isSubActive = ahSubcategory === sub.id;
                                const isSubExpanded = isSubActive || Boolean(sub.children?.some((child) => child.id === ahSubcategory));
                                const subCount =
                                  categoryCounts[`${cat.id}:${sub.id}`] ?? 0;
                                if (subCount === 0 && !isSubActive) return null;

  return (
                                  <li key={sub.id}>
                                    <button
                                      type="button"
                                      data-testid={`ah-subcategory-${cat.id}-${sub.id}`}
                                      aria-pressed={isSubActive}
                                      className={`ms-ah-subcat-btn ${isSubActive ? 'is-active' : ''}`}
                                      onClick={() => {
                                        setAhSubcategory(
                                          isSubActive ? 'all' : sub.id,
                                        );
                                        setPage(1);
                                      }}
                                    >
                                      <span>{sub.label}</span>
                                      {subCount > 0 && (
                                        <span className="ms-ah-cat-count">
                                          {formatInt(subCount, lang)}
                                        </span>
                                      )}
                                    </button>
                                    {isSubExpanded && sub.children && sub.children.length > 0 && (
                                      <ul className="ms-ah-subcat-list ms-ah-detail-list">
                                        {sub.children.map((child) => {
                                          const isDetailActive = ahSubcategory === child.id;
                                          const detailCount = categoryCounts[`${cat.id}:${child.id}`] ?? 0;
                                          if (detailCount === 0 && !isDetailActive) return null;
                                          return (
                                            <li key={child.id}>
                                              <button
                                                type="button"
                                                data-testid={`ah-subcategory-${cat.id}-${child.id}`}
                                                aria-pressed={isDetailActive}
                                                className={`ms-ah-subcat-btn ms-ah-detail-btn ${isDetailActive ? 'is-active' : ''}`}
                                                onClick={() => {
                                                  setAhSubcategory(isDetailActive ? sub.id : child.id);
                                                  setPage(1);
                                                }}
                                              >
                                                <span>{child.label}</span>
                                                {detailCount > 0 && (
                                                  <span className="ms-ah-cat-count">{formatInt(detailCount, lang)}</span>
                                                )}
                                              </button>
                                            </li>
                                          );
                                        })}
                                      </ul>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                      </li>
                    );
                  })}
                </ul>
              </aside>

              {/* Main Auction House Browse Table */}
              <div className="ms-ah-results">
                {(flavor === 'anniversary' || flavor === 'classicEra') && (
                  <div className="ms-sticky-note" role="note">
                    <strong>{fmt('AH_LIVE_DATASET_SOON', { flavor: localizeFlavorShort(flavor) })}</strong>
                    {fmt('AH_WORK_IN_PROGRESS_WIP', {
                      era: themeMeta.eraBadge,
                      forever: localizeFlavorShort('forever'),
                      classic: localizeFlavorShort('classic'),
                      retail: localizeFlavorShort('retail'),
                    })}
                  </div>
                )}
                  <div className="ms-table-wrap ms-auction-table-wrap" tabIndex={0} aria-label={t('AH_TABLE_ARIA')}>
                    <table className="ms-table" data-testid="auction-table">
                      <thead>
                        <tr>
                          <th className="ms-col-item">
                            <button
                              type="button"
                              className="ms-th-sort"
                              onClick={() => toggleColumnSort('name', 'asc')}
                            >
                              <span>
                                {flavor === 'retail' ? t('AH_NAME') : t('AH_COL_ITEM')}
                              </span>
                              {sortBy === 'name' && (
                                <span className="ms-sort-arrow">
                                  {sortDir === 'asc' ? '▲' : '▼'}
                                </span>
                              )}
                            </button>
                          </th>
                          <th className="ms-col-lvl">
                            <button
                              type="button"
                              className="ms-th-sort"
                              onClick={() => toggleColumnSort('level', 'desc')}
                            >
                              <span>
                                {flavor === 'retail' ? t('AH_COL_ILVL') : t('AH_LVL')}
                              </span>
                              {sortBy === 'level' && (
                                <span className="ms-sort-arrow">
                                  {sortDir === 'asc' ? '▲' : '▼'}
                                </span>
                              )}
                            </button>
                          </th>
                          <th className="ms-col-cat">
                            <button type="button" className="ms-th-sort" onClick={() => toggleColumnSort('category')}>
                              {t('SORT_CATEGORY')} {sortBy === 'category' && (sortDir === 'asc' ? '▲' : '▼')}
                            </button>
                          </th>
                          <th className="ms-col-price">
                            <button
                              type="button"
                              className="ms-th-sort"
                              onClick={() => toggleColumnSort('minPrice', 'asc')}
                            >
                              <span>
                                {t('SORT_UNIT_PRICE')}
                              </span>
                              {sortBy === 'minPrice' && (
                                <span className="ms-sort-arrow">
                                  {sortDir === 'asc' ? '▲' : '▼'}
                                </span>
                              )}
                            </button>
                          </th>
                          <th className="ms-col-price">
                            <button
                              type="button"
                              className="ms-th-sort"
                              onClick={() => toggleColumnSort('maxPrice', 'asc')}
                            >
                              <span>{t('AH_COL_HIGH_PRICE')}</span>
                              {sortBy === 'maxPrice' && (
                                <span className="ms-sort-arrow">
                                  {sortDir === 'asc' ? '▲' : '▼'}
                                </span>
                              )}
                            </button>
                          </th>
                          <th className="ms-col-qty">
                            <button
                              type="button"
                              className="ms-th-sort"
                              onClick={() => toggleColumnSort('totalQty', 'desc')}
                            >
                              <span>{t('AH_COL_QUANTITY')}</span>
                              {sortBy === 'totalQty' && (
                                <span className="ms-sort-arrow">
                                  {sortDir === 'asc' ? '▲' : '▼'}
                                </span>
                              )}
                            </button>
                          </th>
                          <th className="ms-col-listings">
                            <button
                              type="button"
                              className="ms-th-sort"
                              onClick={() => toggleColumnSort('listings', 'desc')}
                            >
                              <span>{t('AH_COL_LISTINGS')}</span>
                              {sortBy === 'listings' && (
                                <span className="ms-sort-arrow">
                                  {sortDir === 'asc' ? '▲' : '▼'}
                                </span>
                              )}
                            </button>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {(rowsReadyPath === selectedBlockPath ? rows : []).map((row) => {
                          const displayLvl = flavor === 'retail' ? row.itemLevel : row.reqLevel ?? row.itemLevel;
                          const wowheadUrl = getWowheadItemUrl(row.itemId, flavor, row.petSpeciesId, undefined, getActiveLanguage());

  return (
                            <tr
                              key={row.itemKey}
                              className="ms-clickable-row"
                              onClick={() => openItem(row)}
                            >
                              <td className="ms-col-item">
                                <div className="ms-item-cell">
                                  <a className="ms-item-icon-link" href={wowheadUrl} tabIndex={-1}
                                    aria-label={row.name} data-disable-wowhead-touch-tooltip="true"
                                    onClick={(event) => clickItemLink(event, row)}>
                                    <ItemBadge quality={row.quality} category={row.category} isPetCage={row.isPetCage}
                                      icon={row.icon} iconUrl={row.iconUrl} />
                                  </a>
                                  <div className="ms-item-title-cell">
                                    <a className={`ms-item-link ms-item-name ms-quality-text-${row.quality}`}
                                      href={wowheadUrl} data-disable-wowhead-touch-tooltip="true"
                                      onClick={(event) => clickItemLink(event, row)}>
                                      {row.name}
                                    </a>
                                    <span className="ms-muted ms-mono">
                                      {row.isPetCage
                                        ? fmt('AH_PET_CAGE_SUB', { id: row.petSpeciesId ?? 0 })
                                        : `#${row.itemKey}${row.variants ? ` · ${fmt('AH_VARIANTS_COUNT', { count: row.variants.length }).replace(/^\+/, '')}` : ''}`}
                                    </span>
                                  </div>
                                </div>
                              </td>
                              <td className="ms-col-lvl ms-mono">
                                {displayLvl ?? '—'}
                              </td>
                              <td className="ms-col-cat">
                                {localizeCatalogLabel(row.subCategory || row.category, lang)}
                              </td>
                              <td className="ms-col-price">
                                <CopperDisplay copper={row.minPrice} />
                              </td>
                              <td className="ms-col-price">
                                <CopperDisplay copper={row.maxPrice} />
                              </td>
                              <td className="ms-col-qty">
                                {formatInt(row.totalQty, lang)}
                              </td>
                              <td className="ms-col-listings">
                                {formatInt(row.listings, lang)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      {(marketLoading || (snapshotSummary && rowsReadyPath !== selectedBlockPath)) && (
                        <tfoot><tr><td colSpan={7} role="status">{t('AH_LOADING_LISTINGS')}</td></tr></tfoot>
                      )}
                      {snapshotError && (
                        <tfoot><tr><td colSpan={7}><div className="ms-alert-error" role="alert">{snapshotError}</div></td></tr></tfoot>
                      )}
                      {!marketLoading && !snapshotError && rowsReadyPath === selectedBlockPath && rows.length === 0 && (
                        <tfoot><tr><td colSpan={7}>
                          <div className="ms-empty-box" data-testid="empty-market-state" role="status">
                            <p>
                              <strong>{nameLookupPending ? t('AH_LOOKING_UP_NAMES') : t('AH_NO_MATCHING_AUCTIONS')}</strong>{' '}
                              {fmt('AH_FOR_MARKET', { market: `${localizeFlavorShort(flavor)} / ${activePartitionLabel} / ${localizeFactionName(faction)}` })}.
                            </p>
                            <p className="ms-muted">
                              {hasActiveFilters
                                ? t('AH_CLEAR_FILTERS_HINT')
                                : marketEmptyMessage}
                            </p>
                            {currentLookup?.failed && <p className="ms-muted">{t('TOOLTIP_UNAVAILABLE')}</p>}
                          </div>
                        </td></tr></tfoot>
                      )}
                    </table>
                  </div>
              </div>
            </div>

            <div className="ms-pagination">
              <span className="ms-muted">
                {fmt('AH_PAGINATION_SUMMARY', {
                  page: formatInt(page, lang),
                  totalPages: formatInt(totalPages, lang),
                  totalItems: formatInt(totalCount, lang),
                })}
                {marketCapture?.status === 'partial' && ` · ${t('AH_PARTIAL_CAPTURE')}`}
              </span>
              <div className="ms-inline-row">
                <button
                  type="button"
                  className="ms-btn ms-btn-secondary"
                  data-testid="pagination-prev"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  {t('AH_PREV')}
                </button>
                <button
                  type="button"
                  className="ms-btn ms-btn-secondary"
                  data-testid="pagination-next"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  {t('AH_NEXT')}
                </button>
              </div>
            </div>
          </section>
          </>
        )}

        {(activeTab === 'analytics' || activeTab === 'craft') && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div className="ms-panel" style={{ padding: '12px 16px' }}>
              <div className="ms-market-bar" style={{ margin: 0 }}>
                <div className="ms-inline-row" style={{ gap: '12px', flexWrap: 'wrap' }}>
                  <div className="ms-field-group" style={{ flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
                    <label htmlFor="analytics-region-select" style={{ margin: 0 }}>{t('THEME_PARTITION_REGION')}</label>
                    <select id="analytics-region-select" className="ms-select" value={activeRegion} onChange={(e) => chooseRegion(e.target.value)}>
                      {regionOptions.map((id) => <option key={id} value={id}>{regionLabel(id)}</option>)}
                    </select>
                  </div>
                  <div className="ms-field-group" style={{ flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
                    <label htmlFor="analytics-ruleset-select" style={{ margin: 0 }}>{partitionLabel}</label>
                    <select
                      id="analytics-ruleset-select"
                      className="ms-select"
                      value={partitionKey}
                      onChange={(e) => choosePartition(e.target.value)}
                    >
                      {partitionOptions.map((p) => (
                        <option key={p.key} value={p.key}>
                          {flavor === 'forever' || p.label === p.key
                            ? `${localizePartitionLabel(p.label)} (${formatInt(p.entryCount, lang)})`
                            : `${localizePartitionLabel(p.label)} (${p.key}) (${formatInt(p.entryCount, lang)})`}
                        </option>
                      ))}
                    </select>
                  </div>

                  {marketTabs('analytics-', t('INSIGHTS_COL_MARKET'))}
                </div>

                {activeBlockMeta && (
                  <span className="ms-capture-time">
                    {archivedBlock ? t('AN_MODE_DATE') : t('AHJ_LATEST')}{' '}
                    <time dateTime={new Date(activeBlockMeta.timestamp * 1000).toISOString()}>
                      {formatCaptureDate(activeBlockMeta.timestamp * 1000, lang)}
                    </time>
                  </span>
                )}
              </div>
            </div>

            {(flavor === 'anniversary' || flavor === 'classicEra') && (
              <div className="ms-sticky-note" role="note">
                <strong>{fmt('AH_LIVE_DATASET_SOON', { flavor: localizeFlavorShort(flavor) })}</strong>
                {fmt('AH_WORK_IN_PROGRESS_WIP', {
                  era: themeMeta.eraBadge,
                  forever: localizeFlavorShort('forever'),
                  classic: localizeFlavorShort('classic'),
                  retail: localizeFlavorShort('retail'),
                })}
              </div>
            )}

            {isCraftVisible ? craftPanel : <MarketAnalyticsPanel
              variant="desktop"
              flavor={flavor}
              eraLabel={localizeFlavorShort(flavor)}
              marketLabel={activePartitionLabel}
              faction={faction}
              analytics={marketAnalytics}
              loading={analyticsLoading || (!activeBlockMeta && marketLoading)}
              error={indexError || analyticsError}
              windowHours={analyticsHours}
              onWindowHoursChange={setAnalyticsHours}
              activeCategory={analyticsCategory}
              onCategoryChange={setAnalyticsCategory}
              onSelectItem={openItem}
              moneyMakers={moneyMakersPanel}
              timing={timingProp}
            />}
          </div>
        )}

        {activeTab === 'lists' && shoppingPanel}

        {activeTab === 'alerts' && alertsPanel}
        </>
        )}
      </main>

      {!isFullItemPage && itemDetails}

      {!harborAuction && <footer className="ms-footer" data-testid="trademark-footer">
        <p>
          <strong>MarketSyncWeb</strong> — {t('WEB_AH_FOOTER_TAGLINE')} ·{' '}
          <a
            href={CURSEFORGE_ADDON_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="ms-footer-link"
          >
            {t('WEB_AH_FOOTER_DOWNLOAD')} ↗
          </a>
          {' · '}
          <a href="/docs/" className="ms-footer-link" data-testid="footer-docs-link">
            {t('WEB_FOOTER_DOCS')}
          </a>
        </p>
        <p>
          {t('WEB_AH_FOOTER_DISCLAIMER')}
        </p>
      </footer>}
    </div>
  );
}
