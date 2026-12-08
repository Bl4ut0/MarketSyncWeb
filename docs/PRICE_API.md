# MarketSync item price API

Read-only item prices from the latest hourly auction capture, one market per partition and faction.

Base URL (test host, until the site has its own domain): `https://mstest.bl4ut0.dev/api/v1`

## Endpoints

| Call | Returns |
| --- | --- |
| `GET /api/v1/price?itemId=2589&flavor=retail&region=us` | One item: its markets, cheapest first, plus `lowest`. |
| `GET /api/v1/prices?ids=2589,2592&flavor=retail&region=us` | Up to 25 items in one call. Ids with no price go under `missing`. |

Parameters:

- `itemId` (single) or `ids` (batch, comma-separated whole numbers, no duplicates). Required.
- `flavor`: one of `forever`, `classic`, `classicEra`, `anniversary`, `retail`. Default `retail`.
- `region`: one of `us`, `eu`, `kr`, `tw`. Default `us`.

## Examples

Single item:

```bash
curl -H "Authorization: Bearer msk_YOUR_KEY" \
  "https://mstest.bl4ut0.dev/api/v1/price?itemId=2589&flavor=retail&region=us"
```

```json
{
  "flavor": "retail",
  "region": "us",
  "timestamp": 1796709950,
  "itemId": 2589,
  "name": "Linen Cloth",
  "markets": [
    { "partition": "region", "faction": "Commodities", "minPrice": 900, "totalQty": 392353, "listings": 192 }
  ],
  "lowest": { "partition": "region", "faction": "Commodities", "minPrice": 900, "totalQty": 392353, "listings": 192 }
}
```

Batch, with the `X-Api-Key` header instead of `Authorization`:

```bash
curl -H "X-Api-Key: msk_YOUR_KEY" \
  "https://mstest.bl4ut0.dev/api/v1/prices?ids=2589,1&flavor=retail&region=us"
```

```json
{
  "flavor": "retail",
  "region": "us",
  "timestamp": 1796709950,
  "items": [
    {
      "itemId": 2589,
      "name": "Linen Cloth",
      "markets": [
        { "partition": "region", "faction": "Commodities", "minPrice": 900, "totalQty": 392353, "listings": 192 }
      ],
      "lowest": { "partition": "region", "faction": "Commodities", "minPrice": 900, "totalQty": 392353, "listings": 192 }
    }
  ],
  "missing": [1]
}
```

Without a key, leave out the header. The call still works, with the lower per-IP limit.

## Response fields

- `minPrice` is in copper. `totalQty` is the total quantity listed. `listings` is the number of listings.
- `markets` is sorted cheapest first. `lowest` is the first entry in `markets`.
- `timestamp` is the capture time in Unix seconds. In a batch, it is the newest timestamp among the shards read.
- A market's `partition` is `region` or `pvp`, depending on the capture.
- Only base items are served. Variant listings (for example `647:5241`) are not included yet.

## Errors

Every error is JSON with an `error` field.

| Status | Body | When |
| --- | --- | --- |
| `400` | `{"error":"invalid_flavor"}` or `invalid_region` | Unknown `flavor` or `region`. |
| `400` | `{"error":"invalid_item_id"}` | `itemId` is not a whole number. |
| `400` | `{"error":"invalid_item_ids","max":25}` | `ids` is empty, has a non-number, has more than 25 ids, or repeats an id. |
| `401` | `{"error":"invalid_api_key"}` | The key is unknown or revoked. A sent key that is wrong is refused, not treated as keyless. |
| `404` | `{"error":"item_not_found","itemId":1}` | Single-item calls only. The item isn't in the capture. Batch calls list it under `missing` instead. |
| `429` | `{"error":"rate_limited"}` | Too many requests. Sent with `Retry-After: 60`. |
| `503` | `{"error":"prices_unavailable"}` | No prices published for that flavor and region yet. Anniversary and Classic Era have none today. |

## Limits and keys

- **No key:** 30 requests per minute per client IP.
- **With a key:** 600 requests per minute per key.

Send the key as `Authorization: Bearer msk_…` or as `X-Api-Key: msk_…`.

Keys are issued by the site operator. Keep them private.

## Operator notes

- Keys are created with `node scripts/create-api-key.mjs "<label>" [tier]`. The key is printed once. The printed SQL stores only its SHA-256 hash in the `api_keys` table. To revoke a key, set `revoked_at` on its row.
- Prices come from `prices/v2/<flavor>/<region>/shard-<n>.json` in the R2 data bucket, where `n = itemId % 16`. The data pipeline writes them hourly from the newest capture (MarketSyncData `scripts/build-prices.js`), and only when that capture is new.
- Each shard holds only the base items in its slice, so a lookup reads one small file.
