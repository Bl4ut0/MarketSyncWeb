import type { Hono } from 'hono';
import { isFlavorId } from '@marketsync/shared';
import { proxySnapshotBlock, type ProxyOptions } from '../proxy.js';

const VALID_REGIONS = new Set(['us', 'eu', 'kr', 'tw']);
const VALID_HOURS = new Set(['24', '168', '720']);
const REVISION_RE = /^[A-Za-z0-9_-]{8,64}$/;
const SEGMENT_RE = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * Aggregate-only in-memory telemetry for prepared analytics reports.
 * Zero user IDs, IPs, cookies, or item/market identifiers are recorded.
 */
export interface AnalyticsMetrics {
  hits: number;
  misses: number;
  errors: number;
  fallbacks: number;
  ageSecondsSum: number;
  ageSamples: number;
  startedAt: string;
}

export function createAnalyticsMetrics(): AnalyticsMetrics {
  return {
    hits: 0,
    misses: 0,
    errors: 0,
    fallbacks: 0,
    ageSecondsSum: 0,
    ageSamples: 0,
    startedAt: new Date().toISOString(),
  };
}

export function summarizeAnalyticsMetrics(metrics: AnalyticsMetrics) {
  return {
    hits: metrics.hits,
    misses: metrics.misses,
    errors: metrics.errors,
    fallbacks: metrics.fallbacks,
    avgAgeSeconds: metrics.ageSamples > 0 ? Math.round(metrics.ageSecondsSum / metrics.ageSamples) : null,
    ageSamples: metrics.ageSamples,
    startedAt: metrics.startedAt,
  };
}

function recordAge(metrics: AnalyticsMetrics, ageSeconds: unknown) {
  if (typeof ageSeconds === 'number' && Number.isFinite(ageSeconds) && ageSeconds >= 0 && ageSeconds <= 365 * 86_400) {
    metrics.ageSecondsSum += ageSeconds;
    metrics.ageSamples += 1;
  }
}

export function registerAnalyticsApi(
  app: Hono,
  getProxyOptions: (requestUrl: string) => ProxyOptions,
  metrics: AnalyticsMetrics = createAnalyticsMetrics(),
): AnalyticsMetrics {
  /**
   * Dedicated endpoint for prepared analytics reports.
   * Keeps `/api/datasets/snapshot` working unchanged for older clients.
   */
  app.get('/api/analytics/report', async (c) => {
    const flavor = c.req.query('flavor') ?? '';
    const region = c.req.query('region') ?? 'us';
    const revision = c.req.query('revision') ?? '';
    const partition = c.req.query('partition') ?? '';
    const faction = c.req.query('faction') ?? '';
    const hours = c.req.query('hours') ?? '';

    if (
      !isFlavorId(flavor) ||
      !VALID_REGIONS.has(region) ||
      !REVISION_RE.test(revision) ||
      !SEGMENT_RE.test(partition) ||
      !SEGMENT_RE.test(faction) ||
      !VALID_HOURS.has(hours) ||
      partition.includes('..') ||
      faction.includes('..')
    ) {
      return c.json({ error: 'invalid_analytics_params' }, 400);
    }

    const root = region === 'us' ? 'datasets' : `datasets/${region}`;
    const reportPath = `${root}/analytics/v2/${flavor}/${revision}/${partition}/${faction}/${hours}.json`;

    const response = await proxySnapshotBlock(reportPath, getProxyOptions(c.req.url));
    if (response.status === 200) {
      metrics.hits += 1;
    } else if (response.status === 404 || response.status === 204) {
      metrics.misses += 1;
    } else {
      metrics.errors += 1;
    }
    return response;
  });

  /**
   * Lightweight aggregate telemetry endpoint (no identifiers stored).
   * Accepts `{ event: 'hit' | 'miss' | 'fallback', ageSeconds?: number }`.
   */
  app.post('/api/analytics/telemetry', async (c) => {
    let body: unknown;
    try {
      const text = await c.req.text();
      if (text.length > 256) return c.body(null, 204);
      body = JSON.parse(text);
    } catch {
      return c.body(null, 204);
    }
    if (!body || typeof body !== 'object') return c.body(null, 204);
    const { event, ageSeconds } = body as { event?: unknown; ageSeconds?: unknown };
    if (event === 'hit') {
      metrics.hits += 1;
      recordAge(metrics, ageSeconds);
    } else if (event === 'miss') {
      metrics.misses += 1;
    } else if (event === 'fallback') {
      metrics.fallbacks += 1;
      recordAge(metrics, ageSeconds);
    }
    return c.body(null, 204);
  });

  /** Aggregate hit/miss/fallback counters only (no PII or identifiers). */
  app.get('/api/analytics/stats', (c) => {
    return c.json(summarizeAnalyticsMetrics(metrics), 200, {
      'Cache-Control': 'no-store',
    });
  });

  return metrics;
}
