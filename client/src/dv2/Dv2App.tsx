import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { FLAVORS, type FactionPartition, type FlavorId } from '@marketsync/shared';
import { AlertsPanel } from '../components/AlertsPanel.js';
import { CraftProfitPanel } from '../components/CraftProfitPanel.js';
import { LanguageSelect } from '../components/LanguageSelect.js';
import { MarketAnalyticsPanel } from '../components/MarketAnalyticsPanel.js';
import { ShoppingListsPanel } from '../components/ShoppingListsPanel.js';
import { localizeFactionName, localizePartitionLabel } from '../i18n/format.js';
import { t, useLanguage } from '../i18n/index.js';
import { buildDeepLink, parseDeepLink } from '../lib/deepLink.js';
import { loadPreparedAnalytics } from '../lib/preparedAnalytics.js';
import { selectHistoryBlocks, type HistoryHours } from '../lib/priceHistory.js';
import { snapshotClient, type EnrichedAuctionRow, type MarketAnalyticsPayload } from '../lib/snapshotClient.js';
import { AuctionPage, Change, versusTypical } from './AuctionPage.js';
import { Dashboard } from './Dashboard.js';
import { HoverTooltip, ItemButtons, ItemHoverContext, ItemName, ItemStats, PriceChart, TooltipCard, money, useItemsByKey, useRows, type HoveredItem, type ItemActions } from './items.js';
import { ModuleGuide } from './ModuleGuide.js';
import type { Example } from './moduleExamples.js';
import { DataDocs } from './DataDocs.js';
import { ModuleLibrary } from './ModuleLibrary.js';
import { loadModules, safeMode } from './moduleV1.js';
import { PANEL_WIDTHS, loadPanelSettings, savePanelSettings, type Dv2PanelSettings } from './panelSettings.js';
import { DEFAULT_DV2_PRESETS, loadLocalDraft, saveLocalDraft, type Dv2DashboardLayout } from './layoutSchema.js';
import { useDv2Account } from './useDv2Account.js';
import { useDv2Market, type Dv2Market } from './useDv2Market.js';
import '../styles/dv2.css';

type Page = 'ah' | 'item' | 'analytics' | 'craft' | 'lists' | 'alerts' | 'dash' | 'modules' | 'account' | 'data' | 'coding';

const PAGE_LABELS = {
  ah: 'NAV_AUCTION_HOUSE', item: 'AH_COL_ITEM', analytics: 'NAV_ANALYTICS', craft: 'NAV_PROFESSIONS',
  lists: 'NAV_SHOPPING_LISTS', alerts: 'NAV_ALERTS', dash: 'DV2_DASHBOARD', modules: 'DV2_MODULES', account: 'DV2_ACCOUNT', data: 'DV2_API', coding: 'DV2_GUIDE',
} as const;
const MARKET_PAGES: Page[] = ['ah', 'item', 'analytics', 'craft'];
const OWN_PAGES: Page[] = ['lists', 'alerts', 'dash', 'modules', 'account', 'data', 'coding'];
const PHONE_PAGES: Page[] = ['ah', 'analytics', 'craft', 'dash', 'account'];
const FLAVOR_BAR: Array<[FlavorId, string, string]> = [
  ['retail', 'Retail', '#f4c95d'],
  ['forever', 'Forever', '#e4e4e7'],
  ['classicEra', 'Classic', '#c8a15c'],
  ['anniversary', 'TBC', '#5fd35f'],
  ['classic', 'Mists', '#3fbf9f'],
];
const WATCH_KEY = 'marketsync_dv2_watch:';

