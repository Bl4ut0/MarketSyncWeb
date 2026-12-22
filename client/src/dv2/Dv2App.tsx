import { useEffect, useMemo, useState } from 'react';
import {
  FLAVOR_IDS,
  FLAVORS,
  parseDatasetIndex,
  type DatasetIndex,
  type FactionPartition,
  type FlavorId,
} from '@marketsync/shared';
import { CopperDisplay } from '../components/CopperDisplay.js';
import { formatInt } from '../i18n/format.js';
import { getActiveLanguage, t } from '../i18n/index.js';
import { fetchAuthMe, fetchCapabilities, fetchDatasetIndexRaw } from '../lib/api.js';
import type { EnrichedAuctionRow } from '../lib/auctionRows.js';
import { parseDeepLink } from '../lib/deepLink.js';
import { snapshotClient } from '../lib/snapshotClient.js';
import { toDv2PriceQuote } from './dataBridge.js';
import {
  DEFAULT_DV2_PRESETS,
  DV2_WIDGET_TYPES,
  loadLocalDraft,
  saveLocalDraft,
  validateDv2Layout,
  type Dv2DashboardLayout,
  type Dv2WidgetConfig,
  type Dv2WidgetType,
} from './layoutSchema.js';
import { BID_SEPARATED_AFTER_UNIX, DV2_SDK_CHANNEL, DV2_SDK_VERSION } from './sdkTypes.js';
import '../styles/dv2.css';

interface AuthUser {
  id: string;
  battletag: string;
}

const WIDGET_LABELS: Record<Dv2WidgetType, string> = {
  'kpi-summary': 'Market KPIs',
  'auction-table': 'Auction Listings',
  'bid-watch': 'Bid-Only Watch',
  'market-analytics': 'Analytics Snapshot',
  'money-makers': 'Money Makers',
  'craft-profit': 'Craft Profit',
  'custom-transform': 'Custom Transform Slot',
};

const COL_SPAN_STEPS = [4, 6, 8, 12] as const;

