import type { FlavorId, NormalizedAuctionEntry } from '@marketsync/shared';
import type { snapshotClient } from '../lib/snapshotClient.js';
import type { SortDir, SortField } from '../workers/snapshotWorker.js';
import {
  BID_SEPARATED_AFTER_UNIX,
  DV2_MAX_HISTORY_BLOCKS,
  DV2_MAX_ID_LENGTH,
  DV2_MAX_PAGE_SIZE,
  DV2_MAX_REQUEST_BYTES,
  DV2_SDK_CHANNEL,
  DV2_SDK_VERSION,
  type Dv2Capability,
  type Dv2ItemEntryResult,
  type Dv2Method,
  type Dv2PriceQueryResult,
  type Dv2PriceQuote,
  type Dv2RecoveryRequest,
  type Dv2RecoveryResponse,
  type Dv2ResponseMeta,
  type Dv2RpcError,
  type Dv2RpcErrorCode,
} from './sdkTypes.js';

const METHOD_CAPABILITIES: Readonly<Record<Dv2Method, Dv2Capability>> = Object.freeze({
  'prices.query': 'read:prices',
  'prices.getItem': 'read:prices',
  'prices.getItemMarkets': 'read:prices',
  'history.getItem': 'read:history',
  'recipes.getCraftQuotes': 'read:recipes',
  'analytics.computeMarket': 'read:analytics',
  'analytics.getMarketStats': 'read:analytics',
  'character.getSummary': 'read:character',
});

const textEncoder = new TextEncoder();

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toNullablePrice(value: number | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value;
}

function toNonNegativeInt(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function isBidSeparatedTimestamp(captureTimestamp: number): boolean {
  return Number.isFinite(captureTimestamp) && captureTimestamp >= BID_SEPARATED_AFTER_UNIX;
}

function hasCapability(
  granted: readonly Dv2Capability[] | ReadonlySet<Dv2Capability>,
  required: Dv2Capability,
): boolean {
  return Array.isArray(granted) ? granted.includes(required) : (granted as ReadonlySet<Dv2Capability>).has(required);
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Internal error');
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/ms_session=[^;\s]+/gi, 'ms_session=[redacted]')
    .replace(/(token|apikey|api_key|key|secret|password|cookie)=[^&\s]+/gi, '$1=[redacted]')
    .replace(/https?:\/\/[^\s)]+/gi, '[url]')
    .slice(0, 240);
}

function makeErrorResponse(
  id: string,
  code: Dv2RpcErrorCode,
  message: string,
  retryable?: boolean,
): Dv2RecoveryResponse<never> {
  const error: Dv2RpcError = {
    code,
    message,
    ...(retryable !== undefined ? { retryable } : {}),
  };
  return {
    channel: DV2_SDK_CHANNEL,
    version: DV2_SDK_VERSION,
    id,
    ok: false,
    error,
  };
}

function makeSuccessResponse<T>(
  id: string,
  data: T,
  meta?: Dv2ResponseMeta,
): Dv2RecoveryResponse<T> {
  return {
    channel: DV2_SDK_CHANNEL,
    version: DV2_SDK_VERSION,
    id,
    ok: true,
    data,
    ...(meta ? { meta } : {}),
  };
}

function readRequiredString(
  params: Record<string, unknown>,
  key: string,
): string | null {
  const val = params[key];
  return typeof val === 'string' && val.length > 0 ? val : null;
}

