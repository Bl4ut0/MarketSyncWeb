import { Hono, type Context, type Next } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { cors } from 'hono/cors';
import { registerDataApi } from './api/dataApi.js';
import { registerPriceApi, type PriceApiDeps } from './api/priceApi.js';
import { registerAnalyticsApi } from './api/analyticsApi.js';
import {
  ANNOUNCEMENT_CATEGORIES,
  CANONICAL_FACTIONS,
  FLAVOR_IDS,
  MAX_COPPER,
  decodeShoppingList,
  encodeShoppingList,
  isAlertCondition,
  isChatBadgeId,
  isChatReportReason,
  isFlavorId,
  isLanguagePreference,
  normalizeFaction,
  normalizeItemKey,
  normalizePartitionKey,
  toBlizzardLocale,
  type AdminRole,
  type AlertCondition,
  type AnnouncementCategory,
  type ApiCapabilities,
  type ApiHealth,
  type ChatModerationAction,
  type ChatReportStatus,
  type ConnectedUsersSnapshot,
  type CustomCharacterInput,
  type FactionPartition,
  type FlavorId,
  type ShoppingList,
  type ShoppingListInput,
  type ShoppingListItemInput,
  type UserBagEntry,
  type UserFavoriteItem,
} from '@marketsync/shared';
import {
  DEFAULT_SESSION_TTL_MS,
  buildAuthorizeUrl,
  exchangeCodeForToken,
  fetchAllNamespaceCharacters,
  fetchBnetUserInfo,
  generateRandomHex,
  isOAuthConfigured,
  normalizeRegion,
  type BnetOAuthConfig,
  type BnetRegion,
} from './auth/battlenet.js';
import {
  ArmoryConfigError,
  ArmoryNotFoundError,
  ArmoryUpstreamError,
  fetchForeverArmorySheet,
  isValidArmoryNamePart,
} from './armory/forever.js';
import type { CfDurableObjectStub } from './barrensChat.js';
import type { EmailAdapter } from './notifications/email.js';
import { evaluatePriceAlerts } from './notifications/evaluator.js';
import { resolvePublicBaseUrl } from './notifications/provider.js';
import {
  buildSampleAlertTemplateData,
  renderAlertEmail,
} from './notifications/templates.js';
import {
  DEFAULT_DATA_BASE_URL,
  InvalidSnapshotPathError,
  type DataBucket,
  proxyDatasetIndex,
  proxyDatasetCatalog,
  proxySnapshotBlock,
  resolveItemsFromQuery,
  searchWowheadItems,
  type CfExecutionContext,
  type EdgeCache,
} from './proxy.js';
import {
  DuplicateChatReportError,
  MAX_CUSTOM_CHARACTERS,
} from './storage/d1.js';
import { NullStorageAdapter } from './storage/null.js';
import {
  PersistenceUnavailableError,
  type SessionRecord,
  type StorageAdapter,
  type UpsertUserPreferencesInput,
  type UserRecord,
} from './storage/types.js';

export const OAUTH_STATE_COOKIE = 'ms_oauth_state';
export const SESSION_COOKIE = 'ms_session';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_REDIRECT_LENGTH = 200;
const MAX_ALERT_NOTE_LENGTH = 280;
const MAX_FAVORITES_COUNT = 200;
const MAX_BAGS_COUNT = 5;
const MAX_BAG_ITEMS_COUNT = 36;
const SCENE_ID_RE = /^[a-z0-9_-]{1,48}$/i;
const BAG_ICON_RE = /^[a-zA-Z0-9._-]{1,80}$/;
const ALLOWED_BAG_ICON_KEYS = new Set([
  'backpack',
  'bag1',
  'bag2',
  'bag3',
  'bag4',
]);
const DEFAULT_DEV_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

export interface CreateAppOptions {
  mode: 'cloudflare' | 'selfhosted';
  version?: string;
  storage?: StorageAdapter;
  emailAdapter: EmailAdapter;
  dataBaseUrl?: string;
  /** R2 bucket with the datasets; read first when bound. See proxy.ts DataBucket. */
  dataBucket?: DataBucket | null;
  /** Item price API (/api/v1): shards, rate limiters and API key store. */
  priceApi?: PriceApiDeps;
  publicBaseUrl?: string;
  /** Enables catalog.<locale>.json lookups. Off by default; see MARKETSYNC_LOCALIZED_CATALOGS. */
  localizedCatalogs?: boolean;
  oauth?: BnetOAuthConfig;
  fetchImpl?: typeof fetch;
  edgeCache?: EdgeCache | null;
  executionCtx?: CfExecutionContext | null;
  evaluateSecret?: string;
  allowedOrigins?: string | readonly string[];
  barrensChat?: CfDurableObjectStub;
  bootstrapAdminBnetIds?: readonly string[];
  bootstrapAdminBattletags?: readonly string[];
}

export function parseEnvAllowlist(
  raw?: string | readonly string[],
): string[] {
  if (!raw) return [];
  const items = typeof raw === 'string' ? raw.split(',') : raw;
  return items.map((s) => s.trim()).filter((s) => s.length > 0);
}

interface OAuthStatePayload {
  state: string;
  region: BnetRegion;
  redirect: string;
}

function parseAllowedOrigins(raw?: string | readonly string[]): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;
  const parts = typeof raw === 'string' ? raw.split(',') : raw;
  for (const part of parts) {
    const trimmed = part.trim().replace(/\/+$/, '');
    if (trimmed && trimmed !== '*') {
      out.add(trimmed);
    }
  }
  return out;
}

function sanitizeRedirectPath(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    trimmed.length > MAX_REDIRECT_LENGTH ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return '/';
  }
  return trimmed;
}

