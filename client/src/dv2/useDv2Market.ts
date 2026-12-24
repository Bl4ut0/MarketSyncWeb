import { useEffect, useMemo, useState } from 'react';
import {
  FLAVORS,
  parseDatasetIndex,
  type DatasetIndex,
  type FactionPartition,
  type FlavorId,
} from '@marketsync/shared';
import { fetchDatasetIndexRaw } from '../lib/api.js';
import { selectRecentBlocks, type MarketStats } from '../lib/marketStats.js';
import { snapshotClient, type SnapshotSummary } from '../lib/snapshotClient.js';

export interface Dv2MarketSelection {
  flavor: FlavorId;
  region: string;
  partitionKey: string;
  faction: FactionPartition;
}

/** Dataset index, the newest snapshot of the selected market and its 24h statistics. */
export function useDv2Market(selection: Dv2MarketSelection, wantsStats: boolean) {
  const { flavor, region } = selection;
  const [index, setIndex] = useState<DatasetIndex | null>(null);
  const [loaded, setLoaded] = useState<SnapshotSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const res = await fetchDatasetIndexRaw();
      if (!active) return;
      if (!res.ok || !res.data) {
        setError(res.error ?? 'index');
        return;
      }
      try {
        setIndex(parseDatasetIndex(res.data, { includeSimulated: true }));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'index');
      }
    };
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 5 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const flavorBlocks = useMemo(
    () => index?.blocks.filter((block) => block.flavor === flavor) ?? [],
    [index, flavor],
  );
  const regions = useMemo(() => {
    const found = [...new Set(flavorBlocks.map((block) => block.region))].sort();
    return found.length ? found : [region];
  }, [flavorBlocks, region]);
  const activeRegion = regions.includes(region) ? region : regions[0]!;
  const blocks = useMemo(
    () => flavorBlocks.filter((block) => block.region === activeRegion),
    [flavorBlocks, activeRegion],
  );
  const block = index?.latestLiveByFlavorRegion[flavor]?.[activeRegion] ??
    index?.latestByFlavorRegion[flavor]?.[activeRegion] ??
    index?.latestLiveByFlavor[flavor] ?? index?.latestByFlavor[flavor];
  const path = block?.path ?? '';

  useEffect(() => {
    if (!path) return;
    let active = true;
    setError(null);
    void snapshotClient.loadSnapshot(path, flavor)
      .then((summary) => { if (active) setLoaded(summary); })
      .catch((err: unknown) => { if (active) setError(err instanceof Error ? err.message : 'snapshot'); });
    return () => { active = false; };
  }, [path, flavor]);

  const summary = loaded?.path === path ? loaded : null;

  // The selected ruleset and faction, falling back to what this snapshot actually holds.
  const partitions = useMemo(() => {
    const list = new Map<string, string>();
    for (const known of FLAVORS[flavor].knownPartitions) {
      if (!known.region || known.region === activeRegion) list.set(known.slug, known.label);
    }
    for (const part of summary?.partitions ?? []) if (!list.has(part.key)) list.set(part.key, part.label);
    return [...list].map(([key, label]) => ({ key, label }));
  }, [flavor, activeRegion, summary]);
  const partition = summary?.partitions.find((p) => p.key === selection.partitionKey) ??
    summary?.partitions.find((p) => p.entryCount > 0);
  const partitionKey = partition?.key ?? selection.partitionKey;
  const factions = useMemo(
    () => [...new Set<FactionPartition>([...FLAVORS[flavor].defaultFactions, ...(partition?.factions ?? [])])],
    [flavor, partition],
  );
  const faction = factions.includes(selection.faction) ? selection.faction : (factions[0] ?? 'Alliance');

  // Sales speed and typical price come from the last day of scans, so only load them on demand.
  const statsKey = JSON.stringify([path, partitionKey, faction]);
  const [statsState, setStatsState] = useState<{ key: string; stats: MarketStats } | null>(null);
  const stats = statsState?.key === statsKey ? statsState.stats : null;
  useEffect(() => {
    if (!wantsStats || !block || !summary || statsState?.key === statsKey) return;
    const controller = new AbortController();
    const recent = selectRecentBlocks(blocks, block).map((b) => ({
      path: b.path, flavor: b.flavor, timestamp: b.timestamp, analyticsReady: b.analyticsReady,
    }));
    void snapshotClient.getMarketStats({ currentPath: path, flavor, blocks: recent, partitionKey, faction }, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setStatsState({ key: statsKey, stats: result.stats }); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [wantsStats, block, summary, blocks, path, flavor, partitionKey, faction, statsKey, statsState?.key]);

  return {
    blocks, block, path, summary, stats, error,
    regions, region: activeRegion, partitions, partitionKey, factions, faction, flavor,
    ready: Boolean(summary),
  };
}

export type Dv2Market = ReturnType<typeof useDv2Market>;