function readOptionalNumber(
  params: Record<string, unknown>,
  key: string,
): number | undefined {
  const val = params[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

function readOptionalString(
  params: Record<string, unknown>,
  key: string,
): string | undefined {
  const val = params[key];
  return typeof val === 'string' ? val : undefined;
}

/**
 * Converts a `NormalizedAuctionEntry` into a `Dv2PriceQuote`.
 * Missing or zero prices are strictly mapped to `null`.
 */
export function toDv2PriceQuote(
  entry: NormalizedAuctionEntry,
  captureTimestamp: number,
  name?: string,
): Dv2PriceQuote {
  const buyoutMin = toNullablePrice(entry.minPrice);
  const buyoutMax = toNullablePrice(entry.maxPrice);
  const bidMin = toNullablePrice(entry.bidMinPrice);
  const bidMax = toNullablePrice(entry.bidMaxPrice);
  const bidSeparated = isBidSeparatedTimestamp(captureTimestamp);

  return {
    itemId: entry.itemId,
    ...(name !== undefined ? { name } : {}),
    buyoutMin,
    buyoutMax,
    buyoutQty: toNonNegativeInt(entry.totalQty),
    bidMin,
    bidMax,
    bidQty: toNonNegativeInt(entry.bidQty),
    bidSeparated,
  };
}

export function getRequiredCapability(method: string): Dv2Capability | null {
  if (!Object.hasOwn(METHOD_CAPABILITIES, method)) {
    return null;
  }
  return METHOD_CAPABILITIES[method as Dv2Method];
}

export function isMethodAllowed(
  method: string,
  capabilities: readonly Dv2Capability[] | ReadonlySet<Dv2Capability>,
): boolean {
  const required = getRequiredCapability(method);
  if (required === null) {
    return false;
  }
  return hasCapability(capabilities, required);
}

export interface Dv2DataBridgeDeps {
  queryEntries?: typeof snapshotClient.queryEntries;
  getItemEntry?: typeof snapshotClient.getItemEntry;
  getItemMarkets?: typeof snapshotClient.getItemMarkets;
  getItemHistory?: typeof snapshotClient.getItemHistory;
  getCraftQuotes?: typeof snapshotClient.getCraftQuotes;
  computeMarketAnalytics?: typeof snapshotClient.computeMarketAnalytics;
  getMarketStats?: typeof snapshotClient.getMarketStats;
  getCharacterSummary?: () => Promise<unknown>;
  maxRequestBytes?: number;
  maxPageSize?: number;
  maxHistoryBlocks?: number;
}

export interface Dv2DataBridge {
  handle(
    req: unknown,
    grantedCapabilities: readonly Dv2Capability[] | ReadonlySet<Dv2Capability>,
    signal?: AbortSignal,
  ): Promise<Dv2RecoveryResponse>;
}

const VALID_SORT_FIELDS: ReadonlySet<string> = new Set([
  'minPrice',
  'maxPrice',
  'totalQty',
  'listings',
  'name',
  'category',
  'quality',
  'level',
]);

const VALID_SORT_DIRS: ReadonlySet<string> = new Set(['asc', 'desc']);

function parseEnvelope(
  raw: unknown,
  maxRequestBytes: number,
):
  | { ok: true; req: Dv2RecoveryRequest }
  | { ok: false; response: Dv2RecoveryResponse<never> } {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      response: makeErrorResponse('', 'INVALID_REQUEST', 'Request envelope must be a plain object.'),
    };
  }

  const id = typeof raw.id === 'string' ? raw.id : '';

  let serialized: string;
  try {
    serialized = JSON.stringify(raw);
  } catch {
    return {
      ok: false,
      response: makeErrorResponse(id, 'INVALID_REQUEST', 'Request envelope must be JSON-serializable.'),
    };
  }

  if (textEncoder.encode(serialized).byteLength > maxRequestBytes) {
    return {
      ok: false,
      response: makeErrorResponse(
        id,
        'PAYLOAD_TOO_LARGE',
        `Request exceeds maximum allowed size (${maxRequestBytes} bytes).`,
      ),
    };
  }

  if (raw.channel !== DV2_SDK_CHANNEL) {
    return {
      ok: false,
      response: makeErrorResponse(id, 'INVALID_REQUEST', `Expected channel '${DV2_SDK_CHANNEL}'.`),
    };
  }

  if (raw.version !== DV2_SDK_VERSION) {
    return {
      ok: false,
      response: makeErrorResponse(id, 'INVALID_REQUEST', `Unsupported SDK version; expected '${DV2_SDK_VERSION}'.`),
    };
  }

  if (typeof raw.id !== 'string' || raw.id.length === 0 || raw.id.length > DV2_MAX_ID_LENGTH) {
    return {
      ok: false,
      response: makeErrorResponse('', 'INVALID_REQUEST', 'Request id must be a non-empty string.'),
    };
  }

  if (typeof raw.method !== 'string' || raw.method.length === 0) {
    return {
      ok: false,
      response: makeErrorResponse(raw.id, 'INVALID_REQUEST', 'Request method must be a non-empty string.'),
    };
  }

  if (raw.params !== undefined && !isPlainObject(raw.params)) {
    return {
      ok: false,
      response: makeErrorResponse(raw.id, 'INVALID_REQUEST', 'Request params must be a plain object.'),
    };
  }

  return {
    ok: true,
    req: {
      channel: DV2_SDK_CHANNEL,
      version: DV2_SDK_VERSION,
      id: raw.id,
      method: raw.method as Dv2Method,
      ...(raw.params ? { params: raw.params } : {}),
    },
  };
}

