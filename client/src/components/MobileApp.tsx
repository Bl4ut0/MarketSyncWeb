import { useState } from 'react';
import { DataPackList } from './DataPacks.js';
import { CopperDisplay } from './CopperDisplay.js';
import { fmt, t, useLanguage } from '../i18n/index.js';
import { formatInt, localizeFactionName } from '../i18n/format.js';

export interface MobileRowItem {
  itemKey: string;
  name: string;
  quality: number;
  iconUrl: string;
  categoryLabel: string;
  itemLevel?: number;
  unitPrice: number;
  quantity: number;
}

export interface MobileCategory {
  id: string;
  label: string;
  count: number;
}

export interface MobileEraOption {
  id: string;
  label: string;
}

export interface MobileRealmOption {
  id: string;
  label: string;
  count: number;
}

export interface MobileRegionOption {
  id: string;
  label: string;
}

export interface MobileMarketOption {
  market: string;
  label: string;
  kind: 'faction' | 'shared';
}

export interface MobileAppProps {
  eraLabel: string;
  activeFlavor: string;
  eras: MobileEraOption[];
  onSelectFlavor: (flavorId: string) => void;
  realmLabel: string;
  regionLabel: string;
  activeRegion: string;
  regions: MobileRegionOption[];
  onSelectRegion: (region: string) => void;
  /** Playstyle (Forever) or Realm (Classic and Retail). */
  partitionLabel: string;
  realms: MobileRealmOption[];
  onSelectRealm: (realm: string) => void;
  /** The player's own faction, remembered between visits. */
  homeFaction: 'Alliance' | 'Horde';
  onSelectHomeFaction: (faction: 'Alliance' | 'Horde') => void;
  /** False when the partition only has shared markets (cross-faction, commodities). */
  factionMarketsAvailable: boolean;
  /** The market being browsed: the faction's AH or a shared market such as Neutral. */
  market: string;
  markets: MobileMarketOption[];
  onSelectMarket: (market: string) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  sortBy: string;
  onSortChange: (sort: 'price_asc' | 'high_desc' | 'qty_desc' | 'name_asc') => void;
  rows: MobileRowItem[];
  loading: boolean;
  marketError?: string | null;
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  categories: MobileCategory[];
  activeCategory: string;
  onSelectCategory: (catId: string) => void;
  activeQuality: string;
  onSelectQuality: (quality: string) => void;
  onSelectItem: (itemKey: string) => void;
  activeTab: 'market' | 'analytics' | 'craft' | 'shopping' | 'alerts';
  onTabChange: (tab: MobileAppProps['activeTab']) => void;
  shoppingCount: number;
  alertsCount: number;
  renderSecondaryTab?: () => React.ReactNode;
  /** Language picker and Battle.net account controls, shown inside the brand menu. */
  toolsSlot?: React.ReactNode;
}

function FactionIcon({ faction }: { faction: string }) {
  const f = faction.toLowerCase();
  if (f === 'alliance') {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2L4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3zm0 4.2l4 1.6v3.29c0 3.16-1.72 6.13-4 7.18-2.28-1.05-4-4.02-4-7.18V7.8l4-1.6z" />
      </svg>
    );
  }
  if (f === 'horde') {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2C9.5 5 7 6.5 4 7c1 4 3 7.5 8 15 5-7.5 7-11 8-15-3-.5-5.5-2-8-5zm0 6.5c1.5 1.8 3 2.7 4.5 3.2-.8 2.4-2.1 4.5-4.5 7.3-2.4-2.8-3.7-4.9-4.5-7.3 1.5-.5 3-1.4 4.5-3.2z" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2a10 10 0 100 20 10 10 0 000-20zm0 3a7 7 0 110 14 7 7 0 010-14zm-1 3v2H9v2h2v4h2v-4h2v-2h-2V8h-2z" />
    </svg>
  );
}

const FLAVOR_LOGOS = new Set([
  'anniversary',
  'classic',
  'classicEra',
  'forever',
  'retail',
]);

