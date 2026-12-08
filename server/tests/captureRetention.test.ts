import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { retireCaptures, type RetentionBucket } from '../src/retention/captureRetention.js';

const NOW = new Date('2026-12-08T04:00:00Z');
const PREFIX = 'datasets/eu';

interface FakeBucket extends RetentionBucket {
  objects: Map<string, Uint8Array>;
  calls: Array<{ op: 'put' | 'delete'; keys: string[] }>;
}

function fakeBucket(initial: Record<string, string | Uint8Array> = {}): FakeBucket {
  const objects = new Map<string, Uint8Array>();
  for (const [key, value] of Object.entries(initial)) {
    objects.set(key, typeof value === 'string' ? new TextEncoder().encode(value) : value);
  }
  const calls: FakeBucket['calls'] = [];
  return {
    objects,
    calls,
    async get(key: string) {
      const bytes = objects.get(key);
      if (!bytes) return null;
      return { body: new Response(bytes).body! };
    },
    async put(key: string, value: string) {
      calls.push({ op: 'put', keys: [key] });
      objects.set(key, new TextEncoder().encode(value));
    },
    async delete(keys: string[]) {
      calls.push({ op: 'delete', keys: [...keys] });
      for (const key of keys) objects.delete(key);
    },
  };
}

function capturePath(flavor: string, date: string, hour: string) {
  return `${PREFIX}/${flavor}/${date}/${hour}-00.json`;
}

function readIndex(bucket: FakeBucket, prefix = PREFIX) {
  return JSON.parse(new TextDecoder().decode(bucket.objects.get(`${prefix}/index.json`)!));
}

function summaryFor(flavor: string, days: string[]) {
  return JSON.stringify({ version: 1, region: 'eu', flavor, daily: days, weekly: [] });
}

describe('capture retention', () => {
  it('retires old summarised captures and keeps old unsummarised and recent ones', async () => {
    const oldCovered = { flavor: 'forever', date: '2025-11-01', hour: '03', path: capturePath('forever', '2025-11-01', '03') };
    const oldUncovered = { flavor: 'forever', date: '2025-11-02', hour: '04', path: capturePath('forever', '2025-11-02', '04') };
    const recent = { flavor: 'forever', date: '2026-12-01', hour: '05', path: capturePath('forever', '2026-12-01', '05') };
    const bucket = fakeBucket({
      [`${PREFIX}/index.json`]: JSON.stringify({ blocks: [oldCovered, oldUncovered, recent], lastUpdated: 'x' }),
      [`${PREFIX}/forever/summary/index.json`]: summaryFor('forever', ['2025-11-01']),
      [oldCovered.path]: '{}',
      [oldUncovered.path]: '{}',
      [recent.path]: '{}',
    });

    const result = await retireCaptures(bucket, { now: NOW, prefixes: [PREFIX] });

    expect(result).toEqual({ retired: 1, indexesRewritten: 1, dryRun: false });
    expect(bucket.objects.has(oldCovered.path)).toBe(false);
    expect(bucket.objects.has(oldUncovered.path)).toBe(true);
    expect(bucket.objects.has(recent.path)).toBe(true);
    expect(readIndex(bucket, PREFIX)).toEqual({ blocks: [oldUncovered, recent], lastUpdated: 'x' });
  });

  it('retires simulated and pre-flavor blocks by age alone', async () => {
    const simulated = { flavor: 'forever', date: '2025-10-01', hour: '01', path: capturePath('forever', '2025-10-01', '01'), simulated: true };
    const preFlavor = { date: '2025-10-02', hour: '02', path: `${PREFIX}/2025-10-02/02-00.json` };
    const bucket = fakeBucket({
      [`${PREFIX}/index.json`]: JSON.stringify({ blocks: [simulated, preFlavor] }),
      [simulated.path]: '{}',
      [preFlavor.path]: '{}',
    });

    const result = await retireCaptures(bucket, { now: NOW, prefixes: [PREFIX] });

    expect(result.retired).toBe(2);
    expect(readIndex(bucket).blocks).toEqual([]);
  });

  it('does not write anything in a dry run', async () => {
    const old = { flavor: 'forever', date: '2025-11-01', hour: '03', path: capturePath('forever', '2025-11-01', '03') };
    const bucket = fakeBucket({
      [`${PREFIX}/index.json`]: JSON.stringify({ blocks: [old] }),
      [`${PREFIX}/forever/summary/index.json`]: summaryFor('forever', ['2025-11-01']),
      [old.path]: '{}',
    });
    const logs: string[] = [];

    const result = await retireCaptures(bucket, { now: NOW, prefixes: [PREFIX], dryRun: true, log: (m) => logs.push(m) });

    expect(result).toEqual({ retired: 1, indexesRewritten: 0, dryRun: true });
    expect(bucket.calls).toEqual([]);
    expect(bucket.objects.has(old.path)).toBe(true);
    expect(logs.join('\n')).toContain('would retire 1 captures');
  });

  it('deletes captures before rewriting the index', async () => {
    const old = { flavor: 'forever', date: '2025-11-01', hour: '03', path: capturePath('forever', '2025-11-01', '03') };
    const bucket = fakeBucket({
      [`${PREFIX}/index.json`]: JSON.stringify({ blocks: [old] }),
      [`${PREFIX}/forever/summary/index.json`]: summaryFor('forever', ['2025-11-01']),
      [old.path]: '{}',
    });

    await retireCaptures(bucket, { now: NOW, prefixes: [PREFIX] });

    expect(bucket.calls.map((call) => call.op)).toEqual(['delete', 'put']);
    expect(bucket.calls[0]?.keys).toEqual([old.path]);
  });

  it('deletes in batches of 1000 keys', async () => {
    const blocks = Array.from({ length: 2500 }, (_, i) => ({
      flavor: 'classic',
      date: '2025-11-01',
      hour: String(i).padStart(4, '0'),
      path: `${PREFIX}/classic/2025-11-01/${i}-00.json`,
      simulated: true,
    }));
    const bucket = fakeBucket({ [`${PREFIX}/index.json`]: JSON.stringify({ blocks }) });

    const result = await retireCaptures(bucket, { now: NOW, prefixes: [PREFIX] });

    const deletes = bucket.calls.filter((call) => call.op === 'delete');
    expect(result.retired).toBe(2500);
    expect(deletes.map((call) => call.keys.length)).toEqual([1000, 1000, 500]);
  });

  it('reads a gzipped index and leaves the region alone when it lists a key outside datasets/', async () => {
    const bad = { flavor: 'forever', date: '2025-11-01', hour: '03', path: 'secrets/forever.json', simulated: true };
    const bucket = fakeBucket({
      [`${PREFIX}/index.json`]: gzipSync(JSON.stringify({ blocks: [bad] })),
    });
    const logs: string[] = [];

    const result = await retireCaptures(bucket, { now: NOW, prefixes: [PREFIX], log: (m) => logs.push(m) });

    expect(result).toEqual({ retired: 0, indexesRewritten: 0, dryRun: false });
    expect(bucket.calls).toEqual([]);
    expect(logs.join('\n')).toContain('refusing');
  });

  it('skips a region with no index', async () => {
    const bucket = fakeBucket({});
    const result = await retireCaptures(bucket, { now: NOW, prefixes: [PREFIX] });
    expect(result).toEqual({ retired: 0, indexesRewritten: 0, dryRun: false });
  });
});