export function Dv2App() {
  const lang = getActiveLanguage();
  const initialRoute = useMemo(() => parseDeepLink(window.location.pathname), []);

  const [flavor, setFlavor] = useState<FlavorId>(initialRoute?.flavor ?? 'forever');
  const [region, setRegion] = useState<'us' | 'eu' | 'kr' | 'tw'>('us');
  const [partitionKey, setPartitionKey] = useState<string>(initialRoute?.ruleset ?? 'pvp');
  const [faction, setFaction] = useState<FactionPartition>(initialRoute?.faction ?? 'Alliance');

  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [oauthEnabled, setOauthEnabled] = useState(false);

  const [datasetIndex, setDatasetIndex] = useState<DatasetIndex | null>(null);
  const [rows, setRows] = useState<EnrichedAuctionRow[]>([]);
  const [bidRows, setBidRows] = useState<EnrichedAuctionRow[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scopeKey = authUser?.id ?? 'guest';
  const [layout, setLayout] = useState<Dv2DashboardLayout>(() => loadLocalDraft('guest') ?? DEFAULT_DV2_PRESETS.overview);
  const [editing, setEditing] = useState(false);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [jsonText, setJsonText] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Load auth session + capabilities (shares the same ms_session cookie as / and /azerothexperience/).
  useEffect(() => {
    let active = true;
    void Promise.all([
      fetchAuthMe().catch(() => null),
      fetchCapabilities().catch(() => null),
    ]).then(([me, caps]) => {
      if (!active) return;
      if (me?.authenticated && me.user) {
        const uid = me.user.id ?? me.user.battletag;
        setAuthUser({ id: uid, battletag: me.user.battletag });
        const saved = loadLocalDraft(uid);
        if (saved) setLayout(saved);
      }
      setOauthEnabled(Boolean(caps?.oauth));
    });
    return () => { active = false; };
  }, []);

  // Load shared dataset index.
  useEffect(() => {
    let active = true;
    void fetchDatasetIndexRaw()
      .then((raw) => {
        if (!active) return;
        setDatasetIndex(parseDatasetIndex(raw));
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load dataset index');
      });
    return () => { active = false; };
  }, []);

  const latestBlock = useMemo(() => {
    if (!datasetIndex) return null;
    const regionMap = datasetIndex.latestLiveByFlavorRegion?.[flavor];
    return regionMap?.[region] ?? datasetIndex.latestLiveByFlavor[flavor] ?? datasetIndex.latestByFlavor[flavor] ?? null;
  }, [datasetIndex, flavor, region]);

  const bidSeparated = Boolean(latestBlock && latestBlock.timestamp >= BID_SEPARATED_AFTER_UNIX);

  // Load live rows from the shared snapshotWorker + IndexedDB cache (marketsync_web_cache_v1).
  useEffect(() => {
    if (!latestBlock) return;
    let active = true;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const summary = await snapshotClient.loadSnapshot(latestBlock.path, flavor);
        if (!active) return;
        const partKeys = summary.partitions.map((p) => p.key);
        const resolvedPart = partKeys.includes(partitionKey) ? partitionKey : (partKeys[0] ?? 'pvp');
        const partObj = summary.partitions.find((p) => p.key === resolvedPart);
        const factions = partObj?.factions ?? [];
        const resolvedFaction = factions.includes(faction) ? faction : ((factions[0] as FactionPartition | undefined) ?? 'Alliance');
        if (resolvedPart !== partitionKey) setPartitionKey(resolvedPart);
        if (resolvedFaction !== faction) setFaction(resolvedFaction);

        const [listingRes, bidScanRes] = await Promise.all([
          snapshotClient.queryEntries({
            path: latestBlock.path,
            flavor,
            locale: lang,
            partitionKey: resolvedPart,
            faction: resolvedFaction,
            search: search.trim(),
            quality: 'all',
            sortBy: 'minPrice',
            sortDir: 'asc',
            page: 1,
            pageSize: 30,
          }),
          snapshotClient.queryEntries({
            path: latestBlock.path,
            flavor,
            locale: lang,
            partitionKey: resolvedPart,
            faction: resolvedFaction,
            search: '',
            quality: 'all',
            sortBy: 'totalQty',
            sortDir: 'desc',
            page: 1,
            pageSize: 200,
          }),
        ]);
        if (!active) return;
        setRows(listingRes.rows);
        setTotalItems(listingRes.totalCount);
        setBidRows(bidScanRes.rows.filter((r) => (r.bidMinPrice ?? 0) > 0).slice(0, 25));
      } catch (err: unknown) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load snapshot');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [latestBlock, flavor, partitionKey, faction, search, lang]);

  const persistLayout = (next: Dv2DashboardLayout, notice?: string) => {
    const updated: Dv2DashboardLayout = { ...next, updatedAt: Date.now() };
    setLayout(updated);
    saveLocalDraft(scopeKey, updated);
    if (notice) setStatusMsg(notice);
  };

  const applyPreset = (presetKey: keyof typeof DEFAULT_DV2_PRESETS) => {
    persistLayout(DEFAULT_DV2_PRESETS[presetKey], `Loaded preset: ${DEFAULT_DV2_PRESETS[presetKey].title}`);
  };

  const addWidget = (type: Dv2WidgetType) => {
    const id = `w-${type}-${Date.now().toString(36)}`;
    const widget: Dv2WidgetConfig = {
      id,
      type,
      title: WIDGET_LABELS[type],
      colSpan: type === 'kpi-summary' ? 12 : 6,
    };
    persistLayout({ ...layout, widgets: [...layout.widgets, widget] }, `Added ${WIDGET_LABELS[type]}`);
  };

  const removeWidget = (id: string) => {
    persistLayout({ ...layout, widgets: layout.widgets.filter((w) => w.id !== id) });
  };

  const moveWidget = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= layout.widgets.length) return;
    const next = [...layout.widgets];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item!);
    persistLayout({ ...layout, widgets: next });
  };

  const cycleSpan = (id: string) => {
    const next = layout.widgets.map((w) => {
      if (w.id !== id) return w;
      const curIdx = COL_SPAN_STEPS.indexOf(w.colSpan as (typeof COL_SPAN_STEPS)[number]);
      const nextSpan = COL_SPAN_STEPS[(curIdx + 1) % COL_SPAN_STEPS.length]!;
      return { ...w, colSpan: nextSpan };
    });
    persistLayout({ ...layout, widgets: next });
  };

  const openJsonEditor = () => {
    setJsonText(JSON.stringify(layout, null, 2));
    setJsonOpen((open) => !open);
  };

  const applyJsonLayout = () => {
    try {
      const parsed: unknown = JSON.parse(jsonText);
      const result = validateDv2Layout(parsed);
      if (!result.ok) {
        setStatusMsg(`Invalid layout: ${result.error}`);
        return;
      }
      persistLayout(result.layout, 'Layout JSON applied & saved locally.');
      setJsonOpen(false);
    } catch {
      setStatusMsg('Invalid JSON syntax.');
    }
  };

  const renderWidgetBody = (widget: Dv2WidgetConfig) => {
    switch (widget.type) {
      case 'kpi-summary':
        return (
          <div className="ms-dv2-kpis">
            <div className="ms-dv2-kpi">
              <div className="ms-dv2-kpi-label">Active Market</div>
              <div className="ms-dv2-kpi-value">{FLAVORS[flavor].shortLabel} · {partitionKey} · {faction}</div>
            </div>
            <div className="ms-dv2-kpi">
              <div className="ms-dv2-kpi-label">Items Matched</div>
              <div className="ms-dv2-kpi-value">{formatInt(totalItems, lang)}</div>
            </div>
            <div className="ms-dv2-kpi">
              <div className="ms-dv2-kpi-label">Bid-Only Sighted</div>
              <div className="ms-dv2-kpi-value">{formatInt(bidRows.length, lang)}</div>
            </div>
            <div className="ms-dv2-kpi">
              <div className="ms-dv2-kpi-label">Price Separation</div>
              <div className="ms-dv2-kpi-value">
                <span className={`ms-dv2-badge ${bidSeparated ? 'is-ok' : 'is-warn'}`}>
                  {bidSeparated ? 'Buyout / Bid Split' : 'Legacy Mixed'}
                </span>
              </div>
            </div>
          </div>
        );

      case 'bid-watch':
        if (bidRows.length === 0) {
          return (
            <div className="ms-dv2-empty">
              {loading
                ? 'Loading live snapshot…'
                : 'No bid-only listings detected in the top 200 items for this market.'}
            </div>
          );
        }
        return (
          <table className="ms-dv2-table" data-testid="dv2-bid-watch-table">
            <thead>
              <tr>
                <th>{t('AH_COL_ITEM')}</th>
                <th className="is-num">{t('AH_BUYOUT')}</th>
                <th className="is-num">{t('AH_BID')}</th>
                <th className="is-num">{t('INSIGHTS_COL_LISTED')}</th>
              </tr>
            </thead>
            <tbody>
              {bidRows.map((row) => {
                const quote = toDv2PriceQuote(row, latestBlock?.timestamp ?? 0, row.name);
                return (
                  <tr key={row.itemKey}>
                    <td>{row.name}</td>
                    <td className="is-num">
                      {quote.buyoutMin !== null ? <CopperDisplay copper={quote.buyoutMin} /> : '—'}
                    </td>
                    <td className="is-num">
                      {quote.bidMin !== null ? <CopperDisplay copper={quote.bidMin} /> : '—'}
                    </td>
                    <td className="is-num">{formatInt(quote.bidQty, lang)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        );

      case 'auction-table':
        return (
          <>
            <div style={{ marginBottom: 10 }}>
              <input
                type="search"
                className="ms-dv2-input"
                style={{ width: '100%', maxWidth: 320 }}
                placeholder="Filter items…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                data-testid="dv2-search-input"
              />
            </div>
            {rows.length === 0 ? (
              <div className="ms-dv2-empty">{loading ? 'Loading live snapshot…' : 'No matching items.'}</div>
            ) : (
              <table className="ms-dv2-table" data-testid="dv2-auction-table">
                <thead>
                  <tr>
                    <th>{t('AH_COL_ITEM')}</th>
                    <th className="is-num">{t('AH_BUYOUT')}</th>
                    <th className="is-num">{t('AH_BID')}</th>
                    <th className="is-num">{t('INSIGHTS_COL_LISTED')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const quote = toDv2PriceQuote(row, latestBlock?.timestamp ?? 0, row.name);
                    return (
                      <tr key={row.itemKey}>
                        <td>{row.name}</td>
                        <td className="is-num">
                          {quote.buyoutMin !== null ? <CopperDisplay copper={quote.buyoutMin} /> : '—'}
                        </td>
                        <td className="is-num">
                          {quote.bidMin !== null ? <CopperDisplay copper={quote.bidMin} /> : '—'}
                        </td>
                        <td className="is-num">{formatInt(quote.buyoutQty, lang)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </>
        );

      case 'custom-transform':
        return (
          <div className="ms-dv2-muted">
            <p style={{ marginTop: 0 }}>
              Ready for <strong>{DV2_SDK_CHANNEL}</strong> (SDK v{DV2_SDK_VERSION}) pure JS transform modules.
            </p>
            <p style={{ marginBottom: 0 }}>
              Phase 2 connects Battle.net-saved transforms with capability gating and a terminable sandbox watchdog.
              {widget.modulePin ? ` Pinned: ${widget.modulePin.moduleId}@v${widget.modulePin.version}` : ''}
            </p>
          </div>
        );

      default:
        return (
          <div className="ms-dv2-muted">
            <strong>{WIDGET_LABELS[widget.type]}</strong> — connected to shared{' '}
            <code>{FLAVORS[flavor].shortLabel}</code> / <code>{partitionKey}</code> / <code>{faction}</code>{' '}
            cache ({latestBlock ? latestBlock.date : 'loading'}). Full interactive panel mounting lands in the next DV2 pass.
          </div>
        );
    }
  };

  return (
    <div className="ms-dv2-root" data-flavor={flavor} data-testid="dv2-app-shell">
      <header className="ms-dv2-header">
        <div className="ms-dv2-brand-group">
          <a href="/dv2" className="ms-dv2-brand">
            MarketSync <span className="ms-dv2-badge">DV2 Studio</span>
          </a>
          <nav className="ms-dv2-switcher" aria-label="Design version">
            <a href="/" className="ms-dv2-switch-link" data-testid="dv2-link-classic">Classic</a>
            <a href="/dv2" className="ms-dv2-switch-link is-active" aria-current="page">DV2</a>
            <a
              href={`/azerothexperience/?flavor=${encodeURIComponent(flavor)}&realm=${encodeURIComponent(partitionKey)}&market=${encodeURIComponent(faction.toLowerCase())}`}
              className="ms-dv2-switch-link ms-dv2-hide-mobile"
              data-testid="azeroth-experience-link"
            >
              {t('SWITCH_TO_AZEROTH_SHORT')}
            </a>
          </nav>
        </div>

        <div className="ms-dv2-controls">
          <select
            className="ms-dv2-select"
            aria-label="Flavor"
            value={flavor}
            onChange={(e) => setFlavor(e.target.value as FlavorId)}
            data-testid="dv2-flavor-select"
          >
            {FLAVOR_IDS.map((id) => (
              <option key={id} value={id}>{FLAVORS[id].shortLabel}</option>
            ))}
          </select>
          <select
            className="ms-dv2-select"
            aria-label="Region"
            value={region}
            onChange={(e) => setRegion(e.target.value as 'us' | 'eu' | 'kr' | 'tw')}
            data-testid="dv2-region-select"
          >
            <option value="us">US</option>
            <option value="eu">EU</option>
            <option value="kr">KR</option>
            <option value="tw">TW</option>
          </select>
          {authUser ? (
            <span className="ms-dv2-badge is-ok" data-testid="user-battletag">{authUser.battletag}</span>
          ) : oauthEnabled ? (
            <a href="/api/auth/login?region=us&redirect=%2Fdv2" className="ms-dv2-btn is-bnet" data-testid="bnet-login-btn">
              {t('DEAL_LOGIN_BNET')}
            </a>
          ) : null}
        </div>
      </header>

      <main className="ms-dv2-main">
        <div className="ms-dv2-toolbar">
          <div className="ms-dv2-toolbar-group">
            <span className="ms-dv2-muted">Presets:</span>
            {(['overview', 'flipper', 'crafter'] as const).map((key) => (
              <button
                key={key}
                type="button"
                className={`ms-dv2-btn ${layout.id === DEFAULT_DV2_PRESETS[key].id ? 'is-active' : ''}`}
                onClick={() => applyPreset(key)}
                data-testid={`dv2-preset-${key}`}
              >
                {DEFAULT_DV2_PRESETS[key].title}
              </button>
            ))}
          </div>
          <div className="ms-dv2-toolbar-group">
            <button
              type="button"
              className={`ms-dv2-btn ${editing ? 'is-active' : ''}`}
              onClick={() => setEditing((v) => !v)}
              data-testid="dv2-customize-btn"
            >
              {editing ? 'Done Editing' : 'Customize'}
            </button>
            <button type="button" className="ms-dv2-btn" onClick={openJsonEditor} data-testid="dv2-json-btn">
              Layout JSON
            </button>
          </div>
        </div>

        {editing && (
          <div className="ms-dv2-toolbar" data-testid="dv2-add-widget-bar">
            <div className="ms-dv2-toolbar-group">
              <span className="ms-dv2-muted">Add widget:</span>
              {DV2_WIDGET_TYPES.map((type) => (
                <button key={type} type="button" className="ms-dv2-btn" onClick={() => addWidget(type)}>
                  + {WIDGET_LABELS[type]}
                </button>
              ))}
            </div>
          </div>
        )}

        {jsonOpen && (
          <div className="ms-dv2-json-modal" data-testid="dv2-json-editor">
            <div className="ms-dv2-toolbar-group" style={{ justifyContent: 'space-between' }}>
              <strong>Declarative Layout JSON (schema v1, max 8 KiB)</strong>
              <div className="ms-dv2-toolbar-group">
                <button type="button" className="ms-dv2-btn is-active" onClick={applyJsonLayout}>Apply</button>
                <button type="button" className="ms-dv2-btn" onClick={() => setJsonOpen(false)}>Close</button>
              </div>
            </div>
            <textarea
              className="ms-dv2-textarea"
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
            />
          </div>
        )}

        {error && <div className="ms-dv2-status is-error">{error}</div>}
        {statusMsg && !error && <div className="ms-dv2-status">{statusMsg}</div>}

        <div className="ms-dv2-grid" data-testid="dv2-widget-grid">
          {layout.widgets.map((widget, idx) => (
            <section
              key={widget.id}
              className="ms-dv2-widget"
              style={{ gridColumn: `span ${widget.colSpan}` }}
              data-testid={`dv2-widget-${widget.type}`}
            >
              <header className="ms-dv2-widget-head">
                <h2 className="ms-dv2-widget-title">{widget.title}</h2>
                {editing && (
                  <div className="ms-dv2-widget-actions">
                    <button type="button" className="ms-dv2-btn" title="Move up" onClick={() => moveWidget(idx, -1)}>↑</button>
                    <button type="button" className="ms-dv2-btn" title="Move down" onClick={() => moveWidget(idx, 1)}>↓</button>
                    <button type="button" className="ms-dv2-btn" title="Cycle width" onClick={() => cycleSpan(widget.id)}>
                      {widget.colSpan}/12
                    </button>
                    <button type="button" className="ms-dv2-btn" title="Remove" onClick={() => removeWidget(widget.id)}>✕</button>
                  </div>
                )}
              </header>
              <div className="ms-dv2-widget-body">{renderWidgetBody(widget)}</div>
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}

export default Dv2App;
