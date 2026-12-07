import {
  MAX_COPPER,
  computeSoldPerDayFromSeries,
  getFlavorConfig,
  isAlertCondition,
  normalizeFaction,
  normalizeItemKey,
  normalizePartitionKey,
  normalizeSnapshot,
  parseDatasetIndex,
  resolveItemMetadata,
  type AlertCondition,
  type AlertRule,
  type DatasetBlockMeta,
  type FactionPartition,
  type FlavorId,
  type LinkedCharacter,
  type NormalizedAuctionEntry,
  type NormalizedPartition,
  type NormalizedSnapshot,
  type NotificationItem,
  type SoldPerDaySeriesPoint,
} from '@marketsync/shared';
import {
  normalizeBaseUrl,
  readJsonResponse,
  validateSnapshotPath,
  type DataBucket,
} from '../proxy.js';
import type { StorageAdapter } from '../storage/types.js';
import type { EmailAdapter } from './email.js';
import { renderAlertEmail } from './templates.js';

const SALES_WINDOW_HOURS = 24;
const SALES_WINDOW_JITTER_SEC = 600;

export interface EvalLogger {
  debug?(message: string, meta?: Record<string, unknown>): void;
  info?(message: string, meta?: Record<string, unknown>): void;
  warn?(message: string, meta?: Record<string, unknown>): void;
  error?(message: string, meta?: Record<string, unknown>): void;
}

function clampObservedCopper(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const truncated = Math.trunc(value);
  if (truncated < 0) return 0;
  if (truncated > MAX_COPPER) return MAX_COPPER;
  return truncated;
}

interface SnapshotEntryMatch {
  partition: NormalizedPartition;
  normFaction: FactionPartition;
  entry: NormalizedAuctionEntry;
}

function findEntryInSnapshot(
  snapshot: NormalizedSnapshot,
  flavor: FlavorId,
  partitionKey: string,
  faction: FactionPartition,
  itemKey: string,
): SnapshotEntryMatch | null {
  const normPartition = normalizePartitionKey(flavor, partitionKey).key;
  const partition =
    snapshot.partitions[normPartition] ?? snapshot.partitions[partitionKey];
  if (!partition) return null;

  const normFaction = normalizeFaction(faction);
  const factionItems =
    partition.factions[normFaction] ?? partition.factions[faction];
  if (!factionItems) return null;

  const normItemKey = normalizeItemKey(itemKey).canonicalKey;
  const entry = factionItems[normItemKey] ?? factionItems[itemKey];
  if (!entry) return null;

  return { partition, normFaction, entry };
}

function selectPriorBlocks(
  blocks: readonly DatasetBlockMeta[],
  flavor: FlavorId,
  excludePath: string,
  anchorTimestamp: number,
  simulated: boolean,
): DatasetBlockMeta[] {
  if (!Number.isFinite(anchorTimestamp) || anchorTimestamp <= 0) {
    return [];
  }

  const earliest =
    anchorTimestamp - (SALES_WINDOW_HOURS * 3600 + SALES_WINDOW_JITTER_SEC);
  const byHour = new Map<string, DatasetBlockMeta>();

  for (const block of blocks) {
    if (block.flavor !== flavor || block.simulated !== simulated) continue;
    if (block.path === excludePath) continue;
    if (block.timestamp < earliest || block.timestamp >= anchorTimestamp) continue;

    const slot = `${block.date}/${block.hour}`;
    const existing = byHour.get(slot);
    if (
      !existing ||
      block.timestamp > existing.timestamp ||
      (block.timestamp === existing.timestamp &&
        existing.isLegacyPath &&
        !block.isLegacyPath)
    ) {
      byHour.set(slot, block);
    }
  }

  return Array.from(byHour.values())
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, SALES_WINDOW_HOURS);
}

interface EvaluatedConditionResult {
  matches: boolean;
  condition: AlertCondition;
  observedPriceCopper: number;
  thresholdPriceCopper: number;
  observedValue: number;
  thresholdValue: number;
  deltaQty: number | null;
  soldPerDay: number | null;
  shelfDays: number | null;
}

