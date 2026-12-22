import type { NormalizedAuctionEntry } from '@marketsync/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  createDv2DataBridge,
  getRequiredCapability,
  isMethodAllowed,
  toDv2PriceQuote,
} from '../src/dv2/dataBridge.js';
import {
  BID_SEPARATED_AFTER_UNIX,
  DV2_MAX_HISTORY_BLOCKS,
  DV2_MAX_PAGE_SIZE,
  DV2_SDK_CHANNEL,
  DV2_SDK_VERSION,
  type Dv2Capability,
  type Dv2PriceQueryResult,
} from '../src/dv2/sdkTypes.js';

function makeEntry(overrides: Partial<NormalizedAuctionEntry> = {}): NormalizedAuctionEntry {
  return {
    itemKey: '10040',
    itemId: 10040,
    suffixId: 0,
    isPetCage: false,
    minPrice: 0,
    maxPrice: 0,
    totalQty: 0,
    listings: 0,
    time: BID_SEPARATED_AFTER_UNIX,
    ...overrides,
  };
}

describe('DV2 SDK constants', () => {
  it('exports the expected protocol identity and bid-separation boundary', () => {
    expect(DV2_SDK_VERSION).toBe('1.0');
    expect(DV2_SDK_CHANNEL).toBe('marketsync.sdk.v1');
    expect(BID_SEPARATED_AFTER_UNIX).toBe(1797706800);
  });
});

describe('toDv2PriceQuote', () => {
  it('converts a buyout-only entry with null bid prices and zero bidQty', () => {
    const entry = makeEntry({
      itemId: 13464,
      minPrice: 15_000,
      maxPrice: 22_500,
      totalQty: 40,
      listings: 4,
    });

    expect(toDv2PriceQuote(entry, BID_SEPARATED_AFTER_UNIX, 'Dreamfoil')).toEqual({
      itemId: 13464,
      name: 'Dreamfoil',
      buyoutMin: 15_000,
      buyoutMax: 22_500,
      buyoutQty: 40,
      bidMin: null,
      bidMax: null,
      bidQty: 0,
      bidSeparated: true,
    });
  });

  it('converts a bid-only-only entry with null buyout prices (never 0)', () => {
    const entry = makeEntry({
      itemId: 19999,
      minPrice: 0,
      maxPrice: 0,
      totalQty: 0,
      listings: 0,
      bidMinPrice: 4_200,
      bidMaxPrice: 6_000,
      bidQty: 3,
      bidListings: 2,
    });

    expect(toDv2PriceQuote(entry, BID_SEPARATED_AFTER_UNIX + 3600)).toEqual({
      itemId: 19999,
      buyoutMin: null,
      buyoutMax: null,
      buyoutQty: 0,
      bidMin: 4_200,
      bidMax: 6_000,
      bidQty: 3,
      bidSeparated: true,
    });
  });

  it('preserves both lanes independently for the mixed Shadoweave Mask case', () => {
    const entry = makeEntry({
      itemKey: '10025',
      itemId: 10025,
      minPrice: 95_000,
      maxPrice: 120_000,
      totalQty: 2,
      listings: 2,
      bidMinPrice: 18_500,
      bidMaxPrice: 25_000,
      bidQty: 1,
      bidListings: 1,
    });

    const quote = toDv2PriceQuote(entry, BID_SEPARATED_AFTER_UNIX, 'Shadoweave Mask');
    expect(quote).toEqual({
      itemId: 10025,
      name: 'Shadoweave Mask',
      buyoutMin: 95_000,
      buyoutMax: 120_000,
      buyoutQty: 2,
      bidMin: 18_500,
      bidMax: 25_000,
      bidQty: 1,
      bidSeparated: true,
    });
  });

  it('marks captures before 2026-12-19 19:00 UTC as bidSeparated: false', () => {
    const entry = makeEntry({
      itemId: 2589,
      minPrice: 120,
      maxPrice: 200,
      totalQty: 100,
      listings: 5,
    });

    const preQuote = toDv2PriceQuote(entry, BID_SEPARATED_AFTER_UNIX - 1, 'Linen Cloth');
    expect(preQuote.bidSeparated).toBe(false);
    expect(preQuote.bidMin).toBeNull();
    expect(preQuote.bidMax).toBeNull();

    const exactQuote = toDv2PriceQuote(entry, BID_SEPARATED_AFTER_UNIX, 'Linen Cloth');
    expect(exactQuote.bidSeparated).toBe(true);
  });

  it('omits name when undefined and treats negative or non-finite prices as null', () => {
    const entry = makeEntry({
      itemId: 777,
      minPrice: -5,
      maxPrice: Number.NaN,
      totalQty: -2,
      bidMinPrice: Number.POSITIVE_INFINITY,
      bidMaxPrice: 0,
      bidQty: Number.NaN,
    });

    const quote = toDv2PriceQuote(entry, BID_SEPARATED_AFTER_UNIX);
    expect('name' in quote).toBe(false);
    expect(quote.buyoutMin).toBeNull();
    expect(quote.buyoutMax).toBeNull();
    expect(quote.buyoutQty).toBe(0);
    expect(quote.bidMin).toBeNull();
    expect(quote.bidMax).toBeNull();
    expect(quote.bidQty).toBe(0);
  });
});

