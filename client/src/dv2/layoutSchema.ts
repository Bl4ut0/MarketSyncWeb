/**
 * MarketSyncWeb · DV2 Declarative Layout Schema & Presets
 *
 * Phase 1 zero-code dashboard layout contract shared between the DV2 shell,
 * local draft storage, and future D1/R2 persistence (`0006_dv2.sql`).
 */

export const DV2_LAYOUT_SCHEMA_VERSION = 1 as const;
export const DV2_MAX_WIDGETS = 24;
export const DV2_MAX_LAYOUT_BYTES = 8192;
export const DV2_MAX_TITLE_LENGTH = 80;
export const DV2_MAX_ID_LENGTH = 64;
export const DV2_MAX_FILTER_DEPTH = 12;
export const DV2_GRID_COLUMNS = 12;
export const DV2_MIN_COL_SPAN = 3;
export const DV2_MIN_ROW_SPAN = 2;
export const DV2_MAX_ROW_SPAN = 10;

export const DV2_WIDGET_TYPES = [
  'kpi-summary',
  'auction-table',
  'market-analytics',
  'money-makers',
  'craft-profit',
  'bid-watch', 'volume', 'velocity', 'trends',
  'price-chart',
  'item-stat',
  'watchlist',
  'shopping-list',
  'note',
  'custom-transform',
] as const;

export type Dv2WidgetType = (typeof DV2_WIDGET_TYPES)[number];

export type Dv2JsonPrimitive = string | number | boolean | null;
export type Dv2JsonValue = Dv2JsonPrimitive | Dv2JsonValue[] | { [key: string]: Dv2JsonValue };
export type Dv2FilterRecord = Record<string, Dv2JsonValue>;

export interface Dv2ModulePin {
  moduleId: string;
  version: number;
  sha256: string;
  config?: Dv2FilterRecord;
}

export interface Dv2WidgetConfig {
  id: string;
  type: Dv2WidgetType;
  title: string;
  colSpan: number;
  rowSpan?: number;
  filters?: Dv2FilterRecord;
  modulePin?: Dv2ModulePin;
}

export interface Dv2DashboardLayout {
  schemaVersion: typeof DV2_LAYOUT_SCHEMA_VERSION;
  id: string;
  title: string;
  widgets: Dv2WidgetConfig[];
  updatedAt: number;
}

export type Dv2ValidationResult =
  | { ok: true; layout: Dv2DashboardLayout }
  | { ok: false; error: string };

const WIDGET_TYPE_SET: ReadonlySet<string> = new Set<string>(DV2_WIDGET_TYPES);
const SAFE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const LOCAL_DRAFT_PREFIX = 'marketsync_dv2_draft_v1:';

const textEncoder = new TextEncoder();

function utf8ByteLength(value: string): number {
  return textEncoder.encode(value).length;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= DV2_MAX_ID_LENGTH &&
    SAFE_ID_PATTERN.test(value)
  );
}

function isValidTitle(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 1 && value.length <= DV2_MAX_TITLE_LENGTH;
}

function isValidJsonValue(value: unknown, depth: number): value is Dv2JsonValue {
  if (depth > DV2_MAX_FILTER_DEPTH) return false;
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    return value.every((item) => isValidJsonValue(item, depth + 1));
  }
  if (isPlainObject(value)) {
    return Object.values(value).every((entry) => isValidJsonValue(entry, depth + 1));
  }
  return false;
}

function validateModulePin(raw: unknown, index: number): { ok: true; pin: Dv2ModulePin } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `widgets[${index}].modulePin must be an object` };
  }
  const { moduleId, version, sha256, config } = raw;
  if (!isSafeId(moduleId)) {
    return { ok: false, error: `widgets[${index}].modulePin.moduleId must be a safe identifier` };
  }
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: `widgets[${index}].modulePin.version must be a positive integer` };
  }
  if (typeof sha256 !== 'string' || !SHA256_PATTERN.test(sha256)) {
    return { ok: false, error: `widgets[${index}].modulePin.sha256 must be a 64-character lowercase hex digest` };
  }

  const pin: Dv2ModulePin = { moduleId, version, sha256 };
  if (config !== undefined) {
    if (!isPlainObject(config) || !isValidJsonValue(config, 1)) {
      return { ok: false, error: `widgets[${index}].modulePin.config must be a valid JSON object (max depth ${DV2_MAX_FILTER_DEPTH})` };
    }
    pin.config = config as Dv2FilterRecord;
  }

  return { ok: true, pin };
}

