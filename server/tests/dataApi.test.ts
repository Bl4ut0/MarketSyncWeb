import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { buildManifest, registerDataApi } from '../src/api/dataApi.js';
import { pricesCsv } from '../src/api/priceApi.js';

describe('public data API', () => {
  it('lists the newest capture per game version and region, skipping empty ones', () => {
    const manifest = buildManifest([
      { flavor: 'forever', region: 'eu', path: 'datasets/eu/forever/a.json', timestamp: 1, items: 5 },
      { flavor: 'forever', region: 'eu', path: 'datasets/eu/forever/b.json', timestamp: 2, items: 6 },
      { flavor: 'anniversary', region: 'us', path: 'datasets/anniversary/a.json', timestamp: 3, items: 0 },
    ], 'https://site');
    expect(manifest).toHaveLength(1);
    expect(manifest[0]!.files.capture).toBe('https://site/api/v1/file?path=datasets/eu/forever/b.json');
    expect(manifest[0]!.files.timing).toContain('datasets/eu/timing/v1/forever/');
  });

  it('refuses unsafe file paths and open access over the limit', async () => {
    const app = new Hono();
    let allowed = true;
    registerDataApi(app, { prices: null, publicLimiter: { limit: async () => ({ success: allowed }) } }, () => ({}));
    const bad = await app.request('/api/v1/file?path=../secrets.json');
    expect(bad.status).toBe(400);
    expect(bad.headers.get('access-control-allow-origin')).toBe('*');
    allowed = false;
    expect((await app.request('/api/v1/file?path=datasets/index.json')).status).toBe(429);
  });

  it('writes prices as CSV with quoted names', () => {
    const csv = pricesCsv([{
      itemId: 7, name: 'A "b", c', lowest: null,
      markets: [{ partition: 'pvp', faction: 'Horde', minPrice: 5, totalQty: 2, listings: 1 }],
    }]);
    expect(csv).toBe('itemId,name,type,partition,faction,minPrice,totalQty,listings\n7,"A ""b"", c",,pvp,Horde,5,2,1\n');
  });
});
