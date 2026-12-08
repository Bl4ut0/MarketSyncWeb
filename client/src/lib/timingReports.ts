import { TIMING_REPORT_VERSION, type TimingReport } from './timingAnalytics.js';

/** Timing reports are one file per market (~1 MB each), so keep only the last few. */
const CACHE_SIZE = 6;
const reports = new Map<string, TimingReport | null>();
const pending = new Map<string, Promise<TimingReport | null>>();

/** Mirrors the path written by MarketSyncData/scripts/build-timing.js. */
export function timingReportPath(region: string, flavor: string, partition: string, faction: string): string {
  const root = region === 'us' ? 'datasets' : `datasets/${region}`;
  return `${root}/timing/v1/${flavor}/${partition}/${faction}.json`;
}

function remember(path: string, report: TimingReport | null): void {
  reports.delete(path);
  reports.set(path, report);
  if (reports.size > CACHE_SIZE) {
    const oldest = reports.keys().next().value;
    if (oldest !== undefined) reports.delete(oldest);
  }
}

/** The cached report for a market, or null when it has not been loaded (or none exists). */
export function getCachedTimingReport(
  region: string, flavor: string, partition: string, faction: string,
): TimingReport | null {
  return reports.get(timingReportPath(region, flavor, partition, faction)) ?? null;
}

/**
 * Loads the timing report for one market. Resolves to null when the backfill has not
 * produced it yet, which the UI shows as "no timing data yet".
 */
export async function loadTimingReport(
  region: string, flavor: string, partition: string, faction: string, signal: AbortSignal,
): Promise<TimingReport | null> {
  const path = timingReportPath(region, flavor, partition, faction);
  if (reports.has(path)) return reports.get(path) ?? null;
  let request = pending.get(path);
  if (!request) {
    request = (async () => {
      try {
        // Not tied to the caller's signal: the request is shared by every caller for this market.
        const response = await fetch(`/api/datasets/snapshot?path=${encodeURIComponent(path)}`, {
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) return null;
        const report = await response.json() as TimingReport;
        if (report?.version !== TIMING_REPORT_VERSION || typeof report.items !== 'object') return null;
        remember(path, report);
        return report;
      } catch {
        return null;
      } finally {
        pending.delete(path);
      }
    })();
    pending.set(path, request);
  }
  signal.throwIfAborted();
  return request;
}
