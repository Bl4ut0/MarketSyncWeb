/**
 * Public and key-authenticated item price API (/api/v1/...).
 *
 * Prices come from small shards that the data pipeline writes once an hour from the latest
 * capture: prices/v2/<flavor>/<region>/shard-<n>.json, where n = itemId % PRICE_SHARDS. A
 * lookup reads one shard (about 100 KB) instead of a whole 10 MB capture, which keeps a
 * request well inside Worker CPU limits. 16 shards (v1 had 64) keep the hourly upload inside
 * R2's free write allowance (MarketSyncData scripts/build-prices.js). A region and edition with
 * no priced items has no shards, so it answers prices_unavailable.
 *
 * Callers:
 *  - No key: limited per client IP (RL_PUBLIC binding, strict).
 *  - `Authorization: Bearer msk_…` (or `X-Api-Key`): looked up by SHA-256 hash in D1
 *    (api_keys table), limited per key (RL_KEYED binding, much higher).
 */
import type { Hono } from 'hono';
import { readJsonResponse, type DataBucket } from '../proxy.js';
import type { CfD1Database } from '../storage/d1.js';

export const PRICE_SHARDS = 16;
export const PRICE_SHARD_VERSION = 2;
export const PRICE_REGIONS = ['us', 'eu', 'kr', 'tw'] as const;
export const PRICE_FLAVORS = ['forever', 'classic', 'classicEra', 'anniversary', 'retail'] as const;
export const PRICE_BATCH_MAX = 25;
const SHARD_TTL_MS = 5 * 60_000;
const SHARD_CACHE_MAX = 24;
const MAX_ITEM_ID = 2_147_483_647;

export interface PriceShard {
  version: typeof PRICE_SHARD_VERSION;
  flavor: string;
  region: string;
  /** Unix seconds of the capture the shard was built from. */
  timestamp: number;
  shard: number;
  shards: number;
  items: Record<string, PriceShardItem>;
}

export interface PriceShardItem {
  name?: string;
  /** "<partition>|<faction>" -> [minPrice, totalQty, listings] */
  markets: Record<string, [minPrice: number, totalQty: number, listings: number]>;
}

export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface ApiKeyRecord {
  id: string;
  tier: string;
}

export interface ApiKeyStore {
  find(keyHash: string): Promise<ApiKeyRecord | null>;
}

export interface PriceApiDeps {
  /** Bucket holding the prices/ prefix (the same R2 bucket as the datasets). */
  prices: DataBucket | null;
  publicLimiter?: RateLimiter | null;
  keyLimiter?: RateLimiter | null;
  keys?: ApiKeyStore | null;
  now?: () => number;
}

export interface MarketPrice {
  partition: string;
  faction: string;
  minPrice: number;
  totalQty: number;
  listings: number;
}

export interface ItemPrice {
  itemId: number;
  name: string | null;
  markets: MarketPrice[];
  lowest: MarketPrice | null;
}

const shardCache = new Map<string, { at: number; shard: PriceShard | null }>();

/** Tests and reloads: forget cached shards. */
export function clearPriceShardCache(): void {
  shardCache.clear();
}

export function shardKey(flavor: string, region: string, shard: number): string {
  return `prices/v${PRICE_SHARD_VERSION}/${flavor}/${region}/shard-${shard}.json`;
}

export function shardIndexFor(itemId: number): number {
  return itemId % PRICE_SHARDS;
}

/** SHA-256 of a key, hex. Keys themselves are never stored. */
export async function hashApiKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Node-side limiter: fixed window per key, for self-hosted runs without rate-limit bindings. */
export function createMemoryRateLimiter(limit: number, windowMs: number, now: () => number = Date.now): RateLimiter {
  const windows = new Map<string, { start: number; count: number }>();
  return {
    async limit({ key }) {
      const t = now();
      const current = windows.get(key);
      if (!current || t - current.start >= windowMs) {
        windows.set(key, { start: t, count: 1 });
        return { success: true };
      }
      current.count += 1;
      return { success: current.count <= limit };
    },
  };
}

/** D1-backed key lookup for the Worker. Revoked keys are not returned. */
export function createD1ApiKeyStore(db: CfD1Database): ApiKeyStore {
  return {
    async find(keyHash) {
      const row = await db
        .prepare('SELECT id, tier FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL')
        .bind(keyHash)
        .first<{ id: string; tier: string }>();
      return row ? { id: row.id, tier: row.tier } : null;
    },
  };
}

async function loadShard(
  deps: PriceApiDeps,
  flavor: string,
  region: string,
  shard: number,
): Promise<PriceShard | null> {
  if (!deps.prices) return null;
  const key = shardKey(flavor, region, shard);
  const now = deps.now?.() ?? Date.now();
  const cached = shardCache.get(key);
  if (cached && now - cached.at < SHARD_TTL_MS) return cached.shard;

  let shardData: PriceShard | null = null;
  try {
    const object = await deps.prices.get(key);
    if (object) {
      const parsed = await readJsonResponse<PriceShard>(new Response(object.body));
      if (parsed?.version === PRICE_SHARD_VERSION && parsed.flavor === flavor && parsed.region === region) shardData = parsed;
    }
  } catch {
    // Treated as missing; the caller returns prices_unavailable.
    return null;
  }
  shardCache.delete(key);
  shardCache.set(key, { at: now, shard: shardData });
  while (shardCache.size > SHARD_CACHE_MAX) {
    const oldest = shardCache.keys().next().value;
    if (oldest === undefined) break;
    shardCache.delete(oldest);
  }
  return shardData;
}

