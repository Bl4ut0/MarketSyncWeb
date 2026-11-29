-- MarketSyncWeb migration 0002: Barrens Chat moderation, reports, admins, announcements,
-- plus scene & bag icon customization columns on user_preferences.

ALTER TABLE user_preferences ADD COLUMN scene_id TEXT;
ALTER TABLE user_preferences ADD COLUMN bag_icons_json TEXT;

CREATE TABLE IF NOT EXISTS admin_users (
  bnet_id TEXT PRIMARY KEY,
  battletag TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  granted_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_reports (
  id TEXT PRIMARY KEY,
  message_id INTEGER NOT NULL,
  message_author TEXT NOT NULL,
  message_user_id TEXT,
  message_battletag TEXT,
  message_text TEXT NOT NULL,
  message_faction TEXT NOT NULL,
  message_flavor TEXT NOT NULL,
  message_created_at INTEGER NOT NULL,
  reporter_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reporter_battletag TEXT NOT NULL,
  reason TEXT NOT NULL,
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  resolved_by TEXT,
  resolution_note TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_chat_reports_status_created ON chat_reports(status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_reports_reporter_msg
  ON chat_reports(message_id, reporter_user_id)
  WHERE status = 'open';

CREATE TABLE IF NOT EXISTS chat_moderations (
  id TEXT PRIMARY KEY,
  target_user_id TEXT NOT NULL,
  target_battletag TEXT,
  action TEXT NOT NULL,
  reason TEXT,
  issued_by TEXT NOT NULL,
  expires_at INTEGER,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_moderations_target ON chat_moderations(target_user_id, created_at);

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'update',
  pinned INTEGER NOT NULL DEFAULT 0,
  author_battletag TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_announcements_created ON announcements(pinned DESC, created_at DESC);

INSERT OR IGNORE INTO admin_users (bnet_id, battletag, role, granted_by, created_at)
VALUES ('691826', 'Bl4ut0#1901', 'owner', 'system', '2026-11-28T00:00:00.000Z');