function isSecureRequest(c: Context): boolean {
  const forwardedProto = c.req.header('x-forwarded-proto');
  if (forwardedProto) {
    return forwardedProto.split(',')[0]?.trim().toLowerCase() === 'https';
  }
  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

function encodeStateCookie(payload: OAuthStatePayload): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeStateCookie(raw: string | undefined): OAuthStatePayload | null {
  if (!raw) return null;
  try {
    const padded = raw.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const parsed = JSON.parse(
      new TextDecoder().decode(bytes),
    ) as Partial<OAuthStatePayload>;
    if (
      typeof parsed.state === 'string' &&
      typeof parsed.region === 'string' &&
      typeof parsed.redirect === 'string'
    ) {
      return {
        state: parsed.state,
        region: normalizeRegion(parsed.region),
        redirect: sanitizeRedirectPath(parsed.redirect),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function formatPublicUser(user: UserRecord) {
  return {
    id: user.id,
    bnetId: user.bnetId,
    battletag: user.battletag,
    region: user.region,
    notificationEmail: user.notificationEmail,
    emailEnabled: user.emailEnabled,
    onSiteEnabled: user.onSiteEnabled,
  };
}

export function createApp(options: CreateAppOptions): Hono {
  const app = new Hono();
  const mode = options.mode;
  const version = options.version ?? '0.1.0';
  const storage = options.storage ?? new NullStorageAdapter();
  const emailAdapter = options.emailAdapter;
  const dataBaseUrl = options.dataBaseUrl ?? DEFAULT_DATA_BASE_URL;
  const localizedCatalogs = options.localizedCatalogs === true;
  const publicBaseUrl = resolvePublicBaseUrl(
    options.publicBaseUrl
      ? { EMAIL_PUBLIC_BASE_URL: options.publicBaseUrl }
      : undefined,
  );
  const oauthConfig: BnetOAuthConfig = {
    ...(options.oauth ?? {}),
    fetchImpl: options.oauth?.fetchImpl ?? options.fetchImpl,
  };
  const bootstrapBnetIds = new Set(
    parseEnvAllowlist(options.bootstrapAdminBnetIds),
  );
  const bootstrapBattletags = new Set(
    parseEnvAllowlist(options.bootstrapAdminBattletags).map((t) =>
      t.toLowerCase(),
    ),
  );

  app.onError((err, c) => {
    if (err instanceof PersistenceUnavailableError) {
      return c.json({ error: err.code, message: err.message }, 501);
    }
    if (err instanceof InvalidSnapshotPathError) {
      return c.json({ error: err.code, message: err.message }, 400);
    }
    if (err instanceof DuplicateChatReportError) {
      return c.json({ error: err.code, message: err.message }, 409);
    }
    const message =
      err instanceof Error ? err.message : 'Unexpected server error';
    return c.json({ error: 'internal_error', message }, 500);
  });

  const configuredOrigins = parseAllowedOrigins(options.allowedOrigins);
  function isAllowedOrigin(origin: string, c: Context): boolean {
    if (!origin) return false;
    const normalized = origin.trim().replace(/\/+$/, '');
    if (configuredOrigins.size > 0) {
      if (configuredOrigins.has(normalized)) return true;
    } else if (DEFAULT_DEV_ORIGINS.has(normalized)) {
      return true;
    }
    try {
      const reqOrigin = new URL(c.req.url).origin;
      if (normalized === reqOrigin) return true;
    } catch {
      // Ignore malformed request URL
    }
    return false;
  }

  const corsHandler = cors({
    origin: (origin, c) => (isAllowedOrigin(origin, c) ? origin : null),
    credentials: true,
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-MarketSync-Evaluate-Key'],
  });

  app.use('/api/*', async (c, next) => {
    const origin = c.req.header('origin');
    if (!origin) {
      return next();
    }
    if (!isAllowedOrigin(origin, c)) {
      c.header('Vary', 'Origin', { append: true });
      if (c.req.method === 'OPTIONS') {
        return c.body(null, 204);
      }
      if (
        !c.req.path.startsWith('/api/v1/') &&
        c.req.method !== 'GET' &&
        c.req.method !== 'HEAD'
      ) {
        return c.json({ error: 'forbidden_origin' }, 403);
      }
      return next();
    }
    return corsHandler(c, next);
  });

  app.use('/api/*', async (c, next) => {
    const path = c.req.path;
    const method = c.req.method;
    if (
      !storage.supportsPersistence ||
      method === 'OPTIONS' ||
      // Price API callers authenticate with their own key, never with a site session.
      (method === 'GET' && path.startsWith('/api/v1/')) ||
      (method === 'GET' && [
        '/api/health', '/api/capabilities', '/api/announcements',
        '/api/auth/me', '/api/auth/moderation', '/api/auth/login', '/api/auth/callback',
      ].includes(path)) ||
      (method === 'POST' && path === '/api/auth/logout')
    ) return next();

    const sessionId = getCookie(c, SESSION_COOKIE);
    const session = sessionId ? await storage.getSession(sessionId) : null;
    if (!session || session.expiresAt <= Date.now()) return next();

    const chatModeration = await storage.getActiveChatModeration(session.userId);
    if (chatModeration.banned) {
      c.header('Cache-Control', 'no-store');
      return c.json({
        error: 'account_banned',
        message: 'This account can read chat and announcements from The Chair.',
        chatModeration,
      }, 403);
    }

    await next();
    if (method === 'GET') c.header('Cache-Control', 'private, no-store');
  });

  // -------------------------------------------------------------------------
  // Public Health, Capabilities & Dataset Proxy Routes
  // -------------------------------------------------------------------------

  app.get('/api/health', (c) => {
    const body: ApiHealth = {
      ok: true,
      mode,
      version,
    };
    return c.json(body, 200);
  });

  app.get('/api/capabilities', (c) => {
    const body: ApiCapabilities = {
      mode,
      persistence: storage.supportsPersistence,
      oauth: storage.supportsPersistence && isOAuthConfigured(oauthConfig),
      email: emailAdapter.configured,
      emailProvider: emailAdapter.name,
      flavors: [...FLAVOR_IDS],
    };
    return c.json(body, 200);
  });

  // Item price API (/api/v1). Off unless the host passes priceApi deps.
  if (options.priceApi) {
    registerPriceApi(app, options.priceApi);
    registerDataApi(app, options.priceApi, (requestUrl) => ({
      dataBaseUrl,
      dataBucket: options.dataBucket,
      fetchImpl: options.fetchImpl,
      edgeCache: options.edgeCache,
      executionCtx: options.executionCtx,
      requestUrl,
    }));
  }

  // Dedicated prepared-analytics endpoint + aggregate hit/miss/fallback counters.
  // Keeps `/api/datasets/snapshot` working unchanged for older clients.
  registerAnalyticsApi(app, (requestUrl) => ({
    dataBaseUrl,
    dataBucket: options.dataBucket,
    fetchImpl: options.fetchImpl,
    edgeCache: options.edgeCache,
    executionCtx: options.executionCtx,
    requestUrl,
  }));

  app.get('/api/datasets/index.json', (c) => {
    return proxyDatasetIndex({
      dataBaseUrl,
      dataBucket: options.dataBucket,
      fetchImpl: options.fetchImpl,
      edgeCache: options.edgeCache,
      executionCtx: options.executionCtx,
      requestUrl: c.req.url,
    });
  });

  app.get('/api/datasets/catalog', (c) => {
    const flavor = c.req.query('flavor');
    if (!isFlavorId(flavor)) return c.json({ error: 'invalid_flavor' }, 400);
    return proxyDatasetCatalog(flavor, {
      dataBaseUrl,
      dataBucket: options.dataBucket,
      fetchImpl: options.fetchImpl,
      edgeCache: options.edgeCache,
      executionCtx: options.executionCtx,
      requestUrl: c.req.url,
      locale: c.req.query('locale'),
      localizedCatalogs,
    });
  });

  app.get('/api/datasets/snapshot', (c) => {
    const rawPath = c.req.query('path');
    return proxySnapshotBlock(rawPath, {
      dataBaseUrl,
      dataBucket: options.dataBucket,
      fetchImpl: options.fetchImpl,
      edgeCache: options.edgeCache,
      executionCtx: options.executionCtx,
      requestUrl: c.req.url,
    });
  });

  app.get('/api/items/search', async (c) => {
    const name = c.req.query('q')?.trim() ?? '';
    const flavor = c.req.query('flavor');
    const locale = c.req.query('locale');
    const isNumericId = /^\d{1,7}$/.test(name);
    if (!isFlavorId(flavor) || (!isNumericId && name.length < 2) || name.length > 100) {
      return c.json({ error: 'invalid_item_search' }, 400);
    }
    try {
      const items = await searchWowheadItems(name, flavor, options.fetchImpl, {
        dataBaseUrl,
        dataBucket: options.dataBucket,
        oauth: oauthConfig,
        edgeCache: options.edgeCache,
        executionCtx: options.executionCtx,
        locale,
        localizedCatalogs,
      });
      c.header('Cache-Control', 'public, max-age=300');
      return c.json({ items });
    } catch {
      return c.json({ error: 'item_search_unavailable' }, 502);
    }
  });

  app.get('/api/announcements', async (c) => {
    const rawLimit = c.req.query('limit');
    let limit = 50;
    if (rawLimit !== undefined && rawLimit.trim() !== '') {
      const parsed = Number(rawLimit);
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        return c.json(
          {
            error: 'invalid_limit',
            message: 'limit must be a positive integer.',
          },
          400,
        );
      }
      limit = Math.min(parsed, 100);
    }
    if (!storage.supportsPersistence) {
      return c.json({ announcements: [] }, 200);
    }
    const announcements = await storage.listAnnouncements(limit);
    return c.json({ announcements }, 200);
  });

  app.get('/api/items', (c) => {
    try {
      const ids = c.req.queries('ids');
      const resolved = resolveItemsFromQuery(ids);
      return c.json(resolved, 200);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Invalid item query parameter.';
      return c.json({ error: 'invalid_item_key', message }, 400);
    }
  });

  app.get('/api/notifications/email-preview', (c) => {
    const rawKind = c.req.query('kind') ?? c.req.query('condition');
    let kind: AlertCondition = 'below';
    if (rawKind !== undefined && rawKind.trim() !== '') {
      if (!isAlertCondition(rawKind.trim())) {
        return c.json(
          {
            error: 'invalid_condition',
            message:
              'kind must be one of: below, above, qty_below, qty_above, sales_above.',
          },
          400,
        );
      }
      kind = rawKind.trim() as AlertCondition;
    }

    const rawUrgent = c.req.query('urgent');
    const urgent = rawUrgent === '1' || rawUrgent === 'true';
    const language = c.req.query('lang') ?? c.req.query('locale');
    const format = c.req.query('format') === 'json' ? 'json' : 'html';
    const sample = {
      ...buildSampleAlertTemplateData(kind, publicBaseUrl, urgent),
      ...(language ? { language } : {}),
    };
    const rendered = renderAlertEmail(sample);

    if (format === 'json') {
      return c.json({ kind, urgent, ...rendered }, 200);
    }
    return c.html(rendered.html, 200);
  });

  // -------------------------------------------------------------------------
  // Persistence Guard for Protected Endpoints (501 in Zero-DB CF Worker)
  // -------------------------------------------------------------------------

  async function requirePersistence(c: Context, next: Next) {
    if (!storage.supportsPersistence) {
      return c.json(
        {
          error: 'persistence_unavailable',
          message:
            'Persistent storage and Battle.net user sessions are not available in zero-database Cloudflare Worker mode.',
        },
        501,
      );
    }
    return next();
  }

  app.use('/api/auth/*', requirePersistence);
  app.use('/api/settings/*', requirePersistence);
  app.use('/api/characters', requirePersistence);
  app.use('/api/characters/*', requirePersistence);
  app.use('/api/preferences', requirePersistence);
  app.use('/api/preferences/*', requirePersistence);
  app.use('/api/lists', requirePersistence);
  app.use('/api/lists/*', requirePersistence);
  app.use('/api/alerts', requirePersistence);
  app.use('/api/alerts/*', requirePersistence);
  app.use('/api/notifications', requirePersistence);
  app.use('/api/notifications/*', requirePersistence);
  app.use('/api/barrens-chat/report', requirePersistence);
  app.use('/api/admin', requirePersistence);
  app.use('/api/admin/*', requirePersistence);

  // -------------------------------------------------------------------------
  // Session & Admin Resolution Helpers
  // -------------------------------------------------------------------------

  async function resolveAuthenticatedSession(
    c: Context,
    verifyUpstream = Boolean(oauthConfig.oauthBaseUrl),
  ): Promise<{ user: UserRecord; session: SessionRecord } | null> {
    const sessionId = getCookie(c, SESSION_COOKIE);
    if (!sessionId) return null;

    const session = await storage.getSession(sessionId);
    if (!session) {
      deleteCookie(c, SESSION_COOKIE, { path: '/' });
      return null;
    }

    if (session.expiresAt <= Date.now()) {
      await storage.deleteSession(session.id);
      deleteCookie(c, SESSION_COOKIE, { path: '/' });
      return null;
    }

    if (verifyUpstream && oauthConfig.oauthBaseUrl) {
      try {
        const check = await fetchBnetUserInfo(oauthConfig, session.accessToken);
        if (check.status === 401 || check.status === 403) {
          await storage.deleteSession(session.id);
          deleteCookie(c, SESSION_COOKIE, { path: '/' });
          return null;
        }
      } catch {
        // Ignore transient network errors when checking mock/upstream
      }
    }

    const user = await storage.getUserById(session.userId);
    if (!user) {
      await storage.deleteSession(session.id);
      deleteCookie(c, SESSION_COOKIE, { path: '/' });
      return null;
    }
    return { user, session };
  }

  async function resolveAuthenticatedUser(
    c: Context,
    verifyUpstream = Boolean(oauthConfig.oauthBaseUrl),
  ): Promise<UserRecord | null> {
    const resolved = await resolveAuthenticatedSession(c, verifyUpstream);
    return resolved?.user ?? null;
  }

  async function requireAuthenticatedUser(
    c: Context,
  ): Promise<UserRecord | Response> {
    const user = await resolveAuthenticatedUser(c);
    if (!user) {
      return c.json(
        {
          error: 'unauthorized',
          message: 'Authentication required. Please log in with Battle.net.',
        },
        401,
      );
    }
    return user;
  }

  async function resolveUserAdminStatus(
    user: UserRecord,
  ): Promise<{ isAdmin: boolean; adminRole: AdminRole | null }> {
    const adminRecord = await storage.getAdminByBnetId(user.bnetId);
    if (adminRecord) {
      return { isAdmin: true, adminRole: adminRecord.role };
    }
    if (
      bootstrapBnetIds.has(user.bnetId) ||
      bootstrapBattletags.has(user.battletag.toLowerCase())
    ) {
      return {
        isAdmin: true,
        adminRole: user.bnetId === '691826' ? 'owner' : 'admin',
      };
    }
    return { isAdmin: false, adminRole: null };
  }

  function ownerRequired(c: Context): Response {
    return c.json(
      {
        error: 'owner_required',
        message: 'Super Admin (owner) privileges are required.',
      },
      403,
    );
  }

  async function requireAdminUser(
    c: Context,
    requiredRole?: 'owner',
  ): Promise<{ user: UserRecord; adminRole: AdminRole } | Response> {
    const user = await resolveAuthenticatedUser(c);
    if (!user) {
      return c.json(
        {
          error: 'unauthorized',
          message: 'Authentication required. Please log in with Battle.net.',
        },
        401,
      );
    }
    const status = await resolveUserAdminStatus(user);
    if (!status.isAdmin || !status.adminRole) {
      return c.json(
        {
          error: 'forbidden',
          message: 'Admin privileges are required to access this endpoint.',
        },
        403,
      );
    }
    if (requiredRole === 'owner' && status.adminRole !== 'owner') {
      return ownerRequired(c);
    }
    return { user, adminRole: status.adminRole };
  }

  // -------------------------------------------------------------------------
  // Battle.net OAuth 2.0 Routes
  // -------------------------------------------------------------------------

  app.get('/api/auth/login', (c) => {
    if (!isOAuthConfigured(oauthConfig)) {
      return c.json(
        {
          error: 'oauth_not_configured',
          message: 'Battle.net OAuth client credentials are not configured.',
        },
        501,
      );
    }

    const region = normalizeRegion(c.req.query('region'));
    const redirect = sanitizeRedirectPath(c.req.query('redirect'));
    const state = generateRandomHex(24);
    const redirectUri =
      oauthConfig.redirectUri ||
      `${new URL(c.req.url).origin}/api/auth/callback`;

    const cookieVal = encodeStateCookie({ state, region, redirect });
    setCookie(c, OAUTH_STATE_COOKIE, cookieVal, {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: 600,
      secure: isSecureRequest(c),
    });

    const authorizeUrl = buildAuthorizeUrl(oauthConfig, {
      state,
      redirectUri,
    });
    return c.redirect(authorizeUrl, 302);
  });

  app.get('/api/auth/callback', async (c) => {
    if (!isOAuthConfigured(oauthConfig)) {
      return c.json(
        {
          error: 'oauth_not_configured',
          message: 'Battle.net OAuth client credentials are not configured.',
        },
        501,
      );
    }

    const stateCookie = decodeStateCookie(getCookie(c, OAUTH_STATE_COOKIE));
    deleteCookie(c, OAUTH_STATE_COOKIE, { path: '/' });

    const queryState = c.req.query('state');
    if (!stateCookie || !queryState || stateCookie.state !== queryState) {
      return c.json(
        {
          error: 'invalid_oauth_state',
          message: 'Missing or mismatched OAuth CSRF state parameter.',
        },
        400,
      );
    }

    const oauthError = c.req.query('error');
    if (oauthError) {
      return c.json(
        {
          error: oauthError,
          message:
            c.req.query('error_description') ||
            'Battle.net authorization was denied.',
        },
        400,
      );
    }

    const code = c.req.query('code');
    if (!code) {
      return c.json(
        {
          error: 'missing_code',
          message: 'Missing OAuth authorization code.',
        },
        400,
      );
    }

    const redirectUri =
      oauthConfig.redirectUri ||
      `${new URL(c.req.url).origin}/api/auth/callback`;

    let token;
    try {
      token = await exchangeCodeForToken(oauthConfig, { code, redirectUri });
    } catch (err) {
      return c.json(
        {
          error: 'oauth_token_exchange_failed',
          message: err instanceof Error ? err.message : 'Token exchange failed.',
        },
        401,
      );
    }

    const userInfoRes = await fetchBnetUserInfo(
      oauthConfig,
      token.access_token,
    );
    if (!userInfoRes.userInfo) {
      return c.json(
        {
          error: 'oauth_userinfo_failed',
          message: `Failed to fetch Battle.net userinfo (HTTP ${userInfoRes.status}).`,
        },
        401,
      );
    }

    const userId = `bnet:${userInfoRes.userInfo.sub}`;
    const user = await storage.upsertUser({
      id: userId,
      bnetId: userInfoRes.userInfo.sub,
      battletag: userInfoRes.userInfo.battletag,
      region: stateCookie.region,
    });

    const fetchedCharacters = await fetchAllNamespaceCharacters(oauthConfig, {
      userId: user.id,
      region: stateCookie.region,
      accessToken: token.access_token,
    });
    const characters = await storage.replaceUserCharacters(
      user.id,
      fetchedCharacters,
    );

    const maxTtl = oauthConfig.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    const tokenTtlMs =
      typeof token.expires_in === 'number' && token.expires_in > 0
        ? Math.min(token.expires_in * 1000, maxTtl)
        : maxTtl;
    const sessionId = generateRandomHex(32);
    await storage.createSession({
      id: sessionId,
      userId: user.id,
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? null,
      region: stateCookie.region,
      expiresAt: Date.now() + tokenTtlMs,
      createdAt: new Date().toISOString(),
    });

    setCookie(c, SESSION_COOKIE, sessionId, {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: Math.max(1, Math.floor(tokenTtlMs / 1000)),
      secure: isSecureRequest(c),
    });

    if (c.req.query('format') === 'json') {
      return c.json(
        {
          authenticated: true,
          user: formatPublicUser(user),
          characters,
        },
        200,
      );
    }

    return c.redirect(stateCookie.redirect || '/', 302);
  });

  app.post('/api/auth/logout', async (c) => {
    const sessionId = getCookie(c, SESSION_COOKIE);
    if (sessionId) {
      await storage.deleteSession(sessionId);
    }
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true, authenticated: false }, 200);
  });

  app.get('/api/auth/moderation', async (c) => {
    c.header('Cache-Control', 'no-store');
    const user = await resolveAuthenticatedUser(c, false);
    if (!user) return c.json({ error: 'unauthorized' }, 401);
    return c.json({ chatModeration: await storage.getActiveChatModeration(user.id) });
  });

  app.get('/api/auth/me', async (c) => {
    c.header('Cache-Control', 'no-store');
    const user = await resolveAuthenticatedUser(c, true);
    if (!user) {
      return c.json({ authenticated: false, preferences: null }, 200);
    }
    const [
      characters,
      alerts,
      unreadNotifications,
      preferences,
      adminStatus,
      chatModeration,
    ] = await Promise.all([
      storage.listUserCharacters(user.id),
      storage.listUserAlerts(user.id),
      storage.listUserNotifications(user.id, { unreadOnly: true, limit: 500 }),
      storage.getUserPreferences(user.id),
      resolveUserAdminStatus(user),
      storage.getActiveChatModeration(user.id),
    ]);
    return c.json(
      {
        authenticated: true,
        user: {
          ...formatPublicUser(user),
          isAdmin: adminStatus.isAdmin,
          adminRole: adminStatus.adminRole,
        },
        characters,
        activeAlertsCount: alerts.filter((a) => a.enabled).length,
        unreadNotificationsCount: unreadNotifications.length,
        preferences,
        chatModeration,
      },
      200,
    );
  });

  // -------------------------------------------------------------------------
  // Notification Settings
  // -------------------------------------------------------------------------

  app.put('/api/settings/notifications', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    let body: {
      notificationEmail?: string | null;
      email?: string | null;
      emailEnabled?: boolean;
      onSiteEnabled?: boolean;
      onsiteEnabled?: boolean;
    };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid_json', message: 'Invalid JSON body.' }, 400);
    }

    const rawEmail =
      body.notificationEmail !== undefined
        ? body.notificationEmail
        : body.email;

    let normalizedEmail = userOrRes.notificationEmail;
    if (rawEmail !== undefined) {
      if (rawEmail === null || (typeof rawEmail === 'string' && rawEmail.trim() === '')) {
        normalizedEmail = null;
      } else if (typeof rawEmail !== 'string') {
        return c.json(
          {
            error: 'invalid_email',
            message: 'Please provide a valid notification email address.',
          },
          400,
        );
      } else {
        const trimmed = rawEmail.trim();
        if (!EMAIL_RE.test(trimmed)) {
          return c.json(
            {
              error: 'invalid_email',
              message: 'Please provide a valid notification email address.',
            },
            400,
          );
        }
        normalizedEmail = trimmed;
      }
    }

    const emailEnabled =
      body.emailEnabled !== undefined
        ? Boolean(body.emailEnabled)
        : userOrRes.emailEnabled;
    const rawOnSite =
      body.onSiteEnabled !== undefined
        ? body.onSiteEnabled
        : body.onsiteEnabled;
    const onSiteEnabled =
      rawOnSite !== undefined ? Boolean(rawOnSite) : userOrRes.onSiteEnabled;

    if (emailEnabled && !normalizedEmail) {
      return c.json(
        {
          error: 'email_required',
          message: 'A valid notificationEmail is required when emailEnabled is true.',
        },
        400,
      );
    }

    const updated = await storage.updateNotificationSettings(userOrRes.id, {
      notificationEmail: normalizedEmail,
      emailEnabled,
      onSiteEnabled,
    });

    return c.json(
      {
        ok: true,
        settings: {
          notificationEmail: updated?.notificationEmail ?? null,
          email: updated?.notificationEmail ?? null,
          emailEnabled: updated?.emailEnabled ?? false,
          onSiteEnabled: updated?.onSiteEnabled ?? true,
          onsiteEnabled: updated?.onSiteEnabled ?? true,
        },
      },
      200,
    );
  });

  // -------------------------------------------------------------------------
  // Custom Characters & User Preferences Sync
  // -------------------------------------------------------------------------

  function validateOptionalText(
    raw: unknown,
    maxLength: number,
    options?: { allowNewlines?: boolean },
  ): { ok: true; value: string | undefined } | { ok: false } {
    if (raw === undefined || raw === null) {
      return { ok: true, value: undefined };
    }
    if (typeof raw !== 'string') {
      return { ok: false };
    }
    const trimmed = options?.allowNewlines
      ? raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
      : raw.trim();
    if (trimmed === '') {
      return { ok: true, value: undefined };
    }
    const controlRe = options?.allowNewlines
      ? /[\u0000-\u0008\u000b-\u001f\u007f]/
      : /[\u0000-\u001f\u007f]/;
    if (trimmed.length > maxLength || controlRe.test(trimmed)) {
      return { ok: false };
    }
    return { ok: true, value: trimmed };
  }

  function validatePortraitInput(
    raw: unknown,
  ): { ok: true; value: string | undefined } | { ok: false } {
    const textCheck = validateOptionalText(raw, 300);
    if (!textCheck.ok || textCheck.value === undefined) {
      return textCheck;
    }
    const val = textCheck.value;
    if (/^[a-zA-Z0-9._-]+$/.test(val)) {
      return { ok: true, value: val };
    }
    if (val.startsWith('/') && !val.startsWith('//') && !val.includes('\\')) {
      return { ok: true, value: val };
    }
    try {
      const parsed = new URL(val);
      if (parsed.protocol === 'https:') {
        return { ok: true, value: parsed.toString() };
      }
    } catch {
      // Invalid URL
    }
    return { ok: false };
  }

  function validateFavoritesInput(
    raw: unknown,
  ):
    | { ok: true; value: UserFavoriteItem[] }
    | { ok: false; message: string } {
    if (!Array.isArray(raw)) {
      return { ok: false, message: 'favorites must be an array.' };
    }
    if (raw.length > MAX_FAVORITES_COUNT) {
      return {
        ok: false,
        message: `favorites cannot exceed ${MAX_FAVORITES_COUNT} items.`,
      };
    }

    const out: UserFavoriteItem[] = [];
    for (let idx = 0; idx < raw.length; idx++) {
      const entry = raw[idx];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return { ok: false, message: `favorites[${idx}] must be an object.` };
      }
      const item = entry as Record<string, unknown>;
      const rawKey =
        typeof item.itemKey === 'string' ? item.itemKey.trim() : '';
      if (!rawKey || rawKey.length > 64) {
        return {
          ok: false,
          message: `favorites[${idx}].itemKey must be a non-empty string.`,
        };
      }
      if (
        typeof item.itemId !== 'number' ||
        !Number.isSafeInteger(item.itemId) ||
        item.itemId < 0
      ) {
        return {
          ok: false,
          message: `favorites[${idx}].itemId must be a non-negative integer.`,
        };
      }
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (!name || name.length > 120) {
        return {
          ok: false,
          message: `favorites[${idx}].name must be a string between 1 and 120 characters.`,
        };
      }
      const quality =
        typeof item.quality === 'number' &&
        Number.isSafeInteger(item.quality) &&
        item.quality >= 0 &&
        item.quality <= 7
          ? item.quality
          : 1;
      const fav: UserFavoriteItem = {
        itemKey: rawKey,
        itemId: item.itemId,
        name,
        quality,
      };
      if (typeof item.icon === 'string' && item.icon.trim() !== '') {
        fav.icon = item.icon.trim().slice(0, 120);
      }
      if (typeof item.iconUrl === 'string' && item.iconUrl.trim() !== '') {
        fav.iconUrl = item.iconUrl.trim().slice(0, 300);
      }
      out.push(fav);
    }
    return { ok: true, value: out };
  }

  function validateBagsInput(
    raw: unknown,
  ):
    | { ok: true; value: Record<string, UserBagEntry> | null }
    | { ok: false; message: string } {
    if (raw === null) {
      return { ok: true, value: null };
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, message: 'bags must be an object or null.' };
    }
    const entries = Object.entries(raw as Record<string, unknown>);
    if (entries.length > MAX_BAGS_COUNT) {
      return {
        ok: false,
        message: `bags cannot contain more than ${MAX_BAGS_COUNT} bag keys.`,
      };
    }

    const sanitized: Record<string, UserBagEntry> = {};
    for (const [key, bagVal] of entries) {
      const bagKey = key.trim();
      if (!bagKey || bagKey.length > 32) {
        return {
          ok: false,
          message: 'Each bag key must be between 1 and 32 characters.',
        };
      }
      if (!bagVal || typeof bagVal !== 'object' || Array.isArray(bagVal)) {
        return {
          ok: false,
          message: `bags["${bagKey}"] must be an object with an items array.`,
        };
      }
      const bagObj = bagVal as {
        items?: unknown;
        presetId?: unknown;
        label?: unknown;
        slots?: unknown;
      };
      const items = bagObj.items;
      if (!Array.isArray(items)) {
        return {
          ok: false,
          message: `bags["${bagKey}"].items must be an array.`,
        };
      }
      if (items.length > MAX_BAG_ITEMS_COUNT) {
        return {
          ok: false,
          message: `bags["${bagKey}"].items cannot exceed ${MAX_BAG_ITEMS_COUNT} items.`,
        };
      }

      const bagEntry: UserBagEntry = { items };

      if (bagObj.presetId !== undefined && bagObj.presetId !== null) {
        if (
          typeof bagObj.presetId !== 'string' ||
          !SCENE_ID_RE.test(bagObj.presetId.trim())
        ) {
          return {
            ok: false,
            message: `bags["${bagKey}"].presetId must match /^[a-z0-9_-]{1,48}$/i.`,
          };
        }
        bagEntry.presetId = bagObj.presetId.trim();
      }

      if (bagObj.label !== undefined && bagObj.label !== null) {
        const labelCheck = validateOptionalText(bagObj.label, 64);
        if (!labelCheck.ok) {
          return {
            ok: false,
            message: `bags["${bagKey}"].label must be a string up to 64 characters without control characters.`,
          };
        }
        if (labelCheck.value) {
          bagEntry.label = labelCheck.value;
        }
      }

      if (bagObj.slots !== undefined && bagObj.slots !== null) {
        if (
          typeof bagObj.slots !== 'number' ||
          !Number.isSafeInteger(bagObj.slots) ||
          bagObj.slots < 4 ||
          bagObj.slots > 36
        ) {
          return {
            ok: false,
            message: `bags["${bagKey}"].slots must be an integer between 4 and 36.`,
          };
        }
        bagEntry.slots = bagObj.slots;
      }

      sanitized[bagKey] = bagEntry;
    }
    return { ok: true, value: sanitized };
  }

  app.post('/api/characters', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    let body: {
      name?: unknown;
      surname?: unknown;
      flavor?: unknown;
      region?: unknown;
      realmSlug?: unknown;
      realm?: unknown;
      ruleset?: unknown;
      faction?: unknown;
      race?: unknown;
      className?: unknown;
      level?: unknown;
      portrait?: unknown;
    };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid_json', message: 'Invalid JSON body.' }, 400);
    }

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (
      name.length < 2 ||
      name.length > 24 ||
      /[\u0000-\u001f\u007f<>]/.test(name)
    ) {
      return c.json(
        {
          error: 'invalid_character_name',
          message: 'Character name must be between 2 and 24 characters.',
        },
        400,
      );
    }

    const surnameCheck = validateOptionalText(body.surname, 24);
    if (!surnameCheck.ok || (surnameCheck.value && /[<>]/.test(surnameCheck.value))) {
      return c.json(
        {
          error: 'invalid_character_surname',
          message: 'Character surname must be between 1 and 24 characters.',
        },
        400,
      );
    }

    if (!isFlavorId(body.flavor)) {
      return c.json(
        {
          error: 'invalid_flavor',
          message: `Unsupported flavor: ${String(body.flavor)}`,
        },
        400,
      );
    }

    if (typeof body.faction !== 'string' || body.faction.trim() === '') {
      return c.json(
        {
          error: 'invalid_faction',
          message: 'faction must be a valid WoW market faction.',
        },
        400,
      );
    }
    const faction = normalizeFaction(body.faction);
    if (!(CANONICAL_FACTIONS as readonly string[]).includes(faction)) {
      return c.json(
        {
          error: 'invalid_faction',
          message: `Unsupported faction: ${String(body.faction)}`,
        },
        400,
      );
    }

    let level: number | undefined;
    if (body.level !== undefined && body.level !== null) {
      if (
        typeof body.level !== 'number' ||
        !Number.isSafeInteger(body.level) ||
        body.level < 1 ||
        body.level > 80
      ) {
        return c.json(
          {
            error: 'invalid_level',
            message: 'Character level must be an integer between 1 and 80.',
          },
          400,
        );
      }
      level = body.level;
    }

    const realmCheck = validateOptionalText(
      body.realmSlug !== undefined ? body.realmSlug : body.realm,
      64,
    );
    const rulesetCheck = validateOptionalText(body.ruleset, 64);
    const raceCheck = validateOptionalText(body.race, 40);
    const classCheck = validateOptionalText(body.className, 40);
    const portraitCheck = validatePortraitInput(body.portrait);

    if (
      !realmCheck.ok ||
      !rulesetCheck.ok ||
      !raceCheck.ok ||
      !classCheck.ok ||
      !portraitCheck.ok
    ) {
      return c.json(
        {
          error: 'invalid_character_fields',
          message: 'One or more optional character fields are invalid.',
        },
        400,
      );
    }

    const existingChars = await storage.listUserCharacters(userOrRes.id);
    const customCount = existingChars.filter(
      (ch) => ch.source === 'custom',
    ).length;
    if (customCount >= MAX_CUSTOM_CHARACTERS) {
      return c.json(
        {
          error: 'character_limit_reached',
          message: `Maximum of ${MAX_CUSTOM_CHARACTERS} custom characters per account reached.`,
        },
        400,
      );
    }

    const input: CustomCharacterInput = {
      name,
      ...(surnameCheck.value ? { surname: surnameCheck.value } : {}),
      flavor: body.flavor,
      region:
        typeof body.region === 'string' && body.region.trim() !== ''
          ? normalizeRegion(body.region)
          : userOrRes.region,
      faction,
      ...(realmCheck.value ? { realmSlug: realmCheck.value } : {}),
      ...(rulesetCheck.value ? { ruleset: rulesetCheck.value } : {}),
      ...(raceCheck.value ? { race: raceCheck.value } : {}),
      ...(classCheck.value ? { className: classCheck.value } : {}),
      ...(level !== undefined ? { level } : {}),
      ...(portraitCheck.value ? { portrait: portraitCheck.value } : {}),
    };

    const character = await storage.createCustomCharacter(userOrRes.id, input);
    return c.json({ character }, 201);
  });

  app.post('/api/characters/refresh', async (c) => {
    if (!isOAuthConfigured(oauthConfig)) {
      return c.json(
        {
          error: 'oauth_not_configured',
          message: 'Battle.net OAuth client credentials are not configured.',
        },
        501,
      );
    }
    const authSession = await resolveAuthenticatedSession(c, true);
    if (!authSession) {
      return c.json(
        {
          error: 'unauthorized',
          message: 'Authentication required. Please log in with Battle.net.',
        },
        401,
      );
    }
    const existingPrefs = await storage.getUserPreferences(authSession.user.id);
    const refreshed = await fetchAllNamespaceCharacters(oauthConfig, {
      userId: authSession.user.id,
      region: normalizeRegion(authSession.session.region),
      accessToken: authSession.session.accessToken,
      ...(existingPrefs?.language && existingPrefs.language !== 'auto'
        ? { locale: toBlizzardLocale(existingPrefs.language) }
        : {}),
    });
    const characters = await storage.replaceUserCharacters(
      authSession.user.id,
      refreshed,
    );
    return c.json({ characters }, 200);
  });

  app.delete('/api/characters/:id', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    const deleted = await storage.deleteCustomCharacter(
      userOrRes.id,
      c.req.param('id'),
    );
    if (!deleted) {
      return c.json(
        { error: 'not_found', message: 'Custom character not found.' },
        404,
      );
    }
    return c.json({ ok: true }, 200);
  });

  app.get('/api/armory/forever/character', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    const name = c.req.query('name') ?? '';
    const surname = c.req.query('surname') ?? '';
    if (!isValidArmoryNamePart(name) || !isValidArmoryNamePart(surname)) {
      return c.json(
        {
          error: 'invalid_character_name',
          message: 'name and surname must be 2 to 24 letters, apostrophes or hyphens.',
        },
        400,
      );
    }
    const region = normalizeRegion(c.req.query('region') ?? userOrRes.region);
    const locale = c.req.query('locale');

    try {
      const sheet = await fetchForeverArmorySheet({
        oauth: oauthConfig,
        region,
        name,
        surname,
        ...(locale ? { locale } : {}),
      });
      return c.json({ sheet }, 200);
    } catch (err) {
      if (err instanceof ArmoryNotFoundError) {
        return c.json({ error: 'not_found', message: err.message }, 404);
      }
      if (err instanceof ArmoryConfigError) {
        return c.json({ error: 'oauth_not_configured', message: err.message }, 501);
      }
      if (err instanceof ArmoryUpstreamError) {
        return c.json({ error: 'upstream_error', message: err.message }, 502);
      }
      throw err;
    }
  });

  app.get('/api/preferences', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    const preferences = await storage.getUserPreferences(userOrRes.id);
    return c.json({ preferences }, 200);
  });

  app.put('/api/preferences', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return c.json(
          {
            error: 'invalid_json',
            message: 'Preferences payload must be a JSON object.',
          },
          400,
        );
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json({ error: 'invalid_json', message: 'Invalid JSON body.' }, 400);
    }

    const patch: UpsertUserPreferencesInput = {};

    if (body.activeCharacterId !== undefined) {
      if (
        body.activeCharacterId === null ||
        (typeof body.activeCharacterId === 'string' &&
          body.activeCharacterId.trim() === '')
      ) {
        patch.activeCharacterId = null;
      } else if (
        typeof body.activeCharacterId === 'string' &&
        body.activeCharacterId.trim().length <= 128
      ) {
        patch.activeCharacterId = body.activeCharacterId.trim();
      } else {
        return c.json(
          {
            error: 'invalid_character',
            message: 'activeCharacterId must be a string or null.',
          },
          400,
        );
      }
    }

    if (body.defaultFlavor !== undefined) {
      if (
        body.defaultFlavor === null ||
        (typeof body.defaultFlavor === 'string' &&
          body.defaultFlavor.trim() === '')
      ) {
        patch.defaultFlavor = null;
      } else if (isFlavorId(body.defaultFlavor)) {
        patch.defaultFlavor = body.defaultFlavor;
      } else {
        return c.json(
          {
            error: 'invalid_flavor',
            message: `Unsupported defaultFlavor: ${String(body.defaultFlavor)}`,
          },
          400,
        );
      }
    }

    if (body.defaultPartition !== undefined) {
      if (
        body.defaultPartition === null ||
        (typeof body.defaultPartition === 'string' &&
          body.defaultPartition.trim() === '')
      ) {
        patch.defaultPartition = null;
      } else if (
        typeof body.defaultPartition === 'string' &&
        body.defaultPartition.trim().length <= 64
      ) {
        patch.defaultPartition = body.defaultPartition.trim();
      } else {
        return c.json(
          {
            error: 'invalid_partition',
            message: 'defaultPartition must be a string up to 64 characters or null.',
          },
          400,
        );
      }
    }

    if (body.defaultFaction !== undefined) {
      if (
        body.defaultFaction === null ||
        (typeof body.defaultFaction === 'string' &&
          body.defaultFaction.trim() === '')
      ) {
        patch.defaultFaction = null;
      } else if (typeof body.defaultFaction === 'string') {
        const normalized = normalizeFaction(body.defaultFaction);
        if (!(CANONICAL_FACTIONS as readonly string[]).includes(normalized)) {
          return c.json(
            {
              error: 'invalid_faction',
              message: `Unsupported defaultFaction: ${String(body.defaultFaction)}`,
            },
            400,
          );
        }
        patch.defaultFaction = normalized;
      } else {
        return c.json(
          {
            error: 'invalid_faction',
            message: 'defaultFaction must be a string or null.',
          },
          400,
        );
      }
    }

    if (body.language !== undefined) {
      if (
        body.language === null ||
        (typeof body.language === 'string' && body.language.trim() === '')
      ) {
        patch.language = null;
      } else if (typeof body.language === 'string' && isLanguagePreference(body.language.trim())) {
        patch.language = body.language.trim();
      } else {
        return c.json(
          {
            error: 'invalid_language',
            message: 'Unsupported language setting.',
          },
          400,
        );
      }
    }

    if (body.favorites !== undefined) {
      const favCheck = validateFavoritesInput(body.favorites);
      if (!favCheck.ok) {
        return c.json(
          { error: 'invalid_favorites', message: favCheck.message },
          400,
        );
      }
      patch.favorites = favCheck.value;
    }

    if (body.favoriteCharacters !== undefined) {
      const ids = body.favoriteCharacters;
      if (!Array.isArray(ids) || ids.length > 100 || !ids.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 256)) {
        return c.json({ error: 'invalid_favorite_characters', message: 'favoriteCharacters must be up to 100 character ids.' }, 400);
      }
      patch.favoriteCharacters = [...new Set(ids as string[])];
    }

    if (body.bags !== undefined) {
      const bagsCheck = validateBagsInput(body.bags);
      if (!bagsCheck.ok) {
        return c.json(
          { error: 'invalid_bags', message: bagsCheck.message },
          400,
        );
      }
      patch.bags = bagsCheck.value;
    }

    if (body.sceneId !== undefined) {
      if (
        body.sceneId === null ||
        (typeof body.sceneId === 'string' && body.sceneId.trim() === '')
      ) {
        patch.sceneId = null;
      } else if (
        typeof body.sceneId === 'string' &&
        SCENE_ID_RE.test(body.sceneId.trim())
      ) {
        patch.sceneId = body.sceneId.trim();
      } else {
        return c.json(
          {
            error: 'invalid_scene_id',
            message:
              'sceneId must be 1..48 alphanumeric, underscore, or hyphen characters, or null.',
          },
          400,
        );
      }
    }

    const sceneId = patch.sceneId?.toLowerCase();
    const hasGmPass = Object.values(patch.bags ?? {}).some((bag) =>
      bag.items.some((item) =>
        item !== null && typeof item === 'object' && 'itemKey' in item &&
        item.itemKey === 'gm-island-pass',
      ),
    );
    if (sceneId === 'gm-island' || sceneId === 'the-chair' || hasGmPass) {
      const { isAdmin, adminRole } = await resolveUserAdminStatus(userOrRes);
      if (sceneId === 'the-chair' && adminRole !== 'owner') {
        return c.json({ error: 'forbidden', message: 'Previewing The Chair requires Super Admin access.' }, 403);
      }
      if (!isAdmin) {
        return c.json({ error: 'forbidden', message: 'GM Island and the GM Island Pass require admin access.' }, 403);
      }
    }

    if (body.bagIcons !== undefined) {
      if (body.bagIcons === null) {
        patch.bagIcons = null;
      } else if (
        !body.bagIcons ||
        typeof body.bagIcons !== 'object' ||
        Array.isArray(body.bagIcons)
      ) {
        return c.json(
          {
            error: 'invalid_bag_icons',
            message: 'bagIcons must be an object or null.',
          },
          400,
        );
      } else {
        const sanitizedIcons: Record<string, string> = {};
        for (const [key, rawIcon] of Object.entries(
          body.bagIcons as Record<string, unknown>,
        )) {
          if (!ALLOWED_BAG_ICON_KEYS.has(key)) {
            return c.json(
              {
                error: 'invalid_bag_icons',
                message: `Unsupported bagIcons key "${key}".`,
              },
              400,
            );
          }
          if (typeof rawIcon !== 'string' || !BAG_ICON_RE.test(rawIcon.trim())) {
            return c.json(
              {
                error: 'invalid_bag_icons',
                message: `bagIcons["${key}"] must match /^[a-zA-Z0-9._-]{1,80}$/.`,
              },
              400,
            );
          }
          sanitizedIcons[key] = rawIcon.trim();
        }
        patch.bagIcons = sanitizedIcons;
      }
    }

    if (body.chatBadge !== undefined) {
      const adminStatus = await resolveUserAdminStatus(userOrRes);
      if (adminStatus.adminRole !== 'owner') {
        return c.json(
          {
            error: 'owner_required',
            message: 'Super Admin privileges are required to set a chat badge.',
          },
          403,
        );
      }
      if (
        body.chatBadge === null ||
        (typeof body.chatBadge === 'string' && body.chatBadge.trim() === '')
      ) {
        patch.chatBadge = null;
      } else if (isChatBadgeId(body.chatBadge)) {
        patch.chatBadge = body.chatBadge;
      } else {
        return c.json(
          {
            error: 'invalid_chat_badge',
            message: 'Unsupported chatBadge setting.',
          },
          400,
        );
      }
    }

    const preferences = await storage.upsertUserPreferences(
      userOrRes.id,
      patch,
    );
    return c.json({ preferences }, 200);
  });

  // -------------------------------------------------------------------------
  // Authenticated Synced Shopping Lists & Ownership Helpers
  // -------------------------------------------------------------------------

  async function validateOwnedCharacterId(
    c: Context,
    userId: string,
    raw: unknown,
  ): Promise<
    | { ok: true; value: string | null | undefined }
    | { ok: false; response: Response }
  > {
    if (raw === undefined) return { ok: true, value: undefined };
    if (raw === null) return { ok: true, value: null };
    if (typeof raw !== 'string') {
      return {
        ok: false,
        response: c.json(
          { error: 'invalid_character', message: 'characterId must be a string.' },
          400,
        ),
      };
    }
    const trimmed = raw.trim();
    if (trimmed === '') return { ok: true, value: null };
    const characters = await storage.listUserCharacters(userId);
    if (!characters.some((ch) => ch.id === trimmed)) {
      return {
        ok: false,
        response: c.json(
          {
            error: 'forbidden_character',
            message: 'characterId does not belong to the authenticated user.',
          },
          403,
        ),
      };
    }
    return { ok: true, value: trimmed };
  }

  async function validateOwnedListId(
    c: Context,
    userId: string,
    raw: unknown,
  ): Promise<
    | { ok: true; value: string | null | undefined }
    | { ok: false; response: Response }
  > {
    if (raw === undefined) return { ok: true, value: undefined };
    if (raw === null) return { ok: true, value: null };
    if (typeof raw !== 'string') {
      return {
        ok: false,
        response: c.json(
          { error: 'invalid_list', message: 'listId must be a string.' },
          400,
        ),
      };
    }
    const trimmed = raw.trim();
    if (trimmed === '') return { ok: true, value: null };
    const lists = await storage.listUserLists(userId);
    if (!lists.some((list) => list.id === trimmed)) {
      return {
        ok: false,
        response: c.json(
          {
            error: 'forbidden_list',
            message: 'listId does not belong to the authenticated user.',
          },
          403,
        ),
      };
    }
    return { ok: true, value: trimmed };
  }

  app.get('/api/lists', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    const lists = await storage.listUserLists(userOrRes.id);
    return c.json({ lists }, 200);
  });

  app.post('/api/lists', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    let body: {
      ms1String?: string;
      list?: ShoppingListInput;
      characterId?: unknown;
      name?: unknown;
      flavor?: unknown;
      ruleset?: unknown;
      partitionKey?: unknown;
      market?: unknown;
      faction?: unknown;
      items?: unknown;
    };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid_json', message: 'Invalid JSON body.' }, 400);
    }

    let ms1String: string;
    let parsedList: ShoppingList;

    try {
      if (typeof body.ms1String === 'string' && body.ms1String.trim() !== '') {
        parsedList = decodeShoppingList(body.ms1String);
        ms1String = body.ms1String.trim();
      } else if (body.list && typeof body.list === 'object') {
        ms1String = encodeShoppingList(body.list);
        parsedList = decodeShoppingList(ms1String);
      } else if (
        typeof body.name === 'string' &&
        body.name.trim() !== '' &&
        Array.isArray(body.items)
      ) {
        const mappedItems: ShoppingListItemInput[] = body.items.map((raw) => {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            throw new Error('Each item must be an object.');
          }
          const item = raw as Record<string, unknown>;
          const idVal = Number(item.itemId ?? item.id);
          const suffixVal = item.suffix ?? item.s;
          const qtyVal = item.qty ?? item.q;
          const maxPriceVal = item.maxPrice ?? item.m;
          const nameVal = item.name ?? item.nm;
          const noteVal = item.note ?? item.nt;
          const doneVal = item.done ?? item.d;
          const alertVal = item.alert ?? item.a;
          return {
            id: idVal,
            ...(suffixVal !== undefined && suffixVal !== null
              ? { s: Number(suffixVal) }
              : {}),
            q: qtyVal !== undefined && qtyVal !== null ? Number(qtyVal) : 1,
            ...(maxPriceVal !== undefined && maxPriceVal !== null
              ? { m: Number(maxPriceVal) }
              : {}),
            ...(typeof nameVal === 'string' ? { nm: nameVal } : {}),
            ...(typeof noteVal === 'string' ? { nt: noteVal } : {}),
            ...(doneVal !== undefined && doneVal !== null
              ? { d: doneVal as 0 | 1 | boolean }
              : {}),
            ...(alertVal !== undefined && alertVal !== null
              ? { a: alertVal as 0 | 1 | boolean }
              : {}),
          };
        });

        const rawFlavor =
          typeof body.flavor === 'string' && body.flavor.trim() !== ''
            ? body.flavor.trim()
            : undefined;
        const rawPartition =
          typeof body.ruleset === 'string' && body.ruleset.trim() !== ''
            ? body.ruleset.trim()
            : typeof body.partitionKey === 'string' &&
                body.partitionKey.trim() !== ''
              ? body.partitionKey.trim()
              : undefined;
        const rawMarket =
          typeof body.market === 'string' && body.market.trim() !== ''
            ? body.market.trim()
            : typeof body.faction === 'string' && body.faction.trim() !== ''
              ? body.faction.trim()
              : undefined;

        const normalizedInput: ShoppingListInput = {
          v: 1,
          n: body.name.trim(),
          ...(rawFlavor ? { f: rawFlavor } : {}),
          ...(rawPartition ? { r: rawPartition } : {}),
          ...(rawMarket ? { fa: normalizeFaction(rawMarket) as FactionPartition } : {}),
          i: mappedItems,
        };
        ms1String = encodeShoppingList(normalizedInput);
        parsedList = decodeShoppingList(ms1String);
      } else {
        return c.json(
          {
            error: 'invalid_list_payload',
            message:
              'Request body must include a valid "ms1String", "list" object, or flat { name, items } payload.',
          },
          400,
        );
      }
    } catch (err) {
      return c.json(
        {
          error: 'invalid_ms1',
          message:
            err instanceof Error ? err.message : 'Invalid shopping list payload.',
        },
        400,
      );
    }

    const charCheck = await validateOwnedCharacterId(
      c,
      userOrRes.id,
      body.characterId,
    );
    if (!charCheck.ok) return charCheck.response;

    const created = await storage.createUserList({
      userId: userOrRes.id,
      name: parsedList.n,
      flavor: parsedList.f,
      partitionKey: parsedList.r,
      faction: parsedList.fa,
      characterId: charCheck.value ?? undefined,
      ms1String,
      list: parsedList,
    });

    return c.json({ list: created }, 201);
  });

  app.delete('/api/lists/:id', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    const deleted = await storage.deleteUserList(userOrRes.id, c.req.param('id'));
    if (!deleted) {
      return c.json({ error: 'not_found', message: 'Synced list not found.' }, 404);
    }
    return c.json({ ok: true }, 200);
  });

  // -------------------------------------------------------------------------
  // Alert Rules CRUD
  // -------------------------------------------------------------------------

  app.get('/api/alerts', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    const alerts = await storage.listUserAlerts(userOrRes.id);
    return c.json({ alerts }, 200);
  });

  function isValidCopperInt(val: unknown): val is number {
    return (
      typeof val === 'number' &&
      Number.isSafeInteger(val) &&
      val >= 0 &&
      val <= MAX_COPPER
    );
  }

  function isValidThresholdNumber(
    val: unknown,
    requireInteger: boolean,
  ): val is number {
    return (
      typeof val === 'number' &&
      Number.isFinite(val) &&
      val >= 0 &&
      val <= MAX_COPPER &&
      (!requireInteger || Number.isSafeInteger(val))
    );
  }

  function validateAlertNotePatch(
    raw: unknown,
  ):
    | { ok: true; value: string | null | undefined }
    | { ok: false; message: string } {
    if (raw === undefined) return { ok: true, value: undefined };
    if (raw === null) return { ok: true, value: null };
    if (typeof raw !== 'string') {
      return { ok: false, message: 'note must be a string or null.' };
    }
    const trimmed = raw.trim();
    if (trimmed.length > MAX_ALERT_NOTE_LENGTH) {
      return {
        ok: false,
        message: `note must be ${MAX_ALERT_NOTE_LENGTH} characters or fewer.`,
      };
    }
    return { ok: true, value: trimmed === '' ? null : trimmed };
  }

  app.post('/api/alerts', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    let body: {
      flavor?: unknown;
      partitionKey?: unknown;
      ruleset?: unknown;
      faction?: unknown;
      market?: unknown;
      itemKey?: unknown;
      condition?: unknown;
      maxPriceCopper?: unknown;
      thresholdCopper?: unknown;
      thresholdValue?: unknown;
      urgent?: unknown;
      note?: unknown;
      characterId?: unknown;
      listId?: unknown;
      enabled?: unknown;
      notifyOnsite?: unknown;
      emailEnabled?: unknown;
      notifyEmail?: unknown;
    };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid_json', message: 'Invalid JSON body.' }, 400);
    }

    if (!isFlavorId(body.flavor)) {
      return c.json(
        { error: 'invalid_flavor', message: `Unsupported flavor: ${String(body.flavor)}` },
        400,
      );
    }

    const rawPartition =
      body.partitionKey !== undefined ? body.partitionKey : body.ruleset;
    if (typeof rawPartition !== 'string' || rawPartition.trim() === '') {
      return c.json(
        { error: 'invalid_partition', message: 'partitionKey must be a non-empty string.' },
        400,
      );
    }

    const rawFaction = body.faction !== undefined ? body.faction : body.market;
    if (typeof rawFaction !== 'string' || rawFaction.trim() === '') {
      return c.json(
        { error: 'invalid_faction', message: 'faction must be a non-empty string.' },
        400,
      );
    }

    let condition: AlertCondition = 'below';
    if (body.condition !== undefined) {
      if (!isAlertCondition(body.condition)) {
        return c.json(
          {
            error: 'invalid_condition',
            message:
              'condition must be one of: below, above, qty_below, qty_above, sales_above.',
          },
          400,
        );
      }
      condition = body.condition;
    }

    const rawPrice =
      body.maxPriceCopper !== undefined
        ? body.maxPriceCopper
        : body.thresholdCopper;
    const isPriceCond = condition === 'below' || condition === 'above';

    let maxPriceCopper = 0;
    let thresholdValue = 0;

    if (isPriceCond) {
      const resolved =
        body.thresholdValue !== undefined ? body.thresholdValue : rawPrice;
      if (!isValidCopperInt(resolved)) {
        return c.json(
          {
            error: 'invalid_price',
            message: `maxPriceCopper must be an integer between 0 and ${MAX_COPPER}.`,
          },
          400,
        );
      }
      if (rawPrice !== undefined && !isValidCopperInt(rawPrice)) {
        return c.json(
          {
            error: 'invalid_price',
            message: `maxPriceCopper must be an integer between 0 and ${MAX_COPPER}.`,
          },
          400,
        );
      }
      maxPriceCopper = typeof rawPrice === 'number' ? rawPrice : resolved;
      thresholdValue = resolved;
    } else {
      const resolved =
        body.thresholdValue !== undefined ? body.thresholdValue : rawPrice;
      const requireInt = condition !== 'sales_above';
      if (!isValidThresholdNumber(resolved, requireInt)) {
        return c.json(
          {
            error: 'invalid_threshold',
            message: `thresholdValue must be a non-negative ${requireInt ? 'integer ' : ''}number up to ${MAX_COPPER}.`,
          },
          400,
        );
      }
      if (rawPrice !== undefined && !isValidCopperInt(rawPrice)) {
        return c.json(
          {
            error: 'invalid_price',
            message: `maxPriceCopper must be an integer between 0 and ${MAX_COPPER}.`,
          },
          400,
        );
      }
      maxPriceCopper = typeof rawPrice === 'number' ? rawPrice : 0;
      thresholdValue = resolved;
    }

    const noteCheck = validateAlertNotePatch(body.note);
    if (!noteCheck.ok) {
      return c.json(
        { error: 'invalid_note', message: noteCheck.message },
        400,
      );
    }

    let normalizedItemKey: string;
    try {
      if (typeof body.itemKey !== 'string' && typeof body.itemKey !== 'number') {
        throw new Error('itemKey is required.');
      }
      normalizedItemKey = normalizeItemKey(body.itemKey).canonicalKey;
    } catch (err) {
      return c.json(
        {
          error: 'invalid_item_key',
          message: err instanceof Error ? err.message : 'Invalid itemKey.',
        },
        400,
      );
    }

    const partitionKey = normalizePartitionKey(
      body.flavor,
      rawPartition,
    ).key;
    const faction = normalizeFaction(rawFaction);

    const charCheck = await validateOwnedCharacterId(
      c,
      userOrRes.id,
      body.characterId,
    );
    if (!charCheck.ok) return charCheck.response;

    const listCheck = await validateOwnedListId(c, userOrRes.id, body.listId);
    if (!listCheck.ok) return listCheck.response;

    const rawEmailEnabled =
      body.emailEnabled !== undefined ? body.emailEnabled : body.notifyEmail;

    const alert = await storage.createAlert(userOrRes.id, {
      flavor: body.flavor,
      partitionKey,
      faction,
      itemKey: normalizedItemKey,
      condition,
      maxPriceCopper,
      thresholdValue,
      ...(body.urgent !== undefined ? { urgent: Boolean(body.urgent) } : {}),
      ...(typeof noteCheck.value === 'string' ? { note: noteCheck.value } : {}),
      characterId: charCheck.value ?? undefined,
      listId: listCheck.value ?? undefined,
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : true,
      notifyOnsite:
        body.notifyOnsite !== undefined ? Boolean(body.notifyOnsite) : true,
      emailEnabled:
        rawEmailEnabled !== undefined ? Boolean(rawEmailEnabled) : true,
    });

    return c.json({ alert }, 201);
  });

  app.patch('/api/alerts/:id', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    const existing = await storage.getAlertById(userOrRes.id, c.req.param('id'));
    if (!existing) {
      return c.json({ error: 'not_found', message: 'Alert rule not found.' }, 404);
    }

    let body: {
      partitionKey?: unknown;
      ruleset?: unknown;
      faction?: unknown;
      market?: unknown;
      condition?: unknown;
      maxPriceCopper?: unknown;
      thresholdCopper?: unknown;
      thresholdValue?: unknown;
      urgent?: unknown;
      note?: unknown;
      characterId?: unknown;
      listId?: unknown;
      enabled?: unknown;
      notifyOnsite?: unknown;
      emailEnabled?: unknown;
      notifyEmail?: unknown;
    };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid_json', message: 'Invalid JSON body.' }, 400);
    }

    let conditionPatch: AlertCondition | undefined;
    if (body.condition !== undefined) {
      if (!isAlertCondition(body.condition)) {
        return c.json(
          {
            error: 'invalid_condition',
            message:
              'condition must be one of: below, above, qty_below, qty_above, sales_above.',
          },
          400,
        );
      }
      conditionPatch = body.condition;
    }

    const effectiveCondition = conditionPatch ?? existing.condition;
    const isPriceCond =
      effectiveCondition === 'below' || effectiveCondition === 'above';

    const rawPrice =
      body.maxPriceCopper !== undefined
        ? body.maxPriceCopper
        : body.thresholdCopper;
    if (rawPrice !== undefined && !isValidCopperInt(rawPrice)) {
      return c.json(
        {
          error: 'invalid_price',
          message: `maxPriceCopper must be an integer between 0 and ${MAX_COPPER}.`,
        },
        400,
      );
    }

    let thresholdPatch: number | undefined;
    if (body.thresholdValue !== undefined) {
      if (isPriceCond) {
        if (!isValidCopperInt(body.thresholdValue)) {
          return c.json(
            {
              error: 'invalid_price',
              message: `thresholdValue must be an integer between 0 and ${MAX_COPPER}.`,
            },
            400,
          );
        }
      } else {
        const requireInt = effectiveCondition !== 'sales_above';
        if (!isValidThresholdNumber(body.thresholdValue, requireInt)) {
          return c.json(
            {
              error: 'invalid_threshold',
              message: `thresholdValue must be a non-negative ${requireInt ? 'integer ' : ''}number up to ${MAX_COPPER}.`,
            },
            400,
          );
        }
      }
      thresholdPatch = body.thresholdValue;
    }

    const noteCheck = validateAlertNotePatch(body.note);
    if (!noteCheck.ok) {
      return c.json(
        { error: 'invalid_note', message: noteCheck.message },
        400,
      );
    }

    const charCheck = await validateOwnedCharacterId(
      c,
      userOrRes.id,
      body.characterId,
    );
    if (!charCheck.ok) return charCheck.response;

    const listCheck = await validateOwnedListId(c, userOrRes.id, body.listId);
    if (!listCheck.ok) return listCheck.response;

    const rawPartition =
      body.partitionKey !== undefined ? body.partitionKey : body.ruleset;
    const rawFaction = body.faction !== undefined ? body.faction : body.market;
    const rawEmailEnabled =
      body.emailEnabled !== undefined ? body.emailEnabled : body.notifyEmail;

    const updated = await storage.updateAlert(userOrRes.id, existing.id, {
      ...(typeof rawPartition === 'string' && rawPartition.trim() !== ''
        ? {
            partitionKey: normalizePartitionKey(
              existing.flavor,
              rawPartition,
            ).key,
          }
        : {}),
      ...(typeof rawFaction === 'string' && rawFaction.trim() !== ''
        ? { faction: normalizeFaction(rawFaction) }
        : {}),
      ...(conditionPatch !== undefined ? { condition: conditionPatch } : {}),
      ...(typeof rawPrice === 'number' ? { maxPriceCopper: rawPrice } : {}),
      ...(thresholdPatch !== undefined ? { thresholdValue: thresholdPatch } : {}),
      ...(body.urgent !== undefined ? { urgent: Boolean(body.urgent) } : {}),
      ...(noteCheck.value !== undefined ? { note: noteCheck.value } : {}),
      ...(charCheck.value !== undefined ? { characterId: charCheck.value } : {}),
      ...(listCheck.value !== undefined ? { listId: listCheck.value } : {}),
      ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
      ...(body.notifyOnsite !== undefined
        ? { notifyOnsite: Boolean(body.notifyOnsite) }
        : {}),
      ...(rawEmailEnabled !== undefined
        ? { emailEnabled: Boolean(rawEmailEnabled) }
        : {}),
    });

    return c.json({ alert: updated }, 200);
  });

  app.delete('/api/alerts/:id', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    const deleted = await storage.deleteAlert(userOrRes.id, c.req.param('id'));
    if (!deleted) {
      return c.json({ error: 'not_found', message: 'Alert rule not found.' }, 404);
    }
    return c.json({ ok: true }, 200);
  });

  // -------------------------------------------------------------------------
  // Notifications & Evaluator Trigger
  // -------------------------------------------------------------------------

  app.get('/api/notifications', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    const unreadParam = c.req.query('unreadOnly');
    const unreadOnly = unreadParam === '1' || unreadParam === 'true';
    const rawLimit = c.req.query('limit');
    let limit: number | undefined;
    if (rawLimit !== undefined && rawLimit.trim() !== '') {
      const parsed = Number(rawLimit);
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        return c.json(
          {
            error: 'invalid_limit',
            message: 'limit must be a positive integer.',
          },
          400,
        );
      }
      limit = Math.min(parsed, 500);
    }

    const notifications = await storage.listUserNotifications(userOrRes.id, {
      unreadOnly,
      limit,
    });
    return c.json({ notifications }, 200);
  });

  app.post('/api/notifications/:id/read', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    const notification = await storage.markNotificationRead(
      userOrRes.id,
      c.req.param('id'),
    );
    if (!notification) {
      return c.json(
        { error: 'not_found', message: 'Notification not found.' },
        404,
      );
    }
    return c.json({ notification }, 200);
  });

  app.post('/api/notifications/test-email', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    let body: { condition?: unknown; urgent?: unknown; email?: unknown } = {};
    try {
      const rawText = await c.req.text();
      if (rawText.trim() !== '') {
        const parsed = JSON.parse(rawText);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return c.json(
            { error: 'invalid_json', message: 'Invalid JSON body.' },
            400,
          );
        }
        body = parsed as { condition?: unknown; urgent?: unknown; email?: unknown };
      }
    } catch {
      return c.json({ error: 'invalid_json', message: 'Invalid JSON body.' }, 400);
    }

    let condition: AlertCondition = 'below';
    if (body.condition !== undefined) {
      if (!isAlertCondition(body.condition)) {
        return c.json(
          {
            error: 'invalid_condition',
            message:
              'condition must be one of: below, above, qty_below, qty_above, sales_above.',
          },
          400,
        );
      }
      condition = body.condition;
    }

    const urgent = Boolean(body.urgent);
    const prefs = await storage.getUserPreferences(userOrRes.id);
    const bodyLang =
      typeof (body as { language?: unknown }).language === 'string'
        ? (body as { language?: string }).language
        : undefined;
    const prefLang =
      prefs?.language && prefs.language !== 'auto' ? prefs.language : undefined;
    const sample = {
      ...buildSampleAlertTemplateData(condition, publicBaseUrl, urgent),
      ...(bodyLang ?? prefLang ? { language: bodyLang ?? prefLang } : {}),
    };
    const rendered = renderAlertEmail(sample);

    if (!emailAdapter.configured) {
      return c.json(
        {
          ok: false,
          sent: false,
          configured: false,
          provider: emailAdapter.name,
          message:
            'Email provider is not configured yet (domain/SMTP pending).',
          preview: {
            subject: rendered.subject,
            preheader: rendered.preheader,
          },
        },
        200,
      );
    }

    let recipient = userOrRes.notificationEmail;
    if (body.email !== undefined && body.email !== null) {
      if (typeof body.email !== 'string' || !EMAIL_RE.test(body.email.trim())) {
        return c.json(
          {
            error: 'invalid_email',
            message: 'Please provide a valid recipient email address.',
          },
          400,
        );
      }
      recipient = body.email.trim();
    }

    if (!recipient) {
      return c.json(
        {
          error: 'email_required',
          message:
            'Set a notification email address before sending a test alert.',
        },
        400,
      );
    }

    const sendRes = await emailAdapter.send({
      to: recipient,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      metadata: {
        test: true,
        userId: userOrRes.id,
        condition,
        urgent,
      },
    });

    if (!sendRes.ok) {
      return c.json(
        {
          ok: false,
          sent: false,
          configured: true,
          provider: emailAdapter.name,
          error: sendRes.error,
          message: sendRes.error ?? 'Failed to send test email.',
          preview: {
            subject: rendered.subject,
            preheader: rendered.preheader,
          },
        },
        502,
      );
    }

    return c.json(
      {
        ok: true,
        sent: true,
        configured: true,
        provider: emailAdapter.name,
        id: sendRes.id,
        to: recipient,
        preview: {
          subject: rendered.subject,
          preheader: rendered.preheader,
        },
      },
      200,
    );
  });

  app.post('/api/notifications/evaluate', async (c) => {
    const evalHeader = c.req.header('x-marketsync-evaluate-key');
    const isAdminTrigger = Boolean(
      options.evaluateSecret &&
        evalHeader &&
        evalHeader === options.evaluateSecret,
    );

    let scopedUserId: string | undefined;
    if (!isAdminTrigger) {
      const userOrRes = await requireAuthenticatedUser(c);
      if (userOrRes instanceof Response) return userOrRes;
      scopedUserId = userOrRes.id;
    }

    let body: { flavor?: unknown; snapshotPath?: unknown } = {};
    try {
      const rawText = await c.req.text();
      if (rawText.trim() !== '') {
        body = JSON.parse(rawText) as {
          flavor?: unknown;
          snapshotPath?: unknown;
        };
      }
    } catch {
      return c.json({ error: 'invalid_json', message: 'Invalid JSON body.' }, 400);
    }

    let flavor: FlavorId | undefined;
    if (body.flavor !== undefined) {
      if (!isFlavorId(body.flavor)) {
        return c.json(
          { error: 'invalid_flavor', message: `Unsupported flavor: ${String(body.flavor)}` },
          400,
        );
      }
      flavor = body.flavor;
    }

    const snapshotPath =
      typeof body.snapshotPath === 'string' && body.snapshotPath.trim() !== ''
        ? body.snapshotPath.trim()
        : undefined;

    const result = await evaluatePriceAlerts({
      storage,
      emailAdapter,
      dataBaseUrl,
      dataBucket: options.dataBucket,
      publicBaseUrl,
      fetchImpl: options.fetchImpl,
      flavor,
      snapshotPath,
      userId: scopedUserId,
    });

    return c.json({ ok: true, ...result }, 200);
  });

  // -------------------------------------------------------------------------
  // Barrens Chat Reports & Admin Moderation / Announcements
  // -------------------------------------------------------------------------

  async function deleteBarrensMessageViaDo(
    messageId: number,
  ): Promise<{ ok: boolean; status: number }> {
    if (!options.barrensChat) {
      return { ok: false, status: 501 };
    }
    const res = await options.barrensChat.fetch(
      new Request(
        `https://barrens-chat.internal/api/barrens-chat/messages/${messageId}`,
        {
          method: 'DELETE',
          headers: { 'X-MS-Internal-Admin': '1' },
        },
      ),
    );
    return { ok: res.ok, status: res.status };
  }

  function parseOptionalLimitParam(
    c: Context,
    defaultLimit: number,
    maxLimit = 200,
  ): { ok: true; limit: number } | { ok: false; response: Response } {
    const raw = c.req.query('limit');
    if (raw === undefined || raw.trim() === '') {
      return { ok: true, limit: defaultLimit };
    }
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      return {
        ok: false,
        response: c.json(
          { error: 'invalid_limit', message: 'limit must be a positive integer.' },
          400,
        ),
      };
    }
    return { ok: true, limit: Math.min(parsed, maxLimit) };
  }

  app.post('/api/barrens-chat/report', async (c) => {
    const userOrRes = await requireAuthenticatedUser(c);
    if (userOrRes instanceof Response) return userOrRes;

    let body: {
      messageId?: unknown;
      reason?: unknown;
      details?: unknown;
      messageAuthor?: unknown;
      messageText?: unknown;
      messageFaction?: unknown;
      messageFlavor?: unknown;
      messageCreatedAt?: unknown;
    };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid_json', message: 'Invalid JSON body.' }, 400);
    }

    if (
      typeof body.messageId !== 'number' ||
      !Number.isSafeInteger(body.messageId) ||
      body.messageId <= 0
    ) {
      return c.json(
        {
          error: 'invalid_message_id',
          message: 'messageId must be a positive integer.',
        },
        400,
      );
    }

    if (!isChatReportReason(body.reason)) {
      return c.json(
        {
          error: 'invalid_report_reason',
          message:
            'reason must be one of: spam, harassment, scam, hate_speech, links, other.',
        },
        400,
      );
    }

    const detailsCheck = validateOptionalText(body.details, 500, { allowNewlines: true });
    if (!detailsCheck.ok) {
      return c.json(
        {
          error: 'invalid_details',
          message: 'details must be a string up to 500 characters.',
        },
        400,
      );
    }

    let messageAuthor = 'Unknown';
    let messageUserId: string | null = null;
    let messageBattletag: string | null = null;
    let messageText = '';
    let messageFaction = 'alliance';
    let messageFlavor = 'forever';
    let messageCreatedAt = Date.now();

    if (options.barrensChat) {
      const doRes = await options.barrensChat.fetch(
        new Request(
          `https://barrens-chat.internal/api/barrens-chat/messages/${body.messageId}`,
          {
            method: 'GET',
            headers: { 'X-MS-Internal-Admin': '1' },
          },
        ),
      );
      if (doRes.status === 404) {
        return c.json(
          {
            error: 'message_not_found',
            message: 'Reported Barrens Chat message was not found.',
          },
          404,
        );
      }
      if (!doRes.ok) {
        return c.json(
          {
            error: 'barrens_chat_error',
            message: 'Unable to inspect Barrens Chat message.',
          },
          502,
        );
      }
      const doJson = (await doRes.json()) as {
        message?: {
          author?: string;
          userId?: string | null;
          battletag?: string | null;
          text?: string;
          faction?: string;
          flavor?: string;
          createdAt?: number;
        };
      };
      if (!doJson.message) {
        return c.json(
          { error: 'message_not_found', message: 'Reported message not found.' },
          404,
        );
      }
      messageAuthor = doJson.message.author ?? 'Unknown';
      messageUserId = doJson.message.userId ?? null;
      messageBattletag = doJson.message.battletag ?? null;
      messageText = doJson.message.text ?? '';
      messageFaction = doJson.message.faction ?? 'alliance';
      messageFlavor = doJson.message.flavor ?? 'forever';
      messageCreatedAt =
        typeof doJson.message.createdAt === 'number'
          ? doJson.message.createdAt
          : Date.now();
    } else {
      const authorCheck = validateOptionalText(body.messageAuthor, 36);
      const textCheck = validateOptionalText(body.messageText, 240);
      const factionCheck = validateOptionalText(body.messageFaction, 24);
      const flavorCheck = validateOptionalText(body.messageFlavor, 24);
      if (authorCheck.ok && authorCheck.value) {
        messageAuthor = authorCheck.value;
      }
      if (textCheck.ok && textCheck.value) {
        messageText = textCheck.value;
      }
      if (factionCheck.ok && factionCheck.value) {
        messageFaction = factionCheck.value;
      }
      if (flavorCheck.ok && flavorCheck.value) {
        messageFlavor = flavorCheck.value;
      }
      if (
        typeof body.messageCreatedAt === 'number' &&
        Number.isFinite(body.messageCreatedAt)
      ) {
        messageCreatedAt = Math.trunc(body.messageCreatedAt);
      }
    }

    try {
      const report = await storage.createChatReport({
        messageId: body.messageId,
        messageAuthor,
        messageUserId,
        messageBattletag,
        messageText,
        messageFaction,
        messageFlavor,
        messageCreatedAt,
        reporterUserId: userOrRes.id,
        reporterBattletag: userOrRes.battletag,
        reason: body.reason,
        details: detailsCheck.value ?? null,
      });
      return c.json({ report }, 201);
    } catch (err) {
      if (err instanceof DuplicateChatReportError) {
        return c.json({ error: err.code, message: err.message }, 409);
      }
      throw err;
    }
  });

  app.get('/api/admin/overview', async (c) => {
    const auth = await requireAdminUser(c);
    if (auth instanceof Response) return auth;

    const [openReports, activeModerations, announcements, admins] =
      await Promise.all([
        storage.listChatReports({ status: 'open', limit: 200 }),
        storage.listChatModerations({ activeOnly: true, limit: 200 }),
        storage.listAnnouncements(50),
        storage.listAdmins(),
      ]);

    return c.json(
      {
        openReportsCount: openReports.length,
        activeModerationsCount: activeModerations.length,
        announcementsCount: announcements.length,
        adminsCount: admins.length,
        adminRole: auth.adminRole,
      },
      200,
    );
  });

  app.get('/api/admin/reports', async (c) => {
    const auth = await requireAdminUser(c);
    if (auth instanceof Response) return auth;

    const limitCheck = parseOptionalLimitParam(c, 100);
    if (!limitCheck.ok) return limitCheck.response;

    const rawStatus = c.req.query('status')?.trim();
    if (auth.adminRole !== 'owner' && rawStatus && rawStatus !== 'open') {
      return ownerRequired(c);
    }
    let status: ChatReportStatus | undefined;
    if (rawStatus && rawStatus !== 'all') {
      if (
        rawStatus !== 'open' &&
        rawStatus !== 'reviewed' &&
        rawStatus !== 'dismissed' &&
        rawStatus !== 'actioned'
      ) {
        return c.json(
          {
            error: 'invalid_status',
            message: 'status must be open, reviewed, dismissed, actioned, or all.',
          },
          400,
        );
      }
      status = rawStatus;
    }

    const reports = await storage.listChatReports({
      status: auth.adminRole === 'owner' ? status : 'open',
      limit: limitCheck.limit,
    });
    return c.json({ reports }, 200);
  });

  async function refreshModeratedChatSockets(userId: string) {
    if (!options.barrensChat) return;
    try {
      const moderation = await storage.getActiveChatModeration(userId);
      await options.barrensChat.fetch(new Request('https://internal/api/barrens-chat/moderation/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-MS-Internal-Admin': '1' },
        body: JSON.stringify({ userId, moderation }),
      }));
    } catch {
      // Active moderation is still checked when posting and on client refresh.
    }
  }

  async function isModerationTargetOwner(userId: string) {
    const user = await storage.getUserById(userId);
    if (user) return (await resolveUserAdminStatus(user)).adminRole === 'owner';
    const admin = await storage.getAdminByBnetId(userId.replace(/^bnet:/i, ''));
    return admin?.role === 'owner';
  }

  app.post('/api/admin/reports/:id/action', async (c) => {
    const auth = await requireAdminUser(c);
    if (auth instanceof Response) return auth;

    const report = await storage.getChatReportById(c.req.param('id'));
    if (!report || (auth.adminRole !== 'owner' && report.status !== 'open')) {
      return c.json(
        { error: 'not_found', message: 'Chat report not found.' },
        404,
      );
    }

    let body: { action?: unknown; reason?: unknown };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid_json', message: 'Invalid JSON body.' }, 400);
    }

    const action = body.action;
    if (
      action !== 'dismiss' &&
      action !== 'delete_message' &&
      action !== 'mute_1h' &&
      action !== 'mute_24h' &&
      action !== 'ban'
    ) {
      return c.json(
        {
          error: 'invalid_action',
          message:
            'action must be one of: dismiss, delete_message, mute_1h, mute_24h, ban.',
        },
        400,
      );
    }

    const reasonCheck = validateOptionalText(body.reason, 400, { allowNewlines: true });
    if (!reasonCheck.ok) {
      return c.json(
        {
          error: 'invalid_reason',
          message: 'reason must be a string up to 400 characters.',
        },
        400,
      );
    }

    if (action === 'dismiss') {
      const updated = await storage.updateChatReport(report.id, {
        status: 'dismissed',
        resolvedBy: auth.user.battletag,
        resolutionNote: reasonCheck.value ?? 'Dismissed by moderator.',
      });
      return c.json(
        {
          ok: true,
          report: updated,
          moderation: null,
          messageDeleted: false,
        },
        200,
      );
    }

    let moderation = null;
    if (action === 'mute_1h' || action === 'mute_24h' || action === 'ban') {
      if (!report.messageUserId) {
        return c.json(
          {
            error: 'missing_target_user',
            message:
              'Reported message has no linked user ID; only delete_message or dismiss is supported.',
          },
          400,
        );
      }
      if (await isModerationTargetOwner(report.messageUserId)) {
        return c.json(
          {
            error: 'cannot_moderate_owner',
            message: 'The owner account cannot be muted or banned.',
          },
          403,
        );
      }
    }

    const delRes = await deleteBarrensMessageViaDo(report.messageId);
    const messageDeleted = delRes.ok;

    if (action === 'mute_1h' || action === 'mute_24h' || action === 'ban') {
      const modAction: ChatModerationAction = action === 'ban' ? 'ban' : 'mute';
      const expiresAt =
        action === 'mute_1h'
          ? Date.now() + 60 * 60 * 1000
          : action === 'mute_24h'
            ? Date.now() + 24 * 60 * 60 * 1000
            : null;
      moderation = await storage.createChatModeration({
        targetUserId: report.messageUserId!,
        targetBattletag: report.messageBattletag ?? null,
        action: modAction,
        reason: reasonCheck.value ?? `Barrens Chat report (${report.reason})`,
        issuedBy: auth.user.battletag,
        expiresAt,
      });
      await refreshModeratedChatSockets(report.messageUserId!);
    }

    const updated = await storage.updateChatReport(report.id, {
      status: 'actioned',
      resolvedBy: auth.user.battletag,
      resolutionNote: reasonCheck.value ?? `Action taken: ${action}`,
    });

    return c.json(
      {
        ok: true,
        report: updated,
        moderation,
        messageDeleted,
      },
      200,
    );
  });

  app.delete('/api/admin/messages/:id', async (c) => {
    const auth = await requireAdminUser(c);
    if (auth instanceof Response) return auth;

    const id = Number(c.req.param('id'));
    if (!Number.isSafeInteger(id) || id <= 0) {
      return c.json(
        {
          error: 'invalid_message_id',
          message: 'Message ID must be a positive integer.',
        },
        400,
      );
    }
    if (!options.barrensChat) {
      return c.json(
        {
          error: 'barrens_chat_unavailable',
          message: 'Barrens Chat Durable Object is not configured.',
        },
        501,
      );
    }

    const delRes = await deleteBarrensMessageViaDo(id);
    if (delRes.status === 404) {
      return c.json(
        { error: 'not_found', message: 'Barrens Chat message not found.' },
        404,
      );
    }
    if (!delRes.ok) {
      return c.json(
        {
          error: 'barrens_chat_error',
          message: 'Failed to delete Barrens Chat message.',
        },
        502,
      );
    }
    return c.json({ ok: true, id }, 200);
  });

  app.get('/api/admin/moderations', async (c) => {
    const auth = await requireAdminUser(c);
    if (auth instanceof Response) return auth;

    const limitCheck = parseOptionalLimitParam(c, 100);
    if (!limitCheck.ok) return limitCheck.response;

    const activeParam = c.req.query('activeOnly');
    const activeOnly = activeParam === '1' || activeParam === 'true';
    if (auth.adminRole !== 'owner' && !activeOnly) {
      return ownerRequired(c);
    }
    const moderations = await storage.listChatModerations({
      activeOnly,
      limit: limitCheck.limit,
    });
    return c.json({ moderations }, 200);
  });

  app.post('/api/admin/moderations', async (c) => {
    const auth = await requireAdminUser(c);
    if (auth instanceof Response) return auth;

    let body: {
      targetUserId?: unknown;
      targetBattletag?: unknown;
      action?: unknown;
      reason?: unknown;
      durationHours?: unknown;
      expiresAt?: unknown;
    };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid_json', message: 'Invalid JSON body.' }, 400);
    }

    const rawTarget =
      typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
    if (!rawTarget || rawTarget.length > 128) {
      return c.json(
        {
          error: 'invalid_target_user',
          message: 'targetUserId must be a non-empty string.',
        },
        400,
      );
    }
    const targetUserId = rawTarget.includes(':')
      ? rawTarget
      : `bnet:${rawTarget}`;
    if (await isModerationTargetOwner(targetUserId)) {
      return c.json(
        {
          error: 'cannot_moderate_owner',
          message: 'The owner account cannot be muted or banned.',
        },
        403,
      );
    }

    if (body.action !== 'mute' && body.action !== 'ban') {
      return c.json(
        {
          error: 'invalid_action',
          message: 'action must be "mute" or "ban".',
        },
        400,
      );
    }

    const reasonCheck = validateOptionalText(body.reason, 400, { allowNewlines: true });
    const tagCheck = validateOptionalText(body.targetBattletag, 64);
    if (!reasonCheck.ok || !tagCheck.ok) {
      return c.json(
        { error: 'invalid_fields', message: 'Invalid reason or targetBattletag.' },
        400,
      );
    }

    let expiresAt: number | null = null;
    if (body.expiresAt !== undefined && body.expiresAt !== null) {
      if (typeof body.expiresAt !== 'number' || !Number.isFinite(body.expiresAt)) {
        return c.json(
          { error: 'invalid_expiry', message: 'expiresAt must be a timestamp in ms.' },
          400,
        );
      }
      expiresAt = Math.trunc(body.expiresAt);
    } else if (body.durationHours !== undefined && body.durationHours !== null) {
      if (
        typeof body.durationHours !== 'number' ||
        !Number.isFinite(body.durationHours) ||
        body.durationHours <= 0 ||
        body.durationHours > 87600
      ) {
        return c.json(
          {
            error: 'invalid_duration',
            message: 'durationHours must be a positive number.',
          },
          400,
        );
      }
      expiresAt = Date.now() + Math.round(body.durationHours * 3600 * 1000);
    }

    let targetBattletag = tagCheck.value ?? null;
    if (!targetBattletag) {
      const targetUser = await storage.getUserById(targetUserId);
      if (targetUser) targetBattletag = targetUser.battletag;
    }

    const moderation = await storage.createChatModeration({
      targetUserId,
      targetBattletag,
      action: body.action,
      reason: reasonCheck.value ?? null,
      issuedBy: auth.user.battletag,
      expiresAt,
    });
    await refreshModeratedChatSockets(targetUserId);
    return c.json({ moderation }, 201);
  });

  app.delete('/api/admin/moderations/:id', async (c) => {
    const auth = await requireAdminUser(c);
    if (auth instanceof Response) return auth;

    const revoked = await storage.revokeChatModeration(c.req.param('id'));
    if (!revoked) {
      return c.json(
        { error: 'not_found', message: 'Active moderation record not found.' },
        404,
      );
    }
    return c.json({ ok: true }, 200);
  });

  app.post('/api/admin/announcements', async (c) => {
    const auth = await requireAdminUser(c);
    if (auth instanceof Response) return auth;

    let body: {
      title?: unknown;
      body?: unknown;
      category?: unknown;
      pinned?: unknown;
    };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid_json', message: 'Invalid JSON body.' }, 400);
    }

    const titleCheck = validateOptionalText(body.title, 140);
    const bodyCheck = validateOptionalText(body.body, 2000, { allowNewlines: true });
    if (!titleCheck.ok || !titleCheck.value) {
      return c.json(
        {
          error: 'invalid_title',
          message: 'title must be a string between 1 and 140 characters.',
        },
        400,
      );
    }
    if (!bodyCheck.ok || !bodyCheck.value) {
      return c.json(
        {
          error: 'invalid_body',
          message: 'body must be a string between 1 and 2000 characters.',
        },
        400,
      );
    }

    let category: AnnouncementCategory = 'update';
    if (body.category !== undefined) {
      if (
        typeof body.category !== 'string' ||
        !(ANNOUNCEMENT_CATEGORIES as readonly string[]).includes(body.category)
      ) {
        return c.json(
          {
            error: 'invalid_category',
            message:
              'category must be one of: update, maintenance, market, community.',
          },
          400,
        );
      }
      category = body.category as AnnouncementCategory;
    }

    const announcement = await storage.createAnnouncement({
      title: titleCheck.value,
      body: bodyCheck.value,
      category,
      pinned: Boolean(body.pinned),
      authorBattletag: auth.user.battletag,
    });
    return c.json({ announcement }, 201);
  });

  app.delete('/api/admin/announcements/:id', async (c) => {
    const auth = await requireAdminUser(c);
    if (auth instanceof Response) return auth;

    const deleted = await storage.deleteAnnouncement(c.req.param('id'));
    if (!deleted) {
      return c.json(
        { error: 'not_found', message: 'Announcement not found.' },
        404,
      );
    }
    return c.json({ ok: true }, 200);
  });

  app.get('/api/admin/admins', async (c) => {
    const auth = await requireAdminUser(c, 'owner');
    if (auth instanceof Response) return auth;

    const admins = await storage.listAdmins();
    return c.json({ admins }, 200);
  });

  app.post('/api/admin/admins', async (c) => {
    const auth = await requireAdminUser(c, 'owner');
    if (auth instanceof Response) return auth;

    let body: { bnetId?: unknown; battletag?: unknown; role?: unknown };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid_json', message: 'Invalid JSON body.' }, 400);
    }

    const rawBnetId =
      typeof body.bnetId === 'string'
        ? body.bnetId.trim().replace(/^bnet:/i, '')
        : '';
    if (!rawBnetId || !/^[a-zA-Z0-9._-]{1,64}$/.test(rawBnetId)) {
      return c.json(
        {
          error: 'invalid_bnet_id',
          message: 'bnetId must be a valid non-empty Battle.net ID.',
        },
        400,
      );
    }

    if (body.role !== undefined && body.role !== 'admin') {
      return c.json(
        {
          error: 'invalid_role',
          message: 'Only role "admin" can be granted via the admin API.',
        },
        400,
      );
    }

    const tagCheck = validateOptionalText(body.battletag, 64);
    if (!tagCheck.ok) {
      return c.json(
        { error: 'invalid_battletag', message: 'Invalid battletag.' },
        400,
      );
    }

    let battletag = tagCheck.value;
    if (!battletag) {
      const existingUser = await storage.getUserById(`bnet:${rawBnetId}`);
      if (existingUser) {
        battletag = existingUser.battletag;
      }
    }
    if (!battletag) {
      return c.json(
        {
          error: 'missing_battletag',
          message:
            'battletag is required when granting admin to a user not yet in the database.',
        },
        400,
      );
    }

    const admin = await storage.grantAdmin({
      bnetId: rawBnetId,
      battletag,
      role: 'admin',
      grantedBy: auth.user.battletag,
    });
    return c.json({ admin }, 201);
  });

  app.delete('/api/admin/admins/:bnetId', async (c) => {
    const auth = await requireAdminUser(c, 'owner');
    if (auth instanceof Response) return auth;

    const bnetId = c.req.param('bnetId').trim().replace(/^bnet:/i, '');
    const existing = await storage.getAdminByBnetId(bnetId);
    if (!existing) {
      return c.json(
        { error: 'not_found', message: 'Admin user not found.' },
        404,
      );
    }
    if (existing.role === 'owner') {
      return c.json(
        {
          error: 'cannot_revoke_owner',
          message: 'The owner account cannot be revoked.',
        },
        403,
      );
    }
    const revoked = await storage.revokeAdmin(bnetId);
    if (!revoked) {
      return c.json(
        { error: 'not_found', message: 'Admin user not found.' },
        404,
      );
    }
    return c.json({ ok: true }, 200);
  });

  app.get('/api/admin/users', async (c) => {
    const auth = await requireAdminUser(c);
    if (auth instanceof Response) return auth;

    const limitCheck = parseOptionalLimitParam(c, 25, 100);
    if (!limitCheck.ok) return limitCheck.response;

    const q = c.req.query('q')?.trim() ?? '';
    const [users, admins] = await Promise.all([
      storage.searchUsers(q, limitCheck.limit),
      storage.listAdmins(),
    ]);
    const adminByBnetId = new Map(admins.map((a) => [a.bnetId, a]));

    const enriched = await Promise.all(
      users.map(async (u) => {
        const adminEntry = adminByBnetId.get(u.bnetId);
        const isBootstrap =
          bootstrapBnetIds.has(u.bnetId) ||
          bootstrapBattletags.has(u.battletag.toLowerCase());
        const adminRole: AdminRole | null =
          adminEntry?.role ??
          (isBootstrap ? (u.bnetId === '691826' ? 'owner' : 'admin') : null);
        const mod = await storage.getActiveChatModeration(u.id);
        return {
          id: u.id,
          bnetId: u.bnetId,
          battletag: u.battletag,
          region: u.region,
          createdAt: u.createdAt,
          updatedAt: u.updatedAt,
          isAdmin: Boolean(adminRole),
          adminRole,
          chatModeration: mod,
        };
      }),
    );

    return c.json({ users: enriched }, 200);
  });

  app.put('/api/admin/super/chat-tag', async (c) => {
    const auth = await requireAdminUser(c, 'owner');
    if (auth instanceof Response) return auth;

    let body: { enabled?: unknown; chatBadge?: unknown };
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return c.json(
          {
            error: 'invalid_json',
            message: 'Request body must be a JSON object.',
          },
          400,
        );
      }
      body = parsed as { enabled?: unknown; chatBadge?: unknown };
    } catch {
      return c.json(
        { error: 'invalid_json', message: 'Invalid JSON body.' },
        400,
      );
    }

    let nextBadge: 'blizz_gm' | null = null;
    if (typeof body.enabled === 'boolean') {
      nextBadge = body.enabled ? 'blizz_gm' : null;
    } else if (
      body.chatBadge === null ||
      (typeof body.chatBadge === 'string' && body.chatBadge.trim() === '')
    ) {
      nextBadge = null;
    } else if (isChatBadgeId(body.chatBadge)) {
      nextBadge = body.chatBadge;
    } else {
      return c.json(
        {
          error: 'invalid_chat_badge',
          message: 'Specify { enabled: boolean } or { chatBadge: "blizz_gm" | null }.',
        },
        400,
      );
    }

    const preferences = await storage.upsertUserPreferences(auth.user.id, {
      chatBadge: nextBadge,
    });
    return c.json(
      {
        ok: true,
        chatBadge: preferences.chatBadge ?? null,
        preferences,
      },
      200,
    );
  });

  app.get('/api/admin/super/connected', async (c) => {
    const auth = await requireAdminUser(c, 'owner');
    if (auth instanceof Response) return auth;

    if (!options.barrensChat) {
      const emptySnapshot: ConnectedUsersSnapshot = {
        generatedAt: Date.now(),
        totalConnections: 0,
        uniqueSignedIn: 0,
        bySurface: { azeroth: 0, classic: 0 },
        guests: { total: 0, azeroth: 0, classic: 0 },
        users: [],
      };
      return c.json({ ok: true, available: false, ...emptySnapshot }, 200);
    }

    let doRes: Response;
    try {
      doRes = await options.barrensChat.fetch(
        new Request('https://barrens-chat.internal/api/barrens-chat/connected', {
          headers: { 'X-MS-Internal-Admin': '1' },
        }),
      );
    } catch {
      return c.json(
        {
          error: 'presence_unavailable',
          message: 'Could not read live connected users.',
        },
        502,
      );
    }

    if (!doRes.ok) {
      return c.json(
        {
          error: 'presence_unavailable',
          message: 'Could not read live connected users.',
        },
        502,
      );
    }

    const snapshot = (await doRes.json()) as ConnectedUsersSnapshot;

    try {
      const activeMods = await storage.listChatModerations({
        activeOnly: true,
        limit: 200,
      });
      const modByUserId = new Map<
        string,
        { action: ChatModerationAction; reason: string | null }
      >();
      for (const mod of activeMods) {
        const prev = modByUserId.get(mod.targetUserId);
        if (!prev || (mod.action === 'ban' && prev.action !== 'ban')) {
          modByUserId.set(mod.targetUserId, {
            action: mod.action,
            reason: mod.reason,
          });
        }
      }

      for (const userEntry of snapshot.users) {
        const liveMod = modByUserId.get(userEntry.userId);
        if (liveMod) {
          userEntry.chatStatus = liveMod.action === 'ban' ? 'banned' : 'muted';
          userEntry.canPost = false;
          userEntry.blockReason =
            liveMod.reason ??
            (liveMod.action === 'ban'
              ? 'Banned from Barrens Chat.'
              : 'Muted in Barrens Chat.');
        } else if (
          userEntry.chatStatus === 'banned' ||
          userEntry.chatStatus === 'muted'
        ) {
          userEntry.chatStatus = userEntry.author ? 'active' : 'no_character';
          userEntry.canPost = Boolean(userEntry.author);
          userEntry.blockReason = userEntry.author
            ? null
            : 'Select an active character to speak in Barrens Chat.';
        }
      }
    } catch (err) {
      if (!(err instanceof PersistenceUnavailableError)) {
        throw err;
      }
    }

    return c.json({ ok: true, available: true, ...snapshot }, 200);
  });

  app.all('/api', (c) =>
    c.json(
      {
        error: 'not_found',
        message: `Unknown API route: ${c.req.path}`,
      },
      404,
    ),
  );

  app.all('/api/*', (c) =>
    c.json(
      {
        error: 'not_found',
        message: `Unknown API route: ${c.req.path}`,
      },
      404,
    ),
  );

  return app;
}
