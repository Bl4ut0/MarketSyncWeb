/**
 * Public dataset API (/api/v1/datasets and /api/v1/file): a list of the newest published
 * data files and a pass-through to read any of them from another site. Same keys and
 * rate limits as the price API.
 */
import type { Hono } from 'hono';
import { InvalidSnapshotPathError, proxyDatasetIndex, proxySnapshotBlock, readJsonResponse, type ProxyOptions } from '../proxy.js';
import { jsonResponse, resolveCaller, clientIpOf, type PriceApiDeps } from './priceApi.js';

interface IndexBlock {
  flavor?: string;
  region?: string;
  path?: string;
  timestamp?: number;
  items?: number;
  analytics?: { revision?: string; partitions?: Array<{ key: string; factions: string[] }> };
}

/** The newest capture of each game version and region, with the files that go with it. */
export function buildManifest(blocks: IndexBlock[], origin: string) {
  const newest = new Map<string, IndexBlock>();
  for (const block of blocks) {
    if (!block.flavor || !block.path || !block.items) continue;
    const key = `${block.flavor}|${block.region ?? 'us'}`;
    if ((block.timestamp ?? 0) >= (newest.get(key)?.timestamp ?? 0)) newest.set(key, block);
  }
  const url = (path: string) => `${origin}/api/v1/file?path=${path}`;
  return [...newest.values()].map((block) => {
    const flavor = block.flavor!;
    const region = block.region ?? 'us';
    const root = region === 'us' ? 'datasets' : `datasets/${region}`;
    const revision = block.analytics?.revision;
    return {
      flavor,
      region,
      timestamp: block.timestamp ?? 0,
      items: block.items!,
      markets: block.analytics?.partitions?.map(({ key, factions }) => ({ partition: key, factions })) ?? [],
      files: {
        capture: url(block.path!),
        catalog: url(`datasets/${flavor}/catalog.json`),
        recipes: url(`datasets/${flavor}/recipes.json`),
        vendor: url(`datasets/${flavor}/vendor.json`),
        history: url(`prices/v2/history/${flavor}/${region}/shard-{itemId % 16}.json`),
        timing: url(`${root}/timing/v1/${flavor}/{partition}/{faction}.json`),
        ...(revision ? { analytics: url(`${root}/analytics/v2/${flavor}/${revision}/{partition}/{faction}/{24|168|720}.json`) } : {}),
      },
    };
  });
}

export function registerDataApi(app: Hono, deps: PriceApiDeps, proxyOptions: (requestUrl: string) => ProxyOptions): void {
  const refuse = async (request: Request): Promise<Response | null> => {
    const caller = await resolveCaller(
      request.headers.get('authorization') ?? undefined,
      request.headers.get('x-api-key') ?? undefined,
      clientIpOf(request.headers),
      deps,
    );
    if (caller.ok) return null;
    return jsonResponse({ error: caller.error }, caller.status, caller.status === 429 ? { 'Retry-After': '60' } : {});
  };

  app.get('/api/v1/datasets', async (c) => {
    const refused = await refuse(c.req.raw);
    if (refused) return refused;
    const response = await proxyDatasetIndex(proxyOptions(c.req.url));
    if (!response.ok) return jsonResponse({ error: 'datasets_unavailable' }, 503);
    const index = await readJsonResponse<{ blocks?: IndexBlock[] }>(response);
    return jsonResponse({ datasets: buildManifest(index.blocks ?? [], new URL(c.req.url).origin) });
  });

  app.get('/api/v1/file', async (c) => {
    const refused = await refuse(c.req.raw);
    if (refused) return refused;
    try {
      const response = await proxySnapshotBlock(c.req.query('path'), proxyOptions(c.req.url));
      const headers = new Headers(response.headers);
      headers.set('Access-Control-Allow-Origin', '*');
      // A stored gzip body must pass through without being compressed again.
      const init: ResponseInit & { encodeBody?: 'manual' | 'automatic' } = {
        status: response.status,
        headers,
        ...(headers.has('content-encoding') ? { encodeBody: 'manual' as const } : {}),
      };
      return new Response(response.body, init);
    } catch (err) {
      if (err instanceof InvalidSnapshotPathError) return jsonResponse({ error: err.code }, 400);
      throw err;
    }
  });
}
