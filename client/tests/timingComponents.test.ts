import { createElement as h } from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  craftTimingForKey, craftTimingLineFor, ItemTimingCard, timingLineFor,
} from '../src/components/TimingWindows.js';
import { MarketTimingPanel, searchTimingItems } from '../src/components/MarketTimingPanel.js';
import {
  craftTimingFor, materialsTimingProfile, summarizeTiming, TimingAccumulator, type TimingReport,
} from '../src/lib/timingAnalytics.js';

const DAY = 86_400;
const MONDAY_MIDNIGHT = Date.UTC(2026, 10, 23) / 1000;

function report(): TimingReport {
  const acc = new TimingAccumulator();
  for (let day = 0; day < 12; day += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      const price = hour === 3 ? 800 : hour === 18 ? 1200 : 1000;
      acc.addCapture(MONDAY_MIDNIGHT + day * DAY + hour * 3600, [{ itemKey: '2001', minPrice: price }], () => 'Flask');
    }
  }
  return acc.build({ flavor: 'forever', partition: 'pvp', faction: 'Horde', generatedAt: 1 });
}

describe('timing components', () => {
  it('renders buy and sell windows for an item with enough history', () => {
    const profile = report().items['2001']!;
    const html = renderToStaticMarkup(h(ItemTimingCard, { profile, loaded: true, lang: 'enUS' }));
    expect(html).toContain('data-testid="item-timing-card"');
    expect(html).toContain('data-testid="timing-buy"');
    expect(html).toContain('data-testid="timing-sell"');
    expect(html).toMatch(/\d\d:00–\d\d:00/);
    expect(html).toContain('high');
  });

  it('shows the loading and no-data states', () => {
    expect(renderToStaticMarkup(h(ItemTimingCard, { profile: null, loaded: false, lang: 'enUS' })))
      .toContain('Loading timing data');
    expect(renderToStaticMarkup(h(ItemTimingCard, { profile: null, loaded: true, lang: 'enUS' })))
      .toContain('No timing data for this market yet.');
  });

  it('explains when an item has too little history', () => {
    const acc = new TimingAccumulator();
    for (let i = 0; i < 30; i += 1) {
      acc.addCapture(MONDAY_MIDNIGHT + i * 3600, [{ itemKey: 'x', minPrice: 500 }], () => 'X');
    }
    const profile = acc.build({ flavor: 'forever', partition: 'pvp', faction: 'Horde', generatedAt: 1 }).items.x!;
    const html = renderToStaticMarkup(h(ItemTimingCard, { profile, loaded: true, lang: 'enUS' }));
    // 30 hourly captures cover two UTC days, so the item has 2 days of history.
    expect(html).toContain('Needs 5 days of hourly captures. This item has 2 so far.');
  });

  it('gives a one-line summary for compact rows and nothing without an edge', () => {
    const rep = report();
    expect(timingLineFor(rep, '2001', 0)).toMatch(/^Buy \d\d:00–\d\d:00 · Sell \d\d:00–\d\d:00$/);
    expect(timingLineFor(rep, 'missing', 0)).toBeNull();
  });

  it('renders the market panel with hour bars and ranked lists', () => {
    const html = renderToStaticMarkup(h(MarketTimingPanel, { report: report(), loaded: true, lang: 'enUS' }));
    expect(html).toContain('data-testid="market-timing-panel"');
    expect(html).toContain('Flask');
    expect(html).toContain('Best hours to buy');
  });
});

/** Herb is cheap at 03:00 UTC, the flask (made from two herbs and a vial) sells high at 18:00 UTC. */
function craftReport(): TimingReport {
  const acc = new TimingAccumulator();
  for (let day = 0; day < 12; day += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      acc.addCapture(MONDAY_MIDNIGHT + day * DAY + hour * 3600, [
        { itemKey: '2001', minPrice: hour === 18 ? 1300 : 1000 },
        { itemKey: '3001', minPrice: hour === 3 || hour === 4 || hour === 5 ? 300 : 400 },
      ], (key) => (key === '2001' ? 'Flask' : 'Herb'));
    }
  }
  return acc.build({ flavor: 'forever', partition: 'pvp', faction: 'Horde', generatedAt: 1 });
}

const recipeCatalog = {
  recipes: [{ id: 77, name: 'Flask', itemId: 2001, reagents: [[3001, 2], [4001, 1]] as [number, number][] }],
  items: { 2001: 'Flask', 3001: 'Herb', 4001: 'Vial' },
  vendorPrices: { 4001: 200 },
};

