-- MarketSyncWeb initial Cloudflare D1 / SQLite schema
-- Keeps user_preferences as one compact row per user to respect D1 free-tier write quotas.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  bnet_id TEXT NOT NULL UNIQUE,
  battletag TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT 'us',
  notification_email TEXT,
  email_enabled INTEGER NOT NULL DEFAULT 0,
  on_site_enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  region TEXT NOT NULL DEFAULT 'us',
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS characters (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  region TEXT NOT NULL,
  flavor TEXT NOT NULL,
  namespace TEXT NOT NULL,
  name TEXT NOT NULL,
  surname TEXT,
  realm_slug TEXT,
  ruleset TEXT,
  faction TEXT,
  level INTEGER,
  class_name TEXT,
  source TEXT NOT NULL DEFAULT 'bnet',
  race TEXT,
  portrait TEXT,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_characters_user_id ON characters(user_id);
CREATE INDEX IF NOT EXISTS idx_characters_user_source ON characters(user_id, source);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  active_character_id TEXT,
  default_flavor TEXT,
  default_partition TEXT,
  default_faction TEXT,
  favorites_json TEXT NOT NULL DEFAULT '[]',
  bags_json TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS synced_lists (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  flavor TEXT,
  partition_key TEXT,
  faction TEXT,
  character_id TEXT,
  ms1_string TEXT NOT NULL,
  list_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_synced_lists_user_id ON synced_lists(user_id);

CREATE TABLE IF NOT EXISTS alert_rules (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  character_id TEXT,
  list_id TEXT,
  flavor TEXT NOT NULL,
  partition_key TEXT NOT NULL,
  faction TEXT NOT NULL,
  item_key TEXT NOT NULL,
  condition TEXT NOT NULL DEFAULT 'below',
  max_price_copper INTEGER NOT NULL DEFAULT 0,
  threshold_value REAL NOT NULL DEFAULT 0,
  urgent INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  notify_onsite INTEGER NOT NULL DEFAULT 1,
  email_enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alert_rules_user_id ON alert_rules(user_id);
CREATE INDEX IF NOT EXISTS idx_alert_rules_enabled_flavor ON alert_rules(enabled, flavor);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  alert_rule_id TEXT REFERENCES alert_rules(id) ON DELETE SET NULL,
  flavor TEXT NOT NULL,
  partition_key TEXT NOT NULL,
  faction TEXT NOT NULL,
  item_key TEXT NOT NULL,
  item_name TEXT NOT NULL,
  observed_price_copper INTEGER NOT NULL,
  threshold_price_copper INTEGER NOT NULL,
  condition TEXT NOT NULL DEFAULT 'below',
  observed_value REAL,
  threshold_value REAL,
  delta_qty INTEGER,
  sold_per_day REAL,
  urgent INTEGER NOT NULL DEFAULT 0,
  snapshot_timestamp INTEGER NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  emailed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_rule_snapshot
  ON notifications(alert_rule_id, snapshot_timestamp)
  WHERE alert_rule_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS snapshot_cursors (
  scope_key TEXT NOT NULL DEFAULT '__global__',
  flavor TEXT NOT NULL,
  snapshot_path TEXT NOT NULL,
  snapshot_timestamp INTEGER NOT NULL,
  evaluated_at TEXT NOT NULL,
  PRIMARY KEY (scope_key, flavor)
);
