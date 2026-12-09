import { Hono } from 'hono';
import { gzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearPriceShardCache,
  consumablesKey,
  type ConsumablesFile,
  hashApiKey,
  registerPriceApi,
  shardIndexFor,
  shardKey,
  type ApiKeyStore,
  type PriceApiDeps,
  type PriceShard,
  type RateLimiter,
} from '../src/api/priceApi.js';
import type { DataBucket } from '../src/proxy.js';

// 647 and 711 are both in shard 7 (x % 16), so one shard read serves both.
const SHARD = shardIndexFor(647);
const KEY_OF = (flavor: string, region: string) => shardKey(flavor, region, SHARD);

function shardPayload(flavor = 'retail', region = 'us'): PriceShard {
  return {
    version: 2,
    flavor,
    region,
    timestamp: 1_795_600_000,
    shard: SHARD,
    shards: 16,
    items: {
      '647': {
        name: 'Destiny',
        markets: {
          'pvp|Horde': [25_000, 3, 2],
          'pvp|Alliance': [21_000, 7, 4],
          'normal|Neutral': [0, 0, 0],
        },
      },
    },
  };
}

function bucket(objects: Record<string, unknown>): DataBucket & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async get(key: string) {
      reads.push(key);
      if (!(key in objects)) return null;
      return { body: new Response(JSON.stringify(objects[key])).body! };
    },
  };
}

function allowAll(): RateLimiter & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async limit({ key }) {
      calls.push(key);
      return { success: true };
    },
  };
}

function denyAll(): RateLimiter & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async limit({ key }) {
      calls.push(key);
      return { success: false };
    },
  };
}

function keyStore(keys: Record<string, { id: string; tier: string }>): ApiKeyStore & { hashes: string[] } {
  const hashes: string[] = [];
  return {
    hashes,
    async find(hash) {
      hashes.push(hash);
      return keys[hash] ?? null;
    },
  };
}

async function appWith(deps: PriceApiDeps): Promise<Hono> {
  const app = new Hono();
  registerPriceApi(app, deps);
  return app;
}

