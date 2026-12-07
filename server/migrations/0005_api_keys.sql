-- API keys for /api/v1 (see server/src/api/priceApi.ts). Only the SHA-256 hash of a key is
-- stored; the key itself is shown once by scripts/create-api-key.mjs.
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'internal',
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