function rowToQuote(
  row: NormalizedAuctionEntry & { name?: string },
  captureTimestamp: number,
): Dv2PriceQuote {
  return toDv2PriceQuote(row, captureTimestamp, row.name);
}

/**
 * Creates a safe, capability-gated RPC bridge for `marketsync.sdk.v1`.
 * Delegates to injected `snapshotClient`-shaped dependencies without exposing
 * raw tokens, cookies, or private URLs.
 */
export function createDv2DataBridge(deps: Dv2DataBridgeDeps): Dv2DataBridge {
  const maxRequestBytes = deps.maxRequestBytes ?? DV2_MAX_REQUEST_BYTES;
  const maxPageSize = deps.maxPageSize ?? DV2_MAX_PAGE_SIZE;
  const maxHistoryBlocks = deps.maxHistoryBlocks ?? DV2_MAX_HISTORY_BLOCKS;

  async function dispatch(
    req: Dv2RecoveryRequest,
    signal?: AbortSignal,
  ): Promise<Dv2RecoveryResponse> {
    const params = req.params ?? {};

    switch (req.method) {
      case 'prices.query': {
        if (!deps.queryEntries) {
          return makeErrorResponse(req.id, 'NOT_FOUND', 'Price query backend is not available.');
        }
        const path = readRequiredString(params, 'path');
        const partitionKey = readRequiredString(params, 'partitionKey');
        const faction = readRequiredString(params, 'faction');
        if (!path || !partitionKey || !faction) {
          return makeErrorResponse(
            req.id,
            'INVALID_PARAMS',
            'prices.query requires path, partitionKey, and faction strings.',
          );
        }
        const page = readOptionalNumber(params, 'page') ?? 1;
        const pageSize = readOptionalNumber(params, 'pageSize') ?? 50;
        if (!Number.isInteger(page) || page < 1) {
          return makeErrorResponse(req.id, 'INVALID_PARAMS', 'page must be a positive integer.');
        }
        if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > maxPageSize) {
          return makeErrorResponse(
            req.id,
            'PAYLOAD_TOO_LARGE',
            `pageSize must be an integer between 1 and ${maxPageSize}.`,
          );
        }
        const sortByRaw = readOptionalString(params, 'sortBy') ?? 'name';
        const sortDirRaw = readOptionalString(params, 'sortDir') ?? 'asc';
        if (!VALID_SORT_FIELDS.has(sortByRaw) || !VALID_SORT_DIRS.has(sortDirRaw)) {
          return makeErrorResponse(req.id, 'INVALID_PARAMS', 'Invalid sortBy or sortDir value.');
        }
        const captureTimestamp = readOptionalNumber(params, 'captureTimestamp') ?? 0;
        const result = await deps.queryEntries({
          path,
          flavor: readOptionalString(params, 'flavor') as FlavorId | undefined,
          locale: readOptionalString(params, 'locale'),
          partitionKey,
          faction,
          search: readOptionalString(params, 'search') ?? '',
          exactMatch: typeof params.exactMatch === 'boolean' ? params.exactMatch : undefined,
          quality: readOptionalString(params, 'quality') ?? 'all',
          ahCategory: readOptionalString(params, 'ahCategory'),
          ahSubcategory: readOptionalString(params, 'ahSubcategory'),
          minLevel: readOptionalNumber(params, 'minLevel'),
          maxLevel: readOptionalNumber(params, 'maxLevel'),
          sortBy: sortByRaw as SortField,
          sortDir: sortDirRaw as SortDir,
          page,
          pageSize,
        });
        const data: Dv2PriceQueryResult = {
          quotes: result.rows.map((row) => rowToQuote(row, captureTimestamp)),
          totalCount: result.totalCount,
          page: result.page,
          totalPages: result.totalPages,
          categoryCounts: result.categoryCounts,
        };
        return makeSuccessResponse(req.id, data, {
          captureTimestamp,
          bidSeparated: isBidSeparatedTimestamp(captureTimestamp),
        });
      }

      case 'prices.getItem': {
        if (!deps.getItemEntry) {
          return makeErrorResponse(req.id, 'NOT_FOUND', 'Item lookup backend is not available.');
        }
        const path = readRequiredString(params, 'path');
        const flavor = readRequiredString(params, 'flavor') as FlavorId | null;
        const partitionKey = readRequiredString(params, 'partitionKey');
        const faction = readRequiredString(params, 'faction');
        const itemKey = readRequiredString(params, 'itemKey');
        if (!path || !flavor || !partitionKey || !faction || !itemKey) {
          return makeErrorResponse(
            req.id,
            'INVALID_PARAMS',
            'prices.getItem requires path, flavor, partitionKey, faction, and itemKey.',
          );
        }
        const captureTimestamp = readOptionalNumber(params, 'captureTimestamp') ?? 0;
        const res = await deps.getItemEntry({
          path,
          flavor,
          locale: readOptionalString(params, 'locale'),
          partitionKey,
          faction,
          itemKey,
        });
        const data: Dv2ItemEntryResult = {
          item: res.item ? rowToQuote(res.item, captureTimestamp) : null,
          ...(res.parentItem ? { parentItem: rowToQuote(res.parentItem, captureTimestamp) } : {}),
        };
        return makeSuccessResponse(req.id, data, {
          captureTimestamp,
          bidSeparated: isBidSeparatedTimestamp(captureTimestamp),
        });
      }

      case 'prices.getItemMarkets': {
        if (!deps.getItemMarkets) {
          return makeErrorResponse(req.id, 'NOT_FOUND', 'Item markets backend is not available.');
        }
        const path = readRequiredString(params, 'path');
        const flavor = readRequiredString(params, 'flavor') as FlavorId | null;
        const itemId = readOptionalNumber(params, 'itemId');
        if (!path || !flavor || itemId === undefined || !Number.isInteger(itemId) || itemId <= 0) {
          return makeErrorResponse(
            req.id,
            'INVALID_PARAMS',
            'prices.getItemMarkets requires path, flavor, and a positive integer itemId.',
          );
        }
        const markets = await deps.getItemMarkets({ path, flavor, itemId });
        return makeSuccessResponse(req.id, markets);
      }

      case 'history.getItem': {
        if (!deps.getItemHistory) {
          return makeErrorResponse(req.id, 'NOT_FOUND', 'Item history backend is not available.');
        }
        const blocks = params.blocks;
        const partitionKey = readRequiredString(params, 'partitionKey');
        const faction = readRequiredString(params, 'faction');
        const itemKey = readRequiredString(params, 'itemKey');
        if (!Array.isArray(blocks) || !partitionKey || !faction || !itemKey) {
          return makeErrorResponse(
            req.id,
            'INVALID_PARAMS',
            'history.getItem requires blocks array, partitionKey, faction, and itemKey.',
          );
        }
        if (blocks.length > maxHistoryBlocks) {
          return makeErrorResponse(
            req.id,
            'PAYLOAD_TOO_LARGE',
            `blocks array exceeds maximum allowed length (${maxHistoryBlocks}).`,
          );
        }
        const controller = signal ? undefined : new AbortController();
        const effectiveSignal = signal ?? controller!.signal;
        const res = await deps.getItemHistory(
          {
            blocks: blocks as Array<{ path: string; flavor: FlavorId }>,
            partitionKey,
            faction,
            itemKey,
            groupedItemId: readOptionalNumber(params, 'groupedItemId'),
            region: readOptionalString(params, 'region'),
          },
          effectiveSignal,
        );
        return makeSuccessResponse(req.id, res);
      }

      case 'recipes.getCraftQuotes': {
        if (!deps.getCraftQuotes) {
          return makeErrorResponse(req.id, 'NOT_FOUND', 'Craft quotes backend is not available.');
        }
        const path = readRequiredString(params, 'path');
        const flavor = readRequiredString(params, 'flavor') as FlavorId | null;
        const partitionKey = readRequiredString(params, 'partitionKey');
        const faction = readRequiredString(params, 'faction');
        if (!path || !flavor || !partitionKey || !faction) {
          return makeErrorResponse(
            req.id,
            'INVALID_PARAMS',
            'recipes.getCraftQuotes requires path, flavor, partitionKey, and faction.',
          );
        }
        const quotes = await deps.getCraftQuotes({
          path,
          flavor,
          locale: readOptionalString(params, 'locale'),
          partitionKey,
          faction,
        });
        return makeSuccessResponse(req.id, quotes);
      }

      case 'analytics.computeMarket': {
        if (!deps.computeMarketAnalytics) {
          return makeErrorResponse(req.id, 'NOT_FOUND', 'Market analytics backend is not available.');
        }
        const currentPath = readRequiredString(params, 'currentPath');
        const flavor = readRequiredString(params, 'flavor') as FlavorId | null;
        const blocks = params.blocks;
        const partitionKey = readRequiredString(params, 'partitionKey');
        const faction = readRequiredString(params, 'faction');
        if (!currentPath || !flavor || !Array.isArray(blocks) || !partitionKey || !faction) {
          return makeErrorResponse(
            req.id,
            'INVALID_PARAMS',
            'analytics.computeMarket requires currentPath, flavor, blocks, partitionKey, and faction.',
          );
        }
        if (blocks.length > maxHistoryBlocks) {
          return makeErrorResponse(
            req.id,
            'PAYLOAD_TOO_LARGE',
            `blocks array exceeds maximum allowed length (${maxHistoryBlocks}).`,
          );
        }
        const controller = signal ? undefined : new AbortController();
        const effectiveSignal = signal ?? controller!.signal;
        const analytics = await deps.computeMarketAnalytics(
          {
            currentPath,
            flavor,
            locale: readOptionalString(params, 'locale'),
            blocks: blocks as Parameters<typeof snapshotClient.computeMarketAnalytics>[0]['blocks'],
            partitionKey,
            faction,
            ahCategory: readOptionalString(params, 'ahCategory'),
          },
          effectiveSignal,
        );
        return makeSuccessResponse(req.id, analytics);
      }

      case 'analytics.getMarketStats': {
        if (!deps.getMarketStats) {
          return makeErrorResponse(req.id, 'NOT_FOUND', 'Market stats backend is not available.');
        }
        const currentPath = readRequiredString(params, 'currentPath');
        const flavor = readRequiredString(params, 'flavor') as FlavorId | null;
        const blocks = params.blocks;
        const partitionKey = readRequiredString(params, 'partitionKey');
        const faction = readRequiredString(params, 'faction');
        if (!currentPath || !flavor || !Array.isArray(blocks) || !partitionKey || !faction) {
          return makeErrorResponse(
            req.id,
            'INVALID_PARAMS',
            'analytics.getMarketStats requires currentPath, flavor, blocks, partitionKey, and faction.',
          );
        }
        if (blocks.length > maxHistoryBlocks) {
          return makeErrorResponse(
            req.id,
            'PAYLOAD_TOO_LARGE',
            `blocks array exceeds maximum allowed length (${maxHistoryBlocks}).`,
          );
        }
        const stats = await deps.getMarketStats(
          {
            currentPath,
            flavor,
            blocks: blocks as Parameters<typeof snapshotClient.getMarketStats>[0]['blocks'],
            partitionKey,
            faction,
          },
          signal,
        );
        return makeSuccessResponse(req.id, stats);
      }

      case 'character.getSummary': {
        if (!deps.getCharacterSummary) {
          return makeErrorResponse(req.id, 'NOT_FOUND', 'Character summary backend is not available.');
        }
        const summary = await deps.getCharacterSummary();
        return makeSuccessResponse(req.id, summary);
      }
    }
  }

  return {
    async handle(
      rawReq: unknown,
      grantedCapabilities: readonly Dv2Capability[] | ReadonlySet<Dv2Capability>,
      signal?: AbortSignal,
    ): Promise<Dv2RecoveryResponse> {
      const parsed = parseEnvelope(rawReq, maxRequestBytes);
      if (!parsed.ok) {
        return parsed.response;
      }
      const { req } = parsed;

      const required = getRequiredCapability(req.method);
      if (required === null) {
        return makeErrorResponse(req.id, 'UNKNOWN_METHOD', `Unknown SDK method '${req.method}'.`);
      }

      if (!hasCapability(grantedCapabilities, required)) {
        return makeErrorResponse(
          req.id,
          'CAPABILITY_DENIED',
          `Method '${req.method}' requires capability '${required}'.`,
        );
      }

      try {
        return await dispatch(req, signal);
      } catch (err) {
        return makeErrorResponse(req.id, 'INTERNAL_ERROR', sanitizeErrorMessage(err), true);
      }
    },
  };
}
