/* ==========================================================================
   BARRENS CHAT DURABLE OBJECT (SQLite + WebSocket Hibernation)
   Global public chat room for all users of The Azeroth Experience.
   ========================================================================== */

import type {
  AdminRole,
  ChatModerationStatus,
  ConnectedUserChatStatus,
  ConnectedUserSession,
  ConnectedUsersSnapshot,
  PresenceSurface,
} from '@marketsync/shared';
import { D1StorageAdapter, type CfD1Database } from './storage/d1.js';

export interface BarrensChatMessage {
  id: number;
  author: string;
  faction: 'alliance' | 'horde' | 'neutral';
  flavor: string;
  text: string;
  createdAt: number;
  badge?: 'blizz_gm';
}

export interface BarrensChatAdminMessage extends BarrensChatMessage {
  userId: string | null;
  battletag: string | null;
}

interface CfSqlCursor<T> {
  toArray(): T[];
  one(): T;
}

interface CfSqlStorage {
  exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): CfSqlCursor<T>;
}

interface CfDurableObjectStorage {
  sql: CfSqlStorage;
}

interface CfWebSocket {
  send(message: string): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

export interface CfDurableObjectState {
  storage: CfDurableObjectStorage;
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
  acceptWebSocket(ws: CfWebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): CfWebSocket[];
}

export interface CfDurableObjectStub {
  fetch(request: Request): Promise<Response>;
}

export interface CfDurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): CfDurableObjectStub;
}

declare const WebSocketPair: {
  new (): { 0: CfWebSocket; 1: CfWebSocket };
};

interface SocketAttachment {
  lastSentAt?: number;
  connectedAt?: number;
  lastSeenAt?: number;
  surface?: PresenceSurface;
  auth?: boolean;
  canPost?: boolean;
  blockReason?: string | null;
  userId?: string | null;
  bnetId?: string | null;
  battletag?: string | null;
  author?: string | null;
  faction?: 'alliance' | 'horde' | 'neutral' | null;
  flavor?: string | null;
  sceneId?: string | null;
  isAdmin?: boolean;
  adminRole?: AdminRole | null;
  badge?: 'blizz_gm' | null;
  chatStatus?: ConnectedUserChatStatus;
}

interface VerifiedChatHeaders {
  auth: boolean;
  canPost: boolean;
  blockReason: string | null;
  userId: string | null;
  bnetId: string | null;
  battletag: string | null;
  author: string | null;
  faction: 'alliance' | 'horde' | 'neutral' | null;
  flavor: string | null;
  isAdmin: boolean;
  adminRole: AdminRole | null;
  badge: 'blizz_gm' | null;
  chatStatus: ConnectedUserChatStatus;
}

interface RawMessageRow {
  id: number;
  author: string;
  faction: string;
  flavor: string;
  text: string;
  created_at: number;
  user_id?: string | null;
  battletag?: string | null;
  badge?: string | null;
}

const MAX_HISTORY_ROWS = 150;
const INITIAL_HISTORY_LIMIT = 50;
const RATE_LIMIT_MS = 1500;
const ALLOWED_FACTIONS = new Set(['alliance', 'horde', 'neutral']);

