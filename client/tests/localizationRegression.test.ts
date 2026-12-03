import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getLanguagePreference,
  setLanguagePreference,
  t,
} from '../src/i18n/core.js';
import {
  localizeCatalogLabel,
  localizeCategoryId,
} from '../src/i18n/catalogLabels.js';
import {
  formatCaptureDate,
  formatInt,
  formatLocalizedCopper,
  formatPercent,
  localizeFlavorShort,
  localizeMarketLabel,
  localizePartitionLabel,
} from '../src/i18n/format.js';
import { describeSales, describeShelfTime } from '../src/lib/marketStats.js';
import type { WorkerRequest, WorkerResponse } from '../src/workers/snapshotWorker.js';

describe('localization regression coverage', () => {
  const beforePref = getLanguagePreference();
  const g = globalThis as unknown as {
    onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
    postMessage: (msg: WorkerResponse) => void;
    fetch: typeof fetch;
  };
  const origFetch = g.fetch;
  const origOnMessage = g.onmessage;
  const origPostMessage = g.postMessage;

  afterEach(() => {
    setLanguagePreference(beforePref);
    g.fetch = origFetch;
    g.onmessage = origOnMessage;
    g.postMessage = origPostMessage;
    vi.resetModules();
  });

  it('translates catalog categories, markets, numbers, and stats in frFR, deDE, koKR, and zhTW', () => {
    setLanguagePreference('frFR');
    expect(localizeCategoryId('consumables')).not.toBe('Consumables');
    expect(localizeCatalogLabel('Cooking')).toBe('Cuisine');
    expect(localizeMarketLabel('PvP Horde')).toContain('Horde');
    expect(localizePartitionLabel('Roleplay')).toBe('Jeu de rôle');
    expect(formatPercent(12.5, 1, false)).toMatch(/%/);
    expect(formatCaptureDate(1_800_000_000_000)).not.toBe('—');
    expect(describeSales(25)).toContain('25');

    setLanguagePreference('deDE');
    expect(localizeCatalogLabel('Metal & Stone')).toBe('Metall & Stein');
    expect(localizeFlavorShort('retail')).not.toBe('');
    expect(formatLocalizedCopper(12345)).toBeTruthy();
    expect(describeShelfTime(2)).toBe('2 T.');

    setLanguagePreference('koKR');
    expect(localizeCatalogLabel('Other')).toBe('기타');
    expect(formatInt(12345)).toContain('12,345');

    setLanguagePreference('zhTW');
    expect(localizeCatalogLabel('Cloth')).toBe('布甲');
    expect(t('NAV_AUCTION_HOUSE')).not.toBe('Auction House');
  });

  it('overlays localized Wowhead names in snapshotWorker while keeping IDs invariant and folding diacritics', async () => {
    const blockPath = 'datasets/forever/2026-11-23/13-00.json';
    const block = {
      version: '1',
      flavor: 'forever',
      timestamp: 1795441228,
      isoDate: '2026-11-23T13:00:00Z',
      region: 'us',
      status: 'ok',
      rulesets: {
        pvp: {
          Horde: {
            '647': { minPrice: 25000, maxPrice: 30000, totalQty: 3, listings: 2 },
            '647:5241': { minPrice: 20000, maxPrice: 25000, totalQty: 1, listings: 1 },
          },
        },
      },
    };
    const requestedUrls: string[] = [];
    g.fetch = (async (url) => {
      const target = String(url);
      requestedUrls.push(target);
      if (target.includes('/tooltip/item/')) {
        return Response.json({
          name: 'Destinée',
          quality: 4,
          icon: 'inv_sword_04',
          tooltip: '<table><tr><td><b class="q4">Destinée</b></td></tr></table>',
        });
      }
      if (target.includes('/catalog')) {
        return Response.json({
          version: 1,
          flavor: 'forever',
          items: { 647: { name: 'Destiny', itemClass: 2, itemSubclass: 8 } },
        });
      }
      return Response.json(block);
    }) as typeof fetch;

    await import('../src/workers/snapshotWorker.js');
    const send = (data: WorkerRequest): Promise<WorkerResponse> => new Promise((resolve) => {
      g.postMessage = resolve;
      g.onmessage?.({ data } as MessageEvent<WorkerRequest>);
    });

    const hydrated = await send({
      reqId: 'hyd_fr',
      type: 'HYDRATE_WOWHEAD_ITEMS',
      itemIds: [647],
      flavor: 'forever',
      locale: 'frFR',
    });
    expect(hydrated).toMatchObject({ ok: true, type: 'HYDRATE_WOWHEAD_ITEMS' });
    expect(requestedUrls.some((u) => u.includes('locale=fr'))).toBe(true);

    const queryByAccentless = await send({
      reqId: 'q_fr_name',
      type: 'QUERY_ENTRIES',
      path: blockPath,
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Horde',
      locale: 'frFR',
      search: 'destinee',
      quality: 'all',
      sortBy: 'minPrice',
      sortDir: 'asc',
      page: 1,
      pageSize: 25,
    });
    expect(queryByAccentless).toMatchObject({
      ok: true,
      totalCount: 1,
      rows: [{ itemKey: '647', itemId: 647, name: 'Destinée' }],
    });

    const queryById = await send({
      reqId: 'q_fr_id',
      type: 'QUERY_ENTRIES',
      path: blockPath,
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Horde',
      locale: 'frFR',
      search: '#647',
      quality: 'all',
      sortBy: 'minPrice',
      sortDir: 'asc',
      page: 1,
      pageSize: 25,
    });
    expect(queryById).toMatchObject({
      ok: true,
      totalCount: 1,
      rows: [{ itemKey: '647', itemId: 647, name: 'Destinée' }],
    });
  });
});