function loadWatch(flavor: FlavorId): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(WATCH_KEY + flavor) ?? '[]');
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function AnalyticsPage({ market, onSelect }: { market: Dv2Market; onSelect: (row: EnrichedAuctionRow) => void }) {
  const [hours, setHours] = useState<HistoryHours>(24);
  const [category, setCategory] = useState('all');
  const [state, setState] = useState<{ key: string; data: MarketAnalyticsPayload | null; error?: string }>();
  const { block, blocks, path, flavor, partitionKey, faction } = market;
  const key = JSON.stringify([path, partitionKey, faction, hours, category]);

  useEffect(() => {
    if (!block) return;
    const controller = new AbortController();
    void loadPreparedAnalytics(block, partitionKey, faction, hours, category, controller.signal)
      .then((prepared) => prepared ?? snapshotClient.computeMarketAnalytics({
        currentPath: path, flavor, blocks: selectHistoryBlocks(blocks, block, hours),
        partitionKey, faction, ahCategory: category,
      }, controller.signal))
      .then((data) => { if (!controller.signal.aborted) setState({ key, data }); })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setState({ key, data: null, error: err instanceof Error ? err.message : t('WEB_AH_ERR_ANALYTICS') });
      });
    return () => controller.abort();
  }, [key, block]);

  const current = state?.key === key ? state : undefined;
  return (
    <MarketAnalyticsPanel
      variant={window.matchMedia('(max-width: 640px)').matches ? 'mobile' : 'desktop'}
      flavor={flavor}
      eraLabel={FLAVORS[flavor].shortLabel}
      marketLabel={`${partitionKey} · ${localizeFactionName(faction)}`}
      faction={faction}
      analytics={current?.data ?? null}
      loading={!current}
      error={current?.error ?? null}
      windowHours={hours}
      onWindowHoursChange={setHours}
      activeCategory={category}
      onCategoryChange={setCategory}
      onSelectItem={onSelect}
    />
  );
}