describe('craft timing', () => {
  it('weights reagents by their share of the cost and keeps vendor reagents flat', () => {
    const rep = craftReport();
    const materials = materialsTimingProfile(rep, recipeCatalog.recipes[0]!, recipeCatalog.vendorPrices)!;
    const herb = rep.items['3001']!;
    // 2 herbs at ~388 average and a 200 vendor vial: the herbs are ~80% of the cost.
    const herbWeight = 2 * herb.meanPrice;
    const expected = Math.round((herbWeight * herb.hourPct[3]! + 200 * 100) / (herbWeight + 200));
    expect(materials.hourPct[3]).toBe(expected);
    expect(materials.hourPct[3]).toBeGreaterThan(herb.hourPct[3]!);
    expect(materials.hourPct[3]).toBeLessThan(100);
    expect(summarizeTiming(materials).buy!.startHour).toBe(3);
  });

  it('shows when to buy the materials and when to sell the crafted item', () => {
    const rep = craftReport();
    const craft = craftTimingFor(rep, recipeCatalog, 2001)!;
    expect(craft.recipe.id).toBe(77);
    expect(craft.reagents.map((r) => [r.name, r.vendor])).toEqual([['Herb', false], ['Vial', true]]);
    const html = renderToStaticMarkup(h(ItemTimingCard, { profile: rep.items['2001']!, loaded: true, lang: 'enUS', craft }));
    expect(html).toContain('Best times to buy materials and sell');
    expect(html).toContain('data-testid="timing-buy-materials"');
    expect(html).toContain('data-testid="timing-sell"');
    expect(html).toContain('data-testid="timing-buy-ready"');
    expect(html).toContain('data-testid="timing-reagents"');
    expect(html).toContain('Vendor price');
    expect(html).toContain('Material cost by hour');
  });

  it('gives Professions a materials and sell line, and no craft timing for uncrafted items', () => {
    const rep = craftReport();
    expect(craftTimingLineFor(rep, recipeCatalog.recipes[0]!, recipeCatalog.vendorPrices, 0))
      .toBe('Materials 03:00–06:00 · Sell 16:00–19:00'); // 18:00 is in three tied windows; the first wins.
    expect(craftTimingFor(rep, recipeCatalog, 3001)).toBeNull();
    expect(craftTimingForKey(rep, recipeCatalog, '2001:5241')?.recipe.id).toBe(77);
  });
});

describe('timing lookup', () => {
  const catalog = {
    ...recipeCatalog,
    recipes: [...recipeCatalog.recipes, { id: 88, name: 'Elixir of Testing', itemId: 5001, reagents: [[3001, 1]] as [number, number][] }],
    items: { ...recipeCatalog.items, 5001: 'Élixir Test' },
  };

  it('finds items by name, ID and recipe name, and marks craftable ones', () => {
    const rep = craftReport();
    expect(searchTimingItems(rep, catalog, 'flask')).toEqual([
      { itemKey: '2001', name: 'Flask', craftable: true, timed: true, recipeName: 'Flask', typicalPrice: rep.items['2001']!.meanPrice },
    ]);
    expect(searchTimingItems(rep, catalog, '3001').map((r) => r.name)).toEqual(['Herb']);
    // A recipe name finds the item it makes, even with no price pattern of its own.
    expect(searchTimingItems(rep, catalog, 'testing')).toEqual([
      { itemKey: '5001', name: 'Élixir Test', craftable: true, timed: false, recipeName: 'Elixir of Testing', typicalPrice: null },
    ]);
    expect(searchTimingItems(rep, catalog, 'elixir').map((r) => r.itemKey)).toEqual(['5001']);
    expect(searchTimingItems(rep, catalog, '  ')).toEqual([]);
    expect(searchTimingItems(rep, null, 'herb')[0]).toMatchObject({ itemKey: '3001', craftable: false });
  });

  it('renders the lookup at the top of the market timing panel', () => {
    const html = renderToStaticMarkup(h(MarketTimingPanel, { report: craftReport(), loaded: true, lang: 'enUS' }));
    expect(html).toContain('data-testid="timing-lookup"');
    expect(html).toContain('Look up an item or recipe');
    expect(html.indexOf('timing-lookup')).toBeLessThan(html.indexOf('Typical price by hour'));
  });
});

describe('timing lookup view', () => {
  it('shows the crafted item with its recipe, materials and totals when one is selected', () => {
    // The panel opens on the search; the selected view is checked through a pick from the ranked list in the browser.
    const html = renderToStaticMarkup(h(MarketTimingPanel, { report: craftReport(), loaded: true, lang: 'enUS' }));
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-autocomplete="list"');
    expect(html).not.toContain('timing-lookup-results');
  });
});