describe('item price API', () => {
  beforeEach(() => clearPriceShardCache());

  it('returns the markets for one item, cheapest first, with the lowest listing', async () => {
    const data = bucket({ [KEY_OF('retail', 'us')]: shardPayload() });
    const app = await appWith({ prices: data, publicLimiter: allowAll() });
    const res = await app.request('http://localhost/api/v1/price?itemId=647&flavor=retail&region=us');
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const body = await res.json() as { name: string; lowest: { faction: string; minPrice: number }; markets: Array<{ faction: string; minPrice: number }> };
    expect(body.name).toBe('Destiny');
    expect(body.lowest.faction).toBe('Alliance');
    expect(body.markets.map((m) => m.minPrice)).toEqual([21_000, 25_000]);
    expect(data.reads).toEqual([KEY_OF('retail', 'us')]);
  });

  it('returns 404 for an item the shard does not list, and 503 when the shard is missing', async () => {
    const app = await appWith({ prices: bucket({ [KEY_OF('retail', 'us')]: shardPayload() }), publicLimiter: allowAll() });
    const missing = await app.request('http://localhost/api/v1/price?itemId=711&flavor=retail&region=us');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: 'item_not_found', itemId: 711 });

    clearPriceShardCache(); // the shard above is cached; this case needs a fresh read
    const noShards = await appWith({ prices: bucket({}), publicLimiter: allowAll() });
    const unavailable = await noShards.request('http://localhost/api/v1/price?itemId=647&flavor=retail&region=us');
    expect(unavailable.status).toBe(503);
  });

  it('rejects bad item ids, flavors and regions before reading any data', async () => {
    const data = bucket({});
    const app = await appWith({ prices: data, publicLimiter: allowAll() });
    for (const url of [
      '/api/v1/price?itemId=abc',
      '/api/v1/price?itemId=0',
      '/api/v1/price?itemId=99999999999',
      '/api/v1/price?itemId=647&flavor=nope',
      '/api/v1/price?itemId=647&region=cn',
    ]) {
      const res = await app.request(`http://localhost${url}`);
      expect(res.status, url).toBe(400);
    }
    expect(data.reads).toEqual([]);
  });

  it('answers a batch with one shard read per shard and lists the ids it does not have', async () => {
    const data = bucket({ [KEY_OF('retail', 'us')]: shardPayload() });
    const app = await appWith({ prices: data, publicLimiter: allowAll() });
    const res = await app.request('http://localhost/api/v1/prices?ids=647,711&flavor=retail&region=us');
    expect(res.status).toBe(200);
    const body = await res.json() as { items: Array<{ itemId: number }>; missing: number[] };
    expect(body.items.map((i) => i.itemId)).toEqual([647]);
    expect(body.missing).toEqual([711]);
    expect(data.reads).toEqual([KEY_OF('retail', 'us')]);

    const tooMany = Array.from({ length: 26 }, (_, i) => i + 1).join(',');
    const rejected = await app.request(`http://localhost/api/v1/prices?ids=${tooMany}&flavor=retail&region=us`);
    expect(rejected.status).toBe(400);
  });

  it('limits keyless callers per client IP and answers 429 with Retry-After', async () => {
    const limiter = denyAll();
    const app = await appWith({ prices: bucket({}), publicLimiter: limiter });
    const res = await app.request('http://localhost/api/v1/price?itemId=647', {
      headers: { 'cf-connecting-ip': '203.0.113.9' },
    });
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('60');
    expect(limiter.calls).toEqual(['ip:203.0.113.9']);
  });

  it('uses the key tier for valid keys and never the public limit', async () => {
    const publicLimiter = allowAll();
    const keyLimiter = allowAll();
    const apiKey = 'msk_test_key_1';
    const hash = await hashApiKey(apiKey);
    const keys = keyStore({ [hash]: { id: 'key-abc', tier: 'internal' } });
    const app = await appWith({
      prices: bucket({ [KEY_OF('retail', 'us')]: shardPayload() }),
      publicLimiter,
      keyLimiter,
      keys,
    });
    const res = await app.request('http://localhost/api/v1/price?itemId=647', {
      headers: { authorization: `Bearer ${apiKey}` },
    });
    expect(res.status).toBe(200);
    expect(keys.hashes).toEqual([hash]);
    expect(keyLimiter.calls).toEqual(['key:key-abc']);
    expect(publicLimiter.calls).toEqual([]);
  });

  it('rejects unknown keys with 401 and does not fall back to the public tier', async () => {
    const publicLimiter = allowAll();
    const data = bucket({ [KEY_OF('retail', 'us')]: shardPayload() });
    const app = await appWith({ prices: data, publicLimiter, keyLimiter: allowAll(), keys: keyStore({}) });
    const res = await app.request('http://localhost/api/v1/price?itemId=647', {
      headers: { 'X-Api-Key': 'msk_wrong' },
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'invalid_api_key' });
    expect(data.reads).toEqual([]);
    expect(publicLimiter.calls).toEqual([]);
  });

  it('answers CORS preflight for the API without a key', async () => {
    const app = await appWith({ prices: bucket({}), publicLimiter: allowAll() });
    const res = await app.request('http://localhost/api/v1/price', { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
  });

  it('keys the shard files the way the data pipeline writes them', () => {
    expect(shardKey('forever', 'eu', 7)).toBe('prices/v2/forever/eu/shard-7.json');
    expect(shardIndexFor(711)).toBe(7);
  });

  it('decompresses gzipped R2 price shards cleanly', async () => {
    const gzippedPayload = gzipSync(JSON.stringify(shardPayload()));
    const gzipBucket: DataBucket = {
      async get(key) {
        if (key !== KEY_OF('retail', 'us')) return null;
        return {
          body: new Response(gzippedPayload).body!,
          httpEtag: '"gz-1"',
          httpMetadata: { contentEncoding: 'gzip' },
        };
      },
    };
    const app = await appWith({ prices: gzipBucket, publicLimiter: allowAll() });
    const res = await app.request('http://localhost/api/v1/price?itemId=647&flavor=retail&region=us');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { itemId: number; lowest: { minPrice: number } };
    expect(body.itemId).toBe(647);
    expect(body.lowest.minPrice).toBe(21000);
  });
});

