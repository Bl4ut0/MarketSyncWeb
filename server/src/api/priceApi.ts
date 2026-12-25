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
 * /api/v1/consumables lists consumables (potions, elixirs, flasks, food…) with their prices
 * from one more file per region and edition, prices/v2/<flavor>/<region>/consumables.json,
 * written by the same pipeline step. External sites can filter it by type, name and market.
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
/** Consumable types, as written by MarketSyncData scripts/build-prices.js. */
export const CONSUMABLE_TYPES = [
  'potion', 'elixir', 'flask', 'food-drink', 'scroll', 'bandage', 'explosive', 'device',
  'item-enhancement', 'vantus-rune', 'other',
] as const;
export const CONSUMABLES_LIMIT_DEFAULT = 100;
export const CONSUMABLES_LIMIT_MAX = 500;
const CONSUMABLE_QUERY_MAX = 64;
const MARKET_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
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

export interface ConsumablesFile {
  version: typeof PRICE_SHARD_VERSION;
  flavor: string;
  region: string;
  timestamp: number;
  items: Record<string, PriceShardItem & { type: string }>;
}

export interface ConsumablePrice extends ItemPrice {
  type: string;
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
  consumablesCache.clear();
}

export function shardKey(flavor: string, region: string, shard: number): string {
  return `prices/v${PRICE_SHARD_VERSION}/${flavor}/${region}/shard-${shard}.json`;
}

export function consumablesKey(flavor: string, region: string): string {
  return `prices/v${PRICE_SHARD_VERSION}/${flavor}/${region}/consumables.json`;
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

const consumablesCache = new Map<string, { at: number; file: ConsumablesFile | null }>();

async function loadConsumables(deps: PriceApiDeps, flavor: string, region: string): Promise<ConsumablesFile | null> {
  if (!deps.prices) return null;
  const key = consumablesKey(flavor, region);
  const now = deps.now?.() ?? Date.now();
  const cached = consumablesCache.get(key);
  if (cached && now - cached.at < SHARD_TTL_MS) return cached.file;
  let file: ConsumablesFile | null = null;
  try {
    const object = await deps.prices.get(key);
    if (object) {
      const parsed = await readJsonResponse<ConsumablesFile>(new Response(object.body));
      if (parsed?.version === PRICE_SHARD_VERSION && parsed.flavor === flavor && parsed.region === region) file = parsed;
    }
  } catch {
    return null;
  }
  consumablesCache.delete(key);
  consumablesCache.set(key, { at: now, file });
  while (consumablesCache.size > PRICE_FLAVORS.length * PRICE_REGIONS.length) {
    const oldest = consumablesCache.keys().next().value;
    if (oldest === undefined) break;
    consumablesCache.delete(oldest);
  }
  return file;
}

function marketsOf(entry: PriceShardItem): MarketPrice[] {
  return Object.entries(entry.markets)
    .map(([key, [minPrice, totalQty, listings]]) => {
      const [partition, faction] = key.split('|');
      return { partition: partition ?? '', faction: faction ?? '', minPrice, totalQty, listings };
    })
    .filter((m) => m.minPrice > 0)
    .sort((a, b) => a.minPrice - b.minPrice);
}

function toItemPrice(itemId: number, shard: PriceShard): ItemPrice | null {
  const entry = shard.items[String(itemId)];
  if (!entry) return null;
  const markets = marketsOf(entry);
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

export async function resolveCaller(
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

export function clientIpOf(headers: Headers): string {
  return headers.get('cf-connecting-ip')
    ?? headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? 'unknown';
}

function parseItemId(raw: string): number | null {
  if (!/^\d{1,10}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 && value <= MAX_ITEM_ID ? value : null;
}

export function jsonResponse(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return Response.json(body, {
    status,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': status === 200 ? 'public, max-age=60' : 'no-store',
      ...extra,
    },
  });
}

/** One row per item and market, for spreadsheets. */
export function pricesCsv(items: Array<ItemPrice & { type?: string }>): string {
  const text = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const rows = items.flatMap((item) => item.markets.map((m) => [
    item.itemId, text(item.name ?? ''), item.type ?? '', text(m.partition), text(m.faction), m.minPrice, m.totalQty, m.listings,
  ].join(',')));
  return ['itemId,name,type,partition,faction,minPrice,totalQty,listings', ...rows, ''].join('\n');
}

function csvResponse(items: Array<ItemPrice & { type?: string }>): Response {
  return new Response(pricesCsv(items), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=60',
    },
  });
}

/** Registers /api/v1/price, /api/v1/prices, /api/v1/consumables and the CORS preflight on the app. */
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
    if (c.req.query('format') === 'csv') return csvResponse([price]);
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
    if (c.req.query('format') === 'csv') return csvResponse(found);
    return jsonResponse({ flavor, region, timestamp, items: found, missing });
  }, readParams(c)));

  app.get('/api/v1/consumables', (c) => withCaller(c, async (flavor, region) => {
    const filters = parseConsumableFilters((name) => c.req.query(name));
    if ('error' in filters) return jsonResponse(filters, 400);
    const file = await loadConsumables(deps, flavor, region);
    if (!file) return jsonResponse({ error: 'prices_unavailable' }, 503);
    const list = listConsumables(file, filters);
    if (c.req.query('format') === 'csv') return csvResponse(list.items);
    return jsonResponse({ flavor, region, timestamp: file.timestamp, ...list });
  }, readParams(c)));
}

