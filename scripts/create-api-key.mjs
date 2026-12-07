// Creates an API key for /api/v1. Prints the key once and the SQL that stores its hash.
// Usage: node scripts/create-api-key.mjs "<label>" [tier]
//
// The key is never stored. Run the printed SQL against the D1 database, for example:
//   node node_modules/wrangler/bin/wrangler.js d1 execute marketsync-web --remote --command "<SQL>"
import { createHash, randomBytes, randomUUID } from 'node:crypto';

const label = process.argv[2];
const tier = process.argv[3] ?? 'internal';
if (!label || label.length > 80) {
  console.error('Usage: node scripts/create-api-key.mjs "<label>" [tier]');
  process.exit(1);
}
if (!/^[a-z]+$/.test(tier)) {
  console.error('Tier must be a single lowercase word.');
  process.exit(1);
}

const key = `msk_${randomBytes(32).toString('base64url')}`;
const hash = createHash('sha256').update(key).digest('hex');
const id = randomUUID();
const escaped = (s) => s.replace(/'/g, "''");
const sql = `INSERT INTO api_keys (id, key_hash, label, tier, created_at) VALUES ('${id}', '${hash}', '${escaped(label)}', '${escaped(tier)}', ${Date.now()});`;

console.log('API key (shown once, store it now):');
console.log(key);
console.log('');
console.log('SQL to store its hash in D1:');
console.log(sql);