describe('isMethodAllowed & capability gating', () => {
  it('maps each SDK method to its required capability', () => {
    expect(getRequiredCapability('prices.query')).toBe('read:prices');
    expect(getRequiredCapability('prices.getItem')).toBe('read:prices');
    expect(getRequiredCapability('prices.getItemMarkets')).toBe('read:prices');
    expect(getRequiredCapability('history.getItem')).toBe('read:history');
    expect(getRequiredCapability('recipes.getCraftQuotes')).toBe('read:recipes');
    expect(getRequiredCapability('analytics.computeMarket')).toBe('read:analytics');
    expect(getRequiredCapability('analytics.getMarketStats')).toBe('read:analytics');
    expect(getRequiredCapability('character.getSummary')).toBe('read:character');
    expect(getRequiredCapability('admin.deleteEverything')).toBeNull();
    expect(getRequiredCapability('toString')).toBeNull();
    expect(getRequiredCapability('__proto__')).toBeNull();
  });

  it('checks granted capabilities for both arrays and Sets', () => {
    const capsArray: Dv2Capability[] = ['read:prices', 'read:history'];
    const capsSet = new Set<Dv2Capability>(['read:analytics']);

    expect(isMethodAllowed('prices.query', capsArray)).toBe(true);
    expect(isMethodAllowed('history.getItem', capsArray)).toBe(true);
    expect(isMethodAllowed('recipes.getCraftQuotes', capsArray)).toBe(false);
    expect(isMethodAllowed('character.getSummary', capsArray)).toBe(false);

    expect(isMethodAllowed('analytics.computeMarket', capsSet)).toBe(true);
    expect(isMethodAllowed('analytics.getMarketStats', capsSet)).toBe(true);
    expect(isMethodAllowed('prices.query', capsSet)).toBe(false);
    expect(isMethodAllowed('__proto__', capsSet)).toBe(false);
  });
});