async function evaluateRuleCondition(
  rule: AlertRule,
  flavor: FlavorId,
  entry: NormalizedAuctionEntry,
  snapshot: NormalizedSnapshot,
  getRecentSnapshots: () => Promise<NormalizedSnapshot[]>,
): Promise<EvaluatedConditionResult> {
  const condition: AlertCondition = isAlertCondition(rule.condition)
    ? rule.condition
    : 'below';
  const thresholdValue =
    rule.thresholdValue || rule.thresholdCopper || rule.maxPriceCopper;
  const observedPriceCopper = clampObservedCopper(entry.minPrice);
  const thresholdPriceCopper = clampObservedCopper(
    condition === 'below' || condition === 'above'
      ? thresholdValue
      : (rule.maxPriceCopper ?? 0),
  );

  switch (condition) {
    case 'below':
      return {
        matches:
          Number.isFinite(entry.minPrice) &&
          entry.minPrice > 0 &&
          entry.minPrice <= thresholdValue,
        condition,
        observedPriceCopper,
        thresholdPriceCopper,
        observedValue: observedPriceCopper,
        thresholdValue,
        deltaQty: null,
        soldPerDay: null,
        shelfDays: null,
      };

    case 'above':
      return {
        matches:
          Number.isFinite(entry.minPrice) && entry.minPrice >= thresholdValue,
        condition,
        observedPriceCopper,
        thresholdPriceCopper,
        observedValue: observedPriceCopper,
        thresholdValue,
        deltaQty: null,
        soldPerDay: null,
        shelfDays: null,
      };

    case 'qty_below': {
      const observedQty = Number.isFinite(entry.totalQty)
        ? Math.max(0, Math.trunc(entry.totalQty))
        : 0;
      return {
        matches:
          Number.isFinite(entry.totalQty) && entry.totalQty <= thresholdValue,
        condition,
        observedPriceCopper,
        thresholdPriceCopper,
        observedValue: observedQty,
        thresholdValue,
        deltaQty: null,
        soldPerDay: null,
        shelfDays: null,
      };
    }

    case 'qty_above': {
      const observedQty = Number.isFinite(entry.totalQty)
        ? Math.max(0, Math.trunc(entry.totalQty))
        : 0;
      return {
        matches:
          Number.isFinite(entry.totalQty) && entry.totalQty >= thresholdValue,
        condition,
        observedPriceCopper,
        thresholdPriceCopper,
        observedValue: observedQty,
        thresholdValue,
        deltaQty: null,
        soldPerDay: null,
        shelfDays: null,
      };
    }

    case 'sales_above': {
      const snapshots = await getRecentSnapshots();
      const observations: SoldPerDaySeriesPoint[] = snapshots.map((snap) => {
        const match = findEntryInSnapshot(
          snap,
          flavor,
          rule.partitionKey,
          rule.faction,
          rule.itemKey,
        );
        if (!match || !Number.isFinite(match.entry.totalQty)) {
          return { timestamp: snap.timestamp, totalQty: 0, present: false };
        }
        return {
          timestamp: snap.timestamp,
          totalQty: match.entry.totalQty,
          present: true,
        };
      });

      const stats = computeSoldPerDayFromSeries(observations);
      const soldPerDay = stats.soldPerDay;
      return {
        matches: soldPerDay !== null && soldPerDay >= thresholdValue,
        condition,
        observedPriceCopper,
        thresholdPriceCopper,
        observedValue: soldPerDay ?? 0,
        thresholdValue,
        deltaQty: stats.deltaQty,
        soldPerDay,
        shelfDays: stats.shelfDays,
      };
    }
  }
}

export interface EvaluateAlertsOptions {
  storage: StorageAdapter;
  emailAdapter: EmailAdapter;
  dataBaseUrl?: string;
  dataBucket?: DataBucket | null;
  fetchImpl?: typeof fetch;
  flavor?: FlavorId;
  snapshotPath?: string;
  userId?: string;
  publicBaseUrl?: string;
  logger?: EvalLogger;
}

export interface EvaluateAlertsResult {
  evaluatedFlavors: FlavorId[];
  evaluatedSnapshots: string[];
  triggeredCount: number;
  emailedCount: number;
  skippedDuplicateCount: number;
  notifications: NotificationItem[];
}

