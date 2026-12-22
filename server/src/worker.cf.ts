import { formatCharacterDisplayName } from '@marketsync/shared';
import { SESSION_COOKIE, createApp, parseEnvAllowlist } from './app.js';
import type { BnetOAuthConfig } from './auth/battlenet.js';
import {
  BarrensChatRoom,
  type CfDurableObjectNamespace,
  type CfDurableObjectStub,
} from './barrensChat.js';
import { evaluatePriceAlerts } from './notifications/evaluator.js';
import {
  RETENTION_CRON,
  retireCaptures,
  type RetentionBucket,
} from './retention/captureRetention.js';
import {
  retireAnalyticsReports,
  type AnalyticsRetentionBucket,
} from './retention/analyticsRetention.js';
import {
  createEmailAdapterFromEnv,
  resolvePublicBaseUrl,
} from './notifications/provider.js';
import {
  DEFAULT_DATA_BASE_URL,
  isLocalizedCatalogsEnabled,
  resolveEdgeCache,
  type CfExecutionContext,
} from './proxy.js';
import { D1StorageAdapter, type CfD1Database } from './storage/d1.js';
import { createD1ApiKeyStore, type RateLimiter } from './api/priceApi.js';

export { BarrensChatRoom };

export interface CfFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  MARKETSYNC_DATA_BASE_URL?: string;
  MARKETSYNC_LOCALIZED_CATALOGS?: string;
  MARKETSYNC_ALLOWED_ORIGINS?: string;
  MARKETSYNC_EVALUATE_KEY?: string;
  MARKETSYNC_ADMIN_BNET_IDS?: string;
  MARKETSYNC_ADMIN_BATTLETAGS?: string;
  ASSETS?: CfFetcher;
  /** R2 bucket with the datasets (binding added in wrangler.jsonc once the bucket exists). */
  DATA_BUCKET?: RetentionBucket & Partial<Pick<AnalyticsRetentionBucket, 'list'>>;
  /** Set to "1" to log what the capture retention cron would delete without deleting it. */
  RETENTION_DRY_RUN?: string;
  /** Set to "0" explicitly to enable deleting old unreferenced datasets/analytics/v2/ reports. Defaults to dry-run. */
  ANALYTICS_RETENTION_DRY_RUN?: string;
  /** Per-IP limit for keyless /api/v1 calls (ratelimits binding in wrangler.jsonc). */
  RL_PUBLIC?: RateLimiter;
  /** Per-key limit for /api/v1 calls with an API key. */
  RL_KEYED?: RateLimiter;
  BARRENS_CHAT?: CfDurableObjectNamespace;
  DB?: CfD1Database;
  BNET_CLIENT_ID?: string;
  BNET_CLIENT_SECRET?: string;
  BNET_REDIRECT_URI?: string;
  SESSION_SECRET?: string;
  EMAIL_PROVIDER?: string;
  EMAIL_FROM_ADDRESS?: string;
  EMAIL_FROM_NAME?: string;
  EMAIL_PUBLIC_BASE_URL?: string;
  BREVO_API_KEY?: string;
  EMAIL_WEBHOOK_URL?: string;
  EMAIL_WEBHOOK_TOKEN?: string;
  GITHUB_DISPATCH_TOKEN?: string;
}

function envToRecord(env: WorkerEnv): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string') {
      out[key] = value;
    }
  }
  return out;
}

function resolveWorkerOAuthConfig(env: WorkerEnv): BnetOAuthConfig | undefined {
  const clientId = env.BNET_CLIENT_ID?.trim();
  const clientSecret = env.BNET_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return undefined;
  return {
    clientId,
    clientSecret,
    redirectUri: env.BNET_REDIRECT_URI?.trim() || undefined,
  };
}

