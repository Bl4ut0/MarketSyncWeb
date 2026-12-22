export const DV2_SDK_VERSION = '1.0' as const;
export const DV2_SDK_CHANNEL = 'marketsync.sdk.v1' as const;

/**
 * Unix timestamp (seconds) for 2026-12-19T19:00:00Z.
 * Captures at or after this instant separate buyout and bid-only lanes.
 * Older captures mixed bid values into buyout prices when buyout was absent.
 */
export const BID_SEPARATED_AFTER_UNIX = 1797706800 as const;

export const DV2_MAX_REQUEST_BYTES = 16 * 1024;
export const DV2_MAX_ID_LENGTH = 128;
export const DV2_MAX_PAGE_SIZE = 200;
export const DV2_MAX_HISTORY_BLOCKS = 36;

export type Dv2Capability =
  | 'read:prices'
  | 'read:history'
  | 'read:recipes'
  | 'read:analytics'
  | 'read:character';

export type Dv2Method =
  | 'prices.query'
  | 'prices.getItem'
  | 'prices.getItemMarkets'
  | 'history.getItem'
  | 'recipes.getCraftQuotes'
  | 'analytics.computeMarket'
  | 'analytics.getMarketStats'
  | 'character.getSummary';

/**
 * Public price quote with strictly separated buyout and bid-only lanes.
 * Missing prices are ALWAYS `null` (never `0`).
 */
export interface Dv2PriceQuote {
  itemId: number;
  name?: string;
  buyoutMin: number | null;
  buyoutMax: number | null;
  buyoutQty: number;
  bidMin: number | null;
  bidMax: number | null;
  bidQty: number;
  bidSeparated: boolean;
}

export type Dv2RpcErrorCode =
  | 'INVALID_REQUEST'
  | 'UNKNOWN_METHOD'
  | 'CAPABILITY_DENIED'
  | 'PAYLOAD_TOO_LARGE'
  | 'INVALID_PARAMS'
  | 'NOT_FOUND'
  | 'INTERNAL_ERROR';

export interface Dv2RpcError {
  code: Dv2RpcErrorCode;
  message: string;
  retryable?: boolean;
}

export interface Dv2ResponseMeta {
  captureTimestamp?: number;
  bidSeparated?: boolean;
  truncated?: boolean;
}

export interface Dv2RecoveryRequest<
  TParams extends Record<string, unknown> = Record<string, unknown>,
> {
  channel: typeof DV2_SDK_CHANNEL;
  version: typeof DV2_SDK_VERSION;
  id: string;
  method: Dv2Method;
  params?: TParams;
}

export type Dv2RecoveryResponse<TData = unknown> =
  | {
      channel: typeof DV2_SDK_CHANNEL;
      version: typeof DV2_SDK_VERSION;
      id: string;
      ok: true;
      data: TData;
      meta?: Dv2ResponseMeta;
    }
  | {
      channel: typeof DV2_SDK_CHANNEL;
      version: typeof DV2_SDK_VERSION;
      id: string;
      ok: false;
      error: Dv2RpcError;
    };

export interface Dv2PriceQueryResult {
  quotes: Dv2PriceQuote[];
  totalCount: number;
  page: number;
  totalPages: number;
  categoryCounts: Record<string, number>;
}

export interface Dv2ItemEntryResult {
  item: Dv2PriceQuote | null;
  parentItem?: Dv2PriceQuote;
}