const BARRENS_LINK_RE =
  /(?:https?|ftp):\/\/\S+|\bwww\.\S+|\bdiscord\.(?:gg|com)(?:\/\S*)?|\b(?:[a-z0-9-]+\.)+(?:com|net|org|edu|gov|io|gg|tv|me|co|uk|de|fr|es|it|nl|se|pl|ru|cn|jp|kr|br|au|ca|us|eu|info|biz|xyz|dev|app|shop|store|site|online|club|top|live|cc|ly|to|be|ai|tk|ml|ga|cf|gq|pro|link|click|win|vip|icu|su)(?=$|[^a-z0-9-])(?:[:/?#]\S*)?|\b(?:[a-z0-9-]+\.)+[a-z]{2,12}\/\S+/gi;

/**
 * Strips URLs, Discord invite links, and bare domain links from Barrens Chat text
 * while collapsing leftover whitespace.
 */
export function stripBarrensLinks(text: string): {
  text: string;
  stripped: boolean;
} {
  let stripped = false;
  const cleaned = String(text ?? '')
    .replace(BARRENS_LINK_RE, () => {
      stripped = true;
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
  return { text: cleaned, stripped };
}

function sanitizeAuthor(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 36);
  return cleaned.length >= 2 ? cleaned : 'Adventurer';
}

function sanitizeFaction(raw: unknown): 'alliance' | 'horde' | 'neutral' {
  const v = String(raw ?? '').toLowerCase().trim();
  return (ALLOWED_FACTIONS.has(v) ? v : 'alliance') as 'alliance' | 'horde' | 'neutral';
}

function sanitizeFlavor(raw: unknown): string {
  const v = String(raw ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  return v || 'forever';
}

function sanitizeOptionalFlavor(raw: unknown): string | null {
  const v = String(raw ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  return v || null;
}

function sanitizeSceneId(raw: unknown): string | null {
  const v = String(raw ?? '').trim();
  return /^[a-z0-9_-]{1,48}$/i.test(v) ? v : null;
}

function sanitizeAdminRole(raw: unknown, isAdmin: boolean): AdminRole | null {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === 'owner') return 'owner';
  if (v === 'admin') return 'admin';
  return isAdmin ? 'admin' : null;
}

function sanitizeChatStatus(
  raw: unknown,
  auth: boolean,
  canPost: boolean,
  hasAuthor: boolean,
  blockReason: string | null,
): ConnectedUserChatStatus {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === 'banned' || v === 'muted' || v === 'no_character' || v === 'active') {
    return v;
  }
  if (!auth) return 'no_character';
  if (canPost) return 'active';
  if (blockReason && /\bbanned\b/i.test(blockReason)) return 'banned';
  if (blockReason && /\bmuted\b/i.test(blockReason)) return 'muted';
  return hasAuthor ? 'muted' : 'no_character';
}

function sanitizeControlChars(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200B-\u200D\uFEFF]/g, '')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function sanitizeBadge(raw: unknown): 'blizz_gm' | null {
  return raw === 'blizz_gm' ? 'blizz_gm' : null;
}

function rowToMessage(row: RawMessageRow): BarrensChatMessage {
  const badge = sanitizeBadge(row.badge);
  return {
    id: Number(row.id),
    author: String(row.author),
    faction: sanitizeFaction(row.faction),
    flavor: String(row.flavor),
    text: String(row.text),
    createdAt: Number(row.created_at),
    ...(badge ? { badge } : {}),
  };
}

function parseVerifiedHeaders(headers: Headers): VerifiedChatHeaders {
  const auth = headers.get('X-MS-Chat-Auth') === '1';
  const canPost = auth && headers.get('X-MS-Chat-CanPost') === '1';
  const rawBlockReason = headers.get('X-MS-Chat-BlockReason')?.trim() || null;
  const blockReason = canPost
    ? null
    : (rawBlockReason ??
      (auth
        ? 'You are currently unable to post in Barrens Chat.'
        : 'Log in with Battle.net and select an active character to speak in Barrens Chat.'));
  const rawAuthor = headers.get('X-MS-Chat-Author')?.trim();
  const rawFaction = headers.get('X-MS-Chat-Faction')?.trim();
  const rawFlavor = headers.get('X-MS-Chat-Flavor')?.trim();
  const isAdmin = auth && headers.get('X-MS-Chat-Admin') === '1';
  const adminRole = auth
    ? sanitizeAdminRole(headers.get('X-MS-Chat-Role'), isAdmin)
    : null;
  const author = auth && rawAuthor ? sanitizeAuthor(rawAuthor) : null;
  const faction = auth && rawFaction ? sanitizeFaction(rawFaction) : null;
  const chatStatus = sanitizeChatStatus(
    headers.get('X-MS-Chat-Status'),
    auth,
    canPost,
    Boolean(author),
    blockReason,
  );
  return {
    auth,
    canPost,
    blockReason,
    userId: auth ? headers.get('X-MS-Chat-UserId')?.trim() || null : null,
    bnetId: auth ? headers.get('X-MS-Chat-BnetId')?.trim() || null : null,
    battletag: auth ? headers.get('X-MS-Chat-Battletag')?.trim() || null : null,
    author,
    faction,
    flavor: auth && rawFlavor ? sanitizeFlavor(rawFlavor) : null,
    isAdmin,
    adminRole,
    badge: auth ? sanitizeBadge(headers.get('X-MS-Chat-Badge')?.trim()) : null,
    chatStatus,
  };
}

export class BarrensChatRoom {
  private readonly ctx: CfDurableObjectState;
  private readonly storage: D1StorageAdapter | null;

  constructor(ctx: CfDurableObjectState, env?: { DB?: CfD1Database }) {
    this.ctx = ctx;
    this.storage = env?.DB ? new D1StorageAdapter(env.DB) : null;
    void this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS barrens_messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          author TEXT NOT NULL,
          faction TEXT NOT NULL,
          flavor TEXT NOT NULL,
          text TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          user_id TEXT,
          battletag TEXT,
          badge TEXT
        )
      `);
      const columns = this.ctx.storage.sql
        .exec<{ name: string }>(`PRAGMA table_info(barrens_messages)`)
        .toArray();
      const colNames = new Set(columns.map((col) => col.name));
      if (!colNames.has('user_id')) {
        this.ctx.storage.sql.exec(
          `ALTER TABLE barrens_messages ADD COLUMN user_id TEXT`,
        );
      }
      if (!colNames.has('battletag')) {
        this.ctx.storage.sql.exec(
          `ALTER TABLE barrens_messages ADD COLUMN battletag TEXT`,
        );
      }
      if (!colNames.has('badge')) {
        this.ctx.storage.sql.exec(
          `ALTER TABLE barrens_messages ADD COLUMN badge TEXT`,
        );
      }
    });
  }

  private getRecentMessages(limit = INITIAL_HISTORY_LIMIT): BarrensChatMessage[] {
    const rows = this.ctx.storage.sql
      .exec<RawMessageRow>(
        `SELECT id, author, faction, flavor, text, created_at, badge
         FROM barrens_messages
         ORDER BY id DESC
         LIMIT ?`,
        limit,
      )
      .toArray();
    return rows.reverse().map(rowToMessage);
  }

  private getMessageByIdInternal(id: number): BarrensChatAdminMessage | null {
    const rows = this.ctx.storage.sql
      .exec<RawMessageRow>(
        `SELECT id, author, faction, flavor, text, created_at, user_id, battletag, badge
         FROM barrens_messages
         WHERE id = ?
         LIMIT 1`,
        id,
      )
      .toArray();
    const row = rows[0];
    if (!row) return null;
    return {
      ...rowToMessage(row),
      userId: typeof row.user_id === 'string' ? row.user_id : null,
      battletag: typeof row.battletag === 'string' ? row.battletag : null,
    };
  }

  private deleteMessageById(id: number): boolean {
    const existing = this.ctx.storage.sql
      .exec<{ id: number }>(
        `SELECT id FROM barrens_messages WHERE id = ? LIMIT 1`,
        id,
      )
      .toArray();
    if (existing.length === 0) return false;
    this.ctx.storage.sql.exec(`DELETE FROM barrens_messages WHERE id = ?`, id);
    return true;
  }

  private prepareAndInsertMessage(input: {
    author: unknown;
    faction: unknown;
    flavor: unknown;
    text: unknown;
    userId: string | null;
    battletag: string | null;
    badge: 'blizz_gm' | null;
  }):
    | { ok: true; message: BarrensChatMessage }
    | { ok: false; reason: 'links_not_allowed' | 'empty_message' } {
    const normalized = sanitizeControlChars(input.text);
    const { text: strippedText, stripped } = stripBarrensLinks(normalized);
    const text = strippedText.slice(0, 240).trim();
    if (!text) {
      return {
        ok: false,
        reason: stripped ? 'links_not_allowed' : 'empty_message',
      };
    }
    const author = sanitizeAuthor(input.author);
    const faction = sanitizeFaction(input.faction);
    const flavor = sanitizeFlavor(input.flavor);
    const badge = sanitizeBadge(input.badge);
    const createdAt = Date.now();

    const inserted = this.ctx.storage.sql
      .exec<{ id: number }>(
        `INSERT INTO barrens_messages (
           author, faction, flavor, text, created_at, user_id, battletag, badge
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         RETURNING id`,
        author,
        faction,
        flavor,
        text,
        createdAt,
        input.userId,
        input.battletag,
        badge,
      )
      .one();

    // Keep table compact by pruning messages older than the latest MAX_HISTORY_ROWS
    this.ctx.storage.sql.exec(
      `DELETE FROM barrens_messages
       WHERE id NOT IN (
         SELECT id FROM barrens_messages ORDER BY id DESC LIMIT ?
       )`,
      MAX_HISTORY_ROWS,
    );

    return {
      ok: true,
      message: {
        id: Number(inserted.id),
        author,
        faction,
        flavor,
        text,
        createdAt,
        ...(badge ? { badge } : {}),
      },
    };
  }

  private getSocketSurface(socket: CfWebSocket): PresenceSurface {
    const att = socket.deserializeAttachment() as SocketAttachment | null;
    return att?.surface === 'classic' ? 'classic' : 'azeroth';
  }

  private getChatWebSockets(exclude?: CfWebSocket): CfWebSocket[] {
    return this.ctx
      .getWebSockets()
      .filter((s) => s !== exclude && this.getSocketSurface(s) === 'azeroth');
  }

  private getConnectedSnapshot(): ConnectedUsersSnapshot {
    const generatedAt = Date.now();
    const sockets = this.ctx.getWebSockets();
    const bySurface = { azeroth: 0, classic: 0 };
    const guests = { total: 0, azeroth: 0, classic: 0 };
    const byUserId = new Map<string, ConnectedUserSession>();
    const statusPriority: Record<ConnectedUserChatStatus, number> = {
      banned: 3,
      muted: 2,
      no_character: 1,
      active: 0,
    };

    for (const socket of sockets) {
      const att = (socket.deserializeAttachment() as SocketAttachment | null) ?? {};
      const surface: PresenceSurface =
        att.surface === 'classic' ? 'classic' : 'azeroth';
      bySurface[surface] += 1;

      if (!att.auth || !att.userId) {
        guests.total += 1;
        guests[surface] += 1;
        continue;
      }

      const connectedAt =
        typeof att.connectedAt === 'number' && Number.isFinite(att.connectedAt)
          ? att.connectedAt
          : generatedAt;
      const lastSeenAt =
        typeof att.lastSeenAt === 'number' && Number.isFinite(att.lastSeenAt)
          ? att.lastSeenAt
          : connectedAt;
      const author = att.author ?? null;
      const faction = att.faction ?? null;
      const flavor = att.flavor ?? null;
      const sceneId = surface === 'azeroth' ? (att.sceneId ?? null) : null;
      const adminRole: AdminRole | null =
        att.adminRole ?? (att.isAdmin ? 'admin' : null);
      const chatStatus: ConnectedUserChatStatus =
        att.chatStatus ??
        (att.canPost ? 'active' : author ? 'muted' : 'no_character');

      const existing = byUserId.get(att.userId);
      if (!existing) {
        byUserId.set(att.userId, {
          userId: att.userId,
          bnetId: att.bnetId ?? null,
          battletag: att.battletag || author || att.userId,
          author,
          faction,
          flavor,
          sceneId,
          isAdmin: Boolean(att.isAdmin || adminRole),
          adminRole,
          badge: att.badge ?? null,
          canPost: chatStatus === 'active',
          chatStatus,
          blockReason: att.blockReason ?? null,
          surfaces: [surface],
          connections: 1,
          connectedAt,
          lastSeenAt,
        });
        continue;
      }

      existing.connections += 1;
      if (!existing.surfaces.includes(surface)) {
        existing.surfaces.push(surface);
        existing.surfaces.sort((a, b) =>
          a === b ? 0 : a === 'azeroth' ? -1 : 1,
        );
      }
      existing.connectedAt = Math.min(existing.connectedAt, connectedAt);
      existing.lastSeenAt = Math.max(existing.lastSeenAt, lastSeenAt);
      if (!existing.bnetId && att.bnetId) existing.bnetId = att.bnetId;
      if (att.battletag) existing.battletag = att.battletag;
      if (!existing.author && author) existing.author = author;
      if (!existing.faction && faction) existing.faction = faction;
      if (surface === 'azeroth') {
        if (sceneId) existing.sceneId = sceneId;
        if (flavor) existing.flavor = flavor;
      } else if (!existing.flavor && flavor) {
        existing.flavor = flavor;
      }
      if (adminRole === 'owner' || (!existing.adminRole && adminRole === 'admin')) {
        existing.adminRole = adminRole;
      }
      if (att.isAdmin || existing.adminRole) existing.isAdmin = true;
      if (!existing.badge && att.badge) existing.badge = att.badge;
      if (statusPriority[chatStatus] > statusPriority[existing.chatStatus]) {
        existing.chatStatus = chatStatus;
        existing.blockReason = att.blockReason ?? existing.blockReason;
      } else if (att.blockReason && !existing.blockReason) {
        existing.blockReason = att.blockReason;
      }
      existing.canPost = existing.chatStatus === 'active';
    }

    const roleRank = (role: AdminRole | null): number =>
      role === 'owner' ? 0 : role === 'admin' ? 1 : 2;
    const users = Array.from(byUserId.values()).sort((a, b) => {
      const rankDiff = roleRank(a.adminRole) - roleRank(b.adminRole);
      if (rankDiff !== 0) return rankDiff;
      return a.battletag.localeCompare(b.battletag, undefined, {
        sensitivity: 'base',
      });
    });

    return {
      generatedAt,
      totalConnections: sockets.length,
      uniqueSignedIn: users.length,
      bySurface,
      guests,
      users,
    };
  }

  private broadcast(payload: unknown): void {
    const serialized = JSON.stringify(payload);
    for (const socket of this.getChatWebSockets()) {
      try {
        socket.send(serialized);
      } catch {
        // Ignore broken sockets; runtime cleans them up via webSocketClose/Error
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const messageIdMatch = /\/messages\/(\d+)$/.exec(url.pathname);

    // WebSocket upgrade path: /api/barrens-chat/ws (AE chat) or /api/presence/ws (Classic presence)
    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const verified = parseVerifiedHeaders(request.headers);
      const surface: PresenceSurface =
        url.pathname === '/api/presence/ws' ||
        url.searchParams.get('surface') === 'classic'
          ? 'classic'
          : 'azeroth';
      const queryScene =
        surface === 'azeroth'
          ? sanitizeSceneId(url.searchParams.get('scene'))
          : null;
      const queryFlavor = sanitizeOptionalFlavor(url.searchParams.get('flavor'));
      const effectiveFlavor =
        surface === 'classic'
          ? (queryFlavor ?? verified.flavor)
          : (verified.flavor ?? queryFlavor);
      const now = Date.now();
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({
        lastSentAt: 0,
        connectedAt: now,
        lastSeenAt: now,
        surface,
        auth: verified.auth,
        canPost: verified.canPost,
        blockReason: verified.blockReason,
        userId: verified.userId,
        bnetId: verified.bnetId,
        battletag: verified.battletag,
        author: verified.author,
        faction: verified.faction,
        flavor: effectiveFlavor,
        sceneId: queryScene,
        isAdmin: verified.isAdmin,
        adminRole: verified.adminRole,
        badge: verified.badge,
        chatStatus: verified.chatStatus,
      } satisfies SocketAttachment);

      if (surface === 'classic') {
        try {
          server.send(JSON.stringify({ type: 'presence_init', ok: true }));
        } catch {
          // Ignore immediate send error
        }
        return new Response(null, {
          status: 101,
          webSocket: client,
        } as ResponseInit & { webSocket: CfWebSocket });
      }

      const online = this.getChatWebSockets().length;
      const messages = this.getRecentMessages(INITIAL_HISTORY_LIMIT);

      const initPayload: Record<string, unknown> = {
        type: 'init',
        online,
        messages,
        canPost: verified.canPost,
        blockReason: verified.blockReason,
        chatStatus: verified.chatStatus,
      };
      if (verified.auth) {
        initPayload.identity = {
          author: verified.author ?? 'Adventurer',
          faction: verified.faction ?? 'alliance',
          flavor: verified.flavor ?? 'forever',
          isAdmin: verified.isAdmin,
          ...(verified.badge ? { badge: verified.badge } : {}),
        };
      }

      try {
        server.send(JSON.stringify(initPayload));
      } catch {
        // Ignore immediate send error
      }
      this.broadcast({ type: 'presence', online });

      return new Response(null, {
        status: 101,
        webSocket: client,
      } as ResponseInit & { webSocket: CfWebSocket });
    }

    if (request.method === 'POST' && url.pathname.endsWith('/moderation/refresh')) {
      if (request.headers.get('X-MS-Internal-Admin') !== '1') {
        return Response.json({ error: 'forbidden' }, { status: 403 });
      }
      const { userId, moderation } = await request.json() as {
        userId: string;
        moderation: ChatModerationStatus;
      };
      for (const socket of this.ctx.getWebSockets()) {
        const attachment = socket.deserializeAttachment() as SocketAttachment | null;
        if (attachment?.userId !== userId) continue;
        const chatStatus = moderation.banned ? 'banned' : moderation.muted ? 'muted'
          : attachment.author ? 'active' : 'no_character';
        const canPost = chatStatus === 'active';
        const blockReason = moderation.banned ? 'Read-only while at The Chair.'
          : moderation.muted ? 'Muted in Barrens Chat.'
          : canPost ? null : 'Select an active character to speak in Barrens Chat.';
        try {
          socket.serializeAttachment({ ...attachment, chatStatus, canPost, blockReason } satisfies SocketAttachment);
          if (attachment.surface !== 'classic') {
            socket.send(JSON.stringify({ type: 'moderation', chatModeration: moderation, canPost, blockReason }));
          }
        } catch {
          // The socket closed while moderation was being applied.
        }
      }
      return new Response(null, { status: 204 });
    }

    // Internal Super Admin live connected users snapshot: /api/barrens-chat/connected
    if (request.method === 'GET' && url.pathname.endsWith('/connected')) {
      if (request.headers.get('X-MS-Internal-Admin') !== '1') {
        return Response.json({ error: 'forbidden' }, { status: 403 });
      }
      return Response.json(this.getConnectedSnapshot());
    }

    // Internal admin inspection/deletion routes: /api/barrens-chat/messages/:id
    if (messageIdMatch) {
      if (request.headers.get('X-MS-Internal-Admin') !== '1') {
        return Response.json({ error: 'forbidden' }, { status: 403 });
      }
      const id = Number(messageIdMatch[1]);
      if (!Number.isSafeInteger(id) || id <= 0) {
        return Response.json({ error: 'invalid_message_id' }, { status: 400 });
      }
      if (request.method === 'GET') {
        const msg = this.getMessageByIdInternal(id);
        if (!msg) {
          return Response.json({ error: 'not_found' }, { status: 404 });
        }
        return Response.json({ message: msg });
      }
      if (request.method === 'DELETE') {
        const deleted = this.deleteMessageById(id);
        if (!deleted) {
          return Response.json({ error: 'not_found' }, { status: 404 });
        }
        this.broadcast({ type: 'delete', id });
        return Response.json({ ok: true, id });
      }
      return Response.json({ error: 'method_not_allowed' }, { status: 405 });
    }

    // HTTP GET fallback: /api/barrens-chat/messages
    if (request.method === 'GET' && url.pathname.endsWith('/messages')) {
      return Response.json({
        online: this.getChatWebSockets().length,
        messages: this.getRecentMessages(INITIAL_HISTORY_LIMIT),
      });
    }

    // HTTP POST fallback: /api/barrens-chat/messages
    if (request.method === 'POST' && url.pathname.endsWith('/messages')) {
      const verified = parseVerifiedHeaders(request.headers);
      if (!verified.auth) {
        return Response.json(
          { error: 'unauthorized', message: verified.blockReason },
          { status: 401 },
        );
      }
      if (!verified.canPost) {
        return Response.json(
          { error: 'chat_blocked', message: verified.blockReason },
          { status: 403 },
        );
      }

      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return Response.json({ error: 'invalid_json' }, { status: 400 });
      }
      const inserted = this.prepareAndInsertMessage({
        author: verified.author,
        faction: verified.faction,
        flavor: verified.flavor ?? body.flavor,
        text: body.text,
        userId: verified.userId,
        battletag: verified.battletag,
        badge: verified.badge,
      });
      if (!inserted.ok) {
        return Response.json(
          {
            error: inserted.reason,
            message:
              inserted.reason === 'links_not_allowed'
                ? 'Links are not allowed in Barrens Chat.'
                : 'Message cannot be empty.',
          },
          { status: 400 },
        );
      }
      const online = this.getChatWebSockets().length;
      this.broadcast({ type: 'message', message: inserted.message, online });
      return Response.json(
        { ok: true, message: inserted.message, online },
        { status: 201 },
      );
    }

    return Response.json({ error: 'not_found' }, { status: 404 });
  }

  async webSocketMessage(ws: CfWebSocket, raw: string | ArrayBuffer): Promise<void> {
    const rawStr = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawStr) as Record<string, unknown>;
    } catch {
      return;
    }

    const now = Date.now();
    let att = (ws.deserializeAttachment() as SocketAttachment | null) ?? {};
    const surface: PresenceSurface =
      att.surface === 'classic' ? 'classic' : 'azeroth';

    if (parsed.type === 'ping') {
      ws.serializeAttachment({ ...att, lastSeenAt: now } satisfies SocketAttachment);
      try {
        ws.send(
          JSON.stringify(
            surface === 'classic'
              ? { type: 'pong' }
              : { type: 'pong', online: this.getChatWebSockets().length },
          ),
        );
      } catch {
        // Ignore
      }
      return;
    }

    if (parsed.type === 'presence') {
      const nextPatch: SocketAttachment = {
        ...att,
        lastSeenAt: now,
      };
      if (surface === 'azeroth') {
        const nextScene = sanitizeSceneId(parsed.sceneId);
        if (nextScene) nextPatch.sceneId = nextScene;
      }
      if (surface === 'classic' || !att.auth || !att.flavor) {
        const nextFlavor = sanitizeOptionalFlavor(parsed.flavor);
        if (nextFlavor) nextPatch.flavor = nextFlavor;
      }
      ws.serializeAttachment(nextPatch);
      return;
    }

    if (surface === 'classic' || parsed.type !== 'send') return;

    if (!att.auth || !att.canPost) {
      try {
        ws.send(
          JSON.stringify({
            type: 'error',
            code: att.auth ? 'chat_blocked' : 'unauthorized',
            message:
              att.blockReason ||
              'Log in with Battle.net and select an active character to speak in Barrens Chat.',
          }),
        );
      } catch {
        // Ignore
      }
      return;
    }

    if (att.userId && this.storage) {
      const moderation = await this.storage.getActiveChatModeration(att.userId);
      if (moderation.banned || moderation.muted) {
        try { ws.close(4001, 'Moderation changed'); } catch { /* Socket already closed. */ }
        return;
      }
      att = (ws.deserializeAttachment() as SocketAttachment | null) ?? att;
    }

    if (typeof att.lastSentAt === 'number' && now - att.lastSentAt < RATE_LIMIT_MS) {
      try {
        ws.send(JSON.stringify({ type: 'error', message: 'Slow down, traveler! Wait a moment before speaking again.' }));
      } catch {
        // Ignore
      }
      return;
    }

    const inserted = this.prepareAndInsertMessage({
      author: att.author,
      faction: att.faction,
      flavor: att.flavor ?? parsed.flavor,
      text: parsed.text,
      userId: att.userId ?? null,
      battletag: att.battletag ?? null,
      badge: att.badge ?? null,
    });
    if (!inserted.ok) {
      try {
        ws.send(
          JSON.stringify({
            type: 'error',
            code: inserted.reason,
            message:
              inserted.reason === 'links_not_allowed'
                ? 'Links are not allowed in Barrens Chat.'
                : 'Message cannot be empty.',
          }),
        );
      } catch {
        // Ignore
      }
      return;
    }

    ws.serializeAttachment({
      ...att,
      lastSentAt: now,
      lastSeenAt: now,
    } satisfies SocketAttachment);
    this.broadcast({
      type: 'message',
      message: inserted.message,
      online: this.getChatWebSockets().length,
    });
  }

  async webSocketClose(ws: CfWebSocket, code: number, reason: string): Promise<void> {
    const safeCode = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
    const isAzeroth = this.getSocketSurface(ws) === 'azeroth';
    try {
      ws.close(safeCode, reason);
    } catch {
      // Ignore
    }
    if (isAzeroth) {
      const online = this.getChatWebSockets(ws).length;
      this.broadcast({ type: 'presence', online });
    }
  }

  async webSocketError(ws: CfWebSocket): Promise<void> {
    const isAzeroth = this.getSocketSurface(ws) === 'azeroth';
    try {
      ws.close(1011, 'Socket error');
    } catch {
      // Ignore
    }
    if (isAzeroth) {
      const online = this.getChatWebSockets(ws).length;
      this.broadcast({ type: 'presence', online });
    }
  }
}
