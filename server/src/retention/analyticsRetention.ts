import { RETENTION_PREFIXES, type RetentionBucket } from './captureRetention.js';

/**
 * Daily 72-hour cleanup strictly for `datasets/analytics/v2/` report objects.
 *
 * Safety invariants:
 *  - Only lists and considers keys matching ANALYTICS_REPORT_KEY_RE under `datasets/analytics/v2/`.
 *    Never touches scans, summaries, catalogs, recipes, vendor files, timing reports, or prices.
 *  - Validates all four live regional indexes (`datasets`, `datasets/eu`, `datasets/kr`,
 *    `datasets/tw`). Aborts immediately with zero deletions if any index is missing, corrupt,
 *    or has an empty/invalid `blocks` array.
 *  - Protects every revision referenced by any block in any regional index.
 *  - Protects an entire revision if ANY object within it is newer than the retention window
 *    (or lacks a valid `uploaded` timestamp).
 *  - Rechecks all four regional indexes immediately before executing deletions.
 *  - Defaults to `dryRun: true` and always reports exact counts and bytes.
 */

export const ANALYTICS_PREFIX = 'datasets/analytics/v2/';
export const ANALYTICS_RETENTION_HOURS = 72;

const HOUR_MS = 3_600_000;
const DELETE_BATCH = 1000;
const LIST_LIMIT = 1000;

export const ANALYTICS_REPORT_KEY_RE =
  /^datasets\/analytics\/v2\/(forever|classic|classicEra|anniversary|retail)\/([A-Za-z0-9_-]{8,64})\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/(24|168|720)\.json$/;

export interface ListedR2Object {
  key: string;
  size?: number;
  uploaded?: Date | string | number;
}

export interface AnalyticsRetentionBucket extends RetentionBucket {
  list(options: { prefix: string; cursor?: string; limit?: number }): Promise<{
    objects: ListedR2Object[];
    truncated: boolean;
    cursor?: string;
  }>;
}

export interface AnalyticsRetentionOptions {
  now?: Date;
  hours?: number;
  prefixes?: readonly string[];
  /** Defaults to true for safety; pass false explicitly to delete. */
  dryRun?: boolean;
  log?: (message: string) => void;
}

export interface AnalyticsRetentionResult {
  dryRun: boolean;
  cutoffIso: string;
  scannedCount: number;
  scannedBytes: number;
  protectedRevisions: number;
  candidateCount: number;
  candidateBytes: number;
  deletedCount: number;
  deletedBytes: number;
  skippedUnsafeKeys: number;
  abortedReason?: string;
}

interface CaptureIndexBlock {
  flavor?: unknown;
  analytics?: { revision?: unknown } | null;
}

interface CaptureIndexDoc {
  blocks?: unknown;
}

async function readIndexJson(bucket: AnalyticsRetentionBucket, key: string): Promise<CaptureIndexDoc | null> {
  const object = await bucket.get(key);
  if (!object) return null;
  const raw = new Uint8Array(await new Response(object.body).arrayBuffer());
  const text =
    raw[0] === 0x1f && raw[1] === 0x8b
      ? await new Response(new Response(raw).body!.pipeThrough(new DecompressionStream('gzip'))).text()
      : new TextDecoder().decode(raw);
  return JSON.parse(text) as CaptureIndexDoc;
}

function parseUploadedMs(value: ListedR2Object['uploaded']): number | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 0 ? value : null;
  }
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

async function collectReferencedRevisions(
  bucket: AnalyticsRetentionBucket,
  prefixes: readonly string[],
): Promise<{ ok: true; revisions: Set<string>; flavorRevisions: Set<string> } | { ok: false; reason: string }> {
  const revisions = new Set<string>();
  const flavorRevisions = new Set<string>();

  for (const prefix of prefixes) {
    const indexKey = `${prefix}/index.json`;
    let doc: CaptureIndexDoc | null;
    try {
      doc = await readIndexJson(bucket, indexKey);
    } catch {
      return { ok: false, reason: `invalid_json:${indexKey}` };
    }
    if (!doc || !Array.isArray(doc.blocks) || doc.blocks.length === 0) {
      return { ok: false, reason: `missing_or_empty_index:${indexKey}` };
    }
    for (const rawBlock of doc.blocks) {
      const block = rawBlock as CaptureIndexBlock | null;
      if (!block || typeof block !== 'object') {
        return { ok: false, reason: `invalid_block:${indexKey}` };
      }
      const rev = block.analytics?.revision;
      if (typeof rev === 'string' && rev.trim().length > 0) {
        const cleanRev = rev.trim();
        revisions.add(cleanRev);
        if (typeof block.flavor === 'string' && block.flavor.trim().length > 0) {
          flavorRevisions.add(`${block.flavor.trim()}/${cleanRev}`);
        }
      }
    }
  }

  return { ok: true, revisions, flavorRevisions };
}