function toItemPrice(itemId: number, shard: PriceShard): ItemPrice | null {
  const entry = shard.items[String(itemId)];
  if (!entry) return null;
  const markets = Object.entries(entry.markets)
    .map(([key, [minPrice, totalQty, listings]]) => {
      const [partition, faction] = key.split('|');
      return { partition: partition ?? '', faction: faction ?? '', minPrice, totalQty, listings };
    })
    .filter((m) => m.minPrice > 0)
    .sort((a, b) => a.minPrice - b.minPrice);
  return {
    itemId,
    name: entry.name ?? null,
    markets,
    lowest: markets[0] ?? null,
  };
}

type Caller =
  | { ok: true; limitKey: string; keyed: boolean }
  | { ok: false; status: 401 | 429 | 503; error: string };

async function resolveCaller(
  authHeader: string | undefined,
  apiKeyHeader: string | undefined,
  clientIp: string,
  deps: PriceApiDeps,
): Promise<Caller> {
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const token = bearer || apiKeyHeader?.trim() || '';
  if (token) {
    if (!deps.keys) return { ok: false, status: 401, error: 'invalid_api_key' };
    const record = await deps.keys.find(await hashApiKey(token));
    if (!record) return { ok: false, status: 401, error: 'invalid_api_key' };
    const limitKey = `key:${record.id}`;
    if (deps.keyLimiter && !(await deps.keyLimiter.limit({ key: limitKey })).success) {
      return { ok: false, status: 429, error: 'rate_limited' };
    }
    return { ok: true, limitKey, keyed: true };
  }
  const limitKey = `ip:${clientIp}`;
  if (deps.publicLimiter && !(await deps.publicLimiter.limit({ key: limitKey })).success) {
    return { ok: false, status: 429, error: 'rate_limited' };
  }
  return { ok: true, limitKey, keyed: false };
}

function clientIpOf(headers: Headers): string {
  return headers.get('cf-connecting-ip')
    ?? headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? 'unknown';
}

function parseItemId(raw: string): number | null {
  if (!/^\d{1,10}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 && value <= MAX_ITEM_ID ? value : null;
}

function jsonResponse(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return Response.json(body, {
    status,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': status === 200 ? 'public, max-age=60' : 'no-store',
      ...extra,
    },
  });
}

/** Registers /api/v1/price, /api/v1/prices and the CORS preflight on the app. */
export function registerPriceApi(app: Hono, deps: PriceApiDeps): void {
  app.options('/api/v1/*', () => new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, X-Api-Key',
      'Access-Control-Max-Age': '86400',
    },
  }));

  const readParams = (c: { req: { query: (k: string) => string | undefined } }) => {
    const flavor = c.req.query('flavor') ?? 'retail';
    const region = c.req.query('region') ?? 'us';
    if (!(PRICE_FLAVORS as readonly string[]).includes(flavor)) return { error: 'invalid_flavor' as const };
    if (!(PRICE_REGIONS as readonly string[]).includes(region)) return { error: 'invalid_region' as const };
    return { flavor, region };
  };

  const withCaller = async (
    c: { req: { header: (k: string) => string | undefined; raw: Request } },
    run: (flavor: string, region: string) => Promise<Response>,
    params: { flavor: string; region: string } | { error: string },
  ): Promise<Response> => {
    const caller = await resolveCaller(
      c.req.header('authorization'),
      c.req.header('x-api-key'),
      clientIpOf(c.req.raw.headers),
      deps,
    );
    if (!caller.ok) {
      return jsonResponse({ error: caller.error }, caller.status, caller.status === 429 ? { 'Retry-After': '60' } : {});
    }
    if ('error' in params) return jsonResponse({ error: params.error }, 400);
    return run(params.flavor, params.region);
  };

  app.get('/api/v1/price', (c) => withCaller(c, async (flavor, region) => {
    const itemId = parseItemId(c.req.query('itemId') ?? '');
    if (itemId === null) return jsonResponse({ error: 'invalid_item_id' }, 400);
    const shard = await loadShard(deps, flavor, region, shardIndexFor(itemId));
    if (!shard) return jsonResponse({ error: 'prices_unavailable' }, 503);
    const price = toItemPrice(itemId, shard);
    if (!price) return jsonResponse({ error: 'item_not_found', itemId }, 404);
    return jsonResponse({ flavor, region, timestamp: shard.timestamp, ...price });
  }, readParams(c)));

  app.get('/api/v1/prices', (c) => withCaller(c, async (flavor, region) => {
    const raw = (c.req.query('ids') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const ids = [...new Set(raw.map(parseItemId).filter((id): id is number => id !== null))];
    if (ids.length === 0 || ids.length !== raw.length || ids.length > PRICE_BATCH_MAX) {
      return jsonResponse({ error: 'invalid_item_ids', max: PRICE_BATCH_MAX }, 400);
    }
    const shardNumbers = [...new Set(ids.map(shardIndexFor))];
    const shards = new Map<number, PriceShard>();
    for (const n of shardNumbers) {
      const shard = await loadShard(deps, flavor, region, n);
      if (!shard) return jsonResponse({ error: 'prices_unavailable' }, 503);
      shards.set(n, shard);
    }
    const found: ItemPrice[] = [];
    const missing: number[] = [];
    let timestamp = 0;
    for (const id of ids) {
      const shard = shards.get(shardIndexFor(id))!;
      timestamp = Math.max(timestamp, shard.timestamp);
      const price = toItemPrice(id, shard);
      if (price) found.push(price);
      else missing.push(id);
    }
    return jsonResponse({ flavor, region, timestamp, items: found, missing });
  }, readParams(c)));
}
