import { createElement as h } from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ItemTimingCard, MarketTimingPanel, timingLineFor } from '../src/components/TimingWindows.js';
import { TimingAccumulator, type TimingReport } from '../src/lib/timingAnalytics.js';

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