describe('createDv2DataBridge', () => {
  it('rejects malformed envelopes', async () => {
    const bridge = createDv2DataBridge({});

    const cases: Array<[string, unknown, string]> = [
      ['null', null, 'INVALID_REQUEST'],
      ['array', [], 'INVALID_REQUEST'],
      [
        'wrong channel',
        { channel: 'other.v1', version: DV2_SDK_VERSION, id: '1', method: 'prices.query' },
        'INVALID_REQUEST',
      ],
      [
        'wrong version',
        { channel: DV2_SDK_CHANNEL, version: '2.0', id: '2', method: 'prices.query' },
        'INVALID_REQUEST',
      ],
      [
        'empty id',
        { channel: DV2_SDK_CHANNEL, version: DV2_SDK_VERSION, id: '', method: 'prices.query' },
        'INVALID_REQUEST',
      ],
      [
        'non-object params',
        {
          channel: DV2_SDK_CHANNEL,
          version: DV2_SDK_VERSION,
          id: '3',
          method: 'prices.query',
          params: ['bad'],
        },
        'INVALID_REQUEST',
      ],
    ];

    for (const [label, payload, expectedCode] of cases) {
      const res = await bridge.handle(payload, ['read:prices']);
      expect(res.ok, label).toBe(false);
      if (!res.ok) {
        expect(res.error.code, label).toBe(expectedCode);
      }
    }

    const circular: Record<string, unknown> = {
      channel: DV2_SDK_CHANNEL,
      version: DV2_SDK_VERSION,
      id: 'circ',
      method: 'prices.query',
    };
    circular.self = circular;
    const circRes = await bridge.handle(circular, ['read:prices']);
    expect(circRes.ok).toBe(false);
    if (!circRes.ok) {
      expect(circRes.error.code).toBe('INVALID_REQUEST');
    }
  });

  it('rejects oversized request payloads', async () => {
    const bridge = createDv2DataBridge({ maxRequestBytes: 128 });
    const res = await bridge.handle(
      {
        channel: DV2_SDK_CHANNEL,
        version: DV2_SDK_VERSION,
        id: 'big',
        method: 'prices.query',
        params: { search: 'x'.repeat(200) },
      },
      ['read:prices'],
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('PAYLOAD_TOO_LARGE');
    }
  });

  it('rejects unknown methods and missing capabilities', async () => {
    const bridge = createDv2DataBridge({});

    const unknownRes = await bridge.handle(
      {
        channel: DV2_SDK_CHANNEL,
        version: DV2_SDK_VERSION,
        id: 'u1',
        method: 'secrets.dump',
      },
      ['read:prices', 'read:history', 'read:recipes', 'read:analytics', 'read:character'],
    );
    expect(unknownRes.ok).toBe(false);
    if (!unknownRes.ok) {
      expect(unknownRes.error.code).toBe('UNKNOWN_METHOD');
    }

    const deniedRes = await bridge.handle(
      {
        channel: DV2_SDK_CHANNEL,
        version: DV2_SDK_VERSION,
        id: 'd1',
        method: 'history.getItem',
        params: { blocks: [], partitionKey: 'pvp', faction: 'Alliance', itemKey: '10025' },
      },
      ['read:prices'],
    );
    expect(deniedRes.ok).toBe(false);
    if (!deniedRes.ok) {
      expect(deniedRes.error.code).toBe('CAPABILITY_DENIED');
    }
  });

  it('delegates prices.query and returns sanitized Dv2PriceQuote rows', async () => {
    const queryEntries = vi.fn().mockResolvedValue({
      rows: [
        {
          ...makeEntry({
            itemKey: '10025',
            itemId: 10025,
            minPrice: 90_000,
            maxPrice: 110_000,
            totalQty: 2,
            listings: 2,
            bidMinPrice: 15_000,
            bidMaxPrice: 20_000,
            bidQty: 1,
            bidListings: 1,
          }),
          name: 'Shadoweave Mask',
        },
      ],
      totalCount: 1,
      page: 1,
      totalPages: 1,
      categoryCounts: { armor: 1 },
    });

    const bridge = createDv2DataBridge({ queryEntries });
    const res = await bridge.handle(
      {
        channel: DV2_SDK_CHANNEL,
        version: DV2_SDK_VERSION,
        id: 'q1',
        method: 'prices.query',
        params: {
          path: 'datasets/forever/2026-12-22/07/us.json',
          partitionKey: 'pvp',
          faction: 'Alliance',
          captureTimestamp: BID_SEPARATED_AFTER_UNIX,
          pageSize: 25,
        },
      },
      ['read:prices'],
    );

    expect(queryEntries).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(true);
    if (res.ok) {
      const data = res.data as Dv2PriceQueryResult;
      expect(data.quotes).toEqual([
        {
          itemId: 10025,
          name: 'Shadoweave Mask',
          buyoutMin: 90_000,
          buyoutMax: 110_000,
          buyoutQty: 2,
          bidMin: 15_000,
          bidMax: 20_000,
          bidQty: 1,
          bidSeparated: true,
        },
      ]);
      expect(res.meta?.bidSeparated).toBe(true);
    }
  });

  it('enforces pageSize and history blocks limits', async () => {
    const bridge = createDv2DataBridge({
      queryEntries: vi.fn(),
      getItemHistory: vi.fn(),
    });

    const pageRes = await bridge.handle(
      {
        channel: DV2_SDK_CHANNEL,
        version: DV2_SDK_VERSION,
        id: 'p1',
        method: 'prices.query',
        params: {
          path: 'datasets/forever/us.json',
          partitionKey: 'pvp',
          faction: 'Horde',
          pageSize: DV2_MAX_PAGE_SIZE + 1,
        },
      },
      ['read:prices'],
    );
    expect(pageRes.ok).toBe(false);
    if (!pageRes.ok) {
      expect(pageRes.error.code).toBe('PAYLOAD_TOO_LARGE');
    }

    const histRes = await bridge.handle(
      {
        channel: DV2_SDK_CHANNEL,
        version: DV2_SDK_VERSION,
        id: 'h1',
        method: 'history.getItem',
        params: {
          blocks: Array.from({ length: DV2_MAX_HISTORY_BLOCKS + 1 }, (_, i) => ({
            path: `datasets/${i}.json`,
            flavor: 'forever',
          })),
          partitionKey: 'pvp',
          faction: 'Horde',
          itemKey: '10025',
        },
      },
      ['read:history'],
    );
    expect(histRes.ok).toBe(false);
    if (!histRes.ok) {
      expect(histRes.error.code).toBe('PAYLOAD_TOO_LARGE');
    }
  });

  it('redacts sensitive details from thrown backend errors', async () => {
    const bridge = createDv2DataBridge({
      getCharacterSummary: vi
        .fn()
        .mockRejectedValue(
          new Error(
            'Upstream failed: Bearer supersecret ms_session=abc123 https://private.example/api?token=xyz',
          ),
        ),
    });

    const res = await bridge.handle(
      {
        channel: DV2_SDK_CHANNEL,
        version: DV2_SDK_VERSION,
        id: 'err1',
        method: 'character.getSummary',
      },
      ['read:character'],
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INTERNAL_ERROR');
      expect(res.error.message).not.toContain('supersecret');
      expect(res.error.message).not.toContain('abc123');
      expect(res.error.message).not.toContain('private.example');
      expect(res.error.message).not.toContain('xyz');
    }
  });
});