function consumablesPayload(flavor = 'forever', region = 'us'): ConsumablesFile {
  return {
    version: 2,
    flavor,
    region,
    timestamp: 1_795_600_000,
    items: {
      '118': { name: 'Minor Healing Potion', type: 'potion', markets: { 'pvp|Horde': [150, 20, 4], 'pvp|Alliance': [90, 5, 1] } },
      '2454': { name: "Elixir of Lion's Strength", type: 'elixir', markets: { 'pvp|Horde': [400, 3, 1] } },
      '13510': { name: 'Flask of the Titans', type: 'flask', markets: { 'pvp|Alliance': [900_000, 1, 1] } },
      '4540': { name: 'Tough Hunk of Bread', type: 'food-drink', markets: { 'pvp|Horde': [2, 74, 12], 'normal|Horde': [0, 0, 0] } },
    },
  };
}

describe('consumables API', () => {
  beforeEach(() => clearPriceShardCache());
  const url = (query: string) => `http://localhost/api/v1/consumables?flavor=forever&region=us${query}`;

  it('lists every priced consumable by name with type counts, from one file', async () => {
    const data = bucket({ [consumablesKey('forever', 'us')]: consumablesPayload() });
    const app = await appWith({ prices: data, publicLimiter: allowAll() });
    const res = await app.request(url(''));
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const body = await res.json() as { total: number; types: Record<string, number>; items: Array<{ itemId: number; name: string; type: string; lowest: { faction: string; minPrice: number } }> };
    expect(body.total).toBe(4);
    expect(body.types).toEqual({ potion: 1, elixir: 1, flask: 1, 'food-drink': 1 });
    expect(body.items.map((i) => i.name)).toEqual(["Elixir of Lion's Strength", 'Flask of the Titans', 'Minor Healing Potion', 'Tough Hunk of Bread']);
    expect(body.items[2]).toMatchObject({ itemId: 118, type: 'potion', lowest: { faction: 'Alliance', minPrice: 90 } });
    expect(data.reads).toEqual([consumablesKey('forever', 'us')]);
  });

  it('filters by type, name and market, sorts by price and pages', async () => {
    const app = await appWith({ prices: bucket({ [consumablesKey('forever', 'us')]: consumablesPayload() }), publicLimiter: allowAll() });
    const byType = await (await app.request(url('&type=potion,flask'))).json() as { total: number; types: Record<string, number>; items: Array<{ itemId: number }> };
    expect(byType.items.map((i) => i.itemId)).toEqual([13510, 118]);
    expect(byType.types.elixir).toBe(1);
    const byName = await (await app.request(url('&q=ELIXIR'))).json() as { items: Array<{ itemId: number }> };
    expect(byName.items.map((i) => i.itemId)).toEqual([2454]);
    const horde = await (await app.request(url('&faction=horde&sort=price'))).json() as { total: number; items: Array<{ itemId: number; markets: Array<{ faction: string }> }> };
    expect(horde.items.map((i) => i.itemId)).toEqual([4540, 118, 2454]);
    expect(horde.items.every((i) => i.markets.every((m) => m.faction === 'Horde'))).toBe(true);
    const page = await (await app.request(url('&limit=2&offset=1'))).json() as { total: number; offset: number; limit: number; items: Array<{ itemId: number }> };
    expect(page).toMatchObject({ total: 4, offset: 1, limit: 2 });
    expect(page.items.map((i) => i.itemId)).toEqual([13510, 118]);
  });

  it('rejects bad filters with 400 and answers 503 before the file exists', async () => {
    const app = await appWith({ prices: bucket({}), publicLimiter: allowAll() });
    const bad = await app.request(url('&type=potion,sword'));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: 'invalid_type' });
    expect((await app.request(url('&limit=501'))).status).toBe(400);
    expect((await app.request(url('&sort=cheap'))).status).toBe(400);
    expect((await app.request(url('&faction=../x'))).status).toBe(400);
    expect((await app.request('http://localhost/api/v1/consumables?flavor=nope')).status).toBe(400);
    const missing = await app.request(url(''));
    expect(missing.status).toBe(503);
    expect(await missing.json()).toEqual({ error: 'prices_unavailable' });
  });

  it('applies the same key and rate limits as the price calls', async () => {
    const limiter = denyAll();
    const app = await appWith({ prices: bucket({ [consumablesKey('forever', 'us')]: consumablesPayload() }), publicLimiter: limiter });
    const res = await app.request(url(''));
    expect(res.status).toBe(429);
    expect(limiter.calls.length).toBe(1);
  });
});