function CommandSearch({ market, onPick, onClose }: { market: Dv2Market; onPick: (row: EnrichedAuctionRow) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const { rows } = useRows(market, { search: query, pageSize: 8 });
  return (
    <div className="ms-dv2-overlay" onClick={onClose}>
      <div className="ms-dv2-card" role="dialog" aria-label={t('DV2_JUMP')} onClick={(e) => e.stopPropagation()}>
        <input autoFocus type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('DV2_JUMP')} aria-label={t('DV2_JUMP')}
          onKeyDown={(e) => { if (e.key === 'Enter' && rows[0]) onPick(rows[0]); }} />
        {rows.map((row) => (
          <button key={row.itemKey} type="button" className="ms-dv2-result" onClick={() => onPick(row)}>
            <ItemName row={row} />{money(row.minPrice)}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Dv2App() {
  const lang = useLanguage();
  const route = useMemo(() => parseDeepLink(window.location.pathname), []);
  const [flavor, setFlavor] = useState<FlavorId>(route?.flavor ?? 'forever');
  const [region, setRegion] = useState('us');
  const [wantedPartition, setPartition] = useState<string>(route?.ruleset ?? 'pvp');
  const [wantedFaction, setFaction] = useState<FactionPartition>(route?.faction ?? 'Alliance');
  const [page, setPage] = useState<Page>(() => {
    const asked = new URLSearchParams(window.location.search).get('page');
    if (asked && Object.hasOwn(PAGE_LABELS, asked)) return asked as Page;
    return route?.action === 'item' ? 'item' : route?.action === 'analytics' ? 'analytics' : 'ah';
  });
  const [itemKey, setItemKey] = useState<string | null>(route?.itemKey ?? null);
  const [drawer, setDrawer] = useState(false);
  const [command, setCommand] = useState(false);
  const [panel, setPanel] = useState(loadPanelSettings);
  const changePanel = (next: Partial<Dv2PanelSettings>) => {
    const updated = { ...panel, ...next };
    setPanel(updated);
    savePanelSettings(updated);
  };
  const [hovered, setHovered] = useState<HoveredItem | null>(null);
  useEffect(() => {
    // Scrolling or clicking moves things from under the tooltip.
    const hide = () => setHovered(null);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('pointerdown', hide, true);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('pointerdown', hide, true);
    };
  }, []);
  // Statistics cost a day of snapshots, so phones only load them when a view needs them.
  const [compact] = useState(() => window.matchMedia('(max-width: 640px)').matches);
  const wantsStats = !compact || drawer || page === 'item' || page === 'dash' || page === 'modules' || page === 'craft';
  const market = useDv2Market({ flavor, region, partitionKey: wantedPartition, faction: wantedFaction }, wantsStats);
  const account = useDv2Account({
    flavor, partitionKey: market.partitionKey, faction: market.faction,
    onMarket: (nextFlavor, partition, nextFaction) => { setFlavor(nextFlavor); setPartition(partition); setFaction(nextFaction); },
  });

  const scope = account.auth.user?.battletag ? (account.auth.user.id ?? account.auth.user.battletag) : 'guest';
  const [layout, setLayout] = useState<Dv2DashboardLayout>(() => loadLocalDraft('guest') ?? DEFAULT_DV2_PRESETS.overview);
  useEffect(() => { setLayout(loadLocalDraft(scope) ?? loadLocalDraft('guest') ?? DEFAULT_DV2_PRESETS.overview); }, [scope]);
  const saveLayout = (next: Dv2DashboardLayout) => {
    const updated = { ...next, updatedAt: Date.now() };
    if (!saveLocalDraft(scope, updated)) return false;
    setLayout(updated);
    return true;
  };

  const [watch, setWatch] = useState(() => loadWatch(flavor));
  useEffect(() => { setWatch(loadWatch(flavor)); }, [flavor]);
  const toggleWatch = (row: EnrichedAuctionRow) => {
    const next = watch.includes(row.itemKey) ? watch.filter((k) => k !== row.itemKey) : [...watch, row.itemKey].slice(-50);
    setWatch(next);
    try {
      localStorage.setItem(WATCH_KEY + flavor, JSON.stringify(next));
    } catch {
      // Storage can be full or blocked; the list then lasts for this visit.
    }
  };

  const selected = useItemsByKey(market, itemKey ? [itemKey] : [])[0];
  const actions: ItemActions = {
    isWatched: (row) => watch.includes(row.itemKey),
    toggleWatch,
    addToList: (row) => { account.addToList(row); go('lists'); },
    addAlert: () => go('alerts'),
  };

  const [example, setExample] = useState<Example>();
  function go(next: Page) {
    setExample(undefined);
    setPage(next);
    setDrawer(false);
  }
  // Picking the open item again closes its panel.
  const select = (row: EnrichedAuctionRow) => { setDrawer(!(drawer && itemKey === row.itemKey)); setItemKey(row.itemKey); };
  const jump = (row: EnrichedAuctionRow) => { setItemKey(row.itemKey); setCommand(false); go('item'); };

  // Keep the address shareable.
  useEffect(() => {
    const action = page === 'item' && itemKey ? 'item' : page === 'analytics' ? 'analytics' : 'ah';
    const link = buildDeepLink({
      basePath: '/dv2', action, flavor, ruleset: market.partitionKey, faction: market.faction,
      ...(action === 'item' ? { itemKey: itemKey! } : {}),
    });
    const extra = page === 'ah' || page === 'analytics' || page === 'item' ? '' : `?page=${page}`;
    window.history.replaceState(null, '', link + extra + (safeMode() ? (extra ? '&' : '?') + 'safe=1' : ''));
  }, [page, itemKey, flavor, market.partitionKey, market.faction]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommand(true);
      } else if (e.key === 'Escape') {
        setCommand(false);
        setDrawer(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const user = account.auth.authenticated ? account.auth.user : undefined;
  const loginButton = !user && account.capabilities.oauth ? (
    <a href={`/api/auth/login?region=${market.region}&redirect=%2Fdv2`} className="ms-dv2-btn is-bnet" data-testid="bnet-login-btn">{t('DEAL_LOGIN_BNET')}</a>
  ) : null;
  const azeroth = `/azerothexperience/?flavor=${encodeURIComponent(flavor)}&realm=${encodeURIComponent(market.partitionKey)}&market=${encodeURIComponent(market.faction.toLowerCase())}`;
  const navButton = (id: Page) => (
    <button key={id} type="button" className={page === id ? 'is-on' : ''} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)} data-testid={`dv2-nav-${id}`}>
      {t(PAGE_LABELS[id])}
    </button>
  );
  const marketPickers = (
    <>
      <select value={market.region} onChange={(e) => setRegion(e.target.value)} aria-label={t('THEME_PARTITION_REGION')} data-testid="dv2-region-select">
        {market.regions.map((id) => <option key={id} value={id}>{id.toUpperCase()}</option>)}
      </select>
      <select value={market.partitionKey} onChange={(e) => setPartition(e.target.value)} aria-label={t('THEME_PARTITION_RULESET')} data-testid="dv2-partition-select">
        {market.partitions.map((p) => <option key={p.key} value={p.key}>{localizePartitionLabel(p.label)}</option>)}
      </select>
      <select value={market.faction} onChange={(e) => setFaction(e.target.value as FactionPartition)} aria-label={t('WEB_MISC_FACTION')} data-testid="dv2-faction-select">
        {market.factions.map((f) => <option key={f} value={f}>{localizeFactionName(f)}</option>)}
      </select>
    </>
  );

  const itemSide = selected && (
    <>
      <div className="ms-dv2-between">
        <ItemName row={selected} />
        <button type="button" className="ms-dv2-btn" aria-label={t('AH_CLOSE')} onClick={() => setDrawer(false)}>✕</button>
      </div>
      <div className="ms-dv2-between"><span>{money(selected.minPrice)}</span><Change value={versusTypical(selected, market)} /></div>
      {panel.tooltip && <TooltipCard market={market} row={selected} />}
      {panel.chart && <div className="ms-dv2-card"><PriceChart market={market} row={selected} /></div>}
      {panel.stats && <div className="ms-dv2-card"><ItemStats market={market} row={selected} /></div>}
      <ItemButtons market={market} row={selected} actions={actions} />
      <button type="button" className="ms-dv2-btn is-on" onClick={() => go('item')}>{t('DV2_FULL_ITEM')} →</button>
    </>
  );

  const content = () => {
    switch (page) {
      case 'ah':
        return <AuctionPage market={market} selectedKey={drawer ? itemKey : null} onSelect={select} />;
      case 'item':
        return selected ? (
          <>
            <div className="ms-dv2-between ms-dv2-toolbar">
              <button type="button" className="ms-dv2-btn" onClick={() => go('ah')}>← {t('NAV_AUCTION_HOUSE')}</button>
              <ItemName row={selected} />
              <ItemButtons market={market} row={selected} actions={actions} />
            </div>
            <div className="ms-dv2-two">
              <TooltipCard market={market} row={selected} />
              <div className="ms-dv2-card"><h3>{t('DV2_PRICE_HISTORY')}</h3><PriceChart market={market} row={selected} /></div>
              <div className="ms-dv2-card"><h3>{t('DV2_M_STAT')}</h3><ItemStats market={market} row={selected} /></div>
            </div>
          </>
        ) : (
          <button type="button" className="ms-dv2-btn" onClick={() => setCommand(true)}>{t('DV2_JUMP')}</button>
        );
      case 'analytics':
        return <AnalyticsPage market={market} onSelect={select} />;
      case 'craft':
        return <CraftProfitPanel flavor={flavor} path={market.path} partitionKey={market.partitionKey} faction={market.faction} marketStats={market.stats} />;
      case 'lists':
        return <ShoppingListsPanel {...account.listsProps} />;
      case 'alerts':
        return <AlertsPanel {...account.alertsProps} initialItemKey={itemKey ?? undefined} />;
      case 'dash':
        return (
          <Dashboard modules={loadModules(scope)} layout={layout} onChange={saveLayout} onReset={(preset) => saveLayout(DEFAULT_DV2_PRESETS[preset])}
            onOpenModules={() => go('modules')} market={market} watchKeys={watch} list={account.activeList} onSelect={select} />
        );
      case 'data':
        return <DataDocs />;
      case 'coding':
        return <ModuleGuide tryExample={item => { go('modules'); setExample(item); }} />;
      case 'modules':
        return <ModuleLibrary initial={example} key={scope} scope={scope} market={market} layout={layout}
          onSave={next => { if (!saveLayout(next)) return false; go('dash'); return true; }} />;
      case 'account':
        return (
          <div className="ms-dv2-two">
            <div className="ms-dv2-card">
              <h3>Battle.net</h3>
              {user ? (
                <>
                  <p><b data-testid="user-battletag">{user.battletag}</b></p>
                  <button type="button" className="ms-dv2-btn" onClick={() => void account.logout()}>{t('DV2_LOGOUT')}</button>
                </>
              ) : loginButton}
            </div>
            <div className="ms-dv2-card ms-dv2-panel-settings" data-testid="dv2-panel-settings">
              <h3>{t('DV2_PANEL')}</h3>
              <label className="ms-dv2-wide-only">
                <select value={panel.mode} onChange={(e) => changePanel({ mode: e.target.value as Dv2PanelSettings['mode'] })} aria-label={t('DV2_PANEL')}>
                  <option value="overlay">{t('DV2_PANEL_OVERLAY')}</option>
                  <option value="side">{t('DV2_PANEL_SIDE')}</option>
                </select>
              </label>
              <label className="ms-dv2-wide-only">{t('DV2_PANEL_WIDTH')}
                <select value={panel.width} onChange={(e) => changePanel({ width: e.target.value as Dv2PanelSettings['width'] })}>
                  <option value="small">{t('DV2_W_SMALL')}</option>
                  <option value="medium">{t('DV2_W_MEDIUM')}</option>
                  <option value="large">{t('DV2_W_LARGE')}</option>
                </select>
              </label>
              {([['tooltip', 'DV2_TOOLTIP'], ['chart', 'DV2_M_CHART'], ['stats', 'DV2_M_STAT']] as const).map(([key, label]) => (
                <label key={key} className="ms-dv2-check">
                  <input type="checkbox" checked={panel[key]} onChange={(e) => changePanel({ [key]: e.target.checked })} />
                  {t(label)}
                </label>
              ))}
            </div>
            <div className="ms-dv2-card"><h3>{t('LANGUAGE_LABEL')}</h3><LanguageSelect /></div>
            <div className="ms-dv2-card">
              <h3>MarketSync</h3>
              <p><a href="/">{t('DV2_CLASSIC_SITE')}</a></p>
              <div className="ms-dv2-row ms-dv2-phone-only">{marketPickers}</div>
              <div className="ms-dv2-row ms-dv2-phone-only ms-dv2-phone-links">{(['lists', 'alerts', 'modules'] as Page[]).map(navButton)}</div>
              <p className="ms-dv2-phone-only"><a href={azeroth}>{t('SWITCH_TO_AZEROTH_SHORT')} ↗</a></p>
            </div>
          </div>
        );
    }
  };

  return (
    <ItemHoverContext.Provider value={setHovered}>
    <div className="ms-dv2-root" data-flavor={flavor} lang={lang.slice(0, 2)} data-testid="dv2-app-shell">
      <div className="ms-dv2-flavors" data-testid="dv2-flavor-bar">
        <b>WOW</b>
        {FLAVOR_BAR.map(([id, label, color]) => (
          <button key={id} type="button" className={flavor === id ? 'is-on' : ''} aria-pressed={flavor === id}
            onClick={() => { setFlavor(id); setItemKey(null); setDrawer(false); }} data-testid={`dv2-flavor-${id}`}>
            <i style={{ borderColor: color, color }}>W</i>{label}
          </button>
        ))}
      </div>

      <div className="ms-dv2-body">
        <aside className="ms-dv2-side">
          <a href="/dv2" className="ms-dv2-logo"><span>M</span>MarketSync</a>
          <button type="button" className="ms-dv2-btn ms-dv2-jump" onClick={() => setCommand(true)}>{t('DV2_JUMP')}<kbd>Ctrl K</kbd></button>
          {marketPickers}
          <nav aria-label={t('NAV_WORKSPACE')}>{MARKET_PAGES.map(navButton)}</nav>
          <nav aria-label={t('DV2_ACCOUNT')} className="ms-dv2-own">{OWN_PAGES.map(navButton)}</nav>
          <div className="ms-dv2-side-foot">
            <a href={azeroth} className="ms-dv2-btn" data-testid="azeroth-experience-link">{t('SWITCH_TO_AZEROTH_SHORT')} ↗</a>
            {user ? (
              <button type="button" className="ms-dv2-btn" onClick={() => go('account')}><b>{user.battletag}</b></button>
            ) : loginButton}
          </div>
        </aside>

        <main className="ms-dv2-main">
          <header className="ms-dv2-top">
            <h1>{t(PAGE_LABELS[page])}</h1>
            <span className="ms-dv2-muted">{FLAVORS[flavor].shortLabel} · {localizeFactionName(market.faction)}</span>
            <button type="button" className="ms-dv2-btn" onClick={() => setCommand(true)} data-testid="dv2-search-btn">{t('SEARCH_LABEL')}</button>
            <button type="button" className="ms-dv2-btn ms-dv2-help" onClick={() => go('data')} aria-label={t('DV2_API')} title={t('DV2_API')} data-testid="dv2-help-btn">?</button>
          </header>
          <div className="ms-dv2-page" key={page}>
            {market.error && <p className="ms-dv2-down" role="alert">{market.error}</p>}
            {content()}
          </div>
        </main>

        {drawer && selected && page !== 'item' && <aside className={`ms-dv2-drawer is-${panel.mode}`} style={{ '--dv2-panel': `${PANEL_WIDTHS[panel.width]}px` } as CSSProperties} data-testid="dv2-item-drawer">{itemSide}</aside>}
      </div>

      <nav className="ms-dv2-tabs" aria-label={t('NAV_WORKSPACE')}>{PHONE_PAGES.map(navButton)}</nav>
      {command && <CommandSearch market={market} onPick={jump} onClose={() => setCommand(false)} />}
      {hovered && <HoverTooltip key={hovered.row.itemKey} market={market} hovered={hovered} />}
    </div>
    </ItemHoverContext.Provider>
  );
}

export default Dv2App;
