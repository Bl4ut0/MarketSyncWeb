import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  isAlertCondition,
  type AdminRole,
  type AdminUserRecord,
  type AlertCondition,
  type AlertRule,
  type AnnouncementRecord,
  type ChatModerationAction,
  type ChatModerationRecord,
  type ChatModerationStatus,
  type ChatReportRecord,
  type ChatReportStatus,
  type CustomCharacterInput,
  type FlavorId,
  type LinkedCharacter,
  type NotificationItem,
  type UserPreferences,
} from '@marketsync/shared';
import {
  DuplicateChatReportError,
  MAX_CUSTOM_CHARACTERS,
  assertCopperPrice,
  buildCustomCharacterRecord,
  buildUserSearchPattern,
  clampCopperPrice,
  isUniqueConstraintError,
  mapAdminUserRow,
  mapAlertRuleRow,
  mapAnnouncementRow,
  mapCharacterRow,
  mapChatModerationRow,
  mapChatReportRow,
  mapNotificationRow,
  mapPreferencesRow,
  mapSessionRow,
  mapSnapshotCursorRow,
  mapSyncedListRow,
  mapUserRow,
  mergeUserPreferences,
  normalizeAnnouncementCategory,
  normalizeSafeLimit,
  resolveActiveChatModerationFromRows,
  resolveCreateAlertThresholds,
  resolveUpdateAlertThresholds,
  type SqlRow,
} from './d1.js';
import type {
  CreateAlertRuleInput,
  CreateAnnouncementInput,
  CreateChatModerationInput,
  CreateChatReportInput,
  CreateNotificationInput,
  CreateSyncedListInput,
  GrantAdminInput,
  SessionRecord,
  SnapshotCursorRecord,
  StorageAdapter,
  SyncedListRecord,
  UpdateAlertRuleInput,
  UpdateChatReportInput,
  UpdateNotificationSettingsInput,
  UpsertUserInput,
  UpsertUserPreferencesInput,
  UserRecord,
} from './types.js';

export class SqliteStorageAdapter implements StorageAdapter {
  readonly supportsPersistence = true;
  private readonly db: DatabaseSync;

