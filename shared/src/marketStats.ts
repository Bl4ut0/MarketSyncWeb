export interface SoldPerDaySeriesPoint {
  timestamp: number;
  totalQty: number;
  present?: boolean;
}

export interface SoldPerDayStats {
  soldPerDay: number | null;
  deltaQty: number | null;
  shelfDays: number | null;
  listed: number;
}

/**
 * Computes estimated daily sales throughput and inventory delta across
 * consecutive snapshot scans (same hourly qty-drop algorithm as client marketStats).
 */
export function computeSoldPerDayFromSeries(
  observations: ReadonlyArray<SoldPerDaySeriesPoint>,
): SoldPerDayStats {
  if (!observations.length) {
    return { soldPerDay: null, deltaQty: null, shelfDays: null, listed: 0 };
  }

  const ordered = [...observations].sort((a, b) => a.timestamp - b.timestamp);
  let drops = 0;
  let pairedHours = 0;
  let listed = 0;
  let previous: { timestamp: number; totalQty: number } | undefined;
  let deltaQty: number | null = null;

  for (const point of ordered) {
    if (
      point.present === false ||
      !Number.isFinite(point.timestamp) ||
      !Number.isFinite(point.totalQty)
    ) {
      previous = undefined;
      continue;
    }

    const qty = Math.max(0, point.totalQty);
    listed = qty;
    if (previous && point.timestamp > previous.timestamp) {
      drops += Math.max(0, previous.totalQty - qty);
      pairedHours += (point.timestamp - previous.timestamp) / 3600;
      deltaQty = qty - previous.totalQty;
    }
    previous = { timestamp: point.timestamp, totalQty: qty };
  }

  const soldPerDay = pairedHours >= 1 ? (drops * 24) / pairedHours : null;
  const shelfDays = soldPerDay && soldPerDay > 0 ? listed / soldPerDay : null;

  return { soldPerDay, deltaQty, shelfDays, listed };
}
