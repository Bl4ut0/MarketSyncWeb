import { describe, expect, it } from 'vitest';
import { parseOutput, starter } from '../src/dv2/moduleV1.js';
import { examples } from '../src/dv2/moduleExamples.js';
import { runModule } from '../src/dv2/runModule.js';

describe('DV2 framework 1', () => {
  it('renders the starter and excludes missing buyouts', async () => {
    const output = await runModule(1, starter, { quotes: [
      { name: 'Silk', buyoutMin: 33, buyoutQty: 42 }, { buyoutMin: null },
    ] });
    expect(output).toMatchObject({ kind: 'table', rows: [['Silk', 42, '0.0033']] });
  });
  it('does not expose browser or host globals', async () => {
    const source = 'return {kind:"stat", value:[typeof fetch, typeof document, typeof localStorage, typeof postMessage, typeof process].join(",")}';
    expect(await runModule(1, source, {})).toEqual({ kind: 'stat', value: Array(5).fill('undefined').join(',') });
  });
  it('interrupts an unbounded loop', async () => {
    await expect(runModule(1, 'while(true) {}', {})).rejects.toThrow(/interrupt/i);
  });
  it('rejects unknown versions and oversized input', async () => {
    await expect(runModule(2, starter, {})).rejects.toThrow();
    await expect(runModule(1, ' '.repeat(16385), {})).rejects.toThrow();
  });
  it('accepts only bounded, typed results and discards extra keys', () => {
    expect(parseOutput('{"kind":"stat","value":0,"html":"ignored"}')).toEqual({ kind: 'stat', value: 0 });
    expect(parseOutput('{"kind":"trend","values":[1,2]}')).toEqual({ kind: 'trend', values: [1, 2] });
    for (const data of [{ kind: 'html' }, { kind: 'stat', value: {} },
      { kind: 'trend', values: [null, 1] }, { kind: 'trend', values: Array(201).fill(1) },
      { kind: 'table', columns: ['a'], rows: [[1, 2]] }])
      expect(() => parseOutput(JSON.stringify(data))).toThrow();
  });
});

describe('v1 starter library', () => {
  const market = { timestamp: 1797706800, region: 'us', partitionKey: 'pvp' };
  const quote = {
    itemId: 11, name: 'Silk', buyoutMin: 33, buyoutQty: 50, typicalPrice: 66,
    minPrice24h: 33, maxPrice24h: 99, trend: [99, 66, 55, 33],
    soldPerDay: 100, restockedPerDay: 45, shelfDays: 0.5, bidSeparated: true, bidMin: null,
  };
  it.each(examples)('renders $title with and without data', async ({ source, kind }) => {
    const quotes = [quote, { ...quote, buyoutMin: null, bidMin: 54, bidQty: 1 }];
    expect((await runModule(1, source, { market, quotes, total: 500 })).kind).toBe(kind);
    const empty = await runModule(1, source, { market, quotes: [], total: 0 });
    expect(empty.kind).toBe(kind === 'trend' ? 'stat' : kind);
  });
  it('projects only approved tile fields and rejects arbitrary formatting', () => {
    const tile = { label: 'Price', value: 33 };
    const grid = (extra: object) => parseOutput(JSON.stringify({ kind: 'grid', columns: 2, tiles: [{ ...tile, ...extra }] }));
    expect(grid({ href: 'ignored', style: 'ignored', html: 'ignored' })).toEqual({
      kind: 'grid', columns: 2, tiles: [{ ...tile, span: 1, tone: 'normal' }],
    });
    for (const extra of [{ tone: 'blue' }, { span: 3 }, { span: '1' }, { value: {} }])
      expect(() => grid(extra)).toThrow();
  });
  it('keeps syntax errors local to one run and rejects oversize output', async () => {
    await expect(runModule(1, 'return {', {})).rejects.toBeDefined();
    await expect(runModule(1, 'return {kind:"stat",value:"x".repeat(33000)}', {})).rejects.toThrow();
    expect(await runModule(1, 'return {kind:"stat",value:version}', { version: 1 }))
      .toEqual({ kind: 'stat', value: 1 });
  });
});
