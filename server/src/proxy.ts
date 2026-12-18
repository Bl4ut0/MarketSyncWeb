import {
  SEED_ITEM_CATALOG,
  foldDiacritics,
  getWowheadEnvForFlavor,
  getWowheadTooltipApiUrl,
  resolveItemMetadata,
  toBlizzardLocale,
  toCatalogLocaleCode,
  toWowheadLocale,
  type FlavorId,
  type ItemMetadata,
  type ItemQuality,
  type WowheadItemMatch,
} from '@marketsync/shared';
import {
  extractLocalizedString,
  getApiBaseUrl,
  getOAuthEndpoints,
  type BnetOAuthConfig,
} from './auth/battlenet.js';

export const DEFAULT_DATA_BASE_URL =
  'https://raw.githubusercontent.com/Bl4ut0/MarketSyncData/master';

const ALLOWED_PATH_CHARS_RE = /^datasets\/[a-zA-Z0-9._/-]+\.json$/;
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export interface EdgeCache {
  match(request: Request | string): Promise<Response | undefined>;
  put(request: Request | string, response: Response): Promise<void>;
}

export interface CfExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

/**
 * Read-only view of the R2 bucket that holds the datasets (Worker binding DATA_BUCKET).
 * Keys mirror the repo layout, e.g. `datasets/forever/catalog.json`. Captures are stored
 * gzipped with Content-Encoding: gzip, so the browser decodes them.
 */
export interface DataBucket {
  get(key: string): Promise<{
    body: ReadableStream;
    httpEtag?: string;
    httpMetadata?: { contentEncoding?: string };
  } | null>;
}

export interface ProxyOptions {
  dataBaseUrl?: string;
  /** R2 bucket read first; the GitHub base URL is the fallback when a key is missing. */
  dataBucket?: DataBucket | null;
  fetchImpl?: typeof fetch;
  edgeCache?: EdgeCache | null;
  executionCtx?: CfExecutionContext | null;
  requestUrl?: string;
  locale?: string | null;
  /** Ask for catalog.<locale>.json first. Off unless MARKETSYNC_LOCALIZED_CATALOGS is enabled. */
  localizedCatalogs?: boolean;
}

/** Reads the MARKETSYNC_LOCALIZED_CATALOGS setting. Only explicit on-values enable it. */
export function isLocalizedCatalogsEnabled(value?: string | null): boolean {
  return /^(1|true|yes|on)$/i.test((value ?? '').trim());
}

export class InvalidSnapshotPathError extends Error {
  readonly status = 400;
  readonly code = 'invalid_snapshot_path';

  constructor(message: string) {
    super(message);
    this.name = 'InvalidSnapshotPathError';
  }
}

export function normalizeBaseUrl(baseUrl?: string): string {
  const raw = (baseUrl || DEFAULT_DATA_BASE_URL).trim();
  return raw.replace(/\/+$/, '');
}

/**
 * Strict SSRF-safe validation for snapshot paths under `datasets/`.
 * Rejects traversal (`..`), backslashes, URL schemes, query/fragments, encoded chars (`%`), and empty segments.
 */
// Per-item price history shards written hourly by MarketSyncData scripts/build-prices.js.
const HISTORY_PATH_RE = /^prices\/v2\/history\/(forever|classic|classicEra|anniversary|retail)\/(us|eu|kr|tw)\/shard-(1[0-5]|[0-9])\.json$/;

export function validateSnapshotPath(rawPath: unknown): string {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    throw new InvalidSnapshotPathError('Missing required "path" query parameter.');
  }
  if (HISTORY_PATH_RE.test(rawPath)) return rawPath;
  if (rawPath.length > 256) {
    throw new InvalidSnapshotPathError('Snapshot path exceeds maximum length.');
  }
  if (
    rawPath.includes('..') ||
    rawPath.includes('\\') ||
    rawPath.includes('%') ||
    rawPath.includes('?') ||
    rawPath.includes('#') ||
    rawPath.includes(':') ||
    rawPath.includes('@') ||
    rawPath.includes('//') ||
    !ALLOWED_PATH_CHARS_RE.test(rawPath)
  ) {
    throw new InvalidSnapshotPathError(
      `Invalid or unsafe snapshot path: "${rawPath}"`,
    );
  }

  const segments = rawPath.split('/');
  if (segments.length < 2 || segments[0] !== 'datasets') {
    throw new InvalidSnapshotPathError(
      'Snapshot path must reside under "datasets/".',
    );
  }
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || !SAFE_SEGMENT_RE.test(seg)) {
      throw new InvalidSnapshotPathError(
        `Invalid segment "${seg}" in snapshot path.`,
      );
    }
  }

  return rawPath;
}

