# MarketSync item price API

Read-only item prices from the latest hourly auction capture, one market per partition and faction.

Base URL: the MarketSync site, `/api/v1`.

## Endpoints

| Call | Returns |
| --- | --- |
| `GET /api/v1/price?itemId=647&flavor=retail&region=us` | One item: markets cheapest first, plus `lowest`. |
| `GET /api/v1/prices?ids=647,711&flavor=retail&region=us` | Up to 25 items in one call. Lists the ids it doesn't have under `missing`. |

`flavor` is one of `forever`, `classic`, `classicEra`, `anniversary`, `retail` (default `retail`). `region` is `us`, `eu`, `kr` or `tw` (default `us`).

A single-item response:

```json
{
  "flavor": "retail", "region": "us", "timestamp": 1795600000,
  "itemId": 647, "name": "Destiny",
  "markets": [
    { "partition": "pvp", "faction": "Alliance", "minPrice": 21000, "totalQty": 7, "listings": 4 }
  ],
  "lowest": { "partition": "pvp", "faction": "Alliance", "minPrice": 21000, "totalQty": 7, "listings": 4 }
}
```

Prices are copper. `timestamp` is the capture time in Unix seconds.

Errors: `400` bad parameters, `401` unknown or revoked key, `404` item not in the capture, `429` rate limited (with `Retry-After: 60`), `503` prices not published yet.

## Limits and keys

- **No key:** 30 requests per minute per client IP. Strict on purpose.
- **With a key:** 600 requests per minute per key.

Send the key as `Authorization: Bearer msk_…` or as `X-Api-Key: msk_…`. A key that is sent but unknown gets `401`; it does not fall back to the keyless limit.

Keys are created with `node scripts/create-api-key.mjs "<label>"`. The key is shown once. The printed SQL stores only its SHA-256 hash in the `api_keys` table. Revoke a key by setting `revoked_at` on its row.

## Data

Prices are read from `prices/v2/<flavor>/<region>/shard-<n>.json` in the data bucket, where `n = itemId % 16`. The data pipeline writes them each hour from the newest capture (MarketSyncData `scripts/build-prices.js`), and only when that capture is new, to stay inside R2's free write allowance. Each shard holds only the base items in its slice, so a lookup reads one small file. An edition with no priced items in a region (Anniversary and Classic Era today) has no shards and answers `503 prices_unavailable`.

Only base items are served. Variant listings (for example `647:5241`) are not included yet.