export interface ConsumableFilters {
  types: string[] | null;
  query: string;
  partition: string | null;
  faction: string | null;
  sort: 'name' | 'price';
  limit: number;
  offset: number;
}

/** Validates the /consumables query string; returns an error body for a bad value. */
export function parseConsumableFilters(
  query: (name: string) => string | undefined,
): ConsumableFilters | { error: string; allowed?: readonly string[]; max?: number } {
  const rawTypes = (query('type') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (rawTypes.some((type) => !(CONSUMABLE_TYPES as readonly string[]).includes(type))) {
    return { error: 'invalid_type', allowed: CONSUMABLE_TYPES };
  }
  const text = (query('q') ?? '').trim();
  if (text.length > CONSUMABLE_QUERY_MAX) return { error: 'invalid_query', max: CONSUMABLE_QUERY_MAX };
  const partition = query('partition')?.trim() || null;
  const faction = query('faction')?.trim() || null;
  if ((partition && !MARKET_SEGMENT_RE.test(partition)) || (faction && !MARKET_SEGMENT_RE.test(faction))) {
    return { error: 'invalid_market' };
  }
  const sort = query('sort') ?? 'name';
  if (sort !== 'name' && sort !== 'price') return { error: 'invalid_sort', allowed: ['name', 'price'] };
  const limitRaw = query('limit');
  const offsetRaw = query('offset');
  const limit = limitRaw === undefined ? CONSUMABLES_LIMIT_DEFAULT : Number(limitRaw);
  const offset = offsetRaw === undefined ? 0 : Number(offsetRaw);
  if (!Number.isInteger(limit) || limit < 1 || limit > CONSUMABLES_LIMIT_MAX) {
    return { error: 'invalid_limit', max: CONSUMABLES_LIMIT_MAX };
  }
  if (!Number.isInteger(offset) || offset < 0) return { error: 'invalid_offset' };
  return {
    types: rawTypes.length ? [...new Set(rawTypes)] : null,
    query: text.toLowerCase(),
    partition,
    faction,
    sort,
    limit,
    offset,
  };
}

/**
 * The page of consumables matching the filters. `types` counts every matching item by
 * type before the type filter, so a client can show how many potions, flasks… there are.
 */
export function listConsumables(file: ConsumablesFile, filters: ConsumableFilters): {
  total: number;
  offset: number;
  limit: number;
  types: Record<string, number>;
  items: ConsumablePrice[];
} {
  const typeCounts: Record<string, number> = {};
  const matches: ConsumablePrice[] = [];
  const partition = filters.partition?.toLowerCase() ?? null;
  const faction = filters.faction?.toLowerCase() ?? null;
  for (const [key, entry] of Object.entries(file.items)) {
    const itemId = Number(key);
    if (!Number.isSafeInteger(itemId)) continue;
    if (filters.query && !(entry.name ?? '').toLowerCase().includes(filters.query)) continue;
    const markets = marketsOf(entry).filter((m) =>
      (!partition || m.partition.toLowerCase() === partition) && (!faction || m.faction.toLowerCase() === faction));
    if (markets.length === 0) continue;
    typeCounts[entry.type] = (typeCounts[entry.type] ?? 0) + 1;
    if (filters.types && !filters.types.includes(entry.type)) continue;
    matches.push({ itemId, name: entry.name ?? null, type: entry.type, markets, lowest: markets[0] ?? null });
  }
  matches.sort(filters.sort === 'price'
    ? (a, b) => (a.lowest?.minPrice ?? 0) - (b.lowest?.minPrice ?? 0) || a.itemId - b.itemId
    : (a, b) => (a.name ?? '').localeCompare(b.name ?? '') || a.itemId - b.itemId);
  return {
    total: matches.length,
    offset: filters.offset,
    limit: filters.limit,
    types: typeCounts,
    items: matches.slice(filters.offset, filters.offset + filters.limit),
  };
}