function validateWidget(raw: unknown, index: number, seenIds: Set<string>): { ok: true; widget: Dv2WidgetConfig } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `widgets[${index}] must be an object` };
  }

  const { id, type, title, colSpan, rowSpan, filters, modulePin } = raw;

  if (!isSafeId(id)) {
    return { ok: false, error: `widgets[${index}].id must be a safe identifier` };
  }
  if (seenIds.has(id)) {
    return { ok: false, error: `Duplicate widget id "${id}"` };
  }
  seenIds.add(id);

  if (typeof type !== 'string' || !WIDGET_TYPE_SET.has(type)) {
    return { ok: false, error: `widgets[${index}].type is not a recognized widget type` };
  }
  if (!isValidTitle(title)) {
    return { ok: false, error: `widgets[${index}].title must be 1-${DV2_MAX_TITLE_LENGTH} characters` };
  }
  if (typeof colSpan !== 'number' || !Number.isInteger(colSpan) || colSpan < 1 || colSpan > 12) {
    return { ok: false, error: `widgets[${index}].colSpan must be an integer between 1 and 12` };
  }
  if (rowSpan !== undefined && (typeof rowSpan !== 'number' || !Number.isInteger(rowSpan) || rowSpan < 1 || rowSpan > DV2_MAX_ROW_SPAN)) {
    return { ok: false, error: `widgets[${index}].rowSpan must be an integer between 1 and ${DV2_MAX_ROW_SPAN}` };
  }

  const widget: Dv2WidgetConfig = {
    id,
    type: type as Dv2WidgetType,
    title: title.trim(),
    colSpan,
  };

  if (rowSpan !== undefined) {
    widget.rowSpan = rowSpan;
  }

  if (filters !== undefined) {
    if (!isPlainObject(filters) || !isValidJsonValue(filters, 1)) {
      return { ok: false, error: `widgets[${index}].filters must be a valid JSON object (max depth ${DV2_MAX_FILTER_DEPTH})` };
    }
    widget.filters = filters as Dv2FilterRecord;
  }

  if (modulePin !== undefined) {
    const pinResult = validateModulePin(modulePin, index);
    if (!pinResult.ok) return pinResult;
    widget.modulePin = pinResult.pin;
  }

  return { ok: true, widget };
}

/**
 * Validate an arbitrary value as a `Dv2DashboardLayout`.
 * Enforces schema version, UTF-8 byte cap, widget count limit, grid bounds,
 * safe identifiers, unique widget IDs, and pinned module integrity fields.
 */
export function validateDv2Layout(raw: unknown): Dv2ValidationResult {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Layout must be a JSON object' };
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(raw);
  } catch {
    return { ok: false, error: 'Layout must be JSON-serializable' };
  }
  if (utf8ByteLength(serialized) > DV2_MAX_LAYOUT_BYTES) {
    return { ok: false, error: `Layout exceeds maximum size of ${DV2_MAX_LAYOUT_BYTES} UTF-8 bytes` };
  }

  const { schemaVersion, id, title, widgets, updatedAt } = raw;

  if (schemaVersion !== DV2_LAYOUT_SCHEMA_VERSION) {
    return { ok: false, error: `Unsupported schemaVersion; expected ${DV2_LAYOUT_SCHEMA_VERSION}` };
  }
  if (!isSafeId(id)) {
    return { ok: false, error: 'Layout id must be a safe identifier' };
  }
  if (!isValidTitle(title)) {
    return { ok: false, error: `Layout title must be 1-${DV2_MAX_TITLE_LENGTH} characters` };
  }
  if (!Array.isArray(widgets)) {
    return { ok: false, error: 'Layout widgets must be an array' };
  }
  if (widgets.length > DV2_MAX_WIDGETS) {
    return { ok: false, error: `Layout exceeds maximum of ${DV2_MAX_WIDGETS} widgets` };
  }
  if (typeof updatedAt !== 'number' || !Number.isInteger(updatedAt) || updatedAt < 0) {
    return { ok: false, error: 'Layout updatedAt must be a non-negative integer timestamp (UTC ms)' };
  }

  const seenIds = new Set<string>();
  const normalizedWidgets: Dv2WidgetConfig[] = [];
  for (let i = 0; i < widgets.length; i += 1) {
    const result = validateWidget(widgets[i], i, seenIds);
    if (!result.ok) return result;
    normalizedWidgets.push(result.widget);
  }

  return {
    ok: true,
    layout: {
      schemaVersion: DV2_LAYOUT_SCHEMA_VERSION,
      id,
      title: title.trim(),
      widgets: normalizedWidgets,
      updatedAt,
    },
  };
}

/**
 * Starter presets for the DV2 shell. Each preset conforms to schema v1.
 */