function FlavorIcon({ flavor }: { flavor: string }) {
  const file = FLAVOR_LOGOS.has(flavor) ? `${flavor}-logo.png` : 'wow-logo.png';
  return (
    <img
      src={`/assets/blizzard-trademarks/${file}`}
      alt=""
      className="ms-m-flavor-logo"
    />
  );
}

const QUALITY_COLORS: Record<number, string> = {
  0: '#9d9d9d',
  1: '#ffffff',
  2: '#1eff00',
  3: '#0070dd',
  4: '#a335ee',
  5: '#ff8000',
  6: '#e6cc80',
  7: '#00ccff',
};

export function MobileApp({
  eraLabel,
  activeFlavor,
  eras,
  onSelectFlavor,
  realmLabel,
  regionLabel,
  activeRegion,
  regions,
  onSelectRegion,
  realms,
  onSelectRealm,
  partitionLabel,
  homeFaction,
  onSelectHomeFaction,
  factionMarketsAvailable,
  market,
  markets,
  onSelectMarket,
  searchQuery,
  onSearchChange,
  sortBy,
  onSortChange,
  rows,
  loading,
  marketError,
  page,
  totalPages,
  onPageChange,
  categories,
  activeCategory,
  onSelectCategory,
  activeQuality,
  onSelectQuality,
  onSelectItem,
  activeTab,
  onTabChange,
  shoppingCount,
  alertsCount,
  renderSecondaryTab,
  toolsSlot,
}: MobileAppProps) {
  const lang = useLanguage();
  const [filterOpen, setFilterOpen] = useState(false);
  const [realmPickerOpen, setRealmPickerOpen] = useState(false);
  const [flavorMenuOpen, setFlavorMenuOpen] = useState(false);

  const factionClass = factionMarketsAvailable
    ? homeFaction === 'Horde' ? 'is-horde' : 'is-alliance'
    : '';
  const otherFaction = homeFaction === 'Alliance' ? 'Horde' : 'Alliance';
  const activeMarket = markets.find((m) => m.market === market);
  const nextMarket = markets.length > 1
    ? markets[(markets.findIndex((m) => m.market === market) + 1) % markets.length]
    : undefined;
  const marketShortLabel = (option: MobileMarketOption | undefined) =>
    !option ? market : option.kind === 'faction' ? localizeFactionName(homeFaction) : option.label;

  return (
    <div className="ms-mobile-shell" data-testid="mobile-app-shell">
      {/* Sticky Compact Top Bar */}
      <header className="ms-m-topbar">
        <div className="ms-m-brand-wrap">
          <button
            type="button"
            className="ms-m-brand"
            onClick={() => setFlavorMenuOpen((open) => !open)}
            title={fmt('WEB_MISC_EDITION_TITLE', { era: eraLabel })}
            aria-expanded={flavorMenuOpen}
          >
            <div className="ms-m-emblem">
              <FlavorIcon flavor={activeFlavor} />
            </div>
            <div className="ms-m-title-wrap">
              <span className="ms-m-title">MarketSync</span>
              <span className="ms-m-sub">{eraLabel} ▾</span>
            </div>
          </button>

          {flavorMenuOpen && (
            <div className="ms-m-flavor-dropdown">
              {eras.map((e) => {
                const isWip = e.id === 'anniversary' || e.id === 'classicEra';
                return (
                  <button
                    key={e.id}
                    type="button"
                    className={`ms-m-flavor-option ${activeFlavor === e.id ? 'is-active' : ''} ${isWip ? 'is-wip' : ''}`}
                    onClick={() => {
                      onSelectFlavor(e.id);
                      setFlavorMenuOpen(false);
                    }}
                  >
                    <FlavorIcon flavor={e.id} />
                    <span>{e.label}</span>
                    {isWip && <span className="ms-wip-tag">{t('WEB_MISC_IN_DEV')}</span>}
                  </button>
                );
              })}
              <div className="ms-m-dropdown-sep" role="separator" />
              <a
                href="https://www.curseforge.com/wow/addons/marketsync"
                target="_blank"
                rel="noopener noreferrer"
                className="ms-m-flavor-option ms-m-curseforge-link"
                onClick={() => setFlavorMenuOpen(false)}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M18.326 9.2045C19.6608 8.4418 21.3999 7.8256 23.5 7.625H16.25L15.1562 5.375H2.5L4.0312 8.1875C5.9062 8.5312 7.2188 9.6875 7.5938 11.4062C5.9062 11.75 4.6562 12.6875 3.9688 14.125H9.1875L10.375 18.625H14.6875L15.8438 14.125H20.0625C19.5312 12.875 18.5938 11.9688 17.25 11.5312C17.4688 10.6562 17.826 9.8608 18.326 9.2045Z" />
                </svg>
                <span>{t('DOWNLOAD_LABEL')} ↗</span>
              </a>
              <details className="ms-m-packs">
                <summary className="ms-m-flavor-option ms-m-curseforge-link">{t('DL_PACKS')}</summary>
                <DataPackList />
              </details>
              <a
                href="/docs/"
                className="ms-m-flavor-option"
                onClick={() => setFlavorMenuOpen(false)}
                data-testid="footer-docs-link"
              >
                <span>{t('WEB_FOOTER_DOCS')}</span>
              </a>
              {toolsSlot && (
                <>
                  <div className="ms-m-dropdown-sep" role="separator" />
                  <div className="ms-m-dropdown-tools">{toolsSlot}</div>
                </>
              )}
            </div>
          )}
        </div>

        <div className="ms-m-top-pills">
          <button
            type="button"
            className="ms-m-pill-btn"
            onClick={() => setRealmPickerOpen(true)}
          >
            {regionLabel} · {realmLabel}
          </button>
          <button
            type="button"
            className={`ms-m-pill-btn ${factionClass}`}
            onClick={() => onSelectHomeFaction(otherFaction)}
            disabled={!factionMarketsAvailable}
            title={factionMarketsAvailable ? fmt('WEB_MISC_FACTION_LINE', { faction: localizeFactionName(homeFaction) }) : t('WEB_MISC_SHARED_MARKET_TITLE')}
            aria-label={fmt('WEB_MISC_SWITCH_FACTION_ARIA', { other: localizeFactionName(otherFaction), current: localizeFactionName(homeFaction) })}
            data-testid="mobile-faction-switch"
          >
            <FactionIcon faction={homeFaction} />
            <span>{localizeFactionName(homeFaction)}</span>
          </button>
          {nextMarket && (
            <button
              type="button"
              className={`ms-m-pill-btn ${activeMarket?.kind === 'shared' ? 'is-neutral' : ''}`}
              onClick={() => onSelectMarket(nextMarket.market)}
              title={fmt('MSG_MARKET_LINE', { value: activeMarket?.label ?? market })}
              aria-label={fmt('WEB_MISC_SWITCH_MARKET_ARIA', { next: nextMarket.label, current: activeMarket?.label ?? market })}
              data-testid="mobile-market-switch"
            >
              {activeMarket?.kind === 'shared' && <FactionIcon faction="Neutral" />}
              <span>{marketShortLabel(activeMarket)}</span>
            </button>
          )}
        </div>
      </header>

      {/* Search + Quick Sort Chips (Market Tab) */}
      {activeTab === 'market' && (
        <div className="ms-m-search-strip">
          <input
            type="search"
            aria-label={t('SEARCH_LABEL')}
            className="ms-m-search-input"
            placeholder={t('SEARCH_PLACEHOLDER')}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
          />
          <div className="ms-m-chips">
            <button
              type="button"
              className={`ms-m-chip ${sortBy === 'price_asc' ? 'is-active' : ''}`}
              onClick={() => onSortChange('price_asc')}
            >
              {t('MOB_SORT_LOW_HIGH')}
            </button>
            <button
              type="button"
              className={`ms-m-chip ${sortBy === 'qty_desc' ? 'is-active' : ''}`}
              onClick={() => onSortChange('qty_desc')}
            >
              {t('MOB_SORT_QTY')}
            </button>
            <button
              type="button"
              className={`ms-m-chip ${sortBy === 'high_desc' ? 'is-active' : ''}`}
              onClick={() => onSortChange('high_desc')}
            >
              {t('MOB_SORT_HIGH_LOW')}
            </button>
            <button
              type="button"
              className={`ms-m-chip ${sortBy === 'name_asc' ? 'is-active' : ''}`}
              onClick={() => onSortChange('name_asc')}
            >
              {t('MOB_SORT_NAME')}
            </button>
          </div>
        </div>
      )}

      {/* Main Scrollable Feed */}
      <main className="ms-m-main">
        {activeTab === 'market' &&
          (activeFlavor === 'anniversary' || activeFlavor === 'classicEra') && (
            <div className="ms-sticky-note" role="note">
              <strong>{fmt('AH_LIVE_DATASET_SOON', { flavor: eraLabel })}</strong>
              {t('GLS_CS_AWAITING_SCAN', ).replace('{flavor}', eraLabel)}
            </div>
          )}
        {activeTab !== 'market' && renderSecondaryTab ? (
          renderSecondaryTab()
        ) : marketError ? (
          <div className="ms-m-pager" role="alert">{marketError}</div>
        ) : loading ? (
          <div className="ms-m-pager">{t('AH_LOADING_LISTINGS')}</div>
        ) : rows.length === 0 ? (
          <div className="ms-m-pager">{t('AH_NO_MATCHING_AUCTIONS')}</div>
        ) : (
          <>
            {rows.map((row) => {
              const color = QUALITY_COLORS[row.quality] ?? '#ffffff';
              return (
                <button
                  type="button"
                  key={row.itemKey}
                  className="ms-m-row"
                  onClick={() => onSelectItem(row.itemKey)}
                >
                  <img
                    src={row.iconUrl}
                    alt=""
                    className="ms-m-icon"
                    style={{ borderColor: color }}
                    loading="lazy"
                  />
                  <span className="ms-m-row-mid">
                    <span className="ms-m-item-name" style={{ color }}>
                      {row.name}
                    </span>
                    <span className="ms-m-item-meta">
                      {row.categoryLabel}
                      {row.itemLevel ? ` · ${t('AH_COL_ILVL')} ${row.itemLevel}` : ''}
                    </span>
                  </span>
                  <span className="ms-m-row-right">
                    <span className="ms-m-price">
                      <CopperDisplay copper={row.unitPrice} />
                    </span>
                    <span className="ms-m-qty">×{formatInt(row.quantity, lang)}</span>
                  </span>
                </button>
              );
            })}

            {totalPages > 1 && (
              <div className="ms-m-pager">
                <button
                  type="button"
                  className="ms-m-pill-btn"
                  disabled={page <= 1}
                  onClick={() => onPageChange(page - 1)}
                >
                  {t('AH_PREV')}
                </button>
                <span>
                  {formatInt(page, lang)} / {formatInt(totalPages, lang)}
                </span>
                <button
                  type="button"
                  className="ms-m-pill-btn"
                  disabled={page >= totalPages}
                  onClick={() => onPageChange(page + 1)}
                >
                  {t('AH_NEXT')}
                </button>
              </div>
            )}
          </>
        )}
      </main>

      {/* Floating Gold Filter Button (Circle) */}
      {activeTab === 'market' && (
        <button
          type="button"
          className="ms-m-fab"
          onClick={() => setFilterOpen(true)}
          aria-label={t('CATEGORIES_LABEL')}
          title={t('CATEGORIES_LABEL')}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M3 4h18v2l-7 8v6l-4-2v-4L3 6V4z" />
          </svg>
        </button>
      )}

      {/* Bottom Native-Style Navigation Bar */}
      <nav className="ms-m-bottomnav" aria-label={t('NAV_WORKSPACE')}>
        <button
          type="button"
          className={`ms-m-nav-btn ${activeTab === 'market' ? 'is-active' : ''}`}
          onClick={() => onTabChange('market')}
        >
          <span>{t('INSIGHTS_COL_MARKET')}</span>
        </button>
        <button
          type="button"
          className={`ms-m-nav-btn ${activeTab === 'analytics' ? 'is-active' : ''}`}
          onClick={() => onTabChange('analytics')}
        >
          <span>{t('NAV_ANALYTICS')}</span>
        </button>
        <button
          type="button"
          className={`ms-m-nav-btn ${activeTab === 'craft' ? 'is-active' : ''}`}
          onClick={() => onTabChange('craft')}
        >
          <span>{t('NAV_PROFESSIONS')}</span>
        </button>
        <button
          type="button"
          className={`ms-m-nav-btn ${activeTab === 'shopping' ? 'is-active' : ''}`}
          onClick={() => onTabChange('shopping')}
        >
          <span>{t('NAV_SHOPPING_LISTS')}{shoppingCount > 0 ? ` (${shoppingCount})` : ''}</span>
        </button>
        <button
          type="button"
          className={`ms-m-nav-btn ${activeTab === 'alerts' ? 'is-active' : ''}`}
          onClick={() => onTabChange('alerts')}
        >
          <span>{t('NAV_ALERTS')}{alertsCount > 0 ? ` (${alertsCount})` : ''}</span>
        </button>
      </nav>

      {/* Category & Rarity Filter Bottom Sheet */}
      {filterOpen && (
        <div
          className="ms-m-sheet-backdrop"
          onClick={() => setFilterOpen(false)}
        >
          <div className="ms-m-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="ms-m-sheet-header">
              <strong style={{ color: '#f3d078' }}>{t('CATEGORIES_LABEL')}</strong>
              <button
                type="button"
                className="ms-m-pill-btn"
                onClick={() => setFilterOpen(false)}
              >
                {t('AH_CLOSE')}
              </button>
            </div>
            <div className="ms-m-sheet-body">
              <div style={{ fontSize: '12px', color: '#8b9bb4', fontWeight: 600 }}>
                {t('THEME_PARTITION_REGION')}
              </div>
              <div className="ms-m-chips" style={{ flexWrap: 'wrap' }}>
                {regions.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={activeRegion === option.id}
                    className={`ms-m-chip ${activeRegion === option.id ? 'is-active' : ''}`}
                    onClick={() => onSelectRegion(option.id)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>

              <div style={{ fontSize: '12px', color: '#8b9bb4', fontWeight: 600, marginTop: '4px' }}>
                {partitionLabel}
              </div>
              {realms.map((realm) => (
                <button
                  key={realm.id}
                  type="button"
                  className={`ms-m-cat-item ${realmLabel === realm.label ? 'is-active' : ''}`}
                  onClick={() => {
                    onSelectRealm(realm.id);
                    setRealmPickerOpen(false);
                  }}
                >
                  <span>{realm.label}</span>
                  <span style={{ color: '#9fb0c7' }}>({realm.count.toLocaleString()})</span>
                </button>
              ))}

              <div style={{ fontSize: '12px', color: '#8b9bb4', fontWeight: 600 }}>
                {t('RARITY')}
              </div>
              <div className="ms-m-chips" style={{ flexWrap: 'wrap' }}>
                {[
                  { id: 'all', label: t('MOB_FILTER_ALL') },
                  { id: '1', label: t('RARITY_COMMON') },
                  { id: '2', label: t('RARITY_UNCOMMON') },
                  { id: '3', label: t('RARITY_RARE') },
                  { id: '4', label: t('RARITY_EPIC') },
                  { id: '5', label: t('RARITY_LEGENDARY') },
                ].map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    className={`ms-m-chip ${activeQuality === q.id ? 'is-active' : ''}`}
                    onClick={() => onSelectQuality(q.id)}
                  >
                    {q.label}
                  </button>
                ))}
              </div>

              <div style={{ fontSize: '12px', color: '#8b9bb4', fontWeight: 600, marginTop: '4px' }}>
                {t('CATEGORIES_LABEL')}
              </div>
              <button
                type="button"
                className={`ms-m-cat-item ${activeCategory === 'all' ? 'is-active' : ''}`}
                onClick={() => {
                  onSelectCategory('all');
                  setFilterOpen(false);
                }}
              >
                <span>{t('AHJ_ALL_CATEGORIES')}</span>
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={`ms-m-cat-item ${activeCategory === cat.id ? 'is-active' : ''}`}
                  onClick={() => {
                    onSelectCategory(cat.id);
                    setFilterOpen(false);
                  }}
                >
                  <span>{cat.label}</span>
                  <span style={{ color: '#9fb0c7' }}>{formatInt(cat.count, lang)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Era & Realm Picker Bottom Sheet */}
      {realmPickerOpen && (
        <div
          className="ms-m-sheet-backdrop"
          onClick={() => setRealmPickerOpen(false)}
        >
          <div className="ms-m-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="ms-m-sheet-header">
              <strong style={{ color: '#f3d078' }}>{fmt('WEB_MISC_SHEET_TITLE', { partition: partitionLabel })}</strong>
              <button
                type="button"
                className="ms-m-pill-btn"
                onClick={() => setRealmPickerOpen(false)}
              >
                {t('WEB_MISC_DONE')}
              </button>
            </div>
            <div className="ms-m-sheet-body">
              <div style={{ fontSize: '12px', color: '#8b9bb4', fontWeight: 600 }}>
                {t('WEB_MISC_ERA')}
              </div>
              <div className="ms-m-chips" style={{ flexWrap: 'wrap' }}>
                {eras.map((e) => {
                  const isWip = e.id === 'anniversary' || e.id === 'classicEra';
                  return (
                    <button
                      key={e.id}
                      type="button"
                      className={`ms-m-chip ${activeFlavor === e.id ? 'is-active' : ''} ${isWip ? 'is-wip' : ''}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                      onClick={() => onSelectFlavor(e.id)}
                    >
                      <FlavorIcon flavor={e.id} />
                      <span>{e.label}</span>
                    </button>
                  );
                })}
              </div>

              <div style={{ fontSize: '12px', color: '#8b9bb4', fontWeight: 600, marginTop: '4px' }}>
                {t('WEB_MISC_FACTION')}
              </div>
              <div className="ms-m-chips" role="group" aria-label={t('WEB_MISC_YOUR_FACTION_ARIA')}>
                {(['Alliance', 'Horde'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={homeFaction === f}
                    disabled={!factionMarketsAvailable}
                    className={`ms-m-chip ${homeFaction === f ? 'is-active' : ''}`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                    onClick={() => onSelectHomeFaction(f)}
                  >
                    <FactionIcon faction={f} />
                    <span>{localizeFactionName(f)}</span>
                  </button>
                ))}
              </div>
              {!factionMarketsAvailable && (
                <div style={{ fontSize: '11px', color: '#8b9bb4' }}>
                  {fmt('WEB_MISC_SHARED_HOUSE_NOTE', { partition: partitionLabel })}
                </div>
              )}

              <div style={{ fontSize: '12px', color: '#8b9bb4', fontWeight: 600, marginTop: '4px' }}>
                {t('MSG_CAT_MARKET')}
              </div>
              <div className="ms-m-chips" role="group" aria-label={t('MSG_CAT_MARKET')} style={{ flexWrap: 'wrap' }}>
                {markets.map((m) => (
                  <button
                    key={m.market}
                    type="button"
                    aria-pressed={market === m.market}
                    className={`ms-m-chip ${market === m.market ? 'is-active' : ''}`}
                    onClick={() => onSelectMarket(m.market)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

            </div>
          </div>
        </div>
      )}
    </div>
  );
}
