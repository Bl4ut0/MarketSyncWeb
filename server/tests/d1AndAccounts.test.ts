import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  ALERT_CONDITIONS,
  MAX_COPPER,
  encodeShoppingList,
  type AlertCondition,
} from '@marketsync/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  startMockOAuthServer,
  type MockOAuthServer,
} from '../../e2e/src/mocks/mock-oauth-server.mjs';
import { createApp } from '../src/app.js';
import { MockEmailAdapter, NullEmailAdapter } from '../src/notifications/email.js';
import { resolveEmailAdapterFromEnv } from '../src/server.node.js';
import {
  D1StorageAdapter,
  MAX_CUSTOM_CHARACTERS,
  type CfD1Database,
  type CfD1PreparedStatement,
  type CfD1Result,
} from '../src/storage/d1.js';
import { NullStorageAdapter } from '../src/storage/null.js';
import { SqliteStorageAdapter } from '../src/storage/sqlite.js';
import { PersistenceUnavailableError } from '../src/storage/types.js';
import worker from '../src/worker.cf.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(HERE, '..', 'migrations');
const INITIAL_MIGRATION_SQL = [
  fs.readFileSync(path.join(MIGRATIONS_DIR, '0001_initial.sql'), 'utf8'),
  fs.readFileSync(path.join(MIGRATIONS_DIR, '0002_chat_moderation.sql'), 'utf8'),
  fs.readFileSync(path.join(MIGRATIONS_DIR, '0003_chat_badge.sql'), 'utf8'),
  fs.readFileSync(path.join(MIGRATIONS_DIR, '0004_preferences_language.sql'), 'utf8'),
  fs.readFileSync(path.join(MIGRATIONS_DIR, '0006_favorite_characters.sql'), 'utf8'),
].join('\n');

type SqlBindValue = null | number | bigint | string | Uint8Array;

function toStrictSqlParams(values: unknown[]): SqlBindValue[] {
  return values.map((v, idx) => {
    if (v === undefined) {
      throw new TypeError(
        `D1 bind parameter at index ${idx} cannot be undefined (use null instead).`,
      );
    }
    return v as SqlBindValue;
  });
}

function createInMemoryD1(migrationSql = INITIAL_MIGRATION_SQL): {
  db: CfD1Database;
  raw: DatabaseSync;
} {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec(migrationSql);

  const makeStatement = (
    query: string,
    bound: unknown[] = [],
  ): CfD1PreparedStatement => {
    const trimmed = query.trim();
    const isReader = /^(SELECT|WITH|PRAGMA)\b/i.test(trimmed);

    return {
      bind(...values: unknown[]): CfD1PreparedStatement {
        return makeStatement(query, toStrictSqlParams(values));
      },
      async first<T = Record<string, unknown>>(
        colName?: string,
      ): Promise<T | null> {
        const stmt = raw.prepare(query);
        const row = stmt.get(...(bound as SqlBindValue[])) as
          | Record<string, unknown>
          | undefined;
        if (!row) return null;
        if (colName) {
          return ((row[colName] ?? null) as T | null);
        }
        return row as T;
      },
      async all<T = Record<string, unknown>>(): Promise<CfD1Result<T>> {
        const stmt = raw.prepare(query);
        const rows = stmt.all(...(bound as SqlBindValue[])) as T[];
        return {
          results: rows,
          success: true,
          meta: { changes: 0 },
        };
      },
      async run<T = Record<string, unknown>>(): Promise<CfD1Result<T>> {
        const stmt = raw.prepare(query);
        const res = stmt.run(...(bound as SqlBindValue[]));
        return {
          results: [],
          success: true,
          meta: {
            changes: Number(res.changes),
            last_row_id: Number(res.lastInsertRowid ?? 0),
          },
        };
      },
      async raw<T = unknown[]>(): Promise<T[]> {
        const stmt = raw.prepare(query);
        const rows = stmt.all(...(bound as SqlBindValue[])) as Array<
          Record<string, unknown>
        >;
        return rows.map((row) => Object.values(row) as T);
      },
      get _isReader() {
        return isReader;
      },
    } as CfD1PreparedStatement & { _isReader: boolean };
  };

  const db: CfD1Database = {
    prepare(query: string): CfD1PreparedStatement {
      return makeStatement(query);
    },
    async batch<T = Record<string, unknown>>(
      statements: CfD1PreparedStatement[],
    ): Promise<CfD1Result<T>[]> {
      const results: CfD1Result<T>[] = [];
      raw.exec('BEGIN IMMEDIATE');
      try {
        for (const stmt of statements) {
          const isReader = (stmt as CfD1PreparedStatement & { _isReader?: boolean })
            ._isReader;
          if (isReader) {
            results.push(await stmt.all<T>());
          } else {
            results.push(await stmt.run<T>());
          }
        }
        raw.exec('COMMIT');
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      }
      return results;
    },
    async exec(query: string) {
      raw.exec(query);
      return { count: 1, duration: 0 };
    },
  };

  return { db, raw };
}

