import { describe, expect, it } from 'vitest';
import {
  ANALYTICS_REPORT_KEY_RE,
  retireAnalyticsReports,
  type AnalyticsRetentionBucket,
  type ListedR2Object,
} from '../src/retention/analyticsRetention.js';

function jsonStream(value: unknown): ReadableStream {
  return new Response(JSON.stringify(value)).body!;
}

function makeFakeBucket(
  indexes: Record<string, unknown>,
  listed: ListedR2Object[],
  onDelete?: (keys: string[]) => void,
): AnalyticsRetentionBucket {
  const deleted: string[] = [];
  return {
    async get(key: string) {
      if (!(key in indexes)) return null;
      return { body: jsonStream(indexes[key]) };
    },
    async put() {
      // unused by analytics cleanup
    },
    async delete(keys: string[]) {
      deleted.push(...keys);
      onDelete?.(keys);
    },
    async list({ prefix, cursor, limit = 1000 }) {
      const start = cursor ? Number(cursor) : 0;
      const matching = listed.filter((obj) => obj.key.startsWith(prefix));
      const slice = matching.slice(start, start + limit);
      const next = start + limit;
      return {
        objects: slice,
        truncated: next < matching.length,
        cursor: next < matching.length ? String(next) : undefined,
      };
    },
  };
}

const VALID_INDEXES = (activeRev = 'revActive1234') => ({
  'datasets/index.json': { blocks: [{ flavor: 'forever', analytics: { revision: activeRev } }] },
  'datasets/eu/index.json': { blocks: [{ flavor: 'forever', analytics: { revision: 'revEuActive12' } }] },
  'datasets/kr/index.json': { blocks: [{ flavor: 'classic', analytics: { revision: 'revKrActive12' } }] },
  'datasets/tw/index.json': { blocks: [{ flavor: 'retail', analytics: { revision: 'revTwActive12' } }] },
});

describe('analyticsRetention', () => {
  const now = new Date('2026-12-22T03:20:00Z');
  const oldDate = new Date('2026-12-18T00:00:00Z'); // > 96h old
  const recentDate = new Date('2026-12-21T12:00:00Z'); // ~15h old

  it('strictly matches only datasets/analytics/v2 report keys', () => {
    expect(ANALYTICS_REPORT_KEY_RE.test('datasets/analytics/v2/forever/abc12345/pvp/Alliance/24.json')).toBe(true);
    expect(ANALYTICS_REPORT_KEY_RE.test('datasets/forever/2026-12-20/12-00.json')).toBe(false);
    expect(ANALYTICS_REPORT_KEY_RE.test('datasets/forever/summary/daily/2026-12-20.json')).toBe(false);
    expect(ANALYTICS_REPORT_KEY_RE.test('datasets/forever/catalog.json')).toBe(false);
    expect(ANALYTICS_REPORT_KEY_RE.test('prices/v2/forever/us/shard-0.json')).toBe(false);
  });

  it('aborts with zero deletions if any of the four regional indexes is missing or empty', async () => {
    const deleted: string[] = [];
    const incomplete = {
      ...VALID_INDEXES(),
      'datasets/tw/index.json': { blocks: [] },
    };
    const bucket = makeFakeBucket(
      incomplete,
      [{ key: 'datasets/analytics/v2/forever/revOld123456/pvp/Alliance/24.json', size: 1000, uploaded: oldDate }],
      (keys) => deleted.push(...keys),
    );
    const result = await retireAnalyticsReports(bucket, { now, dryRun: false });
    expect(result.abortedReason).toBe('missing_or_empty_index:datasets/tw/index.json');
    expect(result.deletedCount).toBe(0);
    expect(deleted).toEqual([]);
  });

  it('protects referenced revisions and whole revisions containing any recent file', async () => {
    const deleted: string[] = [];
    const listed: ListedR2Object[] = [
      // Referenced active revision (old timestamp, still protected)
      { key: 'datasets/analytics/v2/forever/revActive1234/pvp/Alliance/24.json', size: 500, uploaded: oldDate },
      // Unreferenced revision with one old + one recent file -> WHOLE revision protected
      { key: 'datasets/analytics/v2/forever/revMixed12345/pvp/Alliance/24.json', size: 500, uploaded: oldDate },
      { key: 'datasets/analytics/v2/forever/revMixed12345/pvp/Horde/24.json', size: 600, uploaded: recentDate },
      // Unreferenced old revision -> eligible for deletion
      { key: 'datasets/analytics/v2/forever/revOld123456/pvp/Alliance/24.json', size: 1200, uploaded: oldDate },
      { key: 'datasets/analytics/v2/forever/revOld123456/pvp/Horde/168.json', size: 800, uploaded: oldDate },
      // Unsafe / non-report key -> skipped
      { key: 'datasets/analytics/v2/manifest.json', size: 100, uploaded: oldDate },
    ];

    const bucket = makeFakeBucket(VALID_INDEXES(), listed, (keys) => deleted.push(...keys));

    // Dry run first: records exact counts/bytes without deleting
    const dry = await retireAnalyticsReports(bucket, { now });
    expect(dry.dryRun).toBe(true);
    expect(dry.scannedCount).toBe(6);
    expect(dry.protectedRevisions).toBe(2);
    expect(dry.candidateCount).toBe(2);
    expect(dry.candidateBytes).toBe(2000);
    expect(dry.deletedCount).toBe(0);
    expect(dry.skippedUnsafeKeys).toBe(1);
    expect(deleted).toEqual([]);

    // Live run: deletes ONLY the old unreferenced revision
    const live = await retireAnalyticsReports(bucket, { now, dryRun: false });
    expect(live.deletedCount).toBe(2);
    expect(live.deletedBytes).toBe(2000);
    expect(deleted).toEqual([
      'datasets/analytics/v2/forever/revOld123456/pvp/Alliance/24.json',
      'datasets/analytics/v2/forever/revOld123456/pvp/Horde/168.json',
    ]);
  });

  it('rechecks indexes before deleting and spares a revision that became referenced', async () => {
    let getCalls = 0;
    const deleted: string[] = [];
    const base = makeFakeBucket(
      VALID_INDEXES(),
      [{ key: 'datasets/analytics/v2/forever/revRace123456/pvp/Alliance/24.json', size: 900, uploaded: oldDate }],
      (keys) => deleted.push(...keys),
    );
    const racingBucket: AnalyticsRetentionBucket = {
      ...base,
      async get(key) {
        getCalls += 1;
        // On second pass (recheck), revRace123456 is now referenced!
        if (getCalls > 4 && key === 'datasets/index.json') {
          return { body: jsonStream({ blocks: [{ flavor: 'forever', analytics: { revision: 'revRace123456' } }] }) };
        }
        return base.get(key);
      },
    };
    const result = await retireAnalyticsReports(racingBucket, { now, dryRun: false });
    expect(result.candidateCount).toBe(1);
    expect(result.deletedCount).toBe(0);
    expect(deleted).toEqual([]);
  });
});
