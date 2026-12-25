import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { formatCharacterDisplayName } from '@marketsync/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import {
  fetchAllNamespaceCharacters,
  parseWowCharacter,
} from '../src/auth/battlenet.js';
import {
  BarrensChatRoom,
  stripBarrensLinks,
  type CfDurableObjectNamespace,
  type CfDurableObjectState,
} from '../src/barrensChat.js';
import { NullEmailAdapter } from '../src/notifications/email.js';
import {
  D1StorageAdapter,
  DuplicateChatReportError,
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
const ALL_MIGRATIONS_SQL = [
  fs.readFileSync(path.join(MIGRATIONS_DIR, '0001_initial.sql'), 'utf8'),
  fs.readFileSync(path.join(MIGRATIONS_DIR, '0002_chat_moderation.sql'), 'utf8'),
  fs.readFileSync(path.join(MIGRATIONS_DIR, '0003_chat_badge.sql'), 'utf8'),
  fs.readFileSync(path.join(MIGRATIONS_DIR, '0004_preferences_language.sql'), 'utf8'),
  fs.readFileSync(path.join(MIGRATIONS_DIR, '0006_favorite_characters.sql'), 'utf8'),
].join('\n');

type SqlBindValue = null | number | bigint | string | Uint8Array;

function createInMemoryD1(): { db: CfD1Database; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec(ALL_MIGRATIONS_SQL);

  const makeStatement = (
    query: string,
    bound: unknown[] = [],
  ): CfD1PreparedStatement => {
    const isReader = /^(SELECT|WITH|PRAGMA)\b/i.test(query.trim());
    const params = bound.map((v, idx) => {
      if (v === undefined) {
        throw new TypeError(`Undefined D1 bind param at index ${idx}`);
      }
      return v as SqlBindValue;
    });

    return {
      bind(...values: unknown[]): CfD1PreparedStatement {
        return makeStatement(query, values);
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const row = raw.prepare(query).get(...params) as
          | Record<string, unknown>
          | undefined;
        if (!row) return null;
        if (colName) return (row[colName] ?? null) as T | null;
        return row as T;
      },
      async all<T = Record<string, unknown>>(): Promise<CfD1Result<T>> {
        const rows = raw.prepare(query).all(...params) as T[];
        return { results: rows, success: true, meta: { changes: 0 } };
      },
      async run<T = Record<string, unknown>>(): Promise<CfD1Result<T>> {
        const res = raw.prepare(query).run(...params);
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
        const rows = raw.prepare(query).all(...params) as Array<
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
    prepare(query: string) {
      return makeStatement(query);
    },
    async batch<T = Record<string, unknown>>(statements: CfD1PreparedStatement[]) {
      const results: CfD1Result<T>[] = [];
      raw.exec('BEGIN IMMEDIATE');
      try {
        for (const stmt of statements) {
          const isReader = (stmt as CfD1PreparedStatement & { _isReader?: boolean })
            ._isReader;
          results.push(isReader ? await stmt.all<T>() : await stmt.run<T>());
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

interface MockCfSocket {
  sent: string[];
  closedWith: { code?: number; reason?: string } | null;
  attachment: unknown;
  send(message: string): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

function createMockSocket(): MockCfSocket {
  return {
    sent: [],
    closedWith: null,
    attachment: null,
    send(message: string) {
      this.sent.push(message);
    },
    close(code?: number, reason?: string) {
      this.closedWith = { code, reason };
    },
    serializeAttachment(value: unknown) {
      this.attachment = value;
    },
    deserializeAttachment() {
      return this.attachment;
    },
  };
}

function createMockDoState(initialSql?: string): {
  state: CfDurableObjectState;
  sqlDb: DatabaseSync;
  sockets: MockCfSocket[];
} {
  const sqlDb = new DatabaseSync(':memory:');
  if (initialSql) {
    sqlDb.exec(initialSql);
  }
  const sockets: MockCfSocket[] = [];

  const state: CfDurableObjectState = {
    storage: {
      sql: {
        exec<T = Record<string, unknown>>(
          query: string,
          ...bindings: unknown[]
        ) {
          const params = bindings as SqlBindValue[];
          const trimmed = query.trim();
          const isQueryWithRows =
            /^(SELECT|PRAGMA)\b/i.test(trimmed) || /\bRETURNING\b/i.test(trimmed);
          const rows = isQueryWithRows
            ? (sqlDb.prepare(query).all(...params) as T[])
            : (() => {
                sqlDb.prepare(query).run(...params);
                return [] as T[];
              })();
          return {
            toArray() {
              return rows;
            },
            one() {
              if (rows.length === 0) {
                throw new Error('Expected 1 row, received 0');
              }
              return rows[0]!;
            },
          };
        },
      },
    },
    async blockConcurrencyWhile<T>(cb: () => Promise<T>): Promise<T> {
      return cb();
    },
    acceptWebSocket(ws) {
      sockets.push(ws as unknown as MockCfSocket);
    },
    getWebSockets() {
      return sockets.filter((s) => s.closedWith === null) as unknown as ReturnType<
        CfDurableObjectState['getWebSockets']
      >;
    },
  };

  return { state, sqlDb, sockets };
}

function installWebSocketTestGlobals(): () => void {
  const NativeResponse = globalThis.Response;
  const origWsPair = (globalThis as { WebSocketPair?: unknown }).WebSocketPair;

  class MockWebSocketPair {
    0: MockCfSocket;
    1: MockCfSocket;
    constructor() {
      this[0] = createMockSocket();
      this[1] = createMockSocket();
    }
  }

  class TestResponseWrapper {
    static [Symbol.hasInstance](instance: unknown): boolean {
      return instance instanceof NativeResponse;
    }
    constructor(
      body?: ConstructorParameters<typeof Response>[0],
      init?: ResponseInit & { webSocket?: unknown },
    ) {
      if (init?.status === 101) {
        return {
          status: 101,
          webSocket: init.webSocket,
          headers: new Headers(init.headers),
          ok: false,
        } as unknown as Response;
      }
      return new NativeResponse(body, init);
    }
    static json(data: unknown, init?: ResponseInit) {
      return NativeResponse.json(data, init);
    }
  }

  (globalThis as { WebSocketPair?: unknown }).WebSocketPair = MockWebSocketPair;
  (globalThis as { Response?: unknown }).Response = TestResponseWrapper;

  return () => {
    (globalThis as { Response?: unknown }).Response = NativeResponse;
    if (origWsPair === undefined) {
      delete (globalThis as { WebSocketPair?: unknown }).WebSocketPair;
    } else {
      (globalThis as { WebSocketPair?: unknown }).WebSocketPair = origWsPair;
    }
  };
}

async function seedSession(
  storage: D1StorageAdapter,
  userInput: { id: string; bnetId: string; battletag: string; region?: string },
): Promise<string> {
  await storage.upsertUser({
    id: userInput.id,
    bnetId: userInput.bnetId,
    battletag: userInput.battletag,
    region: userInput.region ?? 'us',
  });
  const sessionId = `sess_${userInput.bnetId}_${Math.random().toString(16).slice(2)}`;
  await storage.createSession({
    id: sessionId,
    userId: userInput.id,
    accessToken: `tok_${userInput.bnetId}`,
    refreshToken: null,
    region: userInput.region ?? 'us',
    expiresAt: Date.now() + 3600_000,
    createdAt: new Date().toISOString(),
  });
  return `ms_session=${sessionId}`;
}

describe('Track 1: Barrens Chat Auth/Moderation/Admin, Localized Bnet, Preferences & Item Search', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    for (const fn of cleanups.splice(0)) {
      fn();
    }
  });

  it('parses localized Blizzard character maps ({ en_US: "Alliance" }) and 1/2-part character names cleanly', async () => {
    const localizedChar = parseWowCharacter(
      {
        id: 5001,
        name: 'Aelindor',
        surname: 'Dawnblade',
        faction: { name: { en_US: 'Alliance', es_MX: 'Alianza' } },
        playable_class: { name: { en_US: 'Mage' } },
        playable_race: { name: { en_US: 'Human' } },
        level: 60,
      },
      {
        userId: 'bnet:1',
        region: 'us',
        flavor: 'forever',
        namespace: 'profile-forever-us',
      },
    );
    expect(localizedChar?.faction).toBe('Alliance');
    expect(localizedChar?.className).toBe('Mage');
    expect(localizedChar?.race).toBe('Human');
    expect(localizedChar?.surname).toBe('Dawnblade');
    expect(formatCharacterDisplayName(localizedChar!)).toBe('Aelindor Dawnblade');

    // Non-English localized map falls back to locale-independent faction.type
    const nonEnglishChar = parseWowCharacter(
      {
        id: 5002,
        name: 'Thrallok',
        realm: { slug: 'nightslayer' },
        faction: { type: 'HORDE', name: { de_DE: 'Horde' } },
        playable_class: { name: { de_DE: 'Schamane' } },
        playable_race: { name: { de_DE: 'Orc' } },
      },
      {
        userId: 'bnet:1',
        region: 'eu',
        flavor: 'anniversary',
        namespace: 'profile-classicann-eu',
      },
    );
    expect(nonEnglishChar?.faction).toBe('Horde');
    expect(formatCharacterDisplayName(nonEnglishChar!)).toBe('Thrallok');

    // fetchAllNamespaceCharacters requests ?locale=en_US and handles localized responses
    const requestedUrls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes('profile-forever-us')) {
        return Response.json({
          wow_accounts: [
            {
              characters: [
                {
                  id: 9001,
                  name: 'Kaelen',
                  surname: 'Sunstrider',
                  faction: { name: { en_US: 'Horde' } },
                  playable_class: { name: { en_US: 'Warlock' } },
                  playable_race: { name: { en_US: 'Blood Elf' } },
                  level: 60,
                },
              ],
            },
          ],
        });
      }
      return Response.json({ wow_accounts: [] });
    };

    const chars = await fetchAllNamespaceCharacters(
      { clientId: 'cid', clientSecret: 'csec', apiBaseUrl: 'https://api.test', fetchImpl },
      { userId: 'bnet:77', region: 'us', accessToken: 'tok' },
    );
    expect(requestedUrls.every((u) => u.includes('locale=en_US'))).toBe(true);
    expect(chars).toHaveLength(1);
    expect(chars[0]?.faction).toBe('Horde');
    expect(chars[0]?.className).toBe('Warlock');
    expect(formatCharacterDisplayName(chars[0]!)).toBe('Kaelen Sunstrider');
  });

  it('stripBarrensLinks strips URLs, Discord invites, and bare domains while collapsing whitespace', () => {
    expect(stripBarrensLinks('Check https://evil.example/gold?ref=1 now')).toEqual({
      text: 'Check now',
      stripped: true,
    });
    expect(stripBarrensLinks('Get ftp://files.scam.org/pack.zip free')).toEqual({
      text: 'Get free',
      stripped: true,
    });
    expect(stripBarrensLinks('Visit www.gold4cheap.com/wow today')).toEqual({
      text: 'Visit today',
      stripped: true,
    });
    expect(stripBarrensLinks('Join discord.gg/myguild or discord.com/invite/xyz')).toEqual({
      text: 'Join or',
      stripped: true,
    });
    expect(stripBarrensLinks('Buy at wowgold.ru/cheap or twitch.tv/someone')).toEqual({
      text: 'Buy at or',
      stripped: true,
    });
    expect(stripBarrensLinks('https://onlylink.com')).toEqual({
      text: '',
      stripped: true,
    });
    expect(stripBarrensLinks('WTS Dreamfoil 1.5g each... whisper me')).toEqual({
      text: 'WTS Dreamfoil 1.5g each... whisper me',
      stripped: false,
    });
  });

  it('BarrensChatRoom migrates legacy SQLite, enforces verified headers, supports 36-char authors, hides private IDs publicly, and broadcasts live deletes', async () => {
    cleanups.push(installWebSocketTestGlobals());

    // Pre-existing DO table WITHOUT user_id or battletag columns + 1 legacy row
    const legacySql = `
      CREATE TABLE barrens_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        author TEXT NOT NULL,
        faction TEXT NOT NULL,
        flavor TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      INSERT INTO barrens_messages (author, faction, flavor, text, created_at)
      VALUES ('LegacyHero', 'alliance', 'forever', 'Old message still here', 1700000000000);
    `;
    const { state, sqlDb, sockets } = createMockDoState(legacySql);
    cleanups.push(() => sqlDb.close());

    const room = new BarrensChatRoom(state);
    await new Promise((r) => setTimeout(r, 0));

    // Verify migration added user_id & battletag without breaking legacy rows
    const cols = sqlDb
      .prepare(`PRAGMA table_info(barrens_messages)`)
      .all() as Array<{ name: string }>;
    expect(cols.map((c) => c.name)).toEqual(
      expect.arrayContaining(['user_id', 'battletag']),
    );

    // 1. Guest WebSocket gets canPost=false, no identity, and cannot send
    const guestWsRes = await room.fetch(
      new Request('https://do.local/api/barrens-chat/ws', {
        headers: {
          Upgrade: 'websocket',
          'X-MS-Chat-Auth': '0',
          'X-MS-Chat-CanPost': '0',
          'X-MS-Chat-BlockReason': 'Please sign in.',
        },
      }),
    );
    expect(guestWsRes.status).toBe(101);
    const guestSocket = sockets[0]!;
    const guestInit = JSON.parse(guestSocket.sent[0]!) as {
      type: string;
      canPost: boolean;
      blockReason: string | null;
      identity?: unknown;
      messages: Array<Record<string, unknown>>;
    };
    expect(guestInit.type).toBe('init');
    expect(guestInit.canPost).toBe(false);
    expect(guestInit.blockReason).toBe('Please sign in.');
    expect(guestInit.identity).toBeUndefined();
    expect(guestInit.messages[0]).not.toHaveProperty('userId');
    expect(guestInit.messages[0]).not.toHaveProperty('battletag');

    await room.webSocketMessage(
      guestSocket as unknown as Parameters<BarrensChatRoom['webSocketMessage']>[0],
      JSON.stringify({
        type: 'send',
        author: 'SpoofedGuest',
        faction: 'horde',
        text: 'Trying to speak as guest',
      }),
    );
    expect(JSON.parse(guestSocket.sent.at(-1)!)).toMatchObject({
      type: 'error',
      code: 'unauthorized',
    });

    // 2. Authenticated 2-part 36-char author WebSocket enforces server identity
    const longTwoPartAuthor = 'Aelindor DawnbladeOfSilvermoonCity'; // 34 chars
    const authedWsRes = await room.fetch(
      new Request('https://do.local/api/barrens-chat/ws', {
        headers: {
          Upgrade: 'websocket',
          'X-MS-Chat-Auth': '1',
          'X-MS-Chat-CanPost': '1',
          'X-MS-Chat-UserId': 'bnet:4242',
          'X-MS-Chat-Battletag': 'Aelindor#4242',
          'X-MS-Chat-Author': longTwoPartAuthor,
          'X-MS-Chat-Faction': 'horde',
          'X-MS-Chat-Flavor': 'forever',
          'X-MS-Chat-Admin': '0',
        },
      }),
    );
    expect(authedWsRes.status).toBe(101);
    const authedSocket = sockets[1]!;
    const authedInit = JSON.parse(authedSocket.sent[0]!) as {
      type: string;
      canPost: boolean;
      identity: { author: string; faction: string; flavor: string; isAdmin: boolean };
    };
    expect(authedInit.canPost).toBe(true);
    expect(authedInit.identity).toEqual({
      author: longTwoPartAuthor,
      faction: 'horde',
      flavor: 'forever',
      isAdmin: false,
    });
    expect(authedInit.identity).not.toHaveProperty('userId');
    expect(authedInit.identity).not.toHaveProperty('battletag');

    // Attempt to spoof author & faction in WS message + include URL
    await room.webSocketMessage(
      authedSocket as unknown as Parameters<BarrensChatRoom['webSocketMessage']>[0],
      JSON.stringify({
        type: 'send',
        author: 'FakeAdmin',
        faction: 'alliance',
        text: 'For the Horde! Visit https://goldscam.com now',
      }),
    );

    const broadcastMsg = JSON.parse(authedSocket.sent.at(-1)!) as {
      type: string;
      message: Record<string, unknown>;
    };
    expect(broadcastMsg.type).toBe('message');
    expect(broadcastMsg.message.author).toBe(longTwoPartAuthor);
    expect(broadcastMsg.message.faction).toBe('horde');
    expect(broadcastMsg.message.text).toBe('For the Horde! Visit now');
    expect(broadcastMsg.message).not.toHaveProperty('userId');
    expect(broadcastMsg.message).not.toHaveProperty('battletag');
    const createdMsgId = Number(broadcastMsg.message.id);

    // Link-only message is rejected cleanly
    await new Promise((r) => setTimeout(r, 1550));
    await room.webSocketMessage(
      authedSocket as unknown as Parameters<BarrensChatRoom['webSocketMessage']>[0],
      JSON.stringify({ type: 'send', text: 'discord.gg/onlylink' }),
    );
    expect(JSON.parse(authedSocket.sent.at(-1)!)).toMatchObject({
      type: 'error',
      code: 'links_not_allowed',
    });

    // Second valid message still preserves full server-verified identity
    await room.webSocketMessage(
      authedSocket as unknown as Parameters<BarrensChatRoom['webSocketMessage']>[0],
      JSON.stringify({
        type: 'send',
        author: 'StillTryingToSpoof',
        faction: 'alliance',
        text: 'Second message works',
      }),
    );
    const secondBroadcast = JSON.parse(authedSocket.sent.at(-1)!) as {
      type: string;
      message: { author: string; faction: string; text: string };
    };
    expect(secondBroadcast.message.author).toBe(longTwoPartAuthor);
    expect(secondBroadcast.message.faction).toBe('horde');
    expect(secondBroadcast.message.text).toBe('Second message works');

    // 3. Public GET never leaks userId/battletag; internal GET requires X-MS-Internal-Admin: 1
    const publicGet = await room.fetch(
      new Request('https://do.local/api/barrens-chat/messages'),
    );
    const publicJson = (await publicGet.json()) as {
      messages: Array<Record<string, unknown>>;
    };
    for (const m of publicJson.messages) {
      expect(m).not.toHaveProperty('userId');
      expect(m).not.toHaveProperty('battletag');
    }

    const forbiddenInspect = await room.fetch(
      new Request(`https://do.local/api/barrens-chat/messages/${createdMsgId}`),
    );
    expect(forbiddenInspect.status).toBe(403);

    const internalInspect = await room.fetch(
      new Request(`https://do.local/api/barrens-chat/messages/${createdMsgId}`, {
        headers: { 'X-MS-Internal-Admin': '1' },
      }),
    );
    expect(internalInspect.status).toBe(200);
    expect(await internalInspect.json()).toMatchObject({
      message: {
        id: createdMsgId,
        author: longTwoPartAuthor,
        userId: 'bnet:4242',
        battletag: 'Aelindor#4242',
      },
    });

    // 4. DELETE requires X-MS-Internal-Admin: 1 and broadcasts { type: 'delete', id }
    const forbiddenDel = await room.fetch(
      new Request(`https://do.local/api/barrens-chat/messages/${createdMsgId}`, {
        method: 'DELETE',
      }),
    );
    expect(forbiddenDel.status).toBe(403);

    const internalDel = await room.fetch(
      new Request(`https://do.local/api/barrens-chat/messages/${createdMsgId}`, {
        method: 'DELETE',
        headers: { 'X-MS-Internal-Admin': '1' },
      }),
    );
    expect(internalDel.status).toBe(200);
    expect(JSON.parse(guestSocket.sent.at(-1)!)).toEqual({
      type: 'delete',
      id: createdMsgId,
    });
    expect(JSON.parse(authedSocket.sent.at(-1)!)).toEqual({
      type: 'delete',
      id: createdMsgId,
    });

    // 5. HTTP POST enforcement parity
    const postGuest = await room.fetch(
      new Request('https://do.local/api/barrens-chat/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-MS-Chat-Auth': '0' },
        body: JSON.stringify({ text: 'Hello' }),
      }),
    );
    expect(postGuest.status).toBe(401);

    const postBlocked = await room.fetch(
      new Request('https://do.local/api/barrens-chat/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-MS-Chat-Auth': '1',
          'X-MS-Chat-CanPost': '0',
          'X-MS-Chat-BlockReason': 'Muted for spam.',
        },
        body: JSON.stringify({ text: 'Hello' }),
      }),
    );
    expect(postBlocked.status).toBe(403);

    const postOk = await room.fetch(
      new Request('https://do.local/api/barrens-chat/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-MS-Chat-Auth': '1',
          'X-MS-Chat-CanPost': '1',
          'X-MS-Chat-UserId': 'bnet:4242',
          'X-MS-Chat-Battletag': 'Aelindor#4242',
          'X-MS-Chat-Author': 'Aelindor Dawnblade',
          'X-MS-Chat-Faction': 'alliance',
          'X-MS-Chat-Flavor': 'forever',
        },
        body: JSON.stringify({
          author: 'Imposter',
          faction: 'horde',
          text: 'Hello from HTTP!',
        }),
      }),
    );
    expect(postOk.status).toBe(201);
    const postOkJson = (await postOk.json()) as {
      message: { author: string; faction: string; text: string };
    };
    expect(postOkJson.message.author).toBe('Aelindor Dawnblade');
    expect(postOkJson.message.faction).toBe('alliance');
    expect(postOkJson.message).not.toHaveProperty('userId');
  });

  it('maintains D1, SQLite & NullStorageAdapter parity for preferences, admins, reports, moderations & announcements', async () => {
    const { db, raw } = createInMemoryD1();
    cleanups.push(() => raw.close());
    const d1 = new D1StorageAdapter(db);
    const sqlite = new SqliteStorageAdapter(':memory:');
    cleanups.push(() => sqlite.close());

    for (const [label, adapter] of [
      ['D1', d1],
      ['SQLite', sqlite],
    ] as const) {
      // Seeded owner present
      const owner = await adapter.getAdminByBnetId('691826');
      expect(owner, `${label} owner seeded`).toMatchObject({
        bnetId: '691826',
        battletag: 'Bl4ut0#1901',
        role: 'owner',
      });
      expect(await adapter.revokeAdmin('691826')).toBe(false);

      // Grant & revoke admin
      const granted = await adapter.grantAdmin({
        bnetId: '8888',
        battletag: 'ModHelper#8888',
        role: 'admin',
        grantedBy: 'Bl4ut0#1901',
      });
      expect(granted.role).toBe('admin');
      expect(await adapter.revokeAdmin('8888')).toBe(true);
      expect(await adapter.revokeAdmin('8888')).toBe(false);

      // User + custom character with surname + scene/bagIcons preferences
      const u1 = await adapter.upsertUser({
        id: 'bnet:101',
        bnetId: '101',
        battletag: 'Search_Hero%1#101',
        region: 'us',
      });
      const char = await adapter.createCustomCharacter(u1.id, {
        name: 'Lothar',
        surname: 'Stormwind',
        flavor: 'forever',
        faction: 'Alliance',
      });
      expect(char.surname).toBe('Stormwind');

      const prefs = await adapter.upsertUserPreferences(u1.id, {
        activeCharacterId: char.id,
        sceneId: 'elwynn-night',
        bagIcons: { backpack: 'inv_misc_bag_08', bag1: 'inv_misc_bag_10' },
      });
      expect(prefs.sceneId).toBe('elwynn-night');
      expect(prefs.bagIcons).toEqual({
        backpack: 'inv_misc_bag_08',
        bag1: 'inv_misc_bag_10',
      });

      // searchUsers case-insensitive + escapes %/_
      expect(await adapter.searchUsers('search_hero%1')).toHaveLength(1);
      expect(await adapter.searchUsers('101')).toHaveLength(1);
      expect(await adapter.searchUsers('nonexistent_xyz')).toHaveLength(0);

      // Reports + unique open report constraint
      const rep = await adapter.createChatReport({
        messageId: 10,
        messageAuthor: 'BadGuy',
        messageUserId: 'bnet:202',
        messageBattletag: 'BadGuy#202',
        messageText: 'spam spam',
        messageFaction: 'horde',
        messageFlavor: 'forever',
        messageCreatedAt: 1700000000000,
        reporterUserId: u1.id,
        reporterBattletag: u1.battletag,
        reason: 'spam',
        details: 'Repeated flood',
      });
      expect(rep.status).toBe('open');
      await expect(
        Promise.resolve().then(() =>
          adapter.createChatReport({
            messageId: 10,
            messageAuthor: 'BadGuy',
            messageText: 'spam spam',
            messageFaction: 'horde',
            messageFlavor: 'forever',
            messageCreatedAt: 1700000000000,
            reporterUserId: u1.id,
            reporterBattletag: u1.battletag,
            reason: 'spam',
          }),
        ),
      ).rejects.toThrow(DuplicateChatReportError);

      const resolved = await adapter.updateChatReport(rep.id, {
        status: 'dismissed',
        resolvedBy: 'Bl4ut0#1901',
        resolutionNote: 'False alarm',
      });
      expect(resolved?.status).toBe('dismissed');

      // Moderations: expired/revoked ignored, ban preferred over mute
      const now = Date.now();
      const expiredMute = await adapter.createChatModeration({
        targetUserId: 'bnet:202',
        targetBattletag: 'BadGuy#202',
        action: 'mute',
        reason: 'Expired mute',
        issuedBy: 'Bl4ut0#1901',
        expiresAt: now - 1000,
      });
      expect(await adapter.revokeChatModeration(expiredMute.id)).toBe(false);
      const activeMute = await adapter.createChatModeration({
        targetUserId: 'bnet:202',
        targetBattletag: 'BadGuy#202',
        action: 'mute',
        reason: 'Too noisy',
        issuedBy: 'Bl4ut0#1901',
        expiresAt: now + 60_000,
      });
      const activeBan = await adapter.createChatModeration({
        targetUserId: 'bnet:202',
        targetBattletag: 'BadGuy#202',
        action: 'ban',
        reason: 'Scamming',
        issuedBy: 'Bl4ut0#1901',
        expiresAt: null,
      });
      expect(await adapter.getActiveChatModeration('bnet:202', now)).toEqual({
        muted: true,
        banned: true,
        reason: 'Scamming',
        expiresAt: null,
      });
      expect(await adapter.revokeChatModeration(activeBan.id)).toBe(true);
      expect(await adapter.getActiveChatModeration('bnet:202', now)).toEqual({
        muted: true,
        banned: false,
        reason: 'Too noisy',
        expiresAt: now + 60_000,
      });
      expect(await adapter.revokeChatModeration(activeMute.id)).toBe(true);
      expect(await adapter.getActiveChatModeration('bnet:202', now)).toEqual({
        muted: false,
        banned: false,
        reason: null,
        expiresAt: null,
      });

      // Announcements pinned-first ordering
      const normalAnn = await adapter.createAnnouncement({
        title: 'Normal Update',
        body: 'Regular patch notes',
        category: 'update',
        pinned: false,
        authorBattletag: 'Bl4ut0#1901',
      });
      const pinnedAnn = await adapter.createAnnouncement({
        title: 'Pinned Alert',
        body: 'Server maintenance tonight',
        category: 'maintenance',
        pinned: true,
        authorBattletag: 'Bl4ut0#1901',
      });
      const listedAnn = await adapter.listAnnouncements();
      expect(listedAnn[0]?.id).toBe(pinnedAnn.id);
      expect(listedAnn[1]?.id).toBe(normalAnn.id);
      expect(await adapter.deleteAnnouncement(normalAnn.id)).toBe(true);
    }

    // NullStorageAdapter parity
    const nullAdapter = new NullStorageAdapter();
    expect(() => nullAdapter.listAdmins()).toThrow(PersistenceUnavailableError);
    expect(() => nullAdapter.getAdminByBnetId('691826')).toThrow(
      PersistenceUnavailableError,
    );
    expect(() =>
      nullAdapter.grantAdmin({
        bnetId: '1',
        battletag: 'A#1',
        grantedBy: 'sys',
      }),
    ).toThrow(PersistenceUnavailableError);
    expect(() => nullAdapter.revokeAdmin('1')).toThrow(
      PersistenceUnavailableError,
    );
    expect(() => nullAdapter.searchUsers('a')).toThrow(
      PersistenceUnavailableError,
    );
    expect(() => nullAdapter.listChatReports()).toThrow(
      PersistenceUnavailableError,
    );
    expect(() => nullAdapter.listChatModerations()).toThrow(
      PersistenceUnavailableError,
    );
    expect(() => nullAdapter.getActiveChatModeration('bnet:1')).toThrow(
      PersistenceUnavailableError,
    );
    expect(() => nullAdapter.listAnnouncements()).toThrow(
      PersistenceUnavailableError,
    );
  });

  it('enforces /api/barrens-chat/report, /api/announcements, /api/admin/* permissions, owner protection & PUT /api/preferences', async () => {
    cleanups.push(installWebSocketTestGlobals());
    const { db, raw } = createInMemoryD1();
    cleanups.push(() => raw.close());
    const storage = new D1StorageAdapter(db);

    const { state, sqlDb, sockets } = createMockDoState();
    cleanups.push(() => sqlDb.close());
    const room = new BarrensChatRoom(state);
    await new Promise((r) => setTimeout(r, 0));

    const doNamespace: CfDurableObjectNamespace = {
      idFromName: () => 'global',
      get: () => room,
    };
    const env = { DB: db, BARRENS_CHAT: doNamespace };
    const ctx = { waitUntil: () => {} };

    // Seed owner (691826), regular reporter (200), and offender (300)
    const ownerCookie = await seedSession(storage, {
      id: 'bnet:691826',
      bnetId: '691826',
      battletag: 'Bl4ut0#1901',
    });
    const userCookie = await seedSession(storage, {
      id: 'bnet:200',
      bnetId: '200',
      battletag: 'Citizen#200',
    });
    const offenderCookie = await seedSession(storage, {
      id: 'bnet:300',
      bnetId: '300',
      battletag: 'Spammer#300',
    });

    // Give offender a 2-part Forever character & set activeCharacterId
    const offenderCharRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/characters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: offenderCookie },
        body: JSON.stringify({
          name: 'Grom',
          surname: 'Hellscream',
          flavor: 'forever',
          faction: 'Horde',
        }),
      }),
      env,
      ctx,
    );
    expect(offenderCharRes.status).toBe(201);
    const { character: offenderChar } = (await offenderCharRes.json()) as {
      character: { id: string; surname?: string };
    };
    expect(offenderChar.surname).toBe('Hellscream');

    // Set preferences incl. sceneId & bagIcons + validate rejection of invalid ones
    const badScene = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: offenderCookie },
        body: JSON.stringify({ sceneId: 'bad scene!' }),
      }),
      env,
      ctx,
    );
    expect(badScene.status).toBe(400);

    const badBagIcon = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: offenderCookie },
        body: JSON.stringify({ bagIcons: { invalidSlot: 'inv_misc_bag_08' } }),
      }),
      env,
      ctx,
    );
    expect(badBagIcon.status).toBe(400);

    const badBagSlots = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: offenderCookie },
        body: JSON.stringify({
          bags: { bag1: { items: [], presetId: 'bad preset!', slots: 40 } },
        }),
      }),
      env,
      ctx,
    );
    expect(badBagSlots.status).toBe(400);

    const putPrefs = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: offenderCookie },
        body: JSON.stringify({
          activeCharacterId: offenderChar.id,
          sceneId: 'barrens-oasis',
          bagIcons: { backpack: 'inv_misc_bag_08', bag4: 'inv_misc_bag_23' },
          bags: {
            bag1: {
              items: [{ itemId: 13464, qty: 5 }],
              presetId: 'onyx-hide-18',
              label: 'Onyxia Hide Backpack',
              slots: 18,
            },
          },
        }),
      }),
      env,
      ctx,
    );
    expect(putPrefs.status).toBe(200);

    const putFavorites = (favoriteCharacters: unknown) => worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: offenderCookie },
        body: JSON.stringify({ favoriteCharacters }),
      }),
      env,
      ctx,
    );
    expect((await putFavorites('nope')).status).toBe(400);
    const favorited = await putFavorites([offenderChar.id, offenderChar.id]);
    expect(await favorited.json()).toMatchObject({
      preferences: { favoriteCharacters: [offenderChar.id], sceneId: 'barrens-oasis' },
    });
    expect(await putPrefs.json()).toMatchObject({
      preferences: {
        activeCharacterId: offenderChar.id,
        sceneId: 'barrens-oasis',
        bagIcons: { backpack: 'inv_misc_bag_08', bag4: 'inv_misc_bag_23' },
        bags: {
          bag1: {
            items: [{ itemId: 13464, qty: 5 }],
            presetId: 'onyx-hide-18',
            label: 'Onyxia Hide Backpack',
            slots: 18,
          },
        },
      },
    });

    // Check /api/auth/me exposes isAdmin, adminRole, chatModeration
    const ownerMe = (await (
      await worker.fetch(
        new Request('https://mstest.bl4ut0.dev/api/auth/me', {
          headers: { Cookie: ownerCookie },
        }),
        env,
        ctx,
      )
    ).json()) as {
      user: { isAdmin: boolean; adminRole: string | null };
      chatModeration: { muted: boolean; banned: boolean };
    };
    expect(ownerMe.user.isAdmin).toBe(true);
    expect(ownerMe.user.adminRole).toBe('owner');
    expect(ownerMe.chatModeration).toEqual({
      muted: false,
      banned: false,
      reason: null,
      expiresAt: null,
    });

    const userMe = (await (
      await worker.fetch(
        new Request('https://mstest.bl4ut0.dev/api/auth/me', {
          headers: { Cookie: userCookie },
        }),
        env,
        ctx,
      )
    ).json()) as { user: { isAdmin: boolean; adminRole: string | null } };
    expect(userMe.user.isAdmin).toBe(false);
    expect(userMe.user.adminRole).toBeNull();

    const gmIsland = { sceneId: 'gm-island' };
    const chair = { sceneId: 'the-chair' };
    const gmPass = { bags: { backpack: { items: [{ itemKey: 'gm-island-pass', name: 'GM Island Pass', qty: 1 }] } } };
    const putTravelPreferences = (body: object, cookie?: string) => worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
        body: JSON.stringify(body),
      }),
      env,
      ctx,
    );
    expect((await putTravelPreferences(gmIsland)).status).toBe(401);
    for (const body of [gmIsland, chair, gmPass]) {
      expect((await putTravelPreferences(body, userCookie)).status).toBe(403);
      const accepted = await putTravelPreferences(body, ownerCookie);
      expect(accepted.status).toBe(200);
      expect(await accepted.json()).toMatchObject({ preferences: body });
    }

    // Citizen (without active character) gets 400 on POST /api/barrens-chat/messages
    const noCharPost = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userCookie },
        body: JSON.stringify({ text: 'Hello' }),
      }),
      env,
      ctx,
    );
    expect(noCharPost.status).toBe(400);

    // Guest gets 401 on POST /api/barrens-chat/messages & spoofed X-MS-Internal-Admin is stripped!
    const guestPost = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-MS-Chat-Auth': '1',
          'X-MS-Chat-CanPost': '1',
          'X-MS-Chat-Author': 'Spoofer',
        },
        body: JSON.stringify({ text: 'Bypass attempt' }),
      }),
      env,
      ctx,
    );
    expect(guestPost.status).toBe(401);

    // Connect a listener WS via worker to verify live delete broadcast
    await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/ws', {
        headers: { Upgrade: 'websocket' },
      }),
      env,
      ctx,
    );
    const listenerSocket = sockets[0]!;

    // Offender posts a message via worker -> server injects "Grom Hellscream" & "horde"
    const offenderPost = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: offenderCookie },
        body: JSON.stringify({
          author: 'FakeName',
          faction: 'alliance',
          text: 'Cheap gold whispers!',
        }),
      }),
      env,
      ctx,
    );
    expect(offenderPost.status).toBe(201);
    const { message: postedMsg } = (await offenderPost.json()) as {
      message: { id: number; author: string; faction: string };
    };
    expect(postedMsg.author).toBe('Grom Hellscream');
    expect(postedMsg.faction).toBe('horde');

    // Spoofed internal admin inspect over HTTP must fail (403)
    const spoofedInspect = await worker.fetch(
      new Request(
        `https://mstest.bl4ut0.dev/api/barrens-chat/messages/${postedMsg.id}`,
        { headers: { 'X-MS-Internal-Admin': '1' } },
      ),
      env,
      ctx,
    );
    expect(spoofedInspect.status).toBe(403);

    // Citizen reports offender's message (routed to app.fetch, NOT raw DO)
    const reportRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userCookie },
        body: JSON.stringify({
          messageId: postedMsg.id,
          reason: 'scam',
          details: 'Selling gold',
        }),
      }),
      env,
      ctx,
    );
    expect(reportRes.status).toBe(201);
    const { report } = (await reportRes.json()) as {
      report: { id: string; messageUserId: string | null; messageBattletag: string | null };
    };
    expect(report.messageUserId).toBe('bnet:300');
    expect(report.messageBattletag).toBe('Spammer#300');

    // Duplicate open report returns 409
    const dupReport = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userCookie },
        body: JSON.stringify({ messageId: postedMsg.id, reason: 'spam' }),
      }),
      env,
      ctx,
    );
    expect(dupReport.status).toBe(409);

    // Non-admin gets 403 across ALL /api/admin/* routes
    const adminRoutes: Array<[string, RequestInit?]> = [
      ['/api/admin/overview'],
      ['/api/admin/reports'],
      [`/api/admin/reports/${report.id}/action`, { method: 'POST', body: '{"action":"dismiss"}' }],
      [`/api/admin/messages/${postedMsg.id}`, { method: 'DELETE' }],
      ['/api/admin/moderations'],
      ['/api/admin/moderations', { method: 'POST', body: '{}' }],
      ['/api/admin/moderations/mod_1', { method: 'DELETE' }],
      ['/api/admin/announcements', { method: 'POST', body: '{}' }],
      ['/api/admin/announcements/ann_1', { method: 'DELETE' }],
      ['/api/admin/admins'],
      ['/api/admin/admins', { method: 'POST', body: '{}' }],
      ['/api/admin/admins/200', { method: 'DELETE' }],
      ['/api/admin/users?q=Citizen'],
    ];
    for (const [p, init] of adminRoutes) {
      const res = await worker.fetch(
        new Request(`https://mstest.bl4ut0.dev${p}`, {
          ...init,
          headers: {
            ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
            Cookie: userCookie,
          },
        }),
        env,
        ctx,
      );
      expect(res.status, `Expected 403 on ${init?.method ?? 'GET'} ${p}`).toBe(403);
    }

    const adminRequest = (
      route: string,
      cookie: string,
      method = 'GET',
      body?: object,
    ) => worker.fetch(
      new Request(`https://mstest.bl4ut0.dev/api/admin/${route}`, {
        method,
        headers: {
          Cookie: cookie,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
      ctx,
    );

    // The owner manages delegated admin access.
    const overviewRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/overview', {
        headers: { Cookie: ownerCookie },
      }),
      env,
      ctx,
    );
    expect(overviewRes.status).toBe(200);
    expect(await overviewRes.json()).toMatchObject({
      openReportsCount: 1,
      adminRole: 'owner',
    });

    const grantRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/admins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ bnetId: '200' }),
      }),
      env,
      ctx,
    );
    expect(grantRes.status).toBe(201);

    for (const body of [gmPass, gmIsland]) {
      const delegatedTravel = await putTravelPreferences(body, userCookie);
      expect(delegatedTravel.status).toBe(200);
      expect(await delegatedTravel.json()).toMatchObject({ preferences: body });
    }
    expect((await putTravelPreferences(chair, userCookie)).status).toBe(403);

    const grantedListRes = await adminRequest('admins', ownerCookie);
    expect(grantedListRes.status).toBe(200);
    const grantedRoster = await grantedListRes.json() as { admins: unknown[] };
    expect(grantedRoster.admins).toContainEqual(
      expect.objectContaining({ bnetId: '200', role: 'admin' }),
    );

    for (const response of [
      await adminRequest('admins', userCookie),
      await adminRequest('admins', userCookie, 'POST', { bnetId: '300' }),
      await adminRequest('admins/200', userCookie, 'DELETE'),
    ]) {
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: 'owner_required' });
    }
    expect(await storage.getAdminByBnetId('300')).toBeNull();

    for (const route of ['reports', 'reports?status=open']) {
      const reportQueue = await adminRequest(route, userCookie);
      expect(reportQueue.status).toBe(200);
      expect(await reportQueue.json()).toMatchObject({
        reports: [{ id: report.id, status: 'open' }],
      });
    }

    // Owner cannot be revoked
    const revokeOwner = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/admins/691826', {
        method: 'DELETE',
        headers: { Cookie: ownerCookie },
      }),
      env,
      ctx,
    );
    expect(revokeOwner.status).toBe(403);
    expect(await revokeOwner.json()).toMatchObject({ error: 'cannot_revoke_owner' });

    // Granted admin actions the report with mute_24h -> deletes message + broadcasts delete + mutes offender
    const actionRes = await worker.fetch(
      new Request(
        `https://mstest.bl4ut0.dev/api/admin/reports/${report.id}/action`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: userCookie },
          body: JSON.stringify({ action: 'mute_24h', reason: 'Gold spam' }),
        },
      ),
      env,
      ctx,
    );
    expect(actionRes.status).toBe(200);
    const actionJson = (await actionRes.json()) as {
      ok: boolean;
      messageDeleted: boolean;
      report: { status: string };
      moderation: { id: string; action: string };
    };
    expect(actionJson.messageDeleted).toBe(true);
    expect(actionJson.report.status).toBe('actioned');
    expect(actionJson.moderation.action).toBe('mute');
    expect(JSON.parse(listenerSocket.sent.at(-1)!)).toEqual({
      type: 'delete',
      id: postedMsg.id,
    });

    const moderatorQueue = await adminRequest('reports', userCookie);
    expect(moderatorQueue.status).toBe(200);
    expect(await moderatorQueue.json()).toEqual({ reports: [] });
    for (const status of ['all', 'actioned']) {
      const forbiddenReports = await adminRequest(`reports?status=${status}`, userCookie);
      expect(forbiddenReports.status).toBe(403);
      expect(await forbiddenReports.json()).toMatchObject({ error: 'owner_required' });
    }
    const closedReportAction = await adminRequest(
      `reports/${report.id}/action`, userCookie, 'POST', { action: 'dismiss' },
    );
    expect(closedReportAction.status).toBe(404);
    expect(await closedReportAction.json()).toMatchObject({ error: 'not_found' });
    const ownerReports = await adminRequest('reports?status=actioned', ownerCookie);
    expect(ownerReports.status).toBe(200);
    expect(await ownerReports.json()).toMatchObject({
      reports: [{ id: report.id, status: 'actioned' }],
    });

    // Muted offender is blocked (403) on POST /api/barrens-chat/messages
    const mutedPost = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: offenderCookie },
        body: JSON.stringify({ text: 'Am I muted?' }),
      }),
      env,
      ctx,
    );
    expect(mutedPost.status).toBe(403);

    // Admin revokes moderation -> offender can post again
    const revokeMod = await worker.fetch(
      new Request(
        `https://mstest.bl4ut0.dev/api/admin/moderations/${actionJson.moderation.id}`,
        { method: 'DELETE', headers: { Cookie: userCookie } },
      ),
      env,
      ctx,
    );
    expect(revokeMod.status).toBe(200);

    const unmutedPost = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: offenderCookie },
        body: JSON.stringify({ text: 'Back and behaving!' }),
      }),
      env,
      ctx,
    );
    expect(unmutedPost.status).toBe(201);
    const { message: secondMsg } = (await unmutedPost.json()) as {
      message: { id: number };
    };

    // Admin direct DELETE /api/admin/messages/:id
    const directDel = await worker.fetch(
      new Request(
        `https://mstest.bl4ut0.dev/api/admin/messages/${secondMsg.id}`,
        { method: 'DELETE', headers: { Cookie: ownerCookie } },
      ),
      env,
      ctx,
    );
    expect(directDel.status).toBe(200);

    // Delegated admins can moderate accounts but cannot target the owner.
    const bannedOwner = await adminRequest('moderations', userCookie, 'POST', {
      targetUserId: 'bnet:691826', action: 'ban',
    });
    expect(bannedOwner.status).toBe(403);
    expect(await bannedOwner.json()).toMatchObject({ error: 'cannot_moderate_owner' });

    const manualMod = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/moderations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userCookie },
        body: JSON.stringify({
          targetUserId: 'bnet:300',
          action: 'ban',
          reason: 'Repeat offender',
        }),
      }),
      env,
      ctx,
    );
    expect(manualMod.status).toBe(201);
    const { moderation: accountBan } = await manualMod.json() as { moderation: { id: string } };

    const fromChair = (path: string, method = 'GET') => worker.fetch(
      new Request(`https://mstest.bl4ut0.dev${path}`, {
        method,
        headers: { Cookie: offenderCookie },
      }),
      env,
      ctx,
    );
    for (const path of [
      '/api/datasets/index.json', '/api/datasets/snapshot',
      '/api/items/search', '/api/lists', '/api/preferences',
    ]) {
      const blocked = await fromChair(path);
      expect(blocked.status).toBe(403);
      expect(await blocked.json()).toMatchObject({ error: 'account_banned' });
    }
    expect((await fromChair('/api/preferences', 'PUT')).status).toBe(403);
    const bannedTravel = await putTravelPreferences({ ...gmIsland, ...gmPass }, offenderCookie);
    expect(bannedTravel.status).toBe(403);
    expect(await bannedTravel.json()).toMatchObject({ error: 'account_banned' });
    expect((await fromChair('/api/announcements')).status).toBe(200);
    expect((await fromChair('/api/barrens-chat/messages')).status).toBe(200);
    expect(await (await fromChair('/api/auth/moderation')).json()).toMatchObject({
      chatModeration: { banned: true },
    });

    const expiredRestriction = await storage.createChatModeration({
      targetUserId: 'bnet:300',
      action: 'mute',
      issuedBy: 'Bl4ut0#1901',
      expiresAt: Date.now() - 1000,
    });
    const revokeExpired = await adminRequest(
      `moderations/${expiredRestriction.id}`, userCookie, 'DELETE',
    );
    expect(revokeExpired.status).toBe(404);

    for (const activeOnly of ['1', 'true']) {
      const activeRestrictions = await adminRequest(`moderations?activeOnly=${activeOnly}`, userCookie);
      expect(activeRestrictions.status).toBe(200);
      expect(await activeRestrictions.json()).toMatchObject({
        moderations: [{ id: accountBan.id, action: 'ban' }],
      });
    }
    for (const route of ['moderations', 'moderations?activeOnly=false']) {
      const forbiddenHistory = await adminRequest(route, userCookie);
      expect(forbiddenHistory.status).toBe(403);
      expect(await forbiddenHistory.json()).toMatchObject({ error: 'owner_required' });
    }

    const usersSearch = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/users?q=Spammer', {
        headers: { Cookie: ownerCookie },
      }),
      env,
      ctx,
    );
    expect(usersSearch.status).toBe(200);
    expect(await usersSearch.json()).toMatchObject({
      users: [
        {
          bnetId: '300',
          battletag: 'Spammer#300',
          chatModeration: { banned: true },
        },
      ],
    });

    const liftBan = await worker.fetch(
      new Request(`https://mstest.bl4ut0.dev/api/admin/moderations/${accountBan.id}`, {
        method: 'DELETE',
        headers: { Cookie: userCookie },
      }),
      env,
      ctx,
    );
    expect(liftBan.status).toBe(200);
    expect(await (await fromChair('/api/auth/moderation')).json()).toMatchObject({
      chatModeration: { banned: false },
    });
    expect((await fromChair('/api/preferences')).status).toBe(200);

    const ownerHistory = await adminRequest('moderations', ownerCookie);
    expect(ownerHistory.status).toBe(200);
    const moderationHistory = await ownerHistory.json() as { moderations: unknown[] };
    expect(moderationHistory.moderations).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: actionJson.moderation.id, revokedAt: expect.any(String) }),
      expect.objectContaining({ id: accountBan.id, revokedAt: expect.any(String) }),
      expect.objectContaining({ id: expiredRestriction.id, revokedAt: null }),
    ]));

    const badTitleAnn = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          title: 'Launch\nDay',
          body: 'Barrens Chat moderation is live!',
          category: 'update',
          pinned: true,
        }),
      }),
      env,
      ctx,
    );
    expect(badTitleAnn.status).toBe(400);
    expect(await badTitleAnn.json()).toMatchObject({ error: 'invalid_title' });

    const badCtrlBodyAnn = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          title: 'Launch Day',
          body: 'Bad control\u0007char',
          category: 'update',
          pinned: true,
        }),
      }),
      env,
      ctx,
    );
    expect(badCtrlBodyAnn.status).toBe(400);
    expect(await badCtrlBodyAnn.json()).toMatchObject({ error: 'invalid_body' });

    const createAnn = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          title: 'Launch Day',
          body: 'Barrens Chat moderation is live!\r\nSecond line\nThird line',
          category: 'update',
          pinned: true,
        }),
      }),
      env,
      ctx,
    );
    expect(createAnn.status).toBe(201);
    const { announcement } = (await createAnn.json()) as {
      announcement: { id: string; body: string };
    };
    expect(announcement.body).toBe(
      'Barrens Chat moderation is live!\nSecond line\nThird line',
    );

    const publicAnn = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/announcements'),
      env,
      ctx,
    );
    expect(publicAnn.status).toBe(200);
    expect(await publicAnn.json()).toMatchObject({
      announcements: [
        {
          id: announcement.id,
          title: 'Launch Day',
          body: 'Barrens Chat moderation is live!\nSecond line\nThird line',
          pinned: true,
        },
      ],
    });

    const delAnn = await worker.fetch(
      new Request(
        `https://mstest.bl4ut0.dev/api/admin/announcements/${announcement.id}`,
        { method: 'DELETE', headers: { Cookie: ownerCookie } },
      ),
      env,
      ctx,
    );
    expect(delAnn.status).toBe(200);

    // Revoking Citizen admin drops access back to 403
    const revokeCitizen = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/admins/200', {
        method: 'DELETE',
        headers: { Cookie: ownerCookie },
      }),
      env,
      ctx,
    );
    expect(revokeCitizen.status).toBe(200);
    const citizenAfterRevoke = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/overview', {
        headers: { Cookie: userCookie },
      }),
      env,
      ctx,
    );
    expect(citizenAfterRevoke.status).toBe(403);
  });

  it('supports /api/items/search by numeric Item ID (tooltip + SEED_ITEM_CATALOG fallback) and quality/icon extraction', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === 'https://nether.wowhead.com/forever/tooltip/item/19019') {
        return Response.json({
          name: 'Thunderfury, Blessed Blade of the Windseeker',
          quality: 5,
          icon: 'INV_Sword_39',
        });
      }
      if (url === 'https://nether.wowhead.com/tooltip/item/13464') {
        return new Response('Upstream down', { status: 503 });
      }
      if (
        url ===
        'https://www.wowhead.com/search/suggestions-template?q=dreamfoil'
      ) {
        return Response.json({
          results: [
            { type: 3, id: 13463, name: 'Dreamfoil' },
            {
              type: 3,
              id: 210796,
              name: 'Mycobloom',
              quality: 1,
              icon: 'INV_Herbalism_Mycobloom',
            },
          ],
        });
      }
      if (
        url ===
        'https://www.wowhead.com/forever/search/suggestions-template?q=dreamfoil'
      ) {
        return new Response('Upstream down', { status: 503 });
      }
      return new Response('Not Found', { status: 404 });
    });

    const app = createApp({
      mode: 'cloudflare',
      storage: new NullStorageAdapter(),
      emailAdapter: new NullEmailAdapter(),
      fetchImpl,
    });

    // Numeric item ID lookup via Wowhead tooltip JSON
    const thunderfuryRes = await app.request(
      '/api/items/search?flavor=forever&q=19019',
    );
    expect(thunderfuryRes.status).toBe(200);
    expect(await thunderfuryRes.json()).toEqual({
      items: [
        {
          id: 19019,
          name: 'Thunderfury, Blessed Blade of the Windseeker',
          quality: 5,
          icon: 'inv_sword_39',
        },
      ],
    });

    // Numeric item ID fallback to SEED_ITEM_CATALOG when tooltip endpoint fails
    const seededFallbackRes = await app.request(
      '/api/items/search?flavor=retail&q=13464',
    );
    expect(seededFallbackRes.status).toBe(200);
    expect(await seededFallbackRes.json()).toEqual({
      items: [
        {
          id: 13464,
          name: 'Golden Sansam',
          quality: 1,
          icon: 'inv_misc_herb_17',
        },
      ],
    });

    // Text search extracts lowercased icon + quality and enriches seeded items lacking icon/quality
    const textRes = await app.request(
      '/api/items/search?flavor=retail&q=dreamfoil',
    );
    expect(textRes.status).toBe(200);
    expect(await textRes.json()).toEqual({
      items: [
        {
          id: 13463,
          name: 'Dreamfoil',
          quality: 1,
          icon: 'inv_misc_herb_19',
        },
        {
          id: 210796,
          name: 'Mycobloom',
          quality: 1,
          icon: 'inv_herbalism_mycobloom',
        },
      ],
    });

    // Offline local SEED_ITEM_CATALOG fallback when Wowhead text search fails
    const offlineFallbackRes = await app.request(
      '/api/items/search?flavor=forever&q=dreamfoil',
    );
    expect(offlineFallbackRes.status).toBe(200);
    expect(await offlineFallbackRes.json()).toEqual({
      items: [
        {
          id: 13463,
          name: 'Dreamfoil',
          quality: 1,
          icon: 'inv_misc_herb_19',
        },
      ],
    });
  });

  it('refreshes Battle.net characters via POST /api/characters/refresh while keeping custom characters', async () => {
    const { db, raw } = createInMemoryD1();
    cleanups.push(() => raw.close());
    const storage = new D1StorageAdapter(db);
    const cookie = await seedSession(storage, {
      id: 'bnet:777',
      bnetId: '777',
      battletag: 'Refresher#777',
    });
    const customChar = await storage.createCustomCharacter('bnet:777', {
      name: 'Banker',
      surname: 'Gold',
      flavor: 'forever',
      faction: 'Alliance',
    });

    const app = createApp({
      mode: 'cloudflare',
      storage,
      emailAdapter: new NullEmailAdapter(),
      oauth: {
        clientId: 'cid',
        clientSecret: 'csec',
        apiBaseUrl: 'https://api.test',
        fetchImpl: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.includes('profile-us')) {
            return Response.json({
              wow_accounts: [
                {
                  characters: [
                    {
                      id: 888,
                      name: 'RefreshedMage',
                      realm: { slug: 'tichondrius' },
                      faction: { name: { en_US: 'Alliance' } },
                      playable_class: { name: { en_US: 'Mage' } },
                      level: 80,
                    },
                  ],
                },
              ],
            });
          }
          return Response.json({ wow_accounts: [] });
        },
      },
    });

    const guestRefresh = await app.request('/api/characters/refresh', {
      method: 'POST',
    });
    expect(guestRefresh.status).toBe(401);

    const refreshRes = await app.request('/api/characters/refresh', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(refreshRes.status).toBe(200);
    const refreshJson = (await refreshRes.json()) as {
      characters: Array<{ id: string; name: string; surname?: string; source?: string }>;
    };
    expect(refreshJson.characters).toHaveLength(2);
    expect(
      refreshJson.characters.some(
        (c) => c.id === customChar.id && c.surname === 'Gold' && c.source === 'custom',
      ),
    ).toBe(true);
    expect(
      refreshJson.characters.some(
        (c) => c.name === 'RefreshedMage' && c.source === 'bnet',
      ),
    ).toBe(true);
  });

  it('sends User-Agent to Wowhead and falls back to Blizzard API and catalog.json on 403', async () => {
    const seenWowheadUserAgents: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      if (url.includes('wowhead.com')) {
        seenWowheadUserAgents.push(headers.get('User-Agent') ?? '');
        return new Response('Forbidden', { status: 403 });
      }
      if (url === 'https://oauth.test/oauth/token') {
        expect(headers.get('Authorization')).toBe(`Basic ${btoa('cid:csec')}`);
        return Response.json({ access_token: 'app-tok-1', expires_in: 3600 });
      }
      if (url.startsWith('https://api.test/data/wow/search/item')) {
        const parsed = new URL(url);
        if (
          parsed.searchParams.get('namespace') === 'static-classic1x-us' &&
          parsed.searchParams.get('name.en_US') === 'Thunderfury'
        ) {
          return Response.json({
            results: [
              {
                data: {
                  id: 19019,
                  name: { en_US: 'Thunderfury, Blessed Blade of the Windseeker' },
                  quality: { type: 'LEGENDARY' },
                },
              },
            ],
          });
        }
        return Response.json({ results: [] });
      }
      if (url.startsWith('https://api.test/data/wow/item/19019')) {
        return Response.json({
          id: 19019,
          name: { en_US: 'Thunderfury, Blessed Blade of the Windseeker' },
          quality: { type: 'LEGENDARY' },
        });
      }
      if (url.startsWith('https://api.test/data/wow/media/item/19019')) {
        return Response.json({
          assets: [
            {
              key: 'icon',
              value: 'https://render.worldofwarcraft.com/us/icons/56/inv_sword_39.jpg',
            },
          ],
        });
      }
      if (url === 'https://cdn.test/datasets/forever/catalog.json') {
        return Response.json({
          items: {
            '19019': {
              name: 'Thunderfury, Blessed Blade of the Windseeker',
              quality: 5,
            },
          },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    const appWithBnet = createApp({
      mode: 'cloudflare',
      storage: new NullStorageAdapter(),
      emailAdapter: new NullEmailAdapter(),
      dataBaseUrl: 'https://cdn.test',
      oauth: {
        clientId: 'cid',
        clientSecret: 'csec',
        oauthBaseUrl: 'https://oauth.test',
        apiBaseUrl: 'https://api.test',
      },
      fetchImpl,
    });

    const textRes = await appWithBnet.request(
      '/api/items/search?flavor=forever&q=Thunderfury',
    );
    expect(textRes.status).toBe(200);
    expect(await textRes.json()).toEqual({
      items: [
        {
          id: 19019,
          name: 'Thunderfury, Blessed Blade of the Windseeker',
          quality: 5,
        },
      ],
    });

    const idRes = await appWithBnet.request(
      '/api/items/search?flavor=forever&q=19019',
    );
    expect(idRes.status).toBe(200);
    expect(await idRes.json()).toEqual({
      items: [
        {
          id: 19019,
          name: 'Thunderfury, Blessed Blade of the Windseeker',
          quality: 5,
          icon: 'inv_sword_39',
        },
      ],
    });
    expect(seenWowheadUserAgents.length).toBeGreaterThanOrEqual(2);
    expect(seenWowheadUserAgents.every((ua) => ua.includes('MarketSyncWeb/1.0'))).toBe(true);

    // Tier 3 MarketSyncData catalog.json fallback (no Blizzard credentials configured)
    const appCatalogOnly = createApp({
      mode: 'cloudflare',
      storage: new NullStorageAdapter(),
      emailAdapter: new NullEmailAdapter(),
      dataBaseUrl: 'https://cdn.test',
      fetchImpl,
    });

    const catalogRes = await appCatalogOnly.request(
      '/api/items/search?flavor=classicEra&q=Thunderfury',
    );
    expect(catalogRes.status).toBe(200);
    expect(await catalogRes.json()).toEqual({
      items: [
        {
          id: 19019,
          name: 'Thunderfury, Blessed Blade of the Windseeker',
          quality: 5,
        },
      ],
    });
  });

  it('restricts BlizzGM chat tag strictly to owner and applies it to Barrens Chat HTTP and WS messages', async () => {
    cleanups.push(installWebSocketTestGlobals());
    const { db, raw } = createInMemoryD1();
    cleanups.push(() => raw.close());
    const storage = new D1StorageAdapter(db);

    const { state, sqlDb, sockets } = createMockDoState();
    cleanups.push(() => sqlDb.close());
    const room = new BarrensChatRoom(state);
    await new Promise((r) => setTimeout(r, 0));

    const doNamespace: CfDurableObjectNamespace = {
      idFromName: () => 'global',
      get: () => room,
    };
    const env = { DB: db, BARRENS_CHAT: doNamespace };
    const ctx = { waitUntil: () => {} };

    const ownerCookie = await seedSession(storage, {
      id: 'bnet:691826',
      bnetId: '691826',
      battletag: 'Bl4ut0#1901',
    });
    const adminCookie = await seedSession(storage, {
      id: 'bnet:200',
      bnetId: '200',
      battletag: 'Mod#200',
    });
    await storage.grantAdmin({
      bnetId: '200',
      battletag: 'Mod#200',
      role: 'admin',
      grantedBy: 'Bl4ut0#1901',
    });

    // Give both owner & delegated admin active characters
    const ownerChar = (
      (await (
        await worker.fetch(
          new Request('https://mstest.bl4ut0.dev/api/characters', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
            body: JSON.stringify({
              name: 'Blaut',
              flavor: 'forever',
              faction: 'Alliance',
            }),
          }),
          env,
          ctx,
        )
      ).json()) as { character: { id: string } }
    ).character;
    await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ activeCharacterId: ownerChar.id }),
      }),
      env,
      ctx,
    );

    const adminChar = (
      (await (
        await worker.fetch(
          new Request('https://mstest.bl4ut0.dev/api/characters', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
            body: JSON.stringify({
              name: 'Modchar',
              flavor: 'forever',
              faction: 'Horde',
            }),
          }),
          env,
          ctx,
        )
      ).json()) as { character: { id: string } }
    ).character;
    await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ activeCharacterId: adminChar.id }),
      }),
      env,
      ctx,
    );

    // Delegated admin CANNOT toggle Super Admin BlizzGM tag or inject via /api/preferences
    const adminSuperDeny = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/super/chat-tag', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ enabled: true }),
      }),
      env,
      ctx,
    );
    expect(adminSuperDeny.status).toBe(403);
    expect((await adminSuperDeny.json()) as { error: string }).toMatchObject({
      error: 'owner_required',
    });

    const adminPrefDeny = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ chatBadge: 'blizz_gm' }),
      }),
      env,
      ctx,
    );
    expect(adminPrefDeny.status).toBe(403);

    // Spoofed X-MS-Chat-Badge header from delegated admin is stripped & ignored
    const adminSpoofPost = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: adminCookie,
          'X-MS-Chat-Badge': 'blizz_gm',
        },
        body: JSON.stringify({ text: 'Regular mod message' }),
      }),
      env,
      ctx,
    );
    expect(adminSpoofPost.status).toBe(201);
    const adminMsg = (await adminSpoofPost.json()) as {
      message: { author: string; badge?: string };
    };
    expect(adminMsg.message.author).toBe('Modchar');
    expect(adminMsg.message.badge).toBeUndefined();

    // Owner enables BlizzGM tag via Super Admin endpoint
    const enableRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/super/chat-tag', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ enabled: true }),
      }),
      env,
      ctx,
    );
    expect(enableRes.status).toBe(200);
    expect(await enableRes.json()).toMatchObject({
      ok: true,
      chatBadge: 'blizz_gm',
      preferences: { chatBadge: 'blizz_gm' },
    });

    // Owner HTTP POST carries verified badge: 'blizz_gm'
    const ownerPostRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ text: 'Realm restart in 15 minutes.' }),
      }),
      env,
      ctx,
    );
    expect(ownerPostRes.status).toBe(201);
    const ownerHttpMsg = (await ownerPostRes.json()) as {
      message: { author: string; badge?: string };
    };
    expect(ownerHttpMsg.message.author).toBe('Blaut');
    expect(ownerHttpMsg.message.badge).toBe('blizz_gm');

    // Owner WS connection receives badge: 'blizz_gm' on identity and WS broadcasts
    const ownerWsRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/ws', {
        headers: { Upgrade: 'websocket', Cookie: ownerCookie },
      }),
      env,
      ctx,
    );
    expect(ownerWsRes.status).toBe(101);
    const ownerSocket = sockets.at(-1)!;
    const ownerInit = JSON.parse(ownerSocket.sent[0]!) as {
      identity: { author: string; badge?: string };
    };
    expect(ownerInit.identity.badge).toBe('blizz_gm');

    await room.webSocketMessage(
      ownerSocket as unknown as Parameters<BarrensChatRoom['webSocketMessage']>[0],
      JSON.stringify({ type: 'send', text: 'GM WebSocket broadcast!' }),
    );
    const wsBroadcast = JSON.parse(ownerSocket.sent.at(-1)!) as {
      type: string;
      message: { text: string; badge?: string };
    };
    expect(wsBroadcast.type).toBe('message');
    expect(wsBroadcast.message.badge).toBe('blizz_gm');

    // Owner disables BlizzGM tag -> new messages have no badge, historical GM messages keep badge
    const disableRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/super/chat-tag', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ enabled: false }),
      }),
      env,
      ctx,
    );
    expect(disableRes.status).toBe(200);
    expect(await disableRes.json()).toMatchObject({ ok: true, chatBadge: null });

    const ownerPlainPost = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ text: 'Back to normal player chat.' }),
      }),
      env,
      ctx,
    );
    expect(ownerPlainPost.status).toBe(201);
    const plainJson = (await ownerPlainPost.json()) as {
      message: { badge?: string };
    };
    expect(plainJson.message.badge).toBeUndefined();

    const historyRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/messages'),
      env,
      ctx,
    );
    expect(historyRes.status).toBe(200);
    const historyJson = (await historyRes.json()) as {
      messages: Array<{ text: string; badge?: string }>;
    };
    expect(historyJson.messages.find((m) => m.text === 'GM WebSocket broadcast!')?.badge).toBe('blizz_gm');
    expect(historyJson.messages.find((m) => m.text === 'Back to normal player chat.')?.badge).toBeUndefined();
  });

  it('tracks live connected users across Azeroth Experience and Classic Web strictly for owner and isolates Barrens Chat online count', async () => {
    cleanups.push(installWebSocketTestGlobals());
    const { db, raw } = createInMemoryD1();
    cleanups.push(() => raw.close());
    const storage = new D1StorageAdapter(db);

    const { state, sqlDb, sockets } = createMockDoState();
    cleanups.push(() => sqlDb.close());
    const room = new BarrensChatRoom(state);
    await new Promise((r) => setTimeout(r, 0));

    const doNamespace: CfDurableObjectNamespace = {
      idFromName: () => 'global',
      get: () => room,
    };
    const env = { DB: db, BARRENS_CHAT: doNamespace };
    const ctx = { waitUntil: () => {} };

    const ownerCookie = await seedSession(storage, {
      id: 'bnet:691826',
      bnetId: '691826',
      battletag: 'Bl4ut0#1901',
    });
    const adminCookie = await seedSession(storage, {
      id: 'bnet:200',
      bnetId: '200',
      battletag: 'Mod#200',
    });
    const playerCookie = await seedSession(storage, {
      id: 'bnet:301',
      bnetId: '301',
      battletag: 'ZugPlayer#301',
    });
    await storage.grantAdmin({
      bnetId: '200',
      battletag: 'Mod#200',
      role: 'admin',
      grantedBy: 'Bl4ut0#1901',
    });

    // Enable BlizzGM badge for owner & give active characters to owner + player
    const ownerChar = (
      (await (
        await worker.fetch(
          new Request('https://mstest.bl4ut0.dev/api/characters', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
            body: JSON.stringify({
              name: 'Blaut',
              flavor: 'forever',
              faction: 'Alliance',
            }),
          }),
          env,
          ctx,
        )
      ).json()) as { character: { id: string } }
    ).character;
    await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ activeCharacterId: ownerChar.id }),
      }),
      env,
      ctx,
    );
    await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/super/chat-tag', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ enabled: true }),
      }),
      env,
      ctx,
    );

    const playerChar = (
      (await (
        await worker.fetch(
          new Request('https://mstest.bl4ut0.dev/api/characters', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: playerCookie },
            body: JSON.stringify({
              name: 'Grommash',
              surname: 'Jr',
              flavor: 'anniversary',
              faction: 'Horde',
            }),
          }),
          env,
          ctx,
        )
      ).json()) as { character: { id: string } }
    ).character;
    await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: playerCookie },
        body: JSON.stringify({ activeCharacterId: playerChar.id }),
      }),
      env,
      ctx,
    );

    // 1. Access control checks: guest (401), delegated admin (403 owner_required), external DO route (403)
    const guestRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/super/connected'),
      env,
      ctx,
    );
    expect(guestRes.status).toBe(401);

    const delegatedAdminRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/super/connected', {
        headers: { Cookie: adminCookie },
      }),
      env,
      ctx,
    );
    expect(delegatedAdminRes.status).toBe(403);
    expect(await delegatedAdminRes.json()).toMatchObject({ error: 'owner_required' });

    const spoofedDoRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/connected', {
        headers: { 'X-MS-Internal-Admin': '1' },
      }),
      env,
      ctx,
    );
    expect(spoofedDoRes.status).toBe(403);

    // 2. Connect 5 sockets:
    //    - Owner on AE (/api/barrens-chat/ws?scene=ironforge&flavor=forever)
    //    - Owner on Classic Web (/api/presence/ws?flavor=retail)
    //    - Player on AE (/api/barrens-chat/ws?scene=ratchet&flavor=anniversary)
    //    - Guest on AE (/api/barrens-chat/ws?scene=stormwind)
    //    - Guest on Classic Web (/api/presence/ws?flavor=classic)
    const ownerAeRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/ws?scene=ironforge&flavor=forever', {
        headers: { Upgrade: 'websocket', Cookie: ownerCookie },
      }),
      env,
      ctx,
    );
    expect(ownerAeRes.status).toBe(101);
    const ownerAeSocket = sockets.at(-1)!;

    const ownerClassicRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/presence/ws?flavor=retail', {
        headers: { Upgrade: 'websocket', Cookie: ownerCookie },
      }),
      env,
      ctx,
    );
    expect(ownerClassicRes.status).toBe(101);
    const ownerClassicSocket = sockets.at(-1)!;
    expect(JSON.parse(ownerClassicSocket.sent[0]!)).toEqual({
      type: 'presence_init',
      ok: true,
    });

    const playerAeRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/ws?scene=ratchet&flavor=anniversary', {
        headers: { Upgrade: 'websocket', Cookie: playerCookie },
      }),
      env,
      ctx,
    );
    expect(playerAeRes.status).toBe(101);
    const playerAeSocket = sockets.at(-1)!;

    const guestAeRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/ws?scene=stormwind', {
        headers: { Upgrade: 'websocket' },
      }),
      env,
      ctx,
    );
    expect(guestAeRes.status).toBe(101);

    const guestClassicRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/presence/ws?flavor=classic', {
        headers: { Upgrade: 'websocket' },
      }),
      env,
      ctx,
    );
    expect(guestClassicRes.status).toBe(101);
    const guestClassicSocket = sockets.at(-1)!;

    // 3. Barrens Chat online count must count ONLY the 3 AE sockets, not Classic sockets
    const msgListRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/barrens-chat/messages'),
      env,
      ctx,
    );
    expect(msgListRes.status).toBe(200);
    expect(await msgListRes.json()).toMatchObject({ online: 3 });

    // Chat broadcast reaches AE sockets, NOT Classic sockets
    const classicSentBefore = ownerClassicSocket.sent.length;
    await room.webSocketMessage(
      playerAeSocket as unknown as Parameters<BarrensChatRoom['webSocketMessage']>[0],
      JSON.stringify({ type: 'send', text: 'Checking AE chat isolation' }),
    );
    expect(ownerClassicSocket.sent.length).toBe(classicSentBefore);
    expect(JSON.parse(ownerAeSocket.sent.at(-1)!)).toMatchObject({
      type: 'message',
      online: 3,
      message: { text: 'Checking AE chat isolation' },
    });

    // Live presence update changes AE sceneId to everlook without broadcasting to Barrens Chat
    const ownerAeSentBefore = ownerAeSocket.sent.length;
    await room.webSocketMessage(
      ownerAeSocket as unknown as Parameters<BarrensChatRoom['webSocketMessage']>[0],
      JSON.stringify({ type: 'presence', sceneId: 'everlook', flavor: 'forever' }),
    );
    expect(ownerAeSocket.sent.length).toBe(ownerAeSentBefore);

    // 4. Super Admin GET /api/admin/super/connected returns grouped users + guests across both surfaces
    const snapRes1 = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/super/connected', {
        headers: { Cookie: ownerCookie },
      }),
      env,
      ctx,
    );
    expect(snapRes1.status).toBe(200);
    const snap1 = (await snapRes1.json()) as {
      ok: boolean;
      available: boolean;
      totalConnections: number;
      uniqueSignedIn: number;
      bySurface: { azeroth: number; classic: number };
      guests: { total: number; azeroth: number; classic: number };
      users: Array<{
        userId: string;
        battletag: string;
        author: string | null;
        faction: string | null;
        flavor: string | null;
        sceneId: string | null;
        adminRole: string | null;
        badge: string | null;
        canPost: boolean;
        chatStatus: string;
        surfaces: string[];
        connections: number;
      }>;
    };
    expect(snap1).toMatchObject({
      ok: true,
      available: true,
      totalConnections: 5,
      uniqueSignedIn: 2,
      bySurface: { azeroth: 3, classic: 2 },
      guests: { total: 2, azeroth: 1, classic: 1 },
    });
    expect(snap1.users).toHaveLength(2);
    expect(snap1.users[0]).toMatchObject({
      userId: 'bnet:691826',
      battletag: 'Bl4ut0#1901',
      author: 'Blaut',
      faction: 'alliance',
      flavor: 'forever',
      sceneId: 'everlook',
      adminRole: 'owner',
      badge: 'blizz_gm',
      canPost: true,
      chatStatus: 'active',
      surfaces: ['azeroth', 'classic'],
      connections: 2,
    });
    expect(snap1.users[1]).toMatchObject({
      userId: 'bnet:301',
      battletag: 'ZugPlayer#301',
      author: 'Grommash Jr',
      faction: 'horde',
      flavor: 'anniversary',
      sceneId: 'ratchet',
      adminRole: null,
      canPost: true,
      chatStatus: 'active',
      surfaces: ['azeroth'],
      connections: 1,
    });

    // 5. Muting a live-connected user in D1 immediately reflects chatStatus: 'muted' in snapshot
    const muteRes = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/moderations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          targetUserId: 'bnet:301',
          targetBattletag: 'ZugPlayer#301',
          action: 'mute',
          reason: 'Spamming in Barrens',
          expiresAt: Date.now() + 3600_000,
        }),
      }),
      env,
      ctx,
    );
    expect(muteRes.status).toBe(201);

    const snapRes2 = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/super/connected', {
        headers: { Cookie: ownerCookie },
      }),
      env,
      ctx,
    );
    expect(snapRes2.status).toBe(200);
    const snap2 = (await snapRes2.json()) as typeof snap1;
    expect(snap2.users[1]).toMatchObject({
      userId: 'bnet:301',
      chatStatus: 'muted',
      canPost: false,
    });

    // 6. Closing a Classic socket does NOT broadcast Barrens presence and decrements Classic totals
    const aeSentBeforeClose = ownerAeSocket.sent.length;
    await room.webSocketClose(
      guestClassicSocket as unknown as Parameters<BarrensChatRoom['webSocketClose']>[0],
      1000,
      'tab closed',
    );
    expect(ownerAeSocket.sent.length).toBe(aeSentBeforeClose);

    const snapRes3 = await worker.fetch(
      new Request('https://mstest.bl4ut0.dev/api/admin/super/connected', {
        headers: { Cookie: ownerCookie },
      }),
      env,
      ctx,
    );
    expect(snapRes3.status).toBe(200);
    expect(await snapRes3.json()).toMatchObject({
      totalConnections: 4,
      bySurface: { azeroth: 3, classic: 1 },
      guests: { total: 1, azeroth: 1, classic: 0 },
    });
  });
});