export const DEFAULT_DV2_PRESETS: Readonly<Record<'overview' | 'flipper' | 'crafter', Dv2DashboardLayout>> = {
  overview: {
    schemaVersion: DV2_LAYOUT_SCHEMA_VERSION,
    id: 'preset-overview',
    title: 'Market Overview',
    updatedAt: 0,
    widgets: [
      { id: 'ov-kpi', type: 'kpi-summary', title: 'kpi-summary', colSpan: 12, rowSpan: 2 },
      { id: 'ov-deals', type: 'money-makers', title: 'money-makers', colSpan: 5, rowSpan: 5 },
      { id: 'ov-chart', type: 'price-chart', title: 'price-chart', colSpan: 7, rowSpan: 5 },
      { id: 'ov-table', type: 'auction-table', title: 'auction-table', colSpan: 8, rowSpan: 6 },
      { id: 'ov-watch', type: 'watchlist', title: 'watchlist', colSpan: 4, rowSpan: 6 },
    ],
  },
  flipper: {
    schemaVersion: DV2_LAYOUT_SCHEMA_VERSION,
    id: 'preset-flipper',
    title: 'Flipper Desk',
    updatedAt: 0,
    widgets: [
      { id: 'fl-deals', type: 'money-makers', title: 'money-makers', colSpan: 6, rowSpan: 6 },
      { id: 'fl-risers', type: 'market-analytics', title: 'market-analytics', colSpan: 6, rowSpan: 6 },
      { id: 'fl-bids', type: 'bid-watch', title: 'bid-watch', colSpan: 6, rowSpan: 5 },
      { id: 'fl-watch', type: 'watchlist', title: 'watchlist', colSpan: 6, rowSpan: 5 },
    ],
  },
  crafter: {
    schemaVersion: DV2_LAYOUT_SCHEMA_VERSION,
    id: 'preset-crafter',
    title: 'Crafter Bench',
    updatedAt: 0,
    widgets: [
      { id: 'cr-craft', type: 'craft-profit', title: 'craft-profit', colSpan: 12, rowSpan: 8 },
      { id: 'cr-list', type: 'shopping-list', title: 'shopping-list', colSpan: 4, rowSpan: 5 },
      { id: 'cr-mats', type: 'auction-table', title: 'auction-table', colSpan: 8, rowSpan: 5, filters: { category: 'trade-goods' } },
    ],
  },
};

export function clampSpan(colSpan: number, rowSpan: number): { colSpan: number; rowSpan: number } {
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
  return {
    colSpan: clamp(colSpan, DV2_MIN_COL_SPAN, DV2_GRID_COLUMNS),
    rowSpan: clamp(rowSpan, DV2_MIN_ROW_SPAN, DV2_MAX_ROW_SPAN),
  };
}

/** Moves the widget `id` to the position of `targetId`. Unknown ids leave the order unchanged. */
export function reorderWidgets(widgets: readonly Dv2WidgetConfig[], id: string, targetId: string): Dv2WidgetConfig[] {
  const next = [...widgets];
  const from = next.findIndex((widget) => widget.id === id);
  const to = next.findIndex((widget) => widget.id === targetId);
  if (from < 0 || to < 0 || from === to) return next;
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next;
}

function draftStorageKey(scopeKey: string): string {
  const safeScope = scopeKey.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'guest';
  return `${LOCAL_DRAFT_PREFIX}${safeScope.slice(0, DV2_MAX_ID_LENGTH)}`;
}

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) return null;
    const storage = globalThis.localStorage;
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      return null;
    }
    return storage;
  } catch {
    return null;
  }
}

/**
 * Load and validate a scoped local layout draft from `localStorage`.
 * Returns `null` if storage is unavailable, empty, unreadable, or fails validation.
 */
export function loadLocalDraft(scopeKey: string): Dv2DashboardLayout | null {
  const storage = getSafeLocalStorage();
  if (!storage) return null;

  try {
    const raw = storage.getItem(draftStorageKey(scopeKey));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    const result = validateDv2Layout(parsed);
    return result.ok ? result.layout : null;
  } catch {
    return null;
  }
}

/**
 * Validate and persist a scoped local layout draft to `localStorage`.
 * Returns `false` if validation fails or storage is unavailable / throws.
 */
export function saveLocalDraft(scopeKey: string, layout: Dv2DashboardLayout): boolean {
  const result = validateDv2Layout(layout);
  if (!result.ok) return false;

  const storage = getSafeLocalStorage();
  if (!storage) return false;

  try {
    storage.setItem(draftStorageKey(scopeKey), JSON.stringify(result.layout));
    return true;
  } catch {
    return false;
  }
}
