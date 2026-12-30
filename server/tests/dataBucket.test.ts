import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DATA_BASE_URL,
  proxyDatasetIndex,
  proxySnapshotBlock,
  withStoredEncoding,
  type DataBucket,
  type EdgeCache,
} from '../src/proxy.js';

function bucketWith(objects: Record<string, { text?: string; bytes?: Uint8Array; encoding?: string }>): DataBucket & { keys: string[] } {
  const keys: string[] = [];
  return {
    keys,
    async get(key: string) {
      keys.push(key);
      const object = objects[key];
      if (!object) return null;
      return {
        body: new Response(object.bytes ?? object.text ?? '').body!,
        httpEtag: '"etag-1"',
        httpMetadata: object.encoding ? { contentEncoding: object.encoding } : undefined,
      };
    },
  };
}

const SNAPSHOT_PATH = 'datasets/forever/2026-12-06/03-00.json';

describe('dataset reads with an R2 bucket in front of GitHub', () => {
  it('serves the R2 object and never calls GitHub when the key exists', async () => {
    const bucket = bucketWith({ [SNAPSHOT_PATH]: { text: '{"from":"r2"}', encoding: 'gzip' } });
    let fetched = 0;
    const response = await proxySnapshotBlock(SNAPSHOT_PATH, {
      dataBucket: bucket,
      dataBaseUrl: DEFAULT_DATA_BASE_URL,
      edgeCache: null,
      fetchImpl: (async () => {
        fetched += 1;
        return new Response('{"from":"github"}');
      }) as typeof fetch,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ from: 'r2' });
    expect(response.headers.get('Content-Encoding')).toBe('gzip');
    expect(response.headers.get('ETag')).toBe('"etag-1"');
    expect(fetched).toBe(0);
    expect(bucket.keys).toEqual([SNAPSHOT_PATH]);
  });

  it('falls back to the GitHub base URL when the key is missing', async () => {
    const bucket = bucketWith({});
    let requestedUrl = '';
    const response = await proxySnapshotBlock(SNAPSHOT_PATH, {
      dataBucket: bucket,
      dataBaseUrl: DEFAULT_DATA_BASE_URL,
      edgeCache: null,
      fetchImpl: (async (url: string | URL | Request) => {
        requestedUrl = String(url);
        return new Response('{"from":"github"}');
      }) as typeof fetch,
    });
    expect(await response.json()).toEqual({ from: 'github' });
    expect(requestedUrl).toBe(`${DEFAULT_DATA_BASE_URL}/${SNAPSHOT_PATH}`);
  });

  it('falls back to GitHub when the bucket read throws', async () => {
    const broken: DataBucket = {
      async get() {
        throw new Error('r2 unavailable');
      },
    };
    const response = await proxySnapshotBlock(SNAPSHOT_PATH, {
      dataBucket: broken,
      dataBaseUrl: DEFAULT_DATA_BASE_URL,
      edgeCache: null,
      fetchImpl: (async () => new Response('{"from":"github"}')) as typeof fetch,
    });
    expect(await response.json()).toEqual({ from: 'github' });
  });

  it('keeps the existing behaviour with no bucket bound', async () => {
    const response = await proxySnapshotBlock(SNAPSHOT_PATH, {
      dataBucket: null,
      dataBaseUrl: DEFAULT_DATA_BASE_URL,
      edgeCache: null,
      fetchImpl: (async () => new Response('{"from":"github"}')) as typeof fetch,
    });
    expect(await response.json()).toEqual({ from: 'github' });
  });

  it('serves an edge cache hit of a gzipped R2 object with its stored encoding and bytes', async () => {
    const gz = gzipSync('{"from":"r2"}');
    const bucket = bucketWith({ [SNAPSHOT_PATH]: { bytes: gz, encoding: 'gzip' } });
    const store = new Map<string, Response>();
    const edgeCache: EdgeCache = {
      async match(req) {
        return store.get(typeof req === 'string' ? req : req.url)?.clone();
      },
      async put(req, res) {
        store.set(typeof req === 'string' ? req : req.url, res);
      },
    };
    const options = {
      dataBucket: bucket,
      dataBaseUrl: DEFAULT_DATA_BASE_URL,
      edgeCache,
      requestUrl: `https://example.test/api/datasets/snapshot?path=${SNAPSHOT_PATH}`,
      fetchImpl: (async () => new Response('{"from":"github"}')) as typeof fetch,
    };
    await (await proxySnapshotBlock(SNAPSHOT_PATH, options)).arrayBuffer();
    const [stored] = [...store.values()];
    if (!stored) throw new Error('Expected a cached snapshot response');
    expect(stored.headers.get('Content-Encoding')).toBeNull();
    expect(stored.headers.get('X-Stored-Encoding')).toBe('gzip');
    const hit = await proxySnapshotBlock(SNAPSHOT_PATH, options);
    expect(bucket.keys).toEqual([SNAPSHOT_PATH]);
    expect(hit.headers.get('Content-Encoding')).toBe('gzip');
    expect(hit.headers.get('X-Stored-Encoding')).toBeNull();
    expect(Buffer.from(await hit.arrayBuffer()).equals(gz)).toBe(true);
  });

  it('withStoredEncoding leaves unencoded responses untouched', () => {
    const plain = new Response('{}');
    expect(withStoredEncoding(plain)).toBe(plain);
    const encoded = new Response(gzipSync('{}'), { headers: { 'Content-Encoding': 'gzip', ETag: '"e"' } });
    const wrapped = withStoredEncoding(encoded);
    expect(wrapped).not.toBe(encoded);
    expect(wrapped.headers.get('Content-Encoding')).toBe('gzip');
    expect(wrapped.headers.get('ETag')).toBe('"e"');
  });

  it('decompresses gzipped R2 index objects inside proxyDatasetIndex', async () => {
    const usIndex = JSON.stringify({
      lastUpdated: '2026-12-07T10:00:00.000Z',
      blocks: [{ flavor: 'retail', date: '2026-12-07', hour: '10', path: 'datasets/retail/2026-12-07/10-00.json', timestamp: 1796637600, items: 100, volume: 500 }],
    });
    const euIndex = JSON.stringify({
      lastUpdated: '2026-12-07T10:05:00.000Z',
      blocks: [{ flavor: 'retail', date: '2026-12-07', hour: '10', path: 'datasets/eu/retail/2026-12-07/10-00.json', timestamp: 1796637600, items: 90, volume: 400 }],
    });
    const bucket = bucketWith({
      'datasets/index.json': { bytes: gzipSync(usIndex), encoding: 'gzip' },
      'datasets/eu/index.json': { bytes: gzipSync(euIndex), encoding: 'gzip' },
    });
    const response = await proxyDatasetIndex({
      dataBucket: bucket,
      dataBaseUrl: DEFAULT_DATA_BASE_URL,
      edgeCache: null,
      fetchImpl: (async () => new Response('Not found', { status: 404 })) as typeof fetch,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { lastUpdated: string; blocks: Array<{ region: string; path: string }> };
    expect(body.lastUpdated).toBe('2026-12-07T10:05:00.000Z');
    expect(body.blocks.map((b) => `${b.region}:${b.path}`)).toEqual([
      'us:datasets/retail/2026-12-07/10-00.json',
      'eu:datasets/eu/retail/2026-12-07/10-00.json',
    ]);
  });
});
