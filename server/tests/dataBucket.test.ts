import { describe, expect, it } from 'vitest';
import { DEFAULT_DATA_BASE_URL, proxySnapshotBlock, type DataBucket } from '../src/proxy.js';

function bucketWith(objects: Record<string, { text: string; encoding?: string }>): DataBucket & { keys: string[] } {
  const keys: string[] = [];
  return {
    keys,
    async get(key: string) {
      keys.push(key);
      const object = objects[key];
      if (!object) return null;
      return {
        body: new Response(object.text).body!,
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
});