async function runFailoverCron(
  controller: { cron?: string },
  env: WorkerEnv,
): Promise<void> {
  const token = env.GITHUB_DISPATCH_TOKEN;
  if (!token) return;

  const now = new Date();
  const currentHourPrefix = now.toISOString().slice(0, 13); // YYYY-MM-DDTHH
  const currentDayPrefix = now.toISOString().slice(0, 10); // YYYY-MM-DD
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'MarketSync-Failover-Cron',
  };

  // :05 tick handles hourly failover, :35 tick handles daily failover so the two
  // GitHub workflows never push to master at the same moment.
  const isDailyTick = controller?.cron === '35 * * * *';
  const runsRes = isDailyTick
    ? ({ ok: false } as Response)
    : await fetch(
        'https://api.github.com/repos/Bl4ut0/MarketSyncData/actions/workflows/hourly-harvest.yml/runs?per_page=1',
        { headers },
      );
  let shouldDispatchHourly = !isDailyTick;
  if (runsRes.ok) {
    const data = (await runsRes.json()) as {
      workflow_runs?: Array<{ created_at?: string }>;
    };
    const latestCreated = data.workflow_runs?.[0]?.created_at ?? '';
    if (latestCreated.startsWith(currentHourPrefix)) {
      shouldDispatchHourly = false;
    }
  }

  if (shouldDispatchHourly) {
    await fetch(
      'https://api.github.com/repos/Bl4ut0/MarketSyncData/actions/workflows/hourly-harvest.yml/dispatches',
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: 'master' }),
      },
    );
  }

  // Daily failover for the Data packs workflow (scheduled 07:10 UTC). Waits until 09:00 so a
  // late GitHub schedule is not doubled, since each run uploads to CurseForge.
  if (isDailyTick && now.getUTCHours() >= 9) {
    const dailyRes = await fetch(
      'https://api.github.com/repos/Bl4ut0/MarketSyncData/actions/workflows/data-packs.yml/runs?per_page=1',
      { headers },
    );
    let shouldDispatchDaily = true;
    if (dailyRes.ok) {
      const data = (await dailyRes.json()) as {
        workflow_runs?: Array<{ created_at?: string }>;
      };
      const latestDaily = data.workflow_runs?.[0]?.created_at ?? '';
      if (latestDaily.startsWith(currentDayPrefix)) {
        shouldDispatchDaily = false;
      }
    }

    if (shouldDispatchDaily) {
      await fetch(
        'https://api.github.com/repos/Bl4ut0/MarketSyncData/actions/workflows/data-packs.yml/dispatches',
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ref: 'master' }),
        },
      );
    }
  }
}

async function runCaptureRetention(env: WorkerEnv): Promise<void> {
  if (!env.DATA_BUCKET) {
    console.error('Capture retention skipped: DATA_BUCKET is not bound');
    return;
  }
  const result = await retireCaptures(env.DATA_BUCKET, {
    dryRun: env.RETENTION_DRY_RUN === '1',
    log: (message) => console.log(message),
  });
  console.log(
    `[retention] ${result.dryRun ? 'dry run, ' : ''}${result.retired} captures retired, ${result.indexesRewritten} indexes rewritten`,
  );

  // Daily 72h analytics report cleanup (strictly datasets/analytics/v2/, dry-run unless explicitly set to "0").
  if (typeof env.DATA_BUCKET.list === 'function') {
    try {
      const analyticsResult = await retireAnalyticsReports(env.DATA_BUCKET as AnalyticsRetentionBucket, {
        dryRun: env.ANALYTICS_RETENTION_DRY_RUN !== '0',
        log: (message) => console.log(message),
      });
      if (analyticsResult.abortedReason) {
        console.error(`[analytics-retention] aborted: ${analyticsResult.abortedReason}`);
      }
    } catch (err) {
      console.error('Scheduled analytics report retention failed:', err);
    }
  } else {
    console.log('[analytics-retention] skipped: DATA_BUCKET.list is unavailable');
  }
}

function parseCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    if (trimmed.slice(0, eqIdx).trim() === name) {
      const rawVal = trimmed.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return null;
}

function stripSpoofedChatHeaders(headers: Headers): Headers {
  const clean = new Headers();
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (
      lower.startsWith('x-ms-chat-') ||
      lower.startsWith('x-ms-internal-')
    ) {
      return;
    }
    clean.append(key, value);
  });
  return clean;
}

function toBarrensFaction(
  raw?: string | null,
): 'alliance' | 'horde' | 'neutral' {
  if (raw === 'Alliance') return 'alliance';
  if (raw === 'Horde') return 'horde';
  return 'neutral';
}