export function resolveEdgeCache(
  explicit?: EdgeCache | null,
): EdgeCache | null {
  if (explicit !== undefined) return explicit;
  const globalCaches = (globalThis as { caches?: { default?: EdgeCache } })
    .caches;
  return globalCaches?.default ?? null;
}

/**
 * Parses a JSON Response whose body may still be gzip-compressed (for example an R2 object
 * uploaded with Content-Encoding: gzip, which Workers does not auto-gunzip on Response.json()).
 */
export async function readJsonResponse<T = unknown>(response: Response): Promise<T> {
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const decompressed = new Response(bytes).body!.pipeThrough(
      new DecompressionStream('gzip'),
    );
    const text = await new Response(decompressed).text();
    return JSON.parse(text) as T;
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

/**
 * Bump when cached entries must not be reused. Version 2 skips entries stored before the
 * fix for double-gzipped R2 captures (2026-12-08).
 */
const EDGE_CACHE_VERSION = '3';

/** Holds the R2 encoding of a cached body; the body is stored as opaque bytes. */
const STORED_ENCODING_HEADER = 'X-Stored-Encoding';

/**
 * The copy of a response put in the edge cache. A pre-gzipped body is stored without
 * Content-Encoding, because the Workers cache re-compresses such bodies on put and drops
 * the header on match; X-Stored-Encoding records it so withStoredEncoding can restore it.
 */
export function forEdgeCache(body: ReadableStream, headers: Headers): Response {
  const stored = new Headers(headers);
  const encoding = stored.get('content-encoding');
  if (encoding) {
    stored.delete('content-encoding');
    stored.set(STORED_ENCODING_HEADER, encoding);
  }
  return new Response(body, { status: 200, headers: stored });
}

/** The edge cache key for a request URL, tagged with EDGE_CACHE_VERSION. */
export function edgeCacheKey(url: string): string {
  try {
    const key = new URL(url);
    key.searchParams.set('_edgeCache', EDGE_CACHE_VERSION);
    return key.toString();
  } catch {
    return url;
  }
}

/**
 * A cached response whose body is still gzip (a pre-gzipped R2 object) must be sent with
 * encodeBody: 'manual'. Returned as is, Workers compresses it again, and the browser decodes
 * only one layer and gets gzip bytes instead of JSON.
 */
export function withStoredEncoding(response: Response): Response {
  const headers = new Headers(response.headers);
  const stored = headers.get(STORED_ENCODING_HEADER);
  if (stored) {
    headers.delete(STORED_ENCODING_HEADER);
    headers.set('Content-Encoding', stored);
  }
  if (!headers.get('content-encoding')) return response;
  const init: ResponseInit & { encodeBody?: 'manual' | 'automatic' } = {
    status: response.status,
    statusText: response.statusText,
    headers,
    encodeBody: 'manual',
  };
  return new Response(response.body, init);
}

/** An R2 object as a Response, or null when the key is missing or the read fails. */
async function readFromBucket(bucket: DataBucket, key: string): Promise<Response | null> {
  try {
    const object = await bucket.get(key);
    if (!object) return null;
    const headers = new Headers();
    const contentEncoding = object.httpMetadata?.contentEncoding;
    if (contentEncoding) {
      headers.set('Content-Encoding', contentEncoding);
    }
    if (object.httpEtag) headers.set('ETag', object.httpEtag);
    // Pass encodeBody: 'manual' on Workers so pre-gzipped R2 objects are never double-compressed.
    const init: ResponseInit & { encodeBody?: 'manual' | 'automatic' } = {
      status: 200,
      headers,
      ...(contentEncoding ? { encodeBody: 'manual' as const } : {}),
    };
    return new Response(object.body, init);
  } catch {
    return null;
  }
}

async function fetchAndStreamJson(
  upstreamUrl: string,
  cacheControl: string,
  options: ProxyOptions,
  objectKey?: string,
): Promise<Response> {
  const fetchFn = options.fetchImpl ?? fetch;
  const edgeCache = resolveEdgeCache(options.edgeCache);
  const cacheKeyUrl = edgeCacheKey(options.requestUrl ?? upstreamUrl);

  if (edgeCache) {
    const cached = await edgeCache.match(cacheKeyUrl);
    if (cached) {
      return withStoredEncoding(cached);
    }
  }

  let upstream: Response | null = options.dataBucket && objectKey
    ? await readFromBucket(options.dataBucket, objectKey)
    : null;
  // R2 objects keep their stored encoding (gzip captures). GitHub responses arrive decoded.
  const fromBucket = upstream !== null;
  if (!upstream) {
    try {
      upstream = await fetchFn(upstreamUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/json, text/plain, */*',
        },
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Upstream fetch failed';
      return new Response(
        JSON.stringify({
          error: 'upstream_unreachable',
          message: `Failed to reach MarketSync data source: ${message}`,
        }),
        {
          status: 502,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        },
      );
    }
  }

  if (!upstream.ok) {
    const status =
      upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
    // Drain body cleanly to avoid leaking sockets in Node/CF
    try {
      await upstream.body?.cancel();
    } catch {
      // ignore
    }
    return new Response(
      JSON.stringify({
        error: status === 404 ? 'dataset_not_found' : 'upstream_error',
        status,
        message: `Upstream dataset returned HTTP ${upstream.status}`,
      }),
      {
        status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  const upstreamCacheControl =
    upstream.headers.get('cache-control')?.toLowerCase() ?? '';
  const bypassEdgeCache =
    upstreamCacheControl.includes('no-store') ||
    upstream.headers.get('x-mock-no-cache') === '1';

  // Stream raw body directly WITHOUT calling JSON.parse() or text() on 9-12 MB blocks
  const headers = new Headers();
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', bypassEdgeCache ? 'no-store' : cacheControl);
  const etag = upstream.headers.get('etag');
  if (etag) headers.set('ETag', etag);
  const contentEncoding = upstream.headers.get('content-encoding');
  if (fromBucket && contentEncoding) headers.set('Content-Encoding', contentEncoding);
  const contentLength = upstream.headers.get('content-length');
  if (contentLength) headers.set('Content-Length', contentLength);

  const responseInit: ResponseInit & { encodeBody?: 'manual' | 'automatic' } = {
    status: 200,
    headers,
    ...(fromBucket && contentEncoding ? { encodeBody: 'manual' as const } : {}),
  };
  const cacheable = Boolean(edgeCache && upstream.body && !bypassEdgeCache);
  // The cache gets its own copy (see forEdgeCache), not response.clone().
  const [clientBody, cacheBody] = cacheable && upstream.body
    ? upstream.body.tee()
    : [upstream.body, null];
  const response = new Response(clientBody, responseInit);

  if (edgeCache && cacheBody) {
    const cachePut = edgeCache.put(cacheKeyUrl, forEdgeCache(cacheBody, headers));
    if (options.executionCtx?.waitUntil) {
      options.executionCtx.waitUntil(cachePut);
    } else {
      await cachePut;
    }
  }

  return response;
}

export async function proxyDatasetIndex(
  options: ProxyOptions = {},
): Promise<Response> {
  const baseUrl = normalizeBaseUrl(options.dataBaseUrl);
  const regions = ['us', 'eu', 'kr', 'tw'] as const;
  const indexes = await Promise.all(regions.map(async (region) => {
    const suffix = region === 'us' ? '' : `/${region}`;
    const cacheRequestUrl = options.requestUrl
      ? (() => {
          const url = new URL(options.requestUrl!);
          url.searchParams.set('_datasetRegion', region);
          return url.toString();
        })()
      : undefined;
    const response = await fetchAndStreamJson(
      `${baseUrl}/datasets${suffix}/index.json`,
      'public, max-age=60, s-maxage=60',
      cacheRequestUrl ? { ...options, requestUrl: cacheRequestUrl } : options,
      `datasets${suffix}/index.json`,
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return { region, index: null };
    }
    try {
      const index = await readJsonResponse<{ blocks?: unknown[]; lastUpdated?: unknown }>(response);
      return { region, index };
    } catch {
      return { region, index: null };
    }
  }));

  if (!indexes[0]?.index || !Array.isArray(indexes[0].index.blocks)) {
    return Response.json({ error: 'dataset_index_unavailable' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }

  const blocks: Array<Record<string, unknown>> = [];
  let lastUpdated: string | null = null;
  for (const { region, index } of indexes) {
    if (!index || !Array.isArray(index.blocks)) continue;
    for (const block of index.blocks) {
      if (typeof block !== 'object' || block === null || Array.isArray(block)) continue;
      blocks.push({ ...block, region });
    }
    if (typeof index.lastUpdated === 'string' && (!lastUpdated || index.lastUpdated > lastUpdated)) {
      lastUpdated = index.lastUpdated;
    }
  }

  return Response.json({ blocks, lastUpdated }, {
    headers: { 'Cache-Control': 'public, max-age=60, s-maxage=60' },
  });
}

export async function proxySnapshotBlock(
  rawPath: unknown,
  options: ProxyOptions = {},
): Promise<Response> {
  const validPath = validateSnapshotPath(rawPath);
  const baseUrl = normalizeBaseUrl(options.dataBaseUrl);
  const upstreamUrl = `${baseUrl}/${validPath}`;
  return fetchAndStreamJson(
    upstreamUrl,
    'public, max-age=3600, s-maxage=3600',
    options,
    validPath,
  );
}

function withCatalogHeader(response: Response, localized: boolean): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Catalog-Localized', localized ? '1' : '0');
  const hasEncoding = headers.has('content-encoding');
  const init: ResponseInit & { encodeBody?: 'manual' | 'automatic' } = {
    status: response.status,
    statusText: response.statusText,
    headers,
    ...(hasEncoding ? { encodeBody: 'manual' as const } : {}),
  };
  return new Response(response.body, init);
}

export async function proxyDatasetCatalog(flavor: FlavorId, options: ProxyOptions = {}): Promise<Response> {
  const baseUrl = normalizeBaseUrl(options.dataBaseUrl);
  const catalogLocale =
    options.localizedCatalogs && options.locale ? toCatalogLocaleCode(options.locale) : null;
  if (catalogLocale) {
    const localizedRes = await fetchAndStreamJson(
      `${baseUrl}/datasets/${flavor}/catalog.${catalogLocale}.json`,
      'public, max-age=300, s-maxage=300',
      options,
      `datasets/${flavor}/catalog.${catalogLocale}.json`,
    );
    if (localizedRes.ok) {
      return withCatalogHeader(localizedRes, true);
    }
    await localizedRes.body?.cancel().catch(() => {});
  }

  const response = await fetchAndStreamJson(
    `${baseUrl}/datasets/${flavor}/catalog.json`,
    'public, max-age=300, s-maxage=300',
    catalogLocale ? { ...options, requestUrl: undefined } : options,
    `datasets/${flavor}/catalog.json`,
  );
  if (response.status === 404) {
    await response.body?.cancel();
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'public, max-age=60' } });
  }
  return catalogLocale ? withCatalogHeader(response, false) : response;
}

export interface ItemSearchOptions {
  dataBaseUrl?: string;
  dataBucket?: DataBucket | null;
  oauth?: BnetOAuthConfig;
  edgeCache?: EdgeCache | null;
  executionCtx?: CfExecutionContext | null;
  locale?: string | null;
  localizedCatalogs?: boolean;
}

const NUMERIC_ITEM_ID_RE = /^\d{1,7}$/;
const SAFE_ICON_SLUG_RE = /^[a-z0-9._-]{1,80}$/;
const WOWHEAD_REQUEST_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'MarketSyncWeb/1.0 (+https://mstest.bl4ut0.dev)',
} as const;

const BLIZZARD_QUALITY_BY_TYPE: Record<string, ItemQuality> = {
  POOR: 0,
  COMMON: 1,
  UNCOMMON: 2,
  RARE: 3,
  EPIC: 4,
  LEGENDARY: 5,
  ARTIFACT: 6,
  HEIRLOOM: 7,
};

const blizzardAppTokenCache = new WeakMap<
  typeof fetch,
  Map<string, { token: string; expiresAt: number }>
>();

function normalizeItemQuality(raw: unknown): ItemQuality | undefined {
  if (
    typeof raw === 'number' &&
    Number.isSafeInteger(raw) &&
    raw >= 0 &&
    raw <= 7
  ) {
    return raw as ItemQuality;
  }
  return undefined;
}

function normalizeBlizzardQuality(raw: unknown): ItemQuality | undefined {
  const numeric = normalizeItemQuality(raw);
  if (numeric !== undefined) return numeric;
  if (typeof raw === 'string') {
    return BLIZZARD_QUALITY_BY_TYPE[raw.trim().toUpperCase()];
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const type = (raw as { type?: unknown }).type;
    if (typeof type === 'string') {
      return BLIZZARD_QUALITY_BY_TYPE[type.trim().toUpperCase()];
    }
  }
  return undefined;
}

function normalizeIconSlug(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().toLowerCase();
  return SAFE_ICON_SLUG_RE.test(cleaned) ? cleaned : undefined;
}

function extractBlizzardIconSlug(assets: unknown): string | undefined {
  if (!Array.isArray(assets)) return undefined;
  const iconAsset =
    assets.find(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        (entry as { key?: unknown }).key === 'icon' &&
        typeof (entry as { value?: unknown }).value === 'string',
    ) ??
    assets.find(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        typeof (entry as { value?: unknown }).value === 'string',
    );
  const rawUrl = (iconAsset as { value?: unknown } | undefined)?.value;
  if (typeof rawUrl !== 'string') return undefined;
  const cleanUrl = rawUrl.split('?')[0]?.split('#')[0] ?? '';
  const segment = cleanUrl.slice(cleanUrl.lastIndexOf('/') + 1);
  const stem = segment.replace(/\.(jpe?g|png|webp)$/i, '');
  return normalizeIconSlug(stem);
}

function enrichItemMatch(item: WowheadItemMatch): WowheadItemMatch {
  const seeded = SEED_ITEM_CATALOG[item.id];
  const quality = normalizeItemQuality(item.quality) ?? seeded?.quality;
  const icon = normalizeIconSlug(item.icon) ?? seeded?.icon;
  return {
    id: item.id,
    name: item.name.trim().slice(0, 200),
    ...(quality !== undefined ? { quality } : {}),
    ...(icon !== undefined ? { icon } : {}),
  };
}

function getBlizzardNamespacesForFlavor(flavor: FlavorId): string[] {
  if (flavor === 'retail') {
    return ['static-us'];
  }
  if (flavor === 'classic') {
    return ['static-classic-us', 'static-classic1x-us', 'static-us'];
  }
  return ['static-classic1x-us', 'static-classic-us', 'static-us'];
}

function getCatalogFlavorForSearch(
  flavor: FlavorId,
): 'forever' | 'classic' | 'retail' {
  if (flavor === 'classic' || flavor === 'retail') return flavor;
  return 'forever';
}

function searchSeedCatalogByName(
  query: string,
  limit = 25,
): WowheadItemMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const matches: WowheadItemMatch[] = [];
  for (const [idStr, entry] of Object.entries(SEED_ITEM_CATALOG)) {
    if (entry.name.toLowerCase().includes(needle)) {
      matches.push({
        id: Number(idStr),
        name: entry.name,
        quality: entry.quality,
        icon: entry.icon,
      });
      if (matches.length >= limit) break;
    }
  }
  return matches;
}

export async function getBlizzardAppToken(
  oauth: BnetOAuthConfig,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  if (!oauth.clientId || !oauth.clientSecret) return null;
  const { tokenUrl } = getOAuthEndpoints(oauth);
  const cacheKey = `${tokenUrl}::${oauth.clientId}`;
  const now = Date.now();

  let perFetchCache = blizzardAppTokenCache.get(fetchImpl);
  if (!perFetchCache) {
    perFetchCache = new Map();
    blizzardAppTokenCache.set(fetchImpl, perFetchCache);
  }
  const cached = perFetchCache.get(cacheKey);
  if (cached && cached.expiresAt - 30_000 > now) {
    return cached.token;
  }

  const basicAuth = btoa(`${oauth.clientId}:${oauth.clientSecret}`);
  const response = await fetchImpl(tokenUrl, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore
    }
    return null;
  }
  const payload = (await response.json()) as {
    access_token?: unknown;
    expires_in?: unknown;
  } | null;
  if (typeof payload?.access_token !== 'string' || !payload.access_token) {
    return null;
  }
  const expiresInSec =
    typeof payload.expires_in === 'number' && payload.expires_in > 0
      ? payload.expires_in
      : 3600;
  perFetchCache.set(cacheKey, {
    token: payload.access_token,
    expiresAt: now + expiresInSec * 1000,
  });
  return payload.access_token;
}

async function tryWowheadNumericItem(
  itemId: number,
  flavor: FlavorId,
  fetchImpl: typeof fetch,
  locale?: string | null,
): Promise<{ ok: boolean; items: WowheadItemMatch[]; error?: Error }> {
  const tooltipUrl = getWowheadTooltipApiUrl(itemId, flavor, undefined, locale);
  try {
    const response = await fetchImpl(tooltipUrl, {
      headers: WOWHEAD_REQUEST_HEADERS,
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
    if (response.status === 404) {
      try {
        await response.body?.cancel();
      } catch {
        // ignore
      }
      return { ok: true, items: [] };
    }
    if (!response.ok) {
      try {
        await response.body?.cancel();
      } catch {
        // ignore
      }
      return { ok: false, items: [] };
    }
    const payload = (await response.json()) as {
      name?: unknown;
      quality?: unknown;
      icon?: unknown;
    } | null;
    if (payload && typeof payload.name === 'string' && payload.name.trim()) {
      return {
        ok: true,
        items: [
          enrichItemMatch({
            id: itemId,
            name: payload.name,
            quality: normalizeItemQuality(payload.quality),
            icon: normalizeIconSlug(payload.icon),
          }),
        ],
      };
    }
    return { ok: false, items: [] };
  } catch (err) {
    return {
      ok: false,
      items: [],
      error:
        err instanceof Error
          ? err
          : new Error('Wowhead item search is unavailable.'),
    };
  }
}

async function tryWowheadTextSearch(
  query: string,
  flavor: FlavorId,
  fetchImpl: typeof fetch,
  locale?: string | null,
): Promise<{ ok: boolean; items: WowheadItemMatch[]; error?: Error }> {
  const { domainPath } = getWowheadEnvForFlavor(flavor);
  const url = new URL(
    `https://www.wowhead.com/${domainPath}search/suggestions-template`,
  );
  url.searchParams.set('q', query);
  const whLocale = locale ? toWowheadLocale(locale) : '';
  if (whLocale) {
    url.searchParams.set('locale', whLocale);
  }

  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: WOWHEAD_REQUEST_HEADERS,
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
  } catch (err) {
    return {
      ok: false,
      items: [],
      error:
        err instanceof Error
          ? err
          : new Error('Wowhead item search is unavailable.'),
    };
  }

  if (!response.ok) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore
    }
    return {
      ok: false,
      items: [],
      error: new Error('Wowhead item search is unavailable.'),
    };
  }

  type WowheadSuggestPayload = {
    results?: Array<{
      type?: number;
      id?: number;
      name?: string;
      quality?: unknown;
      icon?: unknown;
    }>;
  } | null;

  let payload: WowheadSuggestPayload = null;
  try {
    payload = (await response.json()) as WowheadSuggestPayload;
  } catch {
    return {
      ok: false,
      items: [],
      error: new Error('Invalid Wowhead item results.'),
    };
  }

  if (!Array.isArray(payload?.results)) {
    return {
      ok: false,
      items: [],
      error: new Error('Invalid Wowhead item results.'),
    };
  }

  const items = new Map<number, WowheadItemMatch>();
  for (const result of payload.results.slice(0, 50)) {
    if (
      result?.type !== 3 ||
      typeof result.id !== 'number' ||
      !Number.isSafeInteger(result.id) ||
      result.id <= 0 ||
      typeof result.name !== 'string'
    ) {
      continue;
    }
    items.set(
      result.id,
      enrichItemMatch({
        id: result.id,
        name: result.name,
        quality: normalizeItemQuality(result.quality),
        icon: normalizeIconSlug(result.icon),
      }),
    );
  }
  return { ok: true, items: Array.from(items.values()) };
}

async function searchBlizzardItems(
  query: string,
  flavor: FlavorId,
  isNumericId: boolean,
  oauth: BnetOAuthConfig | undefined,
  fetchImpl: typeof fetch,
  locale?: string | null,
): Promise<{ attempted: boolean; ok: boolean; items: WowheadItemMatch[] }> {
  if (!oauth?.clientId || !oauth?.clientSecret) {
    return { attempted: false, ok: false, items: [] };
  }
  const bnetFetch = oauth.fetchImpl ?? fetchImpl;
  const bnetLocale = locale ? toBlizzardLocale(locale) : 'en_US';
  let token: string | null = null;
  try {
    token = await getBlizzardAppToken(oauth, bnetFetch);
  } catch {
    return { attempted: true, ok: false, items: [] };
  }
  if (!token) {
    return { attempted: true, ok: false, items: [] };
  }

  const apiBase = getApiBaseUrl(oauth, 'us');
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  let anyOk = false;

  for (const namespace of getBlizzardNamespacesForFlavor(flavor)) {
    try {
      if (isNumericId) {
        const itemId = Number(query);
        const itemUrl = new URL(`${apiBase}/data/wow/item/${itemId}`);
        itemUrl.searchParams.set('namespace', namespace);
        itemUrl.searchParams.set('locale', bnetLocale);
        const res = await bnetFetch(itemUrl, {
          headers,
          signal: AbortSignal.timeout(5000),
        });
        if (res.status === 404) {
          anyOk = true;
          await res.body?.cancel().catch(() => {});
          continue;
        }
        if (!res.ok) {
          await res.body?.cancel().catch(() => {});
          continue;
        }
        anyOk = true;
        const payload = (await res.json()) as {
          id?: unknown;
          name?: unknown;
          quality?: unknown;
        } | null;
        const name = extractLocalizedString(payload?.name, bnetLocale);
        if (!name) continue;
        let icon = SEED_ITEM_CATALOG[itemId]?.icon;
        if (!icon) {
          try {
            const mediaUrl = new URL(`${apiBase}/data/wow/media/item/${itemId}`);
            mediaUrl.searchParams.set('namespace', namespace);
            mediaUrl.searchParams.set('locale', bnetLocale);
            const mediaRes = await bnetFetch(mediaUrl, {
              headers,
              signal: AbortSignal.timeout(4000),
            });
            if (mediaRes.ok) {
              const mediaJson = (await mediaRes.json()) as {
                assets?: unknown;
              } | null;
              icon = extractBlizzardIconSlug(mediaJson?.assets);
            } else {
              await mediaRes.body?.cancel().catch(() => {});
            }
          } catch {
            // Optional icon enrichment; item name & quality still usable.
          }
        }
        return {
          attempted: true,
          ok: true,
          items: [
            enrichItemMatch({
              id: itemId,
              name,
              quality: normalizeBlizzardQuality(payload?.quality),
              icon,
            }),
          ],
        };
      }

      const searchUrl = new URL(`${apiBase}/data/wow/search/item`);
      searchUrl.searchParams.set('namespace', namespace);
      searchUrl.searchParams.set(`name.${bnetLocale}`, query);
      searchUrl.searchParams.set('orderby', 'id');
      searchUrl.searchParams.set('_pageSize', '25');
      const res = await bnetFetch(searchUrl, {
        headers,
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        if (res.status === 404) anyOk = true;
        await res.body?.cancel().catch(() => {});
        continue;
      }
      anyOk = true;
      const payload = (await res.json()) as {
        results?: Array<{
          data?: {
            id?: unknown;
            name?: unknown;
            quality?: unknown;
          };
        }>;
      } | null;
      if (!Array.isArray(payload?.results)) continue;

      const items = new Map<number, WowheadItemMatch>();
      for (const entry of payload.results.slice(0, 25)) {
        const id = entry?.data?.id;
        const name = extractLocalizedString(entry?.data?.name, bnetLocale);
        if (
          typeof id !== 'number' ||
          !Number.isSafeInteger(id) ||
          id <= 0 ||
          !name
        ) {
          continue;
        }
        items.set(
          id,
          enrichItemMatch({
            id,
            name,
            quality: normalizeBlizzardQuality(entry?.data?.quality),
          }),
        );
      }
      if (items.size > 0) {
        return { attempted: true, ok: true, items: Array.from(items.values()) };
      }
    } catch {
      // Try next Blizzard static namespace before falling back to catalog.json.
    }
  }

  return { attempted: true, ok: anyOk, items: [] };
}

async function searchCatalogFallback(
  query: string,
  flavor: FlavorId,
  isNumericId: boolean,
  fetchImpl: typeof fetch,
  searchOptions?: ItemSearchOptions,
): Promise<{ ok: boolean; items: WowheadItemMatch[] }> {
  try {
    const catalogFlavor = getCatalogFlavorForSearch(flavor);
    const response = await proxyDatasetCatalog(catalogFlavor, {
      dataBaseUrl: searchOptions?.dataBaseUrl,
      dataBucket: searchOptions?.dataBucket,
      fetchImpl,
      edgeCache: searchOptions?.edgeCache,
      executionCtx: searchOptions?.executionCtx,
      locale: searchOptions?.locale,
      localizedCatalogs: searchOptions?.localizedCatalogs,
    });
    if (!response.ok || response.status === 204) {
      await response.body?.cancel().catch(() => {});
      return { ok: false, items: [] };
    }
    const payload = await readJsonResponse<{
      items?: Record<string, { name?: unknown; quality?: unknown }>;
    } | null>(response);
    if (
      !payload?.items ||
      typeof payload.items !== 'object' ||
      Array.isArray(payload.items)
    ) {
      return { ok: false, items: [] };
    }

    if (isNumericId) {
      const itemId = Number(query);
      const entry = payload.items[String(itemId)];
      if (entry && typeof entry.name === 'string' && entry.name.trim()) {
        return {
          ok: true,
          items: [
            enrichItemMatch({
              id: itemId,
              name: entry.name,
              quality: normalizeItemQuality(entry.quality),
            }),
          ],
        };
      }
      return { ok: true, items: [] };
    }

    const needle = foldDiacritics(query.trim());
    const prefixMatches: WowheadItemMatch[] = [];
    const partialMatches: WowheadItemMatch[] = [];
    for (const [idStr, entry] of Object.entries(payload.items)) {
      const id = Number(idStr);
      if (
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        !entry ||
        typeof entry.name !== 'string' ||
        !entry.name.trim()
      ) {
        continue;
      }
      const lower = foldDiacritics(entry.name);
      if (!lower.includes(needle)) continue;
      const match = enrichItemMatch({
        id,
        name: entry.name,
        quality: normalizeItemQuality(entry.quality),
      });
      if (lower.startsWith(needle)) {
        prefixMatches.push(match);
      } else {
        partialMatches.push(match);
      }
    }
    return {
      ok: true,
      items: [...prefixMatches, ...partialMatches].slice(0, 25),
    };
  } catch {
    return { ok: false, items: [] };
  }
}

/**
 * Resolves game items by ID or substring using Wowhead first, with Blizzard
 * Game Data API and MarketSyncData catalog fallbacks when Wowhead is blocked.
 */
export async function searchWowheadItems(
  name: string,
  flavor: FlavorId,
  fetchImpl: typeof fetch = fetch,
  searchOptions?: ItemSearchOptions,
): Promise<WowheadItemMatch[]> {
  const trimmed = name.trim();
  if (!trimmed) return [];
  const locale = searchOptions?.locale;

  if (NUMERIC_ITEM_ID_RE.test(trimmed)) {
    const itemId = Number(trimmed);
    if (!Number.isSafeInteger(itemId) || itemId <= 0) {
      return [];
    }
    const wowhead = await tryWowheadNumericItem(itemId, flavor, fetchImpl, locale);
    if (wowhead.items.length > 0) return wowhead.items;

    const seeded = SEED_ITEM_CATALOG[itemId];
    if (seeded) {
      return [
        {
          id: itemId,
          name: seeded.name,
          quality: seeded.quality,
          icon: seeded.icon,
        },
      ];
    }
    if (wowhead.ok) return [];

    const blizzard = await searchBlizzardItems(
      trimmed,
      flavor,
      true,
      searchOptions?.oauth,
      fetchImpl,
      locale,
    );
    if (blizzard.items.length > 0) return blizzard.items;

    const catalog = await searchCatalogFallback(
      trimmed,
      flavor,
      true,
      fetchImpl,
      searchOptions,
    );
    if (catalog.items.length > 0) return catalog.items;

    if (blizzard.ok || catalog.ok) return [];
    throw wowhead.error ?? new Error('Wowhead item search is unavailable.');
  }

  const wowhead = await tryWowheadTextSearch(trimmed, flavor, fetchImpl, locale);
  if (wowhead.ok) {
    return wowhead.items;
  }

  const blizzard = await searchBlizzardItems(
    trimmed,
    flavor,
    false,
    searchOptions?.oauth,
    fetchImpl,
    locale,
  );
  if (blizzard.items.length > 0) {
    return blizzard.items;
  }

  const catalog = await searchCatalogFallback(
    trimmed,
    flavor,
    false,
    fetchImpl,
    searchOptions,
  );
  if (catalog.items.length > 0) {
    return catalog.items;
  }

  const local = searchSeedCatalogByName(trimmed);
  if (local.length > 0) {
    return local;
  }

  if (blizzard.ok || catalog.ok) {
    return [];
  }
  throw wowhead.error ?? new Error('Wowhead item search is unavailable.');
}

export function resolveItemsFromQuery(
  rawIds: string | string[] | undefined,
): Record<string, ItemMetadata> {
  const parts: string[] = [];
  if (Array.isArray(rawIds)) {
    for (const chunk of rawIds) {
      for (const token of chunk.split(',')) {
        const trimmed = token.trim();
        if (trimmed) parts.push(trimmed);
      }
    }
  } else if (typeof rawIds === 'string') {
    for (const token of rawIds.split(',')) {
      const trimmed = token.trim();
      if (trimmed) parts.push(trimmed);
    }
  }

  if (parts.length > 500) {
    throw new Error('Too many item IDs requested (maximum 500 per request).');
  }

  const out: Record<string, ItemMetadata> = {};
  let firstError: unknown = null;
  for (const key of parts) {
    try {
      const meta = resolveItemMetadata(key);
      out[meta.itemKey] = meta;
      if (key !== meta.itemKey) {
        out[key] = meta;
      }
    } catch (err) {
      if (firstError === null) {
        firstError = err;
      }
    }
  }
  if (parts.length > 0 && Object.keys(out).length === 0 && firstError !== null) {
    throw firstError;
  }
  return out;
}