function extractCookieMap(res: Response): Map<string, string> {
  const cookies = new Map<string, string>();
  const setCookies = res.headers.getSetCookie();
  for (const header of setCookies) {
    const firstPart = header.split(';')[0]?.trim();
    if (!firstPart) continue;
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = firstPart.slice(0, eqIdx);
    const value = firstPart.slice(eqIdx + 1);
    if (value === '') {
      cookies.delete(name);
    } else {
      cookies.set(name, value);
    }
  }
  return cookies;
}

function toCookieHeader(cookies: Map<string, string>): string {
  return Array.from(cookies.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

describe('Cloudflare D1 Adapter, Hybrid Accounts, Preferences & 5-Condition Alert Routes', () => {
  let mockOAuth: MockOAuthServer;
  const tempFiles: string[] = [];

  beforeAll(async () => {
    mockOAuth = await startMockOAuthServer({
      strictClientAuth: true,
      clientId: 'cf-client-id',
      clientSecret: 'cf-client-secret',
    });
  });

  afterAll(async () => {
    await mockOAuth.close();
  });

  beforeEach(() => {
    mockOAuth.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const file of tempFiles.splice(0)) {
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          fs.unlinkSync(`${file}${suffix}`);
        } catch {
          // ignore
        }
      }
    }
  });

  it('D1StorageAdapter persists users, sessions, hybrid custom+bnet characters, compact preferences, 5-condition alerts & deduplicated notifications', async () => {
    const { db, raw } = createInMemoryD1();
    const adapter = new D1StorageAdapter(db);
    expect(adapter.supportsPersistence).toBe(true);

    const user = await adapter.upsertUser({
      id: 'bnet:9001',
      bnetId: '9001',
      battletag: 'D1Hero#9001',
      region: 'us',
    });
    expect(user.battletag).toBe('D1Hero#9001');

    const updatedUser = await adapter.upsertUser({
      id: 'bnet:9001',
      bnetId: '9001',
      battletag: 'D1HeroRenamed#9001',
      region: 'eu',
    });
    expect(updatedUser.battletag).toBe('D1HeroRenamed#9001');
    expect(updatedUser.region).toBe('eu');

    const withEmail = await adapter.updateNotificationSettings(user.id, {
      notificationEmail: 'hero@example.com',
      emailEnabled: true,
      onSiteEnabled: true,
    });
    expect(withEmail?.notificationEmail).toBe('hero@example.com');
    expect(withEmail?.emailEnabled).toBe(true);

    await adapter.createSession({
      id: 's_live',
      userId: user.id,
      accessToken: 'at_1',
      refreshToken: null,
      region: 'us',
      expiresAt: Date.now() + 60_000,
      createdAt: new Date().toISOString(),
    });
    await adapter.createSession({
      id: 's_dead',
      userId: user.id,
      accessToken: 'at_0',
      refreshToken: null,
      region: 'us',
      expiresAt: Date.now() - 1000,
      createdAt: new Date().toISOString(),
    });
    expect(await adapter.purgeExpiredSessions()).toBe(1);
    expect(await adapter.getSession('s_live')).not.toBeNull();
    expect(await adapter.getSession('s_dead')).toBeNull();

    // Create custom character first
    const customChar = await adapter.createCustomCharacter(user.id, {
      name: 'Bankalt',
      flavor: 'forever',
      ruleset: 'pvp',
      faction: 'Alliance',
      race: 'Gnome',
      className: 'Mage',
      level: 1,
      portrait: 'inv_misc_head_gnome_01',
    });
    expect(customChar.id).toMatch(/^custom_/);
    expect(customChar.source).toBe('custom');
    expect(customChar.race).toBe('Gnome');
    expect(customChar.portrait).toBe('inv_misc_head_gnome_01');

    // Sync Battle.net characters: custom character MUST survive!
    const afterFirstSync = await adapter.replaceUserCharacters(user.id, [
      {
        id: 'bnet:9001:us:profile-retail:1',
        userId: user.id,
        region: 'us',
        flavor: 'retail',
        namespace: 'profile-us',
        name: 'Thrallfan',
        realmSlug: 'area-52',
        faction: 'Horde',
        level: 80,
        className: 'Shaman',
      },
    ]);
    expect(afterFirstSync).toHaveLength(2);
    expect(afterFirstSync.some((c) => c.id === customChar.id && c.source === 'custom')).toBe(
      true,
    );
    expect(
      afterFirstSync.some(
        (c) => c.id === 'bnet:9001:us:profile-retail:1' && c.source === 'bnet',
      ),
    ).toBe(true);

    // Re-sync Battle.net characters: old bnet char replaced, custom char still alive
    const afterSecondSync = await adapter.replaceUserCharacters(user.id, [
      {
        id: 'bnet:9001:us:profile-anniversary:2',
        userId: user.id,
        region: 'us',
        flavor: 'anniversary',
        namespace: 'profile-classicann-us',
        name: 'Jaina',
        realmSlug: 'nightslayer',
        faction: 'Alliance',
        level: 60,
        className: 'Mage',
      },
    ]);
    expect(afterSecondSync).toHaveLength(2);
    expect(afterSecondSync.some((c) => c.id === customChar.id)).toBe(true);
    expect(
      afterSecondSync.some((c) => c.id === 'bnet:9001:us:profile-retail:1'),
    ).toBe(false);

    // Preferences partial updates & activeCharacterId clearing on custom character delete
    expect(await adapter.getUserPreferences(user.id)).toBeNull();
    const prefs1 = await adapter.upsertUserPreferences(user.id, {
      activeCharacterId: customChar.id,
      defaultFlavor: 'forever',
      defaultPartition: 'pvp',
      defaultFaction: 'Alliance',
      favorites: [
        { itemKey: '13464', itemId: 13464, name: 'Dreamfoil', quality: 1 },
      ],
    });
    expect(prefs1.activeCharacterId).toBe(customChar.id);
    expect(prefs1.favorites).toHaveLength(1);

    // Partial update of bags must preserve favorites, activeCharacterId, defaultFlavor
    const prefs2 = await adapter.upsertUserPreferences(user.id, {
      bags: { main: { items: [{ itemId: 13468, qty: 4 }] } },
    });
    expect(prefs2.activeCharacterId).toBe(customChar.id);
    expect(prefs2.defaultFlavor).toBe('forever');
    expect(prefs2.favorites).toHaveLength(1);
    expect(prefs2.bags?.main?.items).toHaveLength(1);

    // Cannot delete a Battle.net character via deleteCustomCharacter
    expect(
      await adapter.deleteCustomCharacter(
        user.id,
        'bnet:9001:us:profile-anniversary:2',
      ),
    ).toBe(false);

    // Deleting active custom character returns true and clears activeCharacterId
    expect(await adapter.deleteCustomCharacter(user.id, customChar.id)).toBe(true);
    const prefsAfterDelete = await adapter.getUserPreferences(user.id);
    expect(prefsAfterDelete?.activeCharacterId).toBeNull();
    expect(prefsAfterDelete?.favorites).toHaveLength(1);

    // Enforce 20 custom characters cap
    for (let i = 0; i < MAX_CUSTOM_CHARACTERS; i++) {
      await adapter.createCustomCharacter(user.id, {
        name: `Alt${i}`,
        flavor: 'forever',
        faction: 'Alliance',
      });
    }
    await expect(
      adapter.createCustomCharacter(user.id, {
        name: 'OverflowAlt',
        flavor: 'forever',
        faction: 'Alliance',
      }),
    ).rejects.toThrow(/20/);

    // Synced !MS1! lists CRUD
    const listInput = {
      v: 1 as const,
      n: 'D1 Consumables',
      f: 'forever' as const,
      r: 'pvp',
      fa: 'Alliance' as const,
      i: [{ id: 13464, q: 10, m: MAX_COPPER }],
    };
    const syncedList = await adapter.createUserList({
      userId: user.id,
      name: listInput.n,
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Alliance',
      ms1String: encodeShoppingList(listInput),
      list: listInput,
    });
    expect(await adapter.listUserLists(user.id)).toHaveLength(1);
    expect(await adapter.deleteUserList(user.id, syncedList.id)).toBe(true);
    expect(await adapter.listUserLists(user.id)).toHaveLength(0);

    // 5-condition alerts + updates + 64-bit copper limit
    const createdAlerts = await Promise.all([
      adapter.createAlert(user.id, {
        flavor: 'forever',
        partitionKey: 'pvp',
        faction: 'Alliance',
        itemKey: '13464',
        condition: 'below',
        maxPriceCopper: MAX_COPPER,
      }),
      adapter.createAlert(user.id, {
        flavor: 'retail',
        partitionKey: 'region',
        faction: 'Commodities',
        itemKey: '190396',
        condition: 'above',
        thresholdValue: 45000,
        urgent: true,
        note: 'Sell into spike',
      }),
      adapter.createAlert(user.id, {
        flavor: 'forever',
        partitionKey: 'pvp',
        faction: 'Alliance',
        itemKey: '13468',
        condition: 'qty_below',
        thresholdValue: 8,
      }),
      adapter.createAlert(user.id, {
        flavor: 'forever',
        partitionKey: 'pvp',
        faction: 'Horde',
        itemKey: '2447',
        condition: 'qty_above',
        thresholdValue: 500,
      }),
      adapter.createAlert(user.id, {
        flavor: 'anniversary',
        partitionKey: 'nightslayer',
        faction: 'Horde',
        itemKey: '14344',
        condition: 'sales_above',
        thresholdValue: 120.5,
      }),
    ]);
    expect(createdAlerts).toHaveLength(5);
    expect(createdAlerts[0].thresholdValue).toBe(MAX_COPPER);
    expect(createdAlerts[1].maxPriceCopper).toBe(45000);
    expect(createdAlerts[1].urgent).toBe(true);
    expect(createdAlerts[1].note).toBe('Sell into spike');
    expect(createdAlerts[4].thresholdValue).toBeCloseTo(120.5, 4);

    const patchedAlert = await adapter.updateAlert(user.id, createdAlerts[1].id, {
      thresholdValue: 52000,
      urgent: false,
      note: null,
    });
    expect(patchedAlert?.maxPriceCopper).toBe(52000);
    expect(patchedAlert?.thresholdValue).toBe(52000);
    expect(patchedAlert?.urgent).toBe(false);
    expect(patchedAlert?.note).toBeUndefined();

    // Deduplicated notifications with extended metrics
    const ntf1 = await adapter.createNotificationIfAbsent({
      userId: user.id,
      alertRuleId: createdAlerts[4].id,
      flavor: 'anniversary',
      partitionKey: 'nightslayer',
      faction: 'Horde',
      itemKey: '14344',
      itemName: 'Large Brilliant Shard',
      observedPriceCopper: 52500,
      thresholdPriceCopper: 0,
      condition: 'sales_above',
      observedValue: 168.5,
      thresholdValue: 120.5,
      deltaQty: -14,
      soldPerDay: 168.5,
      urgent: true,
      snapshotTimestamp: 1795342469,
    });
    expect(ntf1).not.toBeNull();
    expect(ntf1?.condition).toBe('sales_above');
    expect(ntf1?.soldPerDay).toBeCloseTo(168.5, 2);
    expect(ntf1?.deltaQty).toBe(-14);
    expect(ntf1?.urgent).toBe(true);

    // Duplicate returns null
    const dup = await adapter.createNotificationIfAbsent({
      userId: user.id,
      alertRuleId: createdAlerts[4].id,
      flavor: 'anniversary',
      partitionKey: 'nightslayer',
      faction: 'Horde',
      itemKey: '14344',
      itemName: 'Large Brilliant Shard',
      observedPriceCopper: 52500,
      thresholdPriceCopper: 0,
      snapshotTimestamp: 1795342469,
    });
    expect(dup).toBeNull();
    expect(
      await adapter.hasNotificationForSnapshot(createdAlerts[4].id, 1795342469),
    ).toBe(true);

    await adapter.markNotificationEmailed(ntf1!.id);
    const readNtf = await adapter.markNotificationRead(user.id, ntf1!.id);
    expect(readNtf?.emailed).toBe(true);
    expect(readNtf?.read).toBe(true);

    await adapter.upsertSnapshotCursor({
      scopeKey: user.id,
      flavor: 'anniversary',
      snapshotPath: 'datasets/anniversary/2026-11-22/10-00.json',
      snapshotTimestamp: 1795342469,
      evaluatedAt: new Date().toISOString(),
    });
    expect((await adapter.getSnapshotCursor('anniversary', user.id))?.snapshotTimestamp).toBe(
      1795342469,
    );

    await adapter.close();
    raw.close();
  });

  it('migrates legacy SQLite databases cleanly without losing data and maintains NullStorageAdapter parity', () => {
    const dbPath = path.join(
      os.tmpdir(),
      `marketsync-legacy-mig-${Date.now()}-${Math.random().toString(16).slice(2)}.db`,
    );
    tempFiles.push(dbPath);

    // Create legacy schema without new Stage 1/2 columns or user_preferences table
    const legacyRaw = new DatabaseSync(dbPath);
    legacyRaw.exec(`
      CREATE TABLE users (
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
        PRIMARY KEY (user_id, id)
      );
      CREATE TABLE alert_rules (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        character_id TEXT,
        list_id TEXT,
        flavor TEXT NOT NULL,
        partition_key TEXT NOT NULL,
        faction TEXT NOT NULL,
        item_key TEXT NOT NULL,
        max_price_copper INTEGER NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        email_enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE notifications (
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
        snapshot_timestamp INTEGER NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0,
        emailed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      INSERT INTO users VALUES ('bnet:55', '55', 'Legacy#55', 'us', NULL, 0, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO characters VALUES ('bnet:55:1', 'bnet:55', 'us', 'forever', 'profile-forever-us', 'OldChar', NULL, NULL, 'pvp', 'Alliance', 60, 'Warrior');
      INSERT INTO alert_rules VALUES ('alt_legacy', 'bnet:55', NULL, NULL, 'forever', 'pvp', 'Alliance', '13464', 25000, 1, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    `);
    legacyRaw.close();

    const sqlite = new SqliteStorageAdapter(dbPath);
    try {
      const legacyAlerts = sqlite.listUserAlerts('bnet:55');
      expect(legacyAlerts).toHaveLength(1);
      expect(legacyAlerts[0]?.maxPriceCopper).toBe(25000);
      expect(legacyAlerts[0]?.thresholdValue).toBe(25000);
      expect(legacyAlerts[0]?.condition).toBe('below');

      const custom = sqlite.createCustomCharacter('bnet:55', {
        name: 'CustomAlt',
        flavor: 'forever',
        faction: 'Alliance',
      });
      // Replace bnet characters keeps CustomAlt and wipes OldChar
      const charsAfterSync = sqlite.replaceUserCharacters('bnet:55', []);
      expect(charsAfterSync).toHaveLength(1);
      expect(charsAfterSync[0]?.id).toBe(custom.id);

      sqlite.upsertUserPreferences('bnet:55', {
        activeCharacterId: custom.id,
        defaultFlavor: 'forever',
      });
      expect(sqlite.deleteCustomCharacter('bnet:55', custom.id)).toBe(true);
      expect(sqlite.getUserPreferences('bnet:55')?.activeCharacterId).toBeNull();
    } finally {
      sqlite.close();
    }

    const nullStorage = new NullStorageAdapter();
    expect(() =>
      nullStorage.createCustomCharacter('u1', {
        name: 'A',
        flavor: 'forever',
        faction: 'Alliance',
      }),
    ).toThrow(PersistenceUnavailableError);
    expect(() => nullStorage.deleteCustomCharacter('u1', 'c1')).toThrow(
      PersistenceUnavailableError,
    );
    expect(() => nullStorage.getUserPreferences('u1')).toThrow(
      PersistenceUnavailableError,
    );
    expect(() => nullStorage.upsertUserPreferences('u1', {})).toThrow(
      PersistenceUnavailableError,
    );
  });

  it('enforces 401 for guests and completes full authenticated lifecycle for redirects, custom characters, preferences, 5-condition alerts, email preview & test-email', async () => {
    const { db, raw } = createInMemoryD1();
    const storage = new D1StorageAdapter(db);
    const mockEmail = new MockEmailAdapter();

    const app = createApp({
      mode: 'cloudflare',
      storage,
      emailAdapter: mockEmail,
      publicBaseUrl: 'https://mstest.bl4ut0.dev',
      oauth: {
        clientId: 'cf-client-id',
        clientSecret: 'cf-client-secret',
        oauthBaseUrl: mockOAuth.url,
        apiBaseUrl: mockOAuth.url,
      },
    });

    // 1. Capabilities exposes emailProvider
    const capRes = await app.request('/api/capabilities');
    expect(capRes.status).toBe(200);
    const capJson = (await capRes.json()) as {
      persistence: boolean;
      oauth: boolean;
      email: boolean;
      emailProvider: string;
    };
    expect(capJson.persistence).toBe(true);
    expect(capJson.oauth).toBe(true);
    expect(capJson.email).toBe(true);
    expect(capJson.emailProvider).toBe('mock');

    // 2. Unauthenticated /api/auth/me includes preferences: null
    const meGuest = await app.request('/api/auth/me');
    expect(meGuest.status).toBe(200);
    expect(await meGuest.json()).toEqual({
      authenticated: false,
      preferences: null,
    });

    // 3. Guest 401 checks across protected endpoints
    const guestChecks: Array<[string, RequestInit?]> = [
      ['/api/preferences', { method: 'GET' }],
      ['/api/preferences', { method: 'PUT', body: '{}' }],
      ['/api/characters', { method: 'POST', body: '{}' }],
      ['/api/characters/custom_1', { method: 'DELETE' }],
      ['/api/lists', { method: 'GET' }],
      ['/api/lists', { method: 'POST', body: '{}' }],
      ['/api/alerts', { method: 'GET' }],
      ['/api/alerts', { method: 'POST', body: '{}' }],
      ['/api/notifications', { method: 'GET' }],
      ['/api/notifications/test-email', { method: 'POST' }],
    ];
    for (const [urlPath, init] of guestChecks) {
      const res = await app.request(urlPath, init);
      expect(res.status, `Expected 401 for ${init?.method ?? 'GET'} ${urlPath}`).toBe(
        401,
      );
    }

    // 4. OAuth login with safe ?redirect=/azerothexperience/ redirects back cleanly
    async function performOAuthLogin(redirectParam?: string) {
      const loginUrl = redirectParam
        ? `/api/auth/login?region=us&redirect=${encodeURIComponent(redirectParam)}`
        : '/api/auth/login?region=us';
      const loginRes = await app.request(loginUrl);
      expect(loginRes.status).toBe(302);
      const stateCookies = extractCookieMap(loginRes);
      const authorizeLocation = loginRes.headers.get('location')!;

      // Hit mock OAuth server to get callback URL
      const authRes = await fetch(authorizeLocation, { redirect: 'manual' });
      expect(authRes.status).toBe(302);
      const callbackUrl = new URL(authRes.headers.get('location')!);

      const cbRes = await app.request(
        `${callbackUrl.pathname}${callbackUrl.search}`,
        {
          headers: { Cookie: toCookieHeader(stateCookies) },
        },
      );
      expect(cbRes.status).toBe(302);
      return {
        redirectLocation: cbRes.headers.get('location'),
        sessionCookieHeader: toCookieHeader(extractCookieMap(cbRes)),
      };
    }

    const firstLogin = await performOAuthLogin('/azerothexperience/');
    expect(firstLogin.redirectLocation).toBe('/azerothexperience/');
    const cookieHeader = firstLogin.sessionCookieHeader;

    // Unsafe (>200 chars or //evil.com) redirects fall back to '/'
    const longRedirect = `/${'a'.repeat(205)}`;
    const unsafeLogin = await performOAuthLogin(longRedirect);
    expect(unsafeLogin.redirectLocation).toBe('/');

    // 5. Custom character CRUD + validations
    const badNameRes = await app.request('/api/characters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({
        name: 'A',
        flavor: 'forever',
        faction: 'Alliance',
      }),
    });
    expect(badNameRes.status).toBe(400);

    const badLevelRes = await app.request('/api/characters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({
        name: 'Validname',
        flavor: 'forever',
        faction: 'Alliance',
        level: 85,
      }),
    });
    expect(badLevelRes.status).toBe(400);

    const createCharRes = await app.request('/api/characters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({
        name: 'Auctioneer',
        flavor: 'forever',
        ruleset: 'pvp',
        faction: 'alliance',
        race: 'Human',
        className: 'Mage',
        level: 60,
        portrait: 'inv_misc_book_09',
      }),
    });
    expect(createCharRes.status).toBe(201);
    const { character: customChar } = (await createCharRes.json()) as {
      character: { id: string; source: string; faction: string };
    };
    expect(customChar.source).toBe('custom');
    expect(customChar.faction).toBe('Alliance');

    // Re-logging in via OAuth must keep custom character alive!
    const reLogin = await performOAuthLogin('/azerothexperience/');
    const activeCookie = reLogin.sessionCookieHeader;

    // 6. Preferences GET/PUT partial merge & validation bounds
    const putPrefs1 = await app.request('/api/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: activeCookie },
      body: JSON.stringify({
        activeCharacterId: customChar.id,
        defaultFlavor: 'forever',
        defaultPartition: 'pvp',
        defaultFaction: 'Alliance',
        favorites: [
          { itemKey: '13464', itemId: 13464, name: 'Dreamfoil', quality: 1 },
        ],
      }),
    });
    expect(putPrefs1.status).toBe(200);

    // Partial update only updating bags preserves favorites & activeCharacterId
    const putPrefs2 = await app.request('/api/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: activeCookie },
      body: JSON.stringify({
        bags: { bank: { items: [{ itemId: 13468, qty: 2 }] } },
      }),
    });
    expect(putPrefs2.status).toBe(200);
    const putPrefs2Json = (await putPrefs2.json()) as {
      preferences: {
        activeCharacterId: string | null;
        favorites: unknown[];
        bags: Record<string, { items: unknown[] }> | null;
      };
    };
    expect(putPrefs2Json.preferences.activeCharacterId).toBe(customChar.id);
    expect(putPrefs2Json.preferences.favorites).toHaveLength(1);
    expect(putPrefs2Json.preferences.bags?.bank?.items).toHaveLength(1);

    // Reject >200 favorites
    const tooManyFavs = await app.request('/api/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: activeCookie },
      body: JSON.stringify({
        favorites: Array.from({ length: 201 }, (_, idx) => ({
          itemKey: String(1000 + idx),
          itemId: 1000 + idx,
          name: `Item ${idx}`,
          quality: 1,
        })),
      }),
    });
    expect(tooManyFavs.status).toBe(400);

    // Reject >5 bag keys and >36 items in one bag
    const tooManyBags = await app.request('/api/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: activeCookie },
      body: JSON.stringify({
        bags: {
          b1: { items: [] },
          b2: { items: [] },
          b3: { items: [] },
          b4: { items: [] },
          b5: { items: [] },
          b6: { items: [] },
        },
      }),
    });
    expect(tooManyBags.status).toBe(400);

    const tooManyBagItems = await app.request('/api/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: activeCookie },
      body: JSON.stringify({
        bags: { b1: { items: new Array(37).fill({ itemId: 1 }) } },
      }),
    });
    expect(tooManyBagItems.status).toBe(400);

    // 7. 5-condition alerts CRUD
    const invalidCondRes = await app.request('/api/alerts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: activeCookie },
      body: JSON.stringify({
        flavor: 'forever',
        partitionKey: 'pvp',
        faction: 'Alliance',
        itemKey: '13464',
        condition: 'invalid_cond',
        thresholdValue: 100,
      }),
    });
    expect(invalidCondRes.status).toBe(400);

    const alertPayloads: Array<{
      condition: AlertCondition;
      thresholdValue?: number;
      maxPriceCopper?: number;
      urgent?: boolean;
      note?: string;
    }> = [
      { condition: 'below', maxPriceCopper: 15000 },
      { condition: 'above', thresholdValue: 42000, urgent: true, note: 'Sell high' },
      { condition: 'qty_below', thresholdValue: 10 },
      { condition: 'qty_above', thresholdValue: 600 },
      { condition: 'sales_above', thresholdValue: 45.5 },
    ];

    const createdAlertIds: string[] = [];
    for (const payload of alertPayloads) {
      const res = await app.request('/api/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: activeCookie },
        body: JSON.stringify({
          flavor: 'forever',
          partitionKey: 'pvp',
          faction: 'Alliance',
          itemKey: '13464',
          characterId: customChar.id,
          ...payload,
        }),
      });
      expect(res.status).toBe(201);
      const json = (await res.json()) as {
        alert: { id: string; condition: string; thresholdValue: number };
      };
      expect(json.alert.condition).toBe(payload.condition);
      createdAlertIds.push(json.alert.id);
    }

    const patchAlertRes = await app.request(`/api/alerts/${createdAlertIds[1]}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: activeCookie },
      body: JSON.stringify({
        condition: 'qty_below',
        thresholdValue: 5,
        urgent: false,
        note: null,
      }),
    });
    expect(patchAlertRes.status).toBe(200);
    const patchAlertJson = (await patchAlertRes.json()) as {
      alert: {
        condition: string;
        thresholdValue: number;
        urgent?: boolean;
        note?: string;
      };
    };
    expect(patchAlertJson.alert.condition).toBe('qty_below');
    expect(patchAlertJson.alert.thresholdValue).toBe(5);
    expect(patchAlertJson.alert.urgent).toBe(false);
    expect(patchAlertJson.alert.note).toBeUndefined();

    // 8. Check /api/auth/me includes activeAlertsCount, unreadNotificationsCount, preferences & custom char
    const meAuthed = await app.request('/api/auth/me', {
      headers: { Cookie: activeCookie },
    });
    expect(meAuthed.status).toBe(200);
    const meAuthedJson = (await meAuthed.json()) as {
      authenticated: boolean;
      characters: Array<{ id: string; source?: string }>;
      activeAlertsCount: number;
      unreadNotificationsCount: number;
      preferences: { activeCharacterId: string | null } | null;
    };
    expect(meAuthedJson.authenticated).toBe(true);
    expect(meAuthedJson.characters).toHaveLength(6); // 5 bnet + 1 custom
    expect(meAuthedJson.activeAlertsCount).toBe(5);
    expect(meAuthedJson.unreadNotificationsCount).toBe(0);
    expect(meAuthedJson.preferences?.activeCharacterId).toBe(customChar.id);

    // 9. Delete custom character & verify 404 on Battle.net character + cleared preference
    const bnetChar = meAuthedJson.characters.find((c) => c.source === 'bnet')!;
    const delBnetRes = await app.request(`/api/characters/${bnetChar.id}`, {
      method: 'DELETE',
      headers: { Cookie: activeCookie },
    });
    expect(delBnetRes.status).toBe(404);

    const delCustomRes = await app.request(`/api/characters/${customChar.id}`, {
      method: 'DELETE',
      headers: { Cookie: activeCookie },
    });
    expect(delCustomRes.status).toBe(200);

    const getPrefsAfterDel = await app.request('/api/preferences', {
      headers: { Cookie: activeCookie },
    });
    const prefsAfterDelJson = (await getPrefsAfterDel.json()) as {
      preferences: { activeCharacterId: string | null };
    };
    expect(prefsAfterDelJson.preferences.activeCharacterId).toBeNull();

    // 10. Email preview route (HTML default & JSON format) for all 5 kinds
    for (const kind of ALERT_CONDITIONS) {
      const htmlPreview = await app.request(
        `/api/notifications/email-preview?kind=${kind}&urgent=1`,
      );
      expect(htmlPreview.status).toBe(200);
      expect(htmlPreview.headers.get('content-type')).toContain('text/html');
      const htmlText = await htmlPreview.text();
      expect(htmlText).toContain('URGENT');

      const jsonPreview = await app.request(
        `/api/notifications/email-preview?kind=${kind}&format=json`,
      );
      expect(jsonPreview.status).toBe(200);
      const previewJson = (await jsonPreview.json()) as {
        kind: string;
        subject: string;
        preheader: string;
        html: string;
        text: string;
      };
      expect(previewJson.kind).toBe(kind);
      expect(previewJson.subject).toContain('[MarketSync Alert]');
    }
    const badPreview = await app.request(
      '/api/notifications/email-preview?kind=invalid',
    );
    expect(badPreview.status).toBe(400);

    // 11. Test-email when configured vs unconfigured
    await app.request('/api/settings/notifications', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: activeCookie },
      body: JSON.stringify({
        notificationEmail: 'alerts-tester@example.com',
        emailEnabled: true,
      }),
    });

    const sendTestRes = await app.request('/api/notifications/test-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: activeCookie },
      body: JSON.stringify({ condition: 'sales_above', urgent: true }),
    });
    expect(sendTestRes.status).toBe(200);
    const sendTestJson = (await sendTestRes.json()) as {
      ok: boolean;
      sent: boolean;
      configured: boolean;
      provider: string;
    };
    expect(sendTestJson.ok).toBe(true);
    expect(sendTestJson.sent).toBe(true);
    expect(sendTestJson.provider).toBe('mock');
    expect(mockEmail.sent).toHaveLength(1);
    expect(mockEmail.sent[0]?.to).toBe('alerts-tester@example.com');
    expect(mockEmail.sent[0]?.subject).toContain('[URGENT]');

    // Unconfigured email provider returns 200 with ok:false, configured:false, preview
    const unconfiguredApp = createApp({
      mode: 'cloudflare',
      storage,
      emailAdapter: new NullEmailAdapter(),
    });
    const unconfiguredRes = await unconfiguredApp.request(
      '/api/notifications/test-email',
      {
        method: 'POST',
        headers: { Cookie: activeCookie },
      },
    );
    expect(unconfiguredRes.status).toBe(200);
    expect(await unconfiguredRes.json()).toEqual({
      ok: false,
      sent: false,
      configured: false,
      provider: 'null',
      message: 'Email provider is not configured yet (domain/SMTP pending).',
      preview: {
        subject: expect.stringContaining('[MarketSync Alert]'),
        preheader: expect.any(String),
      },
    });

    // Email preview also works in zero-DB mode
    const zeroDbApp = createApp({
      mode: 'cloudflare',
      emailAdapter: new NullEmailAdapter(),
    });
    const zeroDbPreview = await zeroDbApp.request(
      '/api/notifications/email-preview?kind=below',
    );
    expect(zeroDbPreview.status).toBe(200);

    await storage.close();
    raw.close();
  });

  it('wires worker.cf.ts with D1 binding for capabilities, scheduled alert evaluation, and Node SMTP bridge cleanly', async () => {
    const { db, raw } = createInMemoryD1();
    const d1Adapter = new D1StorageAdapter(db);

    await d1Adapter.upsertUser({
      id: 'bnet:77',
      bnetId: '77',
      battletag: 'WorkerCron#77',
      region: 'us',
    });
    await d1Adapter.updateNotificationSettings('bnet:77', {
      notificationEmail: 'cron@example.com',
      emailEnabled: true,
      onSiteEnabled: true,
    });
    await d1Adapter.createAlert('bnet:77', {
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Alliance',
      itemKey: '13464',
      condition: 'below',
      maxPriceCopper: 12000,
      thresholdValue: 12000,
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(promise: Promise<unknown>) {
        waitUntilPromises.push(promise);
      },
    };

    const workerEnv = {
      DB: db,
      MARKETSYNC_DATA_BASE_URL: 'https://data.example.test',
      EMAIL_PROVIDER: 'brevo',
      BREVO_API_KEY: 'test-brevo-key',
      EMAIL_FROM_ADDRESS: 'alerts@mstest.bl4ut0.dev',
      EMAIL_PUBLIC_BASE_URL: 'https://mstest.bl4ut0.dev',
    };

    const capRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/capabilities'),
      workerEnv,
      ctx,
    );
    expect(capRes.status).toBe(200);
    expect(await capRes.json()).toMatchObject({
      mode: 'cloudflare',
      persistence: true,
      oauth: false,
      email: true,
      emailProvider: 'brevo',
    });

    // Mock global fetch for scheduled evaluation (index, snapshot, brevo API)
    const sentBrevoPayloads: unknown[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === 'https://data.example.test/datasets/index.json') {
          return new Response(
            JSON.stringify({
              blocks: [
                {
                  flavor: 'forever',
                  date: '2026-11-27',
                  hour: '10',
                  path: 'datasets/forever/2026-11-27/10-00.json',
                  items: 1,
                  volume: 40,
                  timestamp: 1795773600,
                  simulated: false,
                },
              ],
              lastUpdated: '2026-11-27T10:00:00Z',
            }),
            { status: 200 },
          );
        }
        if (
          url ===
          'https://data.example.test/datasets/forever/2026-11-27/10-00.json'
        ) {
          return new Response(
            JSON.stringify({
              version: '1.0',
              flavor: 'forever',
              timestamp: 1795773600,
              isoDate: '2026-11-27T10:00:00Z',
              region: 'us',
              rulesets: {
                pvp: {
                  Alliance: {
                    '13464': {
                      minPrice: 9500,
                      maxPrice: 12000,
                      totalQty: 40,
                      listings: 8,
                      time: 1795773600,
                    },
                  },
                },
              },
              stats: { totalItems: 1, totalVolume: 40, status: 'live' },
            }),
            { status: 200 },
          );
        }
        if (url === 'https://api.brevo.com/v3/smtp/email') {
          sentBrevoPayloads.push(JSON.parse(String(init?.body ?? '{}')));
          return new Response(JSON.stringify({ messageId: 'brevo_msg_1' }), {
            status: 201,
          });
        }
        return new Response('Not found', { status: 404 });
      },
    );

    await worker.scheduled({ cron: '5 * * * *' }, workerEnv, ctx);
    await Promise.all(waitUntilPromises);

    expect(fetchSpy).toHaveBeenCalled();
    expect(sentBrevoPayloads).toHaveLength(1);
    const storedNotifs = await d1Adapter.listUserNotifications('bnet:77');
    expect(storedNotifs).toHaveLength(1);
    expect(storedNotifs[0]?.emailed).toBe(true);

    // Node resolveEmailAdapterFromEnv bridges EMAIL_PROVIDER=smtp and brevo cleanly
    const smtpAdapter = resolveEmailAdapterFromEnv({
      EMAIL_PROVIDER: 'smtp',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '2525',
      EMAIL_FROM_ADDRESS: 'alerts@mstest.bl4ut0.dev',
    });
    expect(smtpAdapter.name).toBe('smtp');
    expect(smtpAdapter.configured).toBe(true);

    const brevoAdapter = resolveEmailAdapterFromEnv({
      EMAIL_PROVIDER: 'brevo',
      BREVO_API_KEY: 'xkeysib-123',
      EMAIL_FROM_ADDRESS: 'alerts@mstest.bl4ut0.dev',
    });
    expect(brevoAdapter.name).toBe('brevo');
    expect(brevoAdapter.configured).toBe(true);

    raw.close();
  });
});