export async function retireAnalyticsReports(
  bucket: AnalyticsRetentionBucket,
  options: AnalyticsRetentionOptions = {},
): Promise<AnalyticsRetentionResult> {
  const now = options.now ?? new Date();
  const hours = options.hours ?? ANALYTICS_RETENTION_HOURS;
  const prefixes = options.prefixes ?? RETENTION_PREFIXES;
  const dryRun = options.dryRun !== false;
  const log = options.log ?? (() => {});
  const cutoffMs = now.getTime() - hours * HOUR_MS;
  const cutoffIso = new Date(cutoffMs).toISOString();

  const empty = (abortedReason?: string): AnalyticsRetentionResult => ({
    dryRun,
    cutoffIso,
    scannedCount: 0,
    scannedBytes: 0,
    protectedRevisions: 0,
    candidateCount: 0,
    candidateBytes: 0,
    deletedCount: 0,
    deletedBytes: 0,
    skippedUnsafeKeys: 0,
    ...(abortedReason ? { abortedReason } : {}),
  });

  // 1. Validate all four live regional indexes before listing or deleting anything.
  const initial = await collectReferencedRevisions(bucket, prefixes);
  if (!initial.ok) {
    log(`[analytics-retention] ABORTED before scan: ${initial.reason}`);
    return empty(initial.reason);
  }

  // 2. Paginate strictly under `datasets/analytics/v2/`.
  const byRevision = new Map<string, { revision: string; objects: Array<{ key: string; bytes: number }>; hasRecent: boolean }>();
  let scannedCount = 0;
  let scannedBytes = 0;
  let skippedUnsafeKeys = 0;
  let cursor: string | undefined;

  do {
    const page = await bucket.list({ prefix: ANALYTICS_PREFIX, cursor, limit: LIST_LIMIT });
    for (const obj of page.objects) {
      scannedCount += 1;
      const bytes = typeof obj.size === 'number' && Number.isFinite(obj.size) && obj.size > 0 ? obj.size : 0;
      scannedBytes += bytes;

      const match = ANALYTICS_REPORT_KEY_RE.exec(obj.key);
      if (!match || obj.key.includes('..')) {
        skippedUnsafeKeys += 1;
        continue;
      }

      const flavor = match[1]!;
      const revision = match[2]!;
      const revKey = `${flavor}/${revision}`;
      const uploadedMs = parseUploadedMs(obj.uploaded);
      const isRecent = uploadedMs === null || uploadedMs >= cutoffMs;

      let group = byRevision.get(revKey);
      if (!group) {
        group = { revision, objects: [], hasRecent: false };
        byRevision.set(revKey, group);
      }
      group.objects.push({ key: obj.key, bytes });
      if (isRecent) group.hasRecent = true;
    }
    cursor = page.truncated ? page.cursor : undefined;
    if (page.truncated && !cursor) {
      log('[analytics-retention] ABORTED: R2 list truncated without cursor');
      return {
        ...empty('truncated_without_cursor'),
        scannedCount,
        scannedBytes,
        skippedUnsafeKeys,
      };
    }
  } while (cursor);

  // 3. Determine candidates: only whole revisions that are unreferenced AND have zero recent files.
  const candidateRevisions: Array<[string, { revision: string; objects: Array<{ key: string; bytes: number }> }]> = [];
  let protectedRevisions = 0;

  for (const [revKey, group] of byRevision.entries()) {
    const isReferenced = initial.flavorRevisions.has(revKey) || initial.revisions.has(group.revision);
    if (isReferenced || group.hasRecent) {
      protectedRevisions += 1;
      continue;
    }
    candidateRevisions.push([revKey, group]);
  }

  let candidateCount = 0;
  let candidateBytes = 0;
  for (const [, group] of candidateRevisions) {
    for (const item of group.objects) {
      candidateCount += 1;
      candidateBytes += item.bytes;
    }
  }

  if (dryRun || candidateCount === 0) {
    log(
      `[analytics-retention] ${dryRun ? 'dry-run' : 'live'}: scanned=${scannedCount} (${scannedBytes} B), protectedRevs=${protectedRevisions}, candidates=${candidateCount} (${candidateBytes} B), skippedUnsafe=${skippedUnsafeKeys}`,
    );
    return {
      dryRun,
      cutoffIso,
      scannedCount,
      scannedBytes,
      protectedRevisions,
      candidateCount,
      candidateBytes,
      deletedCount: 0,
      deletedBytes: 0,
      skippedUnsafeKeys,
    };
  }

  // 4. Recheck all four regional indexes immediately before deleting.
  const recheck = await collectReferencedRevisions(bucket, prefixes);
  if (!recheck.ok) {
    log(`[analytics-retention] ABORTED before delete (recheck failed): ${recheck.reason}`);
    return {
      dryRun,
      cutoffIso,
      scannedCount,
      scannedBytes,
      protectedRevisions,
      candidateCount,
      candidateBytes,
      deletedCount: 0,
      deletedBytes: 0,
      skippedUnsafeKeys,
      abortedReason: `recheck_${recheck.reason}`,
    };
  }

  const finalKeys: Array<{ key: string; bytes: number }> = [];
  for (const [revKey, group] of candidateRevisions) {
    if (recheck.flavorRevisions.has(revKey) || recheck.revisions.has(group.revision)) {
      protectedRevisions += 1;
      continue;
    }
    for (const item of group.objects) {
      if (ANALYTICS_REPORT_KEY_RE.test(item.key) && !item.key.includes('..')) {
        finalKeys.push(item);
      }
    }
  }

  let deletedCount = 0;
  let deletedBytes = 0;
  for (let i = 0; i < finalKeys.length; i += DELETE_BATCH) {
    const batch = finalKeys.slice(i, i + DELETE_BATCH);
    await bucket.delete(batch.map((item) => item.key));
    deletedCount += batch.length;
    for (const item of batch) deletedBytes += item.bytes;
  }

  log(
    `[analytics-retention] deleted=${deletedCount} (${deletedBytes} B) of candidates=${candidateCount} (${candidateBytes} B), protectedRevs=${protectedRevisions}, skippedUnsafe=${skippedUnsafeKeys}`,
  );
  return {
    dryRun,
    cutoffIso,
    scannedCount,
    scannedBytes,
    protectedRevisions,
    candidateCount,
    candidateBytes,
    deletedCount,
    deletedBytes,
    skippedUnsafeKeys,
  };
}
