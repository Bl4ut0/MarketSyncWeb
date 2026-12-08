import type { DataBucket } from '../proxy.js';

/**
 * Hourly capture retention, run by the Worker's cron trigger (not GitHub Actions).
 *
 * Port of `retireCaptures()` in MarketSyncData/scripts/build-summaries.js plus the delete step
 * of scripts/r2-store.js. Keep the two in step. A capture is retired once it is older than the
 * retention window and its day has a stored daily summary (or it is simulated or pre-flavor,
 * which never get a summary). Its block is removed from the region's index.json.
 */

/** Daily at 03:20 UTC. The harvest runs at :05 and :35 and takes about 4 minutes, so this never overlaps it. */
export const RETENTION_CRON = '20 3 * * *';

/** Captures older than this are retired once summarised. */
export const HOURLY_RETENTION_DAYS = 365;

/** Dataset folders that hold an index.json (scripts/regions.json: us, eu, kr, tw). */
export const RETENTION_PREFIXES: readonly string[] = ['datasets', 'datasets/eu', 'datasets/kr', 'datasets/tw'];

const DAY_MS = 86_400_000;
const DELETE_BATCH = 1000;
const SAFE_KEY = /^datasets\/[A-Za-z0-9_./-]+\.json$/;

/** Same bucket the proxy reads, plus the writes retention needs. */
export interface RetentionBucket extends DataBucket {
  put(key: string, value: string): Promise<unknown>;
  delete(keys: string[]): Promise<unknown>;
}

interface CaptureBlock {
  flavor?: string;
  date?: string;
  path?: string;
  simulated?: boolean;
  [field: string]: unknown;
}

interface CaptureIndex {
  blocks?: CaptureBlock[];
  [field: string]: unknown;
}

export interface RetentionOptions {
  now?: Date;
  days?: number;
  prefixes?: readonly string[];
  dryRun?: boolean;
  log?: (message: string) => void;
}

export interface RetentionResult {
  retired: number;
  indexesRewritten: number;
  dryRun: boolean;
}

/** Reads an R2 JSON object, gunzipping it when the bytes are gzip (the harvest stores them gzipped). */
async function readJson<T>(bucket: RetentionBucket, key: string): Promise<T | null> {
  const object = await bucket.get(key);
  if (!object) return null;
  const raw = new Uint8Array(await new Response(object.body).arrayBuffer());
  const text =
    raw[0] === 0x1f && raw[1] === 0x8b
      ? await new Response(new Response(raw).body!.pipeThrough(new DecompressionStream('gzip'))).text()
      : new TextDecoder().decode(raw);
  return JSON.parse(text) as T;
}

/** Days covered by the daily summaries of one flavor in one region. */
async function summarisedDays(bucket: RetentionBucket, prefix: string, flavor: string): Promise<Set<string>> {
  const summary = await readJson<{ version?: number; daily?: unknown }>(
    bucket,
    `${prefix}/${flavor}/summary/index.json`,
  );
  if (summary?.version !== 1 || !Array.isArray(summary.daily)) return new Set();
  return new Set(summary.daily.filter((day): day is string => typeof day === 'string'));
}

/**
 * Retires old captures in every region. Deletes run before the index is rewritten: if a run
 * fails in between, the index still points at captures that are gone, and the next run cleans
 * it up. The other order would leave orphaned objects that no later run could find.
 */
export async function retireCaptures(
  bucket: RetentionBucket,
  options: RetentionOptions = {},
): Promise<RetentionResult> {
  const now = options.now ?? new Date();
  const days = options.days ?? HOURLY_RETENTION_DAYS;
  const dryRun = options.dryRun === true;
  const log = options.log ?? (() => {});
  const cutoff = new Date(now.getTime() - days * DAY_MS).toISOString().slice(0, 10);

  let retired = 0;
  let indexesRewritten = 0;

  for (const prefix of options.prefixes ?? RETENTION_PREFIXES) {
    const indexKey = `${prefix}/index.json`;
    const index = await readJson<CaptureIndex>(bucket, indexKey);
    if (!index || !Array.isArray(index.blocks)) continue;

    const summarised = new Map<string, Promise<Set<string>>>();
    const isSummarised = (flavor: string, date: string): Promise<boolean> => {
      if (!summarised.has(flavor)) summarised.set(flavor, summarisedDays(bucket, prefix, flavor));
      return summarised.get(flavor)!.then((days) => days.has(date));
    };

    const kept: CaptureBlock[] = [];
    const dead: string[] = [];
    for (const block of index.blocks) {
      const old = typeof block.date === 'string' && block.date < cutoff && typeof block.path === 'string';
      if (old && (block.simulated || !block.flavor || (await isSummarised(block.flavor!, block.date!)))) {
        dead.push(block.path!);
      } else {
        kept.push(block);
      }
    }
    if (!dead.length) continue;

    const unsafe = dead.filter((key) => !SAFE_KEY.test(key) || key.includes('..'));
    if (unsafe.length) {
      log(`[retention] ${prefix}: refusing, index lists keys outside datasets/: ${unsafe.slice(0, 3).join(', ')}`);
      continue;
    }

    if (dryRun) {
      log(`[retention] dry run ${prefix}: would retire ${dead.length} captures`);
    } else {
      for (let i = 0; i < dead.length; i += DELETE_BATCH) {
        await bucket.delete(dead.slice(i, i + DELETE_BATCH));
      }
      await bucket.put(indexKey, JSON.stringify({ ...index, blocks: kept }));
      indexesRewritten += 1;
    }
    retired += dead.length;
  }

  return { retired, indexesRewritten, dryRun };
}