  constructor(dbPath = ':memory:') {
    if (dbPath !== ':memory:') {
      const dir = path.dirname(path.resolve(dbPath));
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private ensureColumns(
    table: string,
    columns: ReadonlyArray<{ name: string; definition: string }>,
  ): Set<string> {
    const existingRows = this.db
      .prepare(`PRAGMA table_info(${table})`)
      .all() as Array<{ name: string }>;
    const existingNames = new Set(existingRows.map((col) => col.name));
    const added = new Set<string>();
    if (existingNames.size === 0) return added;

    for (const col of columns) {
      if (!existingNames.has(col.name)) {
        this.db.exec(
          `ALTER TABLE ${table} ADD COLUMN ${col.name} ${col.definition};`,
        );
        added.add(col.name);
      }
    }
    return added;
  }

  private migrate(): void {
    this.db.exec(`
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

      CREATE TABLE IF NOT EXISTS user_preferences (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        active_character_id TEXT,
        default_flavor TEXT,
        default_partition TEXT,
        default_faction TEXT,
        scene_id TEXT,
        bag_icons_json TEXT,
        chat_badge TEXT,
        favorites_json TEXT NOT NULL DEFAULT '[]',
        favorite_characters_json TEXT,
        bags_json TEXT,
        updated_at TEXT NOT NULL
      );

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
    `);

    const charTableSqlRow = this.db
      .prepare(
        `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'characters'`,
      )
      .get() as { sql?: string } | undefined;
    if (
      charTableSqlRow?.sql &&
      !/PRIMARY KEY\s*\(\s*user_id\s*,\s*id\s*\)/i.test(charTableSqlRow.sql)
    ) {
      this.db.exec(`
        ALTER TABLE characters RENAME TO characters_legacy;
        CREATE TABLE characters (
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
        INSERT INTO characters (
          id, user_id, region, flavor, namespace, name, surname, realm_slug, ruleset, faction, level, class_name
        )
        SELECT
          id, user_id, region, flavor, namespace, name, surname, realm_slug, ruleset, faction, level, class_name
        FROM characters_legacy;
        DROP TABLE characters_legacy;
        CREATE INDEX IF NOT EXISTS idx_characters_user_id ON characters(user_id);
      `);
    }

    const cursorCols = this.db
      .prepare(`PRAGMA table_info(snapshot_cursors)`)
      .all() as Array<{ name: string }>;
    if (
      cursorCols.length > 0 &&
      !cursorCols.some((col) => col.name === 'scope_key')
    ) {
      this.db.exec(`
        ALTER TABLE snapshot_cursors RENAME TO snapshot_cursors_legacy;
        CREATE TABLE snapshot_cursors (
          scope_key TEXT NOT NULL DEFAULT '__global__',
          flavor TEXT NOT NULL,
          snapshot_path TEXT NOT NULL,
          snapshot_timestamp INTEGER NOT NULL,
          evaluated_at TEXT NOT NULL,
          PRIMARY KEY (scope_key, flavor)
        );
        INSERT INTO snapshot_cursors (
          scope_key, flavor, snapshot_path, snapshot_timestamp, evaluated_at
        )
        SELECT
          '__global__', flavor, snapshot_path, snapshot_timestamp, evaluated_at
        FROM snapshot_cursors_legacy;
        DROP TABLE snapshot_cursors_legacy;
      `);
    }

    this.ensureColumns('characters', [
      { name: 'source', definition: `TEXT NOT NULL DEFAULT 'bnet'` },
      { name: 'race', definition: 'TEXT' },
      { name: 'portrait', definition: 'TEXT' },
    ]);
    this.db.exec(
      `CREATE INDEX IF NOT EXISTS idx_characters_user_source ON characters(user_id, source);`,
    );

    const addedAlertCols = this.ensureColumns('alert_rules', [
      { name: 'condition', definition: `TEXT NOT NULL DEFAULT 'below'` },
      { name: 'notify_onsite', definition: 'INTEGER NOT NULL DEFAULT 1' },
      { name: 'threshold_value', definition: 'REAL NOT NULL DEFAULT 0' },
      { name: 'urgent', definition: 'INTEGER NOT NULL DEFAULT 0' },
      { name: 'note', definition: 'TEXT' },
    ]);
    if (addedAlertCols.has('threshold_value')) {
      this.db.exec(
        `UPDATE alert_rules SET threshold_value = max_price_copper WHERE threshold_value = 0 AND max_price_copper > 0;`,
      );
    }

    this.ensureColumns('notifications', [
      { name: 'condition', definition: `TEXT NOT NULL DEFAULT 'below'` },
      { name: 'observed_value', definition: 'REAL' },
      { name: 'threshold_value', definition: 'REAL' },
      { name: 'delta_qty', definition: 'INTEGER' },
      { name: 'sold_per_day', definition: 'REAL' },
      { name: 'urgent', definition: 'INTEGER NOT NULL DEFAULT 0' },
    ]);

    this.ensureColumns('user_preferences', [
      { name: 'language', definition: 'TEXT' },
      { name: 'scene_id', definition: 'TEXT' },
      { name: 'bag_icons_json', definition: 'TEXT' },
      { name: 'chat_badge', definition: 'TEXT' },
      { name: 'favorite_characters_json', definition: 'TEXT' },
    ]);

    this.db.exec(`
      INSERT OR IGNORE INTO admin_users (bnet_id, battletag, role, granted_by, created_at)
      VALUES ('691826', 'Bl4ut0#1901', 'owner', 'system', '2026-11-28T00:00:00.000Z');
    `);
  }

  upsertUser(input: UpsertUserInput): UserRecord {
    const now = new Date().toISOString();
    const existing = this.getUserById(input.id);
    if (existing) {
      this.db
        .prepare(
          `UPDATE users SET battletag = ?, region = ?, updated_at = ? WHERE id = ?`,
        )
        .run(input.battletag, input.region, now, input.id);
      return this.getUserById(input.id)!;
    }

    this.db
      .prepare(
        `INSERT INTO users (
          id, bnet_id, battletag, region, notification_email, email_enabled, on_site_enabled, created_at, updated_at
        ) VALUES (?, ?, ?, ?, NULL, 0, 1, ?, ?)`,
      )
      .run(input.id, input.bnetId, input.battletag, input.region, now, now);
    return this.getUserById(input.id)!;
  }

  getUserById(userId: string): UserRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM users WHERE id = ?`)
      .get(userId) as SqlRow | undefined;
    return row ? mapUserRow(row) : null;
  }

  updateNotificationSettings(
    userId: string,
    input: UpdateNotificationSettingsInput,
  ): UserRecord | null {
    const existing = this.getUserById(userId);
    if (!existing) return null;

    const notificationEmail =
      input.notificationEmail !== undefined
        ? input.notificationEmail
        : existing.notificationEmail;
    const emailEnabled =
      input.emailEnabled !== undefined
        ? input.emailEnabled
        : existing.emailEnabled;
    const onSiteEnabled =
      input.onSiteEnabled !== undefined
        ? input.onSiteEnabled
        : existing.onSiteEnabled;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE users
         SET notification_email = ?, email_enabled = ?, on_site_enabled = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        notificationEmail,
        emailEnabled ? 1 : 0,
        onSiteEnabled ? 1 : 0,
        now,
        userId,
      );
    return this.getUserById(userId);
  }

  createSession(session: SessionRecord): SessionRecord {
    this.db
      .prepare(
        `INSERT INTO sessions (id, user_id, access_token, refresh_token, region, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        session.id,
        session.userId,
        session.accessToken,
        session.refreshToken ?? null,
        session.region,
        session.expiresAt,
        session.createdAt,
      );
    return session;
  }

  getSession(sessionId: string): SessionRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM sessions WHERE id = ?`)
      .get(sessionId) as SqlRow | undefined;
    return row ? mapSessionRow(row) : null;
  }

  deleteSession(sessionId: string): void {
    this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(sessionId);
  }

  purgeExpiredSessions(nowMs = Date.now()): number {
    const result = this.db
      .prepare(`DELETE FROM sessions WHERE expires_at <= ?`)
      .run(nowMs);
    return Number(result.changes);
  }

  replaceUserCharacters(
    userId: string,
    characters: LinkedCharacter[],
  ): LinkedCharacter[] {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      // Only delete Battle.net-synced characters so custom characters survive OAuth re-login.
      this.db
        .prepare(`DELETE FROM characters WHERE user_id = ? AND source = 'bnet'`)
        .run(userId);
      const insert = this.db.prepare(`
        INSERT INTO characters (
          id, user_id, region, flavor, namespace, name, surname, realm_slug,
          ruleset, faction, level, class_name, source, race, portrait
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'bnet', ?, ?)
        ON CONFLICT(user_id, id) DO UPDATE SET
          region = excluded.region,
          flavor = excluded.flavor,
          namespace = excluded.namespace,
          name = excluded.name,
          surname = excluded.surname,
          realm_slug = excluded.realm_slug,
          ruleset = excluded.ruleset,
          faction = excluded.faction,
          level = excluded.level,
          class_name = excluded.class_name,
          source = 'bnet',
          race = excluded.race,
          portrait = excluded.portrait
      `);
      for (const c of characters) {
        insert.run(
          c.id,
          userId,
          c.region,
          c.flavor,
          c.namespace,
          c.name,
          c.surname ?? null,
          c.realmSlug ?? null,
          c.ruleset ?? null,
          c.faction ?? null,
          c.level ?? null,
          c.className ?? null,
          c.race ?? null,
          c.portrait ?? null,
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.listUserCharacters(userId);
  }

  listUserCharacters(userId: string): LinkedCharacter[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM characters WHERE user_id = ? ORDER BY flavor ASC, name ASC`,
      )
      .all(userId) as SqlRow[];
    return rows.map((row) => mapCharacterRow(row));
  }

  createCustomCharacter(
    userId: string,
    input: CustomCharacterInput,
  ): LinkedCharacter {
    const countRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM characters WHERE user_id = ? AND source = 'custom'`,
      )
      .get(userId) as { cnt?: number | bigint } | undefined;
    if (Number(countRow?.cnt ?? 0) >= MAX_CUSTOM_CHARACTERS) {
      throw new RangeError(
        `Maximum of ${MAX_CUSTOM_CHARACTERS} custom characters per account exceeded.`,
      );
    }

    const character = buildCustomCharacterRecord(userId, input);
    this.db
      .prepare(
        `INSERT INTO characters (
          id, user_id, region, flavor, namespace, name, surname, realm_slug,
          ruleset, faction, level, class_name, source, race, portrait
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'custom', ?, ?)`,
      )
      .run(
        character.id,
        userId,
        character.region,
        character.flavor,
        character.namespace,
        character.name,
        character.surname ?? null,
        character.realmSlug ?? null,
        character.ruleset ?? null,
        character.faction ?? null,
        character.level ?? null,
        character.className ?? null,
        character.race ?? null,
        character.portrait ?? null,
      );
    return character;
  }

  deleteCustomCharacter(userId: string, characterId: string): boolean {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.db
        .prepare(
          `DELETE FROM characters WHERE id = ? AND user_id = ? AND source = 'custom'`,
        )
        .run(characterId, userId);
      const deleted = Number(result.changes) > 0;
      if (deleted) {
        this.db
          .prepare(
            `UPDATE user_preferences
             SET active_character_id = NULL, updated_at = ?
             WHERE user_id = ? AND active_character_id = ?`,
          )
          .run(new Date().toISOString(), userId, characterId);
      }
      this.db.exec('COMMIT');
      return deleted;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  getUserPreferences(userId: string): UserPreferences | null {
    const row = this.db
      .prepare(`SELECT * FROM user_preferences WHERE user_id = ?`)
      .get(userId) as SqlRow | undefined;
    return row ? mapPreferencesRow(row) : null;
  }

  upsertUserPreferences(
    userId: string,
    input: UpsertUserPreferencesInput,
  ): UserPreferences {
    const existing = this.getUserPreferences(userId);
    const merged = mergeUserPreferences(existing, input);

    this.db
      .prepare(
        `INSERT INTO user_preferences (
          user_id, active_character_id, default_flavor, default_partition,
          default_faction, language, scene_id, bag_icons_json, chat_badge, favorites_json, bags_json, updated_at, favorite_characters_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          active_character_id = excluded.active_character_id,
          default_flavor = excluded.default_flavor,
          default_partition = excluded.default_partition,
          default_faction = excluded.default_faction,
          language = excluded.language,
          scene_id = excluded.scene_id,
          bag_icons_json = excluded.bag_icons_json,
          chat_badge = excluded.chat_badge,
          favorites_json = excluded.favorites_json,
          bags_json = excluded.bags_json,
          updated_at = excluded.updated_at,
          favorite_characters_json = excluded.favorite_characters_json`,
      )
      .run(
        userId,
        merged.activeCharacterId,
        merged.defaultFlavor,
        merged.defaultPartition,
        merged.defaultFaction,
        merged.language ?? null,
        merged.sceneId ?? null,
        merged.bagIcons ? JSON.stringify(merged.bagIcons) : null,
        merged.chatBadge ?? null,
        JSON.stringify(merged.favorites),
        merged.bags ? JSON.stringify(merged.bags) : null,
        merged.updatedAt,
        JSON.stringify(merged.favoriteCharacters ?? []),
      );

    return merged;
  }

  listUserLists(userId: string): SyncedListRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM synced_lists WHERE user_id = ? ORDER BY updated_at DESC`,
      )
      .all(userId) as SqlRow[];
    return rows.map((row) => mapSyncedListRow(row));
  }

  createUserList(input: CreateSyncedListInput): SyncedListRecord {
    const id = `lst_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO synced_lists (
          id, user_id, name, flavor, partition_key, faction, character_id, ms1_string, list_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.name,
        input.flavor ?? null,
        input.partitionKey ?? null,
        input.faction ?? null,
        input.characterId ?? null,
        input.ms1String,
        JSON.stringify(input.list),
        now,
        now,
      );
    const row = this.db
      .prepare(`SELECT * FROM synced_lists WHERE id = ?`)
      .get(id) as SqlRow;
    return mapSyncedListRow(row);
  }

  deleteUserList(userId: string, listId: string): boolean {
    const result = this.db
      .prepare(`DELETE FROM synced_lists WHERE id = ? AND user_id = ?`)
      .run(listId, userId);
    return Number(result.changes) > 0;
  }

  listUserAlerts(userId: string): AlertRule[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM alert_rules WHERE user_id = ? ORDER BY created_at DESC`,
      )
      .all(userId) as SqlRow[];
    return rows.map((row) => mapAlertRuleRow(row));
  }

  listEnabledAlerts(flavor?: FlavorId): AlertRule[] {
    const rows = flavor
      ? (this.db
          .prepare(
            `SELECT * FROM alert_rules WHERE enabled = 1 AND flavor = ? ORDER BY created_at ASC`,
          )
          .all(flavor) as SqlRow[])
      : (this.db
          .prepare(
            `SELECT * FROM alert_rules WHERE enabled = 1 ORDER BY created_at ASC`,
          )
          .all() as SqlRow[]);
    return rows.map((row) => mapAlertRuleRow(row));
  }

  getAlertById(userId: string, alertId: string): AlertRule | null {
    const row = this.db
      .prepare(`SELECT * FROM alert_rules WHERE id = ? AND user_id = ?`)
      .get(alertId, userId) as SqlRow | undefined;
    return row ? mapAlertRuleRow(row) : null;
  }

  createAlert(userId: string, input: CreateAlertRuleInput): AlertRule {
    const { condition, maxPriceCopper, thresholdValue } =
      resolveCreateAlertThresholds(input);
    const id = `alt_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const note = input.note?.trim() ? input.note.trim() : null;

    this.db
      .prepare(
        `INSERT INTO alert_rules (
          id, user_id, character_id, list_id, flavor, partition_key, faction, item_key,
          condition, max_price_copper, threshold_value, urgent, note,
          enabled, notify_onsite, email_enabled, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        input.characterId ?? null,
        input.listId ?? null,
        input.flavor,
        input.partitionKey,
        input.faction,
        input.itemKey,
        condition,
        maxPriceCopper,
        thresholdValue,
        input.urgent ? 1 : 0,
        note,
        input.enabled === false ? 0 : 1,
        input.notifyOnsite === false ? 0 : 1,
        input.emailEnabled === false ? 0 : 1,
        now,
        now,
      );
    return this.getAlertById(userId, id)!;
  }

  updateAlert(
    userId: string,
    alertId: string,
    patch: UpdateAlertRuleInput,
  ): AlertRule | null {
    const existing = this.getAlertById(userId, alertId);
    if (!existing) return null;

    const { condition, maxPriceCopper, thresholdValue } =
      resolveUpdateAlertThresholds(existing, patch);
    const characterId =
      patch.characterId === null
        ? null
        : (patch.characterId ?? existing.characterId ?? null);
    const listId =
      patch.listId === null ? null : (patch.listId ?? existing.listId ?? null);
    const partitionKey = patch.partitionKey ?? existing.partitionKey;
    const faction = patch.faction ?? existing.faction;
    const urgent =
      patch.urgent !== undefined ? patch.urgent : Boolean(existing.urgent);
    const note =
      patch.note === null
        ? null
        : patch.note !== undefined
          ? patch.note.trim() || null
          : (existing.note ?? null);
    const enabled = patch.enabled !== undefined ? patch.enabled : existing.enabled;
    const notifyOnsite =
      patch.notifyOnsite !== undefined
        ? patch.notifyOnsite
        : existing.notifyOnsite;
    const emailEnabled =
      patch.emailEnabled !== undefined
        ? patch.emailEnabled
        : existing.emailEnabled;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE alert_rules
         SET character_id = ?, list_id = ?, partition_key = ?, faction = ?,
             condition = ?, max_price_copper = ?, threshold_value = ?, urgent = ?, note = ?,
             enabled = ?, notify_onsite = ?, email_enabled = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .run(
        characterId,
        listId,
        partitionKey,
        faction,
        condition,
        maxPriceCopper,
        thresholdValue,
        urgent ? 1 : 0,
        note,
        enabled ? 1 : 0,
        notifyOnsite ? 1 : 0,
        emailEnabled ? 1 : 0,
        now,
        alertId,
        userId,
      );
    return this.getAlertById(userId, alertId);
  }

  deleteAlert(userId: string, alertId: string): boolean {
    const result = this.db
      .prepare(`DELETE FROM alert_rules WHERE id = ? AND user_id = ?`)
      .run(alertId, userId);
    return Number(result.changes) > 0;
  }

  listUserNotifications(
    userId: string,
    options?: { unreadOnly?: boolean; limit?: number },
  ): NotificationItem[] {
    const limit = normalizeSafeLimit(options?.limit);
    const sql = options?.unreadOnly
      ? `SELECT * FROM notifications WHERE user_id = ? AND is_read = 0 ORDER BY created_at DESC LIMIT ?`
      : `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`;
    const rows = this.db.prepare(sql).all(userId, limit) as SqlRow[];
    return rows.map((row) => mapNotificationRow(row));
  }

  createNotificationIfAbsent(
    input: CreateNotificationInput,
  ): NotificationItem | null {
    const observed = clampCopperPrice(input.observedPriceCopper);
    const threshold = assertCopperPrice(input.thresholdPriceCopper);
    const condition: AlertCondition =
      input.condition && isAlertCondition(input.condition)
        ? input.condition
        : 'below';
    const observedValue =
      input.observedValue !== undefined && Number.isFinite(input.observedValue)
        ? input.observedValue
        : observed;
    const thresholdValue =
      input.thresholdValue !== undefined && Number.isFinite(input.thresholdValue)
        ? input.thresholdValue
        : threshold;
    const deltaQty =
      input.deltaQty !== undefined && Number.isFinite(input.deltaQty)
        ? Math.trunc(input.deltaQty)
        : null;
    const soldPerDay =
      input.soldPerDay !== undefined && Number.isFinite(input.soldPerDay)
        ? input.soldPerDay
        : null;
    const id = `ntf_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO notifications (
          id, user_id, alert_rule_id, flavor, partition_key, faction, item_key, item_name,
          observed_price_copper, threshold_price_copper, condition, observed_value, threshold_value,
          delta_qty, sold_per_day, urgent, snapshot_timestamp, is_read, emailed, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.alertRuleId ?? null,
        input.flavor,
        input.partitionKey,
        input.faction,
        input.itemKey,
        input.itemName,
        observed,
        threshold,
        condition,
        observedValue,
        thresholdValue,
        deltaQty,
        soldPerDay,
        input.urgent ? 1 : 0,
        input.snapshotTimestamp,
        input.read ? 1 : 0,
        input.emailed ? 1 : 0,
        now,
      );
    if (Number(result.changes) === 0) {
      return null;
    }
    const row = this.db
      .prepare(`SELECT * FROM notifications WHERE id = ?`)
      .get(id) as SqlRow;
    return mapNotificationRow(row);
  }

  createNotification(input: CreateNotificationInput): NotificationItem {
    const created = this.createNotificationIfAbsent(input);
    if (created) return created;
    if (input.alertRuleId) {
      const existing = this.db
        .prepare(
          `SELECT * FROM notifications WHERE alert_rule_id = ? AND snapshot_timestamp = ? LIMIT 1`,
        )
        .get(input.alertRuleId, input.snapshotTimestamp) as SqlRow | undefined;
      if (existing) {
        return mapNotificationRow(existing);
      }
    }
    throw new Error('Failed to create notification');
  }

  markNotificationRead(
    userId: string,
    notificationId: string,
  ): NotificationItem | null {
    const result = this.db
      .prepare(
        `UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?`,
      )
      .run(notificationId, userId);
    if (Number(result.changes) === 0) return null;
    const row = this.db
      .prepare(`SELECT * FROM notifications WHERE id = ? AND user_id = ?`)
      .get(notificationId, userId) as SqlRow | undefined;
    return row ? mapNotificationRow(row) : null;
  }

  markNotificationEmailed(notificationId: string): void {
    this.db
      .prepare(`UPDATE notifications SET emailed = 1 WHERE id = ?`)
      .run(notificationId);
  }

  hasNotificationForSnapshot(
    alertRuleId: string,
    snapshotTimestamp: number,
  ): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 AS found FROM notifications WHERE alert_rule_id = ? AND snapshot_timestamp = ? LIMIT 1`,
      )
      .get(alertRuleId, snapshotTimestamp) as SqlRow | undefined;
    return Boolean(row);
  }

  getSnapshotCursor(
    flavor: FlavorId,
    scopeKey = '__global__',
  ): SnapshotCursorRecord | null {
    const normalizedScope = scopeKey || '__global__';
    const row = this.db
      .prepare(
        `SELECT * FROM snapshot_cursors WHERE scope_key = ? AND flavor = ?`,
      )
      .get(normalizedScope, flavor) as SqlRow | undefined;
    return row ? mapSnapshotCursorRow(row, normalizedScope) : null;
  }

  upsertSnapshotCursor(cursor: SnapshotCursorRecord): void {
    const scopeKey = cursor.scopeKey || '__global__';
    this.db
      .prepare(
        `INSERT INTO snapshot_cursors (scope_key, flavor, snapshot_path, snapshot_timestamp, evaluated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(scope_key, flavor) DO UPDATE SET
           snapshot_path = excluded.snapshot_path,
           snapshot_timestamp = excluded.snapshot_timestamp,
           evaluated_at = excluded.evaluated_at`,
      )
      .run(
        scopeKey,
        cursor.flavor,
        cursor.snapshotPath,
        cursor.snapshotTimestamp,
        cursor.evaluatedAt,
      );
  }

  listAdmins(): AdminUserRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM admin_users
         ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, created_at ASC`,
      )
      .all() as SqlRow[];
    return rows.map((row) => mapAdminUserRow(row));
  }

  getAdminByBnetId(bnetId: string): AdminUserRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM admin_users WHERE bnet_id = ?`)
      .get(bnetId) as SqlRow | undefined;
    return row ? mapAdminUserRow(row) : null;
  }

  grantAdmin(input: GrantAdminInput): AdminUserRecord {
    const role: AdminRole = input.role === 'owner' ? 'owner' : 'admin';
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO admin_users (bnet_id, battletag, role, granted_by, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(bnet_id) DO UPDATE SET
           battletag = excluded.battletag,
           role = CASE WHEN admin_users.role = 'owner' THEN 'owner' ELSE excluded.role END,
           granted_by = excluded.granted_by`,
      )
      .run(input.bnetId, input.battletag, role, input.grantedBy, now);
    return this.getAdminByBnetId(input.bnetId)!;
  }

  revokeAdmin(bnetId: string): boolean {
    const result = this.db
      .prepare(`DELETE FROM admin_users WHERE bnet_id = ? AND role != 'owner'`)
      .run(bnetId);
    return Number(result.changes) > 0;
  }

  searchUsers(query: string, limit = 25): UserRecord[] {
    const safeLimit = normalizeSafeLimit(limit);
    const pattern = buildUserSearchPattern(query);
    const rows = pattern
      ? (this.db
          .prepare(
            `SELECT * FROM users
             WHERE LOWER(battletag) LIKE LOWER(?) ESCAPE '\\'
                OR LOWER(bnet_id) LIKE LOWER(?) ESCAPE '\\'
             ORDER BY updated_at DESC
             LIMIT ?`,
          )
          .all(pattern, pattern, safeLimit) as SqlRow[])
      : (this.db
          .prepare(`SELECT * FROM users ORDER BY updated_at DESC LIMIT ?`)
          .all(safeLimit) as SqlRow[]);
    return rows.map((row) => mapUserRow(row));
  }

  createChatReport(input: CreateChatReportInput): ChatReportRecord {
    const id = `rep_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    try {
      this.db
        .prepare(
          `INSERT INTO chat_reports (
            id, message_id, message_author, message_user_id, message_battletag,
            message_text, message_faction, message_flavor, message_created_at,
            reporter_user_id, reporter_battletag, reason, details,
            status, resolved_by, resolution_note, created_at, resolved_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, NULL, ?, NULL)`,
        )
        .run(
          id,
          input.messageId,
          input.messageAuthor,
          input.messageUserId ?? null,
          input.messageBattletag ?? null,
          input.messageText,
          input.messageFaction,
          input.messageFlavor,
          input.messageCreatedAt,
          input.reporterUserId,
          input.reporterBattletag,
          input.reason,
          input.details ?? null,
          now,
        );
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new DuplicateChatReportError();
      }
      throw err;
    }
    return this.getChatReportById(id)!;
  }

  listChatReports(options?: {
    status?: ChatReportStatus;
    limit?: number;
  }): ChatReportRecord[] {
    const limit = normalizeSafeLimit(options?.limit);
    const rows = options?.status
      ? (this.db
          .prepare(
            `SELECT * FROM chat_reports WHERE status = ? ORDER BY created_at DESC LIMIT ?`,
          )
          .all(options.status, limit) as SqlRow[])
      : (this.db
          .prepare(
            `SELECT * FROM chat_reports
             ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, created_at DESC
             LIMIT ?`,
          )
          .all(limit) as SqlRow[]);
    return rows.map((row) => mapChatReportRow(row));
  }

  getChatReportById(reportId: string): ChatReportRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM chat_reports WHERE id = ?`)
      .get(reportId) as SqlRow | undefined;
    return row ? mapChatReportRow(row) : null;
  }

  updateChatReport(
    reportId: string,
    patch: UpdateChatReportInput,
  ): ChatReportRecord | null {
    const existing = this.getChatReportById(reportId);
    if (!existing) return null;
    const resolvedAt =
      patch.status === 'open' ? null : new Date().toISOString();
    this.db
      .prepare(
        `UPDATE chat_reports
         SET status = ?, resolved_by = ?, resolution_note = ?, resolved_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status,
        patch.resolvedBy,
        patch.resolutionNote ?? null,
        resolvedAt,
        reportId,
      );
    return this.getChatReportById(reportId);
  }

  createChatModeration(input: CreateChatModerationInput): ChatModerationRecord {
    const id = `mod_${crypto.randomUUID()}`;
    const action: ChatModerationAction =
      input.action === 'ban' ? 'ban' : 'mute';
    const expiresAt =
      input.expiresAt !== undefined && input.expiresAt !== null
        ? Math.trunc(input.expiresAt)
        : null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO chat_moderations (
          id, target_user_id, target_battletag, action, reason,
          issued_by, expires_at, revoked_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(
        id,
        input.targetUserId,
        input.targetBattletag ?? null,
        action,
        input.reason ?? null,
        input.issuedBy,
        expiresAt,
        now,
      );
    const row = this.db
      .prepare(`SELECT * FROM chat_moderations WHERE id = ?`)
      .get(id) as SqlRow;
    return mapChatModerationRow(row);
  }

  listChatModerations(options?: {
    activeOnly?: boolean;
    limit?: number;
    nowMs?: number;
  }): ChatModerationRecord[] {
    const limit = normalizeSafeLimit(options?.limit);
    const nowMs = options?.nowMs ?? Date.now();
    const rows = options?.activeOnly
      ? (this.db
          .prepare(
            `SELECT * FROM chat_moderations
             WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)
             ORDER BY created_at DESC
             LIMIT ?`,
          )
          .all(nowMs, limit) as SqlRow[])
      : (this.db
          .prepare(
            `SELECT * FROM chat_moderations ORDER BY created_at DESC LIMIT ?`,
          )
          .all(limit) as SqlRow[]);
    return rows.map((row) => mapChatModerationRow(row));
  }

  getActiveChatModeration(
    userId: string,
    nowMs = Date.now(),
  ): ChatModerationStatus {
    const rows = this.db
      .prepare(
        `SELECT * FROM chat_moderations
         WHERE target_user_id = ? AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY created_at DESC`,
      )
      .all(userId, nowMs) as SqlRow[];
    return resolveActiveChatModerationFromRows(
      rows.map((row) => mapChatModerationRow(row)),
      nowMs,
    );
  }

  revokeChatModeration(id: string): boolean {
    const now = Date.now();
    const result = this.db
      .prepare(
        `UPDATE chat_moderations
         SET revoked_at = ?
         WHERE id = ? AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > ?)`,
      )
      .run(new Date(now).toISOString(), id, now);
    return Number(result.changes) > 0;
  }

  listAnnouncements(limit = 50): AnnouncementRecord[] {
    const safeLimit = normalizeSafeLimit(limit);
    const rows = this.db
      .prepare(
        `SELECT * FROM announcements ORDER BY pinned DESC, created_at DESC LIMIT ?`,
      )
      .all(safeLimit) as SqlRow[];
    return rows.map((row) => mapAnnouncementRow(row));
  }

  createAnnouncement(input: CreateAnnouncementInput): AnnouncementRecord {
    const id = `ann_${crypto.randomUUID()}`;
    const category = normalizeAnnouncementCategory(input.category);
    const pinned = input.pinned ? 1 : 0;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO announcements (
          id, title, body, category, pinned, author_battletag, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.title,
        input.body,
        category,
        pinned,
        input.authorBattletag,
        now,
      );
    const row = this.db
      .prepare(`SELECT * FROM announcements WHERE id = ?`)
      .get(id) as SqlRow;
    return mapAnnouncementRow(row);
  }

  deleteAnnouncement(id: string): boolean {
    const result = this.db
      .prepare(`DELETE FROM announcements WHERE id = ?`)
      .run(id);
    return Number(result.changes) > 0;
  }

  close(): void {
    this.db.close();
  }
}