async function handleBarrensChatRequest(
  request: Request,
  env: WorkerEnv,
  stub: CfDurableObjectStub,
): Promise<Response> {
  const url = new URL(request.url);
  const cleanHeaders = stripSpoofedChatHeaders(request.headers);
  const isPostMessages =
    request.method === 'POST' && url.pathname.endsWith('/messages');
  const isWebSocket =
    request.headers.get('Upgrade')?.toLowerCase() === 'websocket' ||
    url.pathname === '/api/barrens-chat/ws' ||
    url.pathname === '/api/presence/ws';

  if (isWebSocket || isPostMessages) {
    const sessionId = parseCookie(
      request.headers.get('cookie'),
      SESSION_COOKIE,
    );
    const storage = env.DB ? new D1StorageAdapter(env.DB) : null;
    const session =
      storage && sessionId ? await storage.getSession(sessionId) : null;
    const validSession =
      session && session.expiresAt > Date.now() ? session : null;
    const user =
      storage && validSession
        ? await storage.getUserById(validSession.userId)
        : null;

    if (!user) {
      if (isPostMessages) {
        return Response.json(
          {
            error: 'unauthorized',
            message: 'Log in with Battle.net to speak in Barrens Chat.',
          },
          { status: 401 },
        );
      }
      cleanHeaders.set('X-MS-Chat-Auth', '0');
      cleanHeaders.set('X-MS-Chat-CanPost', '0');
      cleanHeaders.set(
        'X-MS-Chat-BlockReason',
        'Log in with Battle.net and select an active character to speak in Barrens Chat.',
      );
    } else {
      const [prefs, chars, moderation, adminRecord] = await Promise.all([
        storage!.getUserPreferences(user.id),
        storage!.listUserCharacters(user.id),
        storage!.getActiveChatModeration(user.id),
        storage!.getAdminByBnetId(user.bnetId),
      ]);

      const bootstrapIds = new Set(
        parseEnvAllowlist(env.MARKETSYNC_ADMIN_BNET_IDS),
      );
      const bootstrapTags = new Set(
        parseEnvAllowlist(env.MARKETSYNC_ADMIN_BATTLETAGS).map((t) =>
          t.toLowerCase(),
        ),
      );
      const adminRole =
        adminRecord?.role ??
        (bootstrapIds.has(user.bnetId) ||
        bootstrapTags.has(user.battletag.toLowerCase())
          ? user.bnetId === '691826'
            ? 'owner'
            : 'admin'
          : null);
      const isAdmin = Boolean(adminRole);
      const chatBadge =
        adminRole === 'owner' && prefs?.chatBadge === 'blizz_gm'
          ? 'blizz_gm'
          : '';

      const activeChar = prefs?.activeCharacterId
        ? (chars.find((c) => c.id === prefs.activeCharacterId) ?? null)
        : null;

      cleanHeaders.set('X-MS-Chat-Auth', '1');
      cleanHeaders.set('X-MS-Chat-UserId', user.id);
      cleanHeaders.set('X-MS-Chat-BnetId', user.bnetId);
      cleanHeaders.set('X-MS-Chat-Battletag', user.battletag);
      cleanHeaders.set('X-MS-Chat-Admin', isAdmin ? '1' : '0');
      cleanHeaders.set('X-MS-Chat-Role', adminRole ?? '');
      cleanHeaders.set('X-MS-Chat-Badge', chatBadge);
      cleanHeaders.set(
        'X-MS-Chat-Status',
        moderation.banned
          ? 'banned'
          : moderation.muted
            ? 'muted'
            : !activeChar
              ? 'no_character'
              : 'active',
      );

      if (activeChar) {
        cleanHeaders.set(
          'X-MS-Chat-Author',
          formatCharacterDisplayName(activeChar),
        );
        cleanHeaders.set(
          'X-MS-Chat-Faction',
          toBarrensFaction(activeChar.faction),
        );
        cleanHeaders.set('X-MS-Chat-Flavor', activeChar.flavor);
      }

      if (moderation.banned || moderation.muted) {
        const blockReason = moderation.banned
          ? `Banned from Barrens Chat${moderation.reason ? `: ${moderation.reason}` : '.'}`
          : `Muted in Barrens Chat${moderation.expiresAt ? ` until ${new Date(moderation.expiresAt).toISOString()}` : ''}${moderation.reason ? `: ${moderation.reason}` : '.'}`;
        if (isPostMessages) {
          return Response.json(
            {
              error: moderation.banned ? 'chat_banned' : 'chat_muted',
              message: blockReason,
              expiresAt: moderation.expiresAt ?? null,
            },
            { status: 403 },
          );
        }
        cleanHeaders.set('X-MS-Chat-CanPost', '0');
        cleanHeaders.set('X-MS-Chat-BlockReason', blockReason);
      } else if (!activeChar) {
        const blockReason =
          'Select an active character to speak in Barrens Chat.';
        if (isPostMessages) {
          return Response.json(
            { error: 'no_active_character', message: blockReason },
            { status: 400 },
          );
        }
        cleanHeaders.set('X-MS-Chat-CanPost', '0');
        cleanHeaders.set('X-MS-Chat-BlockReason', blockReason);
      } else {
        cleanHeaders.set('X-MS-Chat-CanPost', '1');
      }
    }
  }

  return stub.fetch(new Request(request, { headers: cleanHeaders }));
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx: CfExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const barrensStub = env.BARRENS_CHAT
      ? env.BARRENS_CHAT.get(env.BARRENS_CHAT.idFromName('global'))
      : undefined;

    // Public real-time Barrens Chat & Classic Web presence (WebSocket + HTTP fallback via SQLite Durable Object)
    // Note: /api/barrens-chat/report is handled by app.fetch(request) with D1 + auth!
    if (
      url.pathname === '/api/presence/ws' ||
      (url.pathname !== '/api/barrens-chat/report' &&
        (url.pathname === '/api/barrens-chat' ||
          url.pathname.startsWith('/api/barrens-chat/')))
    ) {
      if (!barrensStub) {
        return Response.json(
          {
            error: 'barrens_chat_unavailable',
            message: 'Barrens Chat binding is not configured.',
          },
          { status: 503 },
        );
      }
      return handleBarrensChatRequest(request, env, barrensStub);
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const envRecord = envToRecord(env);
      const storage = env.DB ? new D1StorageAdapter(env.DB) : undefined;
      const emailAdapter = createEmailAdapterFromEnv(envRecord);
      const oauth = resolveWorkerOAuthConfig(env);

      const app = createApp({
        mode: 'cloudflare',
        version: '0.1.0',
        storage,
        emailAdapter,
        dataBaseUrl: env.MARKETSYNC_DATA_BASE_URL || DEFAULT_DATA_BASE_URL,
        dataBucket: env.DATA_BUCKET ?? null,
        priceApi: {
          prices: env.DATA_BUCKET ?? null,
          publicLimiter: env.RL_PUBLIC ?? null,
          keyLimiter: env.RL_KEYED ?? null,
          keys: env.DB ? createD1ApiKeyStore(env.DB) : null,
        },
        localizedCatalogs: isLocalizedCatalogsEnabled(env.MARKETSYNC_LOCALIZED_CATALOGS),
        publicBaseUrl: resolvePublicBaseUrl(envRecord),
        oauth,
        evaluateSecret: env.MARKETSYNC_EVALUATE_KEY,
        allowedOrigins: env.MARKETSYNC_ALLOWED_ORIGINS,
        edgeCache: resolveEdgeCache(),
        executionCtx: ctx,
        barrensChat: barrensStub,
        bootstrapAdminBnetIds: parseEnvAllowlist(env.MARKETSYNC_ADMIN_BNET_IDS),
        bootstrapAdminBattletags: parseEnvAllowlist(
          env.MARKETSYNC_ADMIN_BATTLETAGS,
        ),
      });
      return app.fetch(request);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response(
      JSON.stringify({
        error: 'not_found',
        message: 'Static client assets are not built or bound.',
      }),
      {
        status: 404,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
        },
      },
    );
  },

  async scheduled(
    controller: { cron?: string },
    env: WorkerEnv,
    ctx?: CfExecutionContext,
  ): Promise<void> {
    const runScheduledTasks = async () => {
      // The retention tick runs only retention. The failover and alert checks below run on the hourly ticks.
      if (controller.cron === RETENTION_CRON) {
        try {
          await runCaptureRetention(env);
        } catch (err) {
          console.error('Scheduled capture retention failed:', err);
        }
        return;
      }

      try {
        await runFailoverCron(controller, env);
      } catch (err) {
        console.error('Scheduled GitHub failover check failed:', err);
      }

      if (env.DB) {
        const envRecord = envToRecord(env);
        const storage = new D1StorageAdapter(env.DB);
        const emailAdapter = createEmailAdapterFromEnv(envRecord);
        try {
          await evaluatePriceAlerts({
            storage,
            emailAdapter,
            dataBaseUrl: env.MARKETSYNC_DATA_BASE_URL || DEFAULT_DATA_BASE_URL,
            dataBucket: env.DATA_BUCKET ?? null,
            publicBaseUrl: resolvePublicBaseUrl(envRecord),
          });
        } catch (err) {
          console.error('Scheduled price alert evaluation failed:', err);
        }
      }
    };

    if (ctx?.waitUntil) {
      ctx.waitUntil(runScheduledTasks());
    } else {
      await runScheduledTasks();
    }
  },
};