export async function evaluatePriceAlerts(
  options: EvaluateAlertsOptions,
): Promise<EvaluateAlertsResult> {
  const { storage, emailAdapter } = options;
  const fetchFn = options.fetchImpl ?? fetch;
  const baseUrl = normalizeBaseUrl(options.dataBaseUrl);

  let rules = await storage.listEnabledAlerts(options.flavor);
  if (options.userId) {
    rules = rules.filter((r) => r.userId === options.userId);
  }

  if (rules.length === 0) {
    return {
      evaluatedFlavors: [],
      evaluatedSnapshots: [],
      triggeredCount: 0,
      emailedCount: 0,
      skippedDuplicateCount: 0,
      notifications: [],
    };
  }

  const rulesByFlavor = new Map<FlavorId, AlertRule[]>();
  for (const rule of rules) {
    const existing = rulesByFlavor.get(rule.flavor) ?? [];
    existing.push(rule);
    rulesByFlavor.set(rule.flavor, existing);
  }

  const readDatasetJson = async (key: string): Promise<{ ok: boolean; status: number; data?: unknown }> => {
    if (options.dataBucket) {
      try {
        const obj = await options.dataBucket.get(key);
        if (obj) {
          return { ok: true, status: 200, data: await readJsonResponse(new Response(obj.body)) };
        }
      } catch {
        // Fall through to GitHub base URL.
      }
    }
    const res = await fetchFn(`${baseUrl}/${key}`);
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, status: res.status, data: await readJsonResponse(res) };
  };

  const indexResult = await readDatasetJson('datasets/index.json');
  if (!indexResult.ok) {
    throw new Error(`Failed to fetch dataset index: HTTP ${indexResult.status}`);
  }
  const rawIndex = indexResult.data;
  const datasetIndex = parseDatasetIndex(rawIndex, { includeSimulated: false });

  const evaluatedFlavors: FlavorId[] = [];
  const evaluatedSnapshots: string[] = [];
  const notifications: NotificationItem[] = [];
  const userCharsCache = new Map<string, LinkedCharacter[]>();
  let triggeredCount = 0;
  let emailedCount = 0;
  let skippedDuplicateCount = 0;

  for (const [flavor, flavorRules] of rulesByFlavor.entries()) {
    const scopeKey = options.userId ?? '__global__';
    const explicitPath = options.snapshotPath
      ? validateSnapshotPath(options.snapshotPath)
      : undefined;
    const targetBlock = explicitPath
      ? datasetIndex.blocks.find((b) => b.path === explicitPath) ?? {
          path: explicitPath,
          timestamp: 0,
        }
      : datasetIndex.latestLiveByFlavor[flavor] ??
        datasetIndex.latestByFlavor[flavor];

    if (!targetBlock) continue;

    const cursor = await storage.getSnapshotCursor(flavor, scopeKey);
    if (
      !explicitPath &&
      cursor &&
      cursor.snapshotTimestamp >= targetBlock.timestamp &&
      cursor.snapshotPath === targetBlock.path &&
      flavorRules.every((r) => r.updatedAt <= cursor.evaluatedAt)
    ) {
      continue;
    }

    const snapPath = validateSnapshotPath(targetBlock.path);
    const snapResult = await readDatasetJson(snapPath);
    if (!snapResult.ok) {
      throw new Error(
        `Failed to fetch snapshot "${snapPath}": HTTP ${snapResult.status}`,
      );
    }
    const rawSnapshot = snapResult.data;
    const snapshot = normalizeSnapshot(rawSnapshot, flavor);

    evaluatedFlavors.push(flavor);
    evaluatedSnapshots.push(snapPath);

    const anchorTimestamp = snapshot.timestamp || targetBlock.timestamp;
    const priorBlocks = selectPriorBlocks(
      datasetIndex.blocks,
      flavor,
      snapPath,
      anchorTimestamp,
      snapshot.simulated,
    );
    const snapshotCache = new Map<string, NormalizedSnapshot>([
      [snapPath, snapshot],
    ]);

    const loadHistoricalSnapshot = async (
      blockPath: string,
    ): Promise<NormalizedSnapshot | null> => {
      const validPath = validateSnapshotPath(blockPath);
      const cached = snapshotCache.get(validPath);
      if (cached) return cached;

      try {
        const res = await readDatasetJson(validPath);
        if (!res.ok) {
          options.logger?.warn?.('Skipping unreadable historical snapshot', {
            flavor,
            path: validPath,
            status: res.status,
          });
          return null;
        }
        const normalized = normalizeSnapshot(res.data, flavor);
        snapshotCache.set(validPath, normalized);
        return normalized;
      } catch (err) {
        options.logger?.warn?.('Failed loading historical snapshot', {
          flavor,
          path: validPath,
          error: err instanceof Error ? err.message : String(err),
        });
        return null;
      }
    };

    let recentSnapshotsPromise: Promise<NormalizedSnapshot[]> | null = null;
    const getRecentSnapshots = (): Promise<NormalizedSnapshot[]> => {
      if (!recentSnapshotsPromise) {
        recentSnapshotsPromise = (async () => {
          const loaded = await Promise.all(
            priorBlocks.map((b) => loadHistoricalSnapshot(b.path)),
          );
          const chronological = loaded
            .filter((s): s is NormalizedSnapshot => s !== null)
            .sort((a, b) => a.timestamp - b.timestamp);
          chronological.push(snapshot);
          return chronological;
        })();
      }
      return recentSnapshotsPromise;
    };

    let prevSnapshotPromise: Promise<NormalizedSnapshot | null> | null = null;
    const getPreviousSnapshot = async (): Promise<NormalizedSnapshot | null> => {
      if (recentSnapshotsPromise) {
        const series = await recentSnapshotsPromise;
        return series.length >= 2 ? (series[series.length - 2] ?? null) : null;
      }
      if (!prevSnapshotPromise) {
        const prevBlock = priorBlocks[0];
        prevSnapshotPromise = prevBlock
          ? loadHistoricalSnapshot(prevBlock.path)
          : Promise.resolve(null);
      }
      return prevSnapshotPromise;
    };

    for (const rule of flavorRules) {
      const match = findEntryInSnapshot(
        snapshot,
        flavor,
        rule.partitionKey,
        rule.faction,
        rule.itemKey,
      );
      if (!match) continue;

      const { partition, normFaction, entry } = match;
      const evaluated = await evaluateRuleCondition(
        rule,
        flavor,
        entry,
        snapshot,
        getRecentSnapshots,
      );
      if (!evaluated.matches) {
        continue;
      }

      const alreadyNotified = await storage.hasNotificationForSnapshot(
        rule.id,
        snapshot.timestamp,
      );
      if (alreadyNotified) {
        skippedDuplicateCount += 1;
        continue;
      }

      const meta = resolveItemMetadata(entry.itemKey, flavor);
      const user = await storage.getUserById(rule.userId);
      const wantOnsite =
        (user?.onSiteEnabled ?? true) && rule.notifyOnsite !== false;
      const wantEmail = Boolean(
        rule.emailEnabled &&
          user?.emailEnabled &&
          user.notificationEmail &&
          emailAdapter.configured,
      );

      if (!wantOnsite && !wantEmail) {
        continue;
      }

      let deltaQty = evaluated.deltaQty;
      if (
        deltaQty === null &&
        (evaluated.condition === 'qty_below' ||
          evaluated.condition === 'qty_above')
      ) {
        const prevSnapshot = await getPreviousSnapshot();
        if (prevSnapshot) {
          const prevMatch = findEntryInSnapshot(
            prevSnapshot,
            flavor,
            rule.partitionKey,
            rule.faction,
            rule.itemKey,
          );
          if (prevMatch && Number.isFinite(prevMatch.entry.totalQty)) {
            deltaQty = entry.totalQty - prevMatch.entry.totalQty;
          }
        }
      }

      let created: NotificationItem | null = null;
      if (wantOnsite) {
        try {
          created = await storage.createNotificationIfAbsent({
            userId: rule.userId,
            alertRuleId: rule.id,
            flavor,
            partitionKey: partition.key,
            faction: normFaction,
            itemKey: entry.itemKey,
            itemName: meta.name,
            observedPriceCopper: evaluated.observedPriceCopper,
            thresholdPriceCopper: evaluated.thresholdPriceCopper,
            condition: evaluated.condition,
            observedValue: evaluated.observedValue,
            thresholdValue: evaluated.thresholdValue,
            ...(deltaQty !== null ? { deltaQty } : {}),
            ...(evaluated.soldPerDay !== null
              ? { soldPerDay: evaluated.soldPerDay }
              : {}),
            ...(rule.urgent !== undefined
              ? { urgent: Boolean(rule.urgent) }
              : {}),
            snapshotTimestamp: snapshot.timestamp,
            read: false,
            emailed: false,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (/unique constraint|constraint_unique/i.test(msg)) {
            skippedDuplicateCount += 1;
            continue;
          }
          throw err;
        }

        if (!created) {
          skippedDuplicateCount += 1;
          continue;
        }
      }

      triggeredCount += 1;

      if (wantEmail && user?.notificationEmail) {
        let matchedCharacter: LinkedCharacter | undefined;
        if (rule.characterId) {
          let chars = userCharsCache.get(rule.userId);
          if (!chars) {
            try {
              chars = await storage.listUserCharacters(rule.userId);
            } catch {
              chars = [];
            }
            userCharsCache.set(rule.userId, chars);
          }
          matchedCharacter = chars.find((c) => c.id === rule.characterId);
        }
        let userPrefs: { language?: string | null } | null = null;
        try {
          userPrefs = await storage.getUserPreferences(rule.userId);
        } catch {
          userPrefs = null;
        }

        const rendered = renderAlertEmail({
          condition: evaluated.condition,
          urgent: Boolean(rule.urgent),
          ...(userPrefs?.language && userPrefs.language !== 'auto'
            ? { language: userPrefs.language }
            : {}),
          flavor,
          flavorLabel: getFlavorConfig(flavor).label,
          partitionKey: partition.key,
          partitionLabel: partition.label,
          faction: normFaction,
          itemKey: entry.itemKey,
          itemId: meta.itemId,
          itemName: meta.name,
          quality: meta.quality,
          iconUrl: meta.iconUrl,
          observedPriceCopper: evaluated.observedPriceCopper,
          thresholdPriceCopper: evaluated.thresholdPriceCopper,
          observedValue: evaluated.observedValue,
          thresholdValue: evaluated.thresholdValue,
          totalQty: entry.totalQty,
          numAuctions: entry.listings,
          deltaQty,
          soldPerDay: evaluated.soldPerDay,
          shelfDays: evaluated.shelfDays,
          snapshotTimestamp: snapshot.timestamp,
          characterName: matchedCharacter?.name,
          characterRealm:
            matchedCharacter?.realmSlug ?? matchedCharacter?.ruleset,
          note: rule.note,
          publicBaseUrl: options.publicBaseUrl,
        });

        const sendRes = await emailAdapter.send({
          to: user.notificationEmail,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          metadata: {
            ...(created ? { notificationId: created.id } : {}),
            alertRuleId: rule.id,
            flavor,
            partitionKey: partition.key,
            faction: normFaction,
            itemKey: entry.itemKey,
            condition: evaluated.condition,
            observedPriceCopper: evaluated.observedPriceCopper,
            thresholdPriceCopper: evaluated.thresholdPriceCopper,
            observedValue: evaluated.observedValue,
            thresholdValue: evaluated.thresholdValue,
            ...(deltaQty !== null ? { deltaQty } : {}),
            ...(evaluated.soldPerDay !== null
              ? { soldPerDay: evaluated.soldPerDay }
              : {}),
            urgent: Boolean(rule.urgent),
            snapshotTimestamp: snapshot.timestamp,
          },
        });

        if (sendRes.ok) {
          if (created) {
            await storage.markNotificationEmailed(created.id);
            created.emailed = true;
          }
          emailedCount += 1;
        } else {
          options.logger?.warn?.('Alert email dispatch failed', {
            alertRuleId: rule.id,
            error: sendRes.error,
          });
        }
      }

      if (created) {
        notifications.push(created);
      }
    }

    await storage.upsertSnapshotCursor({
      scopeKey,
      flavor,
      snapshotPath: snapPath,
      snapshotTimestamp: snapshot.timestamp,
      evaluatedAt: new Date().toISOString(),
    });
  }

  options.logger?.info?.('Completed alert evaluation', {
    evaluatedFlavors,
    triggeredCount,
    emailedCount,
    skippedDuplicateCount,
  });

  return {
    evaluatedFlavors,
    evaluatedSnapshots,
    triggeredCount,
    emailedCount,
    skippedDuplicateCount,
    notifications,
  };
}
