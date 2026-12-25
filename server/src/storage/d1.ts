import {
  ANNOUNCEMENT_CATEGORIES,
  MAX_COPPER,
  getFlavorConfig,
  isAlertCondition,
  isChatBadgeId,
  isChatReportReason,
  type AdminRole,
  type AdminUserRecord,
  type AlertCondition,
  type AlertRule,
  type AnnouncementCategory,
  type AnnouncementRecord,
  type ChatModerationAction,
  type ChatModerationRecord,
  type ChatModerationStatus,
  type ChatReportReason,
  type ChatReportRecord,
  type ChatReportStatus,
  type CustomCharacterInput,
  type FactionPartition,
  type FlavorId,
  type LinkedCharacter,
  type NotificationItem,
  type ShoppingList,
  type UserBagEntry,
  type UserFavoriteItem,
  type UserPreferences,
} from '@marketsync/shared';
import type {
  CreateAlertRuleInput,
  CreateAnnouncementInput,
  CreateChatModerationInput,
  CreateChatReportInput,
  CreateNotificationInput,
  CreateSyncedListInput,
  GrantAdminInput,
  SessionRecord,
  SnapshotCursorRecord,
  StorageAdapter,
  SyncedListRecord,
  UpdateAlertRuleInput,
  UpdateChatReportInput,
  UpdateNotificationSettingsInput,
  UpsertUserInput,
  UpsertUserPreferencesInput,
  UserRecord,
} from './types.js';

export const MAX_CUSTOM_CHARACTERS = 20;

export class DuplicateChatReportError extends Error {
  readonly status = 409;
  readonly code = 'duplicate_report';

  constructor(
    message = 'You have already submitted an open report for this message.',
  ) {
    super(message);
    this.name = 'DuplicateChatReportError';
  }
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (
    /unique\s+constraint|SQLITE_CONSTRAINT_UNIQUE|already\s+exists/i.test(
      err.message,
    )
  ) {
    return true;
  }
  const cause = (err as { cause?: unknown }).cause;
  return cause instanceof Error && isUniqueConstraintError(cause);
}

export type SqlRow = Record<string, unknown>;

/**
 * Minimal Cloudflare D1 ambient interfaces so Worker modules compile without
 * requiring `@cloudflare/workers-types` or any Node.js dependencies.
 */
export interface CfD1Result<T = SqlRow> {
  results?: T[];
  success?: boolean;
  meta?: {
    changes?: number;
    last_row_id?: number;
    duration?: number;
    rows_read?: number;
    rows_written?: number;
  };
}

export interface CfD1ExecResult {
  count: number;
  duration: number;
}

export interface CfD1PreparedStatement {
  bind(...values: unknown[]): CfD1PreparedStatement;
  first<T = SqlRow>(colName?: string): Promise<T | null>;
  run<T = SqlRow>(): Promise<CfD1Result<T>>;
  all<T = SqlRow>(): Promise<CfD1Result<T>>;
  raw<T = unknown[]>(): Promise<T[]>;
}

export interface CfD1Database {
  prepare(query: string): CfD1PreparedStatement;
  batch<T = SqlRow>(
    statements: CfD1PreparedStatement[],
  ): Promise<CfD1Result<T>[]>;
  exec?(query: string): Promise<CfD1ExecResult>;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  return fallback;
}

function asNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  return null;
}

function asBool(value: unknown): boolean {
  return Number(value) === 1;
}

export function assertCopperPrice(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_COPPER) {
    throw new RangeError(
      `Copper price must be an integer between 0 and ${MAX_COPPER}, received ${value}`,
    );
  }
  return value;
}

export function clampCopperPrice(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const truncated = Math.trunc(value);
  if (truncated < 0) return 0;
  if (truncated > MAX_COPPER) return MAX_COPPER;
  return truncated;
}

export function assertNonNegativeNumber(
  value: number,
  requireInteger = false,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > MAX_COPPER ||
    (requireInteger && !Number.isSafeInteger(value))
  ) {
    throw new RangeError(
      `Threshold value must be a non-negative ${requireInteger ? 'integer ' : ''}number up to ${MAX_COPPER}, received ${value}`,
    );
  }
  return value;
}

export function isPriceAlertCondition(condition: AlertCondition): boolean {
  return condition === 'below' || condition === 'above';
}

export function resolveCreateAlertThresholds(input: CreateAlertRuleInput): {
  condition: AlertCondition;
  maxPriceCopper: number;
  thresholdValue: number;
} {
  let condition: AlertCondition = 'below';
  if (input.condition !== undefined) {
    if (!isAlertCondition(input.condition)) {
      throw new RangeError(
        `Unsupported alert condition: ${String(input.condition)}`,
      );
    }
    condition = input.condition;
  }

  if (isPriceAlertCondition(condition)) {
    const rawPrice =
      input.maxPriceCopper !== undefined
        ? input.maxPriceCopper
        : input.thresholdValue;
    if (rawPrice === undefined) {
      throw new RangeError(
        'Price alert rules require maxPriceCopper or thresholdValue.',
      );
    }
    const maxPriceCopper = assertCopperPrice(rawPrice);
    const thresholdValue =
      input.thresholdValue !== undefined
        ? assertCopperPrice(input.thresholdValue)
        : maxPriceCopper;
    return { condition, maxPriceCopper, thresholdValue };
  }

  const rawThreshold =
    input.thresholdValue !== undefined
      ? input.thresholdValue
      : input.maxPriceCopper;
  if (rawThreshold === undefined) {
    throw new RangeError(`Condition "${condition}" requires thresholdValue.`);
  }
  const thresholdValue = assertNonNegativeNumber(
    rawThreshold,
    condition !== 'sales_above',
  );
  const maxPriceCopper =
    input.maxPriceCopper !== undefined
      ? assertCopperPrice(input.maxPriceCopper)
      : 0;
  return { condition, maxPriceCopper, thresholdValue };
}

export function resolveUpdateAlertThresholds(
  existing: AlertRule,
  patch: UpdateAlertRuleInput,
): {
  condition: AlertCondition;
  maxPriceCopper: number;
  thresholdValue: number;
} {
  let condition = existing.condition;
  if (patch.condition !== undefined) {
    if (!isAlertCondition(patch.condition)) {
      throw new RangeError(
        `Unsupported alert condition: ${String(patch.condition)}`,
      );
    }
    condition = patch.condition;
  }

  if (isPriceAlertCondition(condition)) {
    let maxPriceCopper = existing.maxPriceCopper;
    let thresholdValue = existing.thresholdValue;
    if (patch.maxPriceCopper !== undefined) {
      maxPriceCopper = assertCopperPrice(patch.maxPriceCopper);
      thresholdValue =
        patch.thresholdValue !== undefined
          ? assertCopperPrice(patch.thresholdValue)
          : maxPriceCopper;
    } else if (patch.thresholdValue !== undefined) {
      thresholdValue = assertCopperPrice(patch.thresholdValue);
      maxPriceCopper = thresholdValue;
    } else if (!isPriceAlertCondition(existing.condition)) {
      maxPriceCopper = assertCopperPrice(existing.maxPriceCopper);
      thresholdValue = maxPriceCopper;
    }
    return { condition, maxPriceCopper, thresholdValue };
  }

  const maxPriceCopper =
    patch.maxPriceCopper !== undefined
      ? assertCopperPrice(patch.maxPriceCopper)
      : isPriceAlertCondition(existing.condition)
        ? 0
        : existing.maxPriceCopper;
  const thresholdValue =
    patch.thresholdValue !== undefined
      ? assertNonNegativeNumber(
          patch.thresholdValue,
          condition !== 'sales_above',
        )
      : patch.maxPriceCopper !== undefined &&
          patch.maxPriceCopper > 0 &&
          isPriceAlertCondition(existing.condition)
        ? assertNonNegativeNumber(
            patch.maxPriceCopper,
            condition !== 'sales_above',
          )
        : existing.thresholdValue;

  return { condition, maxPriceCopper, thresholdValue };
}

export function buildCustomCharacterRecord(
  userId: string,
  input: CustomCharacterInput,
): LinkedCharacter {
  const region = input.region?.trim() || 'us';
  const flavorConfig = getFlavorConfig(input.flavor);
  const character: LinkedCharacter = {
    id: `custom_${crypto.randomUUID()}`,
    userId,
    region,
    flavor: input.flavor,
    namespace: `${flavorConfig.apiNamespaces.profilePrefix}-${region}`,
    name: input.name.trim(),
    faction: input.faction,
    source: 'custom',
  };
  const surname = input.surname?.trim();
  if (surname) character.surname = surname;
  const realmSlug = input.realmSlug?.trim();
  if (realmSlug) character.realmSlug = realmSlug;
  const ruleset = input.ruleset?.trim();
  if (ruleset) character.ruleset = ruleset;
  const race = input.race?.trim();
  if (race) character.race = race;
  const className = input.className?.trim();
  if (className) character.className = className;
  if (typeof input.level === 'number' && Number.isFinite(input.level)) {
    character.level = Math.trunc(input.level);
  }
  const portrait = input.portrait?.trim();
  if (portrait) character.portrait = portrait;
  return character;
}

export function mergeUserPreferences(
  existing: UserPreferences | null,
  input: UpsertUserPreferencesInput,
): UserPreferences {
  return {
    activeCharacterId:
      input.activeCharacterId !== undefined
        ? input.activeCharacterId
        : (existing?.activeCharacterId ?? null),
    defaultFlavor:
      input.defaultFlavor !== undefined
        ? input.defaultFlavor
        : (existing?.defaultFlavor ?? null),
    defaultPartition:
      input.defaultPartition !== undefined
        ? input.defaultPartition
        : (existing?.defaultPartition ?? null),
    defaultFaction:
      input.defaultFaction !== undefined
        ? input.defaultFaction
        : (existing?.defaultFaction ?? null),
    language:
      input.language !== undefined
        ? input.language
        : (existing?.language ?? null),
    sceneId:
      input.sceneId !== undefined
        ? input.sceneId
        : (existing?.sceneId ?? null),
    bagIcons:
      input.bagIcons !== undefined
        ? input.bagIcons
        : (existing?.bagIcons ?? null),
    chatBadge:
      input.chatBadge !== undefined
        ? input.chatBadge
        : (existing?.chatBadge ?? null),
    favoriteCharacters:
      input.favoriteCharacters ?? existing?.favoriteCharacters ?? [],
    favorites:
      input.favorites !== undefined
        ? input.favorites
        : (existing?.favorites ?? []),
    bags: input.bags !== undefined ? input.bags : (existing?.bags ?? null),
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeSafeLimit(rawLimit?: number): number {
  const safeLimit =
    typeof rawLimit === 'number' && Number.isFinite(rawLimit)
      ? Math.trunc(rawLimit)
      : 100;
  return Math.min(Math.max(safeLimit, 1), 500);
}

export function mapUserRow(row: SqlRow): UserRecord {
  return {
    id: asString(row.id),
    bnetId: asString(row.bnet_id),
    battletag: asString(row.battletag),
    region: asString(row.region, 'us'),
    notificationEmail: asNullableString(row.notification_email),
    emailEnabled: asBool(row.email_enabled),
    onSiteEnabled: asBool(row.on_site_enabled),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
}

export function mapSessionRow(row: SqlRow): SessionRecord {
  return {
    id: asString(row.id),
    userId: asString(row.user_id),
    accessToken: asString(row.access_token),
    refreshToken: asNullableString(row.refresh_token),
    region: asString(row.region, 'us'),
    expiresAt: asNumber(row.expires_at),
    createdAt: asString(row.created_at),
  };
}

export function mapCharacterRow(row: SqlRow): LinkedCharacter {
  const char: LinkedCharacter = {
    id: asString(row.id),
    userId: asString(row.user_id),
    region: asString(row.region),
    flavor: asString(row.flavor) as FlavorId,
    namespace: asString(row.namespace),
    name: asString(row.name),
  };
  const surname = asNullableString(row.surname);
  if (surname) char.surname = surname;
  const realmSlug = asNullableString(row.realm_slug);
  if (realmSlug) char.realmSlug = realmSlug;
  const ruleset = asNullableString(row.ruleset);
  if (ruleset) char.ruleset = ruleset;
  const faction = asNullableString(row.faction);
  if (faction) char.faction = faction as FactionPartition;
  if (row.level !== null && row.level !== undefined) {
    char.level = asNumber(row.level);
  }
  const className = asNullableString(row.class_name);
  if (className) char.className = className;
  const source = asNullableString(row.source);
  if (source === 'bnet' || source === 'custom') {
    char.source = source;
  }
  const race = asNullableString(row.race);
  if (race) char.race = race;
  const portrait = asNullableString(row.portrait);
  if (portrait) char.portrait = portrait;
  return char;
}

export function mapPreferencesRow(row: SqlRow): UserPreferences {
  let favorites: UserFavoriteItem[] = [];
  const rawFavorites = asNullableString(row.favorites_json);
  if (rawFavorites) {
    try {
      const parsed = JSON.parse(rawFavorites);
      if (Array.isArray(parsed)) {
        favorites = parsed as UserFavoriteItem[];
      }
    } catch {
      favorites = [];
    }
  }

  let favoriteCharacters: string[] = [];
  const rawFavoriteCharacters = asNullableString(row.favorite_characters_json);
  if (rawFavoriteCharacters) {
    try {
      const parsed: unknown = JSON.parse(rawFavoriteCharacters);
      if (Array.isArray(parsed)) favoriteCharacters = parsed.filter((id): id is string => typeof id === 'string');
    } catch {
      favoriteCharacters = [];
    }
  }

  let bags: Record<string, UserBagEntry> | null = null;
  const rawBags = asNullableString(row.bags_json);
  if (rawBags) {
    try {
      const parsed = JSON.parse(rawBags);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        bags = parsed as Record<string, UserBagEntry>;
      }
    } catch {
      bags = null;
    }
  }

  let bagIcons: Record<string, string> | null = null;
  const rawBagIcons = asNullableString(row.bag_icons_json);
  if (rawBagIcons) {
    try {
      const parsed = JSON.parse(rawBagIcons);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const cleaned: Record<string, string> = {};
        for (const [key, val] of Object.entries(
          parsed as Record<string, unknown>,
        )) {
          if (typeof val === 'string') {
            cleaned[key] = val;
          }
        }
        bagIcons = cleaned;
      }
    } catch {
      bagIcons = null;
    }
  }

  const defaultFlavor = asNullableString(row.default_flavor);
  const defaultFaction = asNullableString(row.default_faction);

  return {
    activeCharacterId: asNullableString(row.active_character_id),
    defaultFlavor: defaultFlavor ? (defaultFlavor as FlavorId) : null,
    defaultPartition: asNullableString(row.default_partition),
    defaultFaction: defaultFaction
      ? (defaultFaction as FactionPartition)
      : null,
    language: asNullableString(row.language),
    sceneId: asNullableString(row.scene_id),
    bagIcons,
    chatBadge: isChatBadgeId(row.chat_badge) ? row.chat_badge : null,
    favorites,
    favoriteCharacters,
    bags,
    updatedAt: asString(row.updated_at),
  };
}

export function mapSyncedListRow(row: SqlRow): SyncedListRecord {
  const rec: SyncedListRecord = {
    id: asString(row.id),
    userId: asString(row.user_id),
    name: asString(row.name),
    ms1String: asString(row.ms1_string),
    list: JSON.parse(asString(row.list_json)) as ShoppingList,
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
  const flavor = asNullableString(row.flavor);
  if (flavor) rec.flavor = flavor as FlavorId;
  const partitionKey = asNullableString(row.partition_key);
  if (partitionKey) rec.partitionKey = partitionKey;
  const faction = asNullableString(row.faction);
  if (faction) rec.faction = faction as FactionPartition;
  const characterId = asNullableString(row.character_id);
  if (characterId) rec.characterId = characterId;
  return rec;
}

export function mapAlertRuleRow(row: SqlRow): AlertRule {
  const rawCondition = asString(row.condition, 'below');
  const condition: AlertCondition = isAlertCondition(rawCondition)
    ? rawCondition
    : 'below';
  const maxPriceCopper = asNumber(row.max_price_copper);
  const rawThresholdValue = asNullableNumber(row.threshold_value);
  const thresholdValue =
    rawThresholdValue === null ||
    (isPriceAlertCondition(condition) &&
      rawThresholdValue === 0 &&
      maxPriceCopper > 0)
      ? maxPriceCopper
      : rawThresholdValue;
  const notifyOnsite =
    row.notify_onsite === undefined || row.notify_onsite === null
      ? true
      : asBool(row.notify_onsite);

  const rule: AlertRule = {
    id: asString(row.id),
    userId: asString(row.user_id),
    flavor: asString(row.flavor) as FlavorId,
    partitionKey: asString(row.partition_key),
    faction: asString(row.faction) as FactionPartition,
    itemKey: asString(row.item_key),
    condition,
    maxPriceCopper,
    thresholdCopper: maxPriceCopper,
    thresholdValue,
    urgent: asBool(row.urgent),
    enabled: asBool(row.enabled),
    notifyOnsite,
    emailEnabled: asBool(row.email_enabled),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
  const characterId = asNullableString(row.character_id);
  if (characterId) rule.characterId = characterId;
  const listId = asNullableString(row.list_id);
  if (listId) rule.listId = listId;
  const note = asNullableString(row.note);
  if (note !== null && note !== '') rule.note = note;
  return rule;
}

export function mapNotificationRow(row: SqlRow): NotificationItem {
  const item: NotificationItem = {
    id: asString(row.id),
    userId: asString(row.user_id),
    flavor: asString(row.flavor) as FlavorId,
    partitionKey: asString(row.partition_key),
    faction: asString(row.faction) as FactionPartition,
    itemKey: asString(row.item_key),
    itemName: asString(row.item_name),
    observedPriceCopper: asNumber(row.observed_price_copper),
    thresholdPriceCopper: asNumber(row.threshold_price_copper),
    snapshotTimestamp: asNumber(row.snapshot_timestamp),
    read: asBool(row.is_read),
    emailed: asBool(row.emailed),
    createdAt: asString(row.created_at),
  };
  const alertRuleId = asNullableString(row.alert_rule_id);
  if (alertRuleId) item.alertRuleId = alertRuleId;
  const rawCondition = asNullableString(row.condition);
  if (rawCondition && isAlertCondition(rawCondition)) {
    item.condition = rawCondition;
  }
  const observedValue = asNullableNumber(row.observed_value);
  if (observedValue !== null) item.observedValue = observedValue;
  const thresholdValue = asNullableNumber(row.threshold_value);
  if (thresholdValue !== null) item.thresholdValue = thresholdValue;
  const deltaQty = asNullableNumber(row.delta_qty);
  if (deltaQty !== null) item.deltaQty = deltaQty;
  const soldPerDay = asNullableNumber(row.sold_per_day);
  if (soldPerDay !== null) item.soldPerDay = soldPerDay;
  if (row.urgent !== undefined && row.urgent !== null) {
    item.urgent = asBool(row.urgent);
  }
  return item;
}

export function mapSnapshotCursorRow(
  row: SqlRow,
  fallbackScope: string,
): SnapshotCursorRecord {
  return {
    scopeKey: asString(row.scope_key, fallbackScope),
    flavor: asString(row.flavor) as FlavorId,
    snapshotPath: asString(row.snapshot_path),
    snapshotTimestamp: asNumber(row.snapshot_timestamp),
    evaluatedAt: asString(row.evaluated_at),
  };
}

export function mapAdminUserRow(row: SqlRow): AdminUserRecord {
  const rawRole = asString(row.role, 'admin');
  const role: AdminRole = rawRole === 'owner' ? 'owner' : 'admin';
  return {
    bnetId: asString(row.bnet_id),
    battletag: asString(row.battletag),
    role,
    grantedBy: asString(row.granted_by, 'system'),
    createdAt: asString(row.created_at),
  };
}

export function mapChatReportRow(row: SqlRow): ChatReportRecord {
  const rawReason = asString(row.reason, 'other');
  const reason: ChatReportReason = isChatReportReason(rawReason)
    ? rawReason
    : 'other';
  const rawStatus = asString(row.status, 'open');
  const status: ChatReportStatus =
    rawStatus === 'reviewed' ||
    rawStatus === 'dismissed' ||
    rawStatus === 'actioned'
      ? rawStatus
      : 'open';

  return {
    id: asString(row.id),
    messageId: asNumber(row.message_id),
    messageAuthor: asString(row.message_author),
    messageUserId: asNullableString(row.message_user_id),
    messageBattletag: asNullableString(row.message_battletag),
    messageText: asString(row.message_text),
    messageFaction: asString(row.message_faction),
    messageFlavor: asString(row.message_flavor),
    messageCreatedAt: asNumber(row.message_created_at),
    reporterUserId: asString(row.reporter_user_id),
    reporterBattletag: asString(row.reporter_battletag),
    reason,
    details: asNullableString(row.details),
    status,
    resolvedBy: asNullableString(row.resolved_by),
    resolutionNote: asNullableString(row.resolution_note),
    createdAt: asString(row.created_at),
    resolvedAt: asNullableString(row.resolved_at),
  };
}

export function mapChatModerationRow(row: SqlRow): ChatModerationRecord {
  const action: ChatModerationAction =
    asString(row.action) === 'ban' ? 'ban' : 'mute';
  return {
    id: asString(row.id),
    targetUserId: asString(row.target_user_id),
    targetBattletag: asNullableString(row.target_battletag),
    action,
    reason: asNullableString(row.reason),
    issuedBy: asString(row.issued_by),
    expiresAt: asNullableNumber(row.expires_at),
    revokedAt: asNullableString(row.revoked_at),
    createdAt: asString(row.created_at),
  };
}

/**
 * Evaluates active chat moderation status from candidate rows, ignoring revoked
 * or expired entries and preferring 'ban' over 'mute' for reason/expiry.
 */
export function resolveActiveChatModerationFromRows(
  rows: readonly ChatModerationRecord[],
  nowMs = Date.now(),
): ChatModerationStatus {
  const active = rows.filter(
    (r) => r.revokedAt === null && (r.expiresAt === null || r.expiresAt > nowMs),
  );
  if (active.length === 0) {
    return { muted: false, banned: false, reason: null, expiresAt: null };
  }
  const activeBan = active.find((r) => r.action === 'ban');
  const activeMute = active.find((r) => r.action === 'mute');
  const primary = activeBan ?? activeMute;
  return {
    muted: Boolean(activeMute),
    banned: Boolean(activeBan),
    reason: primary?.reason ?? null,
    expiresAt: primary?.expiresAt ?? null,
  };
}

export function mapAnnouncementRow(row: SqlRow): AnnouncementRecord {
  const rawCat = asString(row.category, 'update');
  const category: AnnouncementCategory = (
    ANNOUNCEMENT_CATEGORIES as readonly string[]
  ).includes(rawCat)
    ? (rawCat as AnnouncementCategory)
    : 'update';
  return {
    id: asString(row.id),
    title: asString(row.title),
    body: asString(row.body),
    category,
    pinned: asBool(row.pinned),
    authorBattletag: asString(row.author_battletag),
    createdAt: asString(row.created_at),
  };
}

export function buildUserSearchPattern(query: string): string | null {
  const trimmed = query.trim();
  if (!trimmed) return null;
  const escaped = trimmed.replace(/[\\%_]/g, '\\$&');
  return `%${escaped}%`;
}

export function normalizeAnnouncementCategory(
  raw?: AnnouncementCategory | string,
): AnnouncementCategory {
  if (
    typeof raw === 'string' &&
    (ANNOUNCEMENT_CATEGORIES as readonly string[]).includes(raw)
  ) {
    return raw as AnnouncementCategory;
  }
  return 'update';
}

/**
 * Cloudflare D1 implementation of StorageAdapter using only Web/Worker-safe APIs.
 */
export class D1StorageAdapter implements StorageAdapter {
  readonly supportsPersistence = true;
  private readonly db: CfD1Database;

  constructor(db: CfD1Database) {
    this.db = db;
  }

  async upsertUser(input: UpsertUserInput): Promise<UserRecord> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO users (
          id, bnet_id, battletag, region, notification_email, email_enabled, on_site_enabled, created_at, updated_at
        ) VALUES (?, ?, ?, ?, NULL, 0, 1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          battletag = excluded.battletag,
          region = excluded.region,
          updated_at = excluded.updated_at`,
      )
      .bind(input.id, input.bnetId, input.battletag, input.region, now, now)
      .run();
    const user = await this.getUserById(input.id);
    if (!user) {
      throw new Error(`Failed to load upserted user "${input.id}"`);
    }
    return user;
  }

  async getUserById(userId: string): Promise<UserRecord | null> {
    const row = await this.db
      .prepare(`SELECT * FROM users WHERE id = ?`)
      .bind(userId)
      .first<SqlRow>();
    return row ? mapUserRow(row) : null;
  }

  async updateNotificationSettings(
    userId: string,
    input: UpdateNotificationSettingsInput,
  ): Promise<UserRecord | null> {
    const existing = await this.getUserById(userId);
    if (!existing) return null;

    const notificationEmail =
      input.notificationEmail !== undefined
        ? input.notificationEmail
        : existing.notificationEmail;
    const emailEnabled =
      input.emailEnabled !== undefined
        ? input.emailEnabled
        : existing.emailEnabled;
    const onSiteEnabled =
      input.onSiteEnabled !== undefined
        ? input.onSiteEnabled
        : existing.onSiteEnabled;
    const now = new Date().toISOString();

    await this.db
      .prepare(
        `UPDATE users
         SET notification_email = ?, email_enabled = ?, on_site_enabled = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        notificationEmail,
        emailEnabled ? 1 : 0,
        onSiteEnabled ? 1 : 0,
        now,
        userId,
      )
      .run();
    return this.getUserById(userId);
  }

  async createSession(session: SessionRecord): Promise<SessionRecord> {
    await this.db
      .prepare(
        `INSERT INTO sessions (id, user_id, access_token, refresh_token, region, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        session.id,
        session.userId,
        session.accessToken,
        session.refreshToken ?? null,
        session.region,
        session.expiresAt,
        session.createdAt,
      )
      .run();
    return session;
  }

  async getSession(sessionId: string): Promise<SessionRecord | null> {
    const row = await this.db
      .prepare(`SELECT * FROM sessions WHERE id = ?`)
      .bind(sessionId)
      .first<SqlRow>();
    return row ? mapSessionRow(row) : null;
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.db
      .prepare(`DELETE FROM sessions WHERE id = ?`)
      .bind(sessionId)
      .run();
  }

  async purgeExpiredSessions(nowMs = Date.now()): Promise<number> {
    const res = await this.db
      .prepare(`DELETE FROM sessions WHERE expires_at <= ?`)
      .bind(nowMs)
      .run();
    return Number(res.meta?.changes ?? 0);
  }

  async replaceUserCharacters(
    userId: string,
    characters: LinkedCharacter[],
  ): Promise<LinkedCharacter[]> {
    // Only delete Battle.net-synced characters so custom characters survive OAuth re-login.
    const statements: CfD1PreparedStatement[] = [
      this.db
        .prepare(`DELETE FROM characters WHERE user_id = ? AND source = 'bnet'`)
        .bind(userId),
    ];
    for (const c of characters) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO characters (
              id, user_id, region, flavor, namespace, name, surname, realm_slug,
              ruleset, faction, level, class_name, source, race, portrait
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'bnet', ?, ?)
            ON CONFLICT(user_id, id) DO UPDATE SET
              region = excluded.region,
              flavor = excluded.flavor,
              namespace = excluded.namespace,
              name = excluded.name,
              surname = excluded.surname,
              realm_slug = excluded.realm_slug,
              ruleset = excluded.ruleset,
              faction = excluded.faction,
              level = excluded.level,
              class_name = excluded.class_name,
              source = 'bnet',
              race = excluded.race,
              portrait = excluded.portrait`,
          )
          .bind(
            c.id,
            userId,
            c.region,
            c.flavor,
            c.namespace,
            c.name,
            c.surname ?? null,
            c.realmSlug ?? null,
            c.ruleset ?? null,
            c.faction ?? null,
            c.level ?? null,
            c.className ?? null,
            c.race ?? null,
            c.portrait ?? null,
          ),
      );
    }
    await this.db.batch(statements);
    return this.listUserCharacters(userId);
  }

  async listUserCharacters(userId: string): Promise<LinkedCharacter[]> {
    const res = await this.db
      .prepare(
        `SELECT * FROM characters WHERE user_id = ? ORDER BY flavor ASC, name ASC`,
      )
      .bind(userId)
      .all<SqlRow>();
    return (res.results ?? []).map(mapCharacterRow);
  }

  async createCustomCharacter(
    userId: string,
    input: CustomCharacterInput,
  ): Promise<LinkedCharacter> {
    const countRow = await this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM characters WHERE user_id = ? AND source = 'custom'`,
      )
      .bind(userId)
      .first<SqlRow>();
    if (asNumber(countRow?.cnt, 0) >= MAX_CUSTOM_CHARACTERS) {
      throw new RangeError(
        `Maximum of ${MAX_CUSTOM_CHARACTERS} custom characters per account exceeded.`,
      );
    }

    const character = buildCustomCharacterRecord(userId, input);
    await this.db
      .prepare(
        `INSERT INTO characters (
          id, user_id, region, flavor, namespace, name, surname, realm_slug,
          ruleset, faction, level, class_name, source, race, portrait
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'custom', ?, ?)`,
      )
      .bind(
        character.id,
        userId,
        character.region,
        character.flavor,
        character.namespace,
        character.name,
        character.surname ?? null,
        character.realmSlug ?? null,
        character.ruleset ?? null,
        character.faction ?? null,
        character.level ?? null,
        character.className ?? null,
        character.race ?? null,
        character.portrait ?? null,
      )
      .run();
    return character;
  }

  async deleteCustomCharacter(
    userId: string,
    characterId: string,
  ): Promise<boolean> {
    const delRes = await this.db
      .prepare(
        `DELETE FROM characters WHERE id = ? AND user_id = ? AND source = 'custom'`,
      )
      .bind(characterId, userId)
      .run();
    const deleted = Number(delRes.meta?.changes ?? 0) > 0;
    if (!deleted) return false;

    await this.db
      .prepare(
        `UPDATE user_preferences
         SET active_character_id = NULL, updated_at = ?
         WHERE user_id = ? AND active_character_id = ?`,
      )
      .bind(new Date().toISOString(), userId, characterId)
      .run();
    return true;
  }

  async getUserPreferences(userId: string): Promise<UserPreferences | null> {
    const row = await this.db
      .prepare(`SELECT * FROM user_preferences WHERE user_id = ?`)
      .bind(userId)
      .first<SqlRow>();
    return row ? mapPreferencesRow(row) : null;
  }

  async upsertUserPreferences(
    userId: string,
    input: UpsertUserPreferencesInput,
  ): Promise<UserPreferences> {
    const existing = await this.getUserPreferences(userId);
    const merged = mergeUserPreferences(existing, input);

    await this.db
      .prepare(
        `INSERT INTO user_preferences (
          user_id, active_character_id, default_flavor, default_partition,
          default_faction, language, scene_id, bag_icons_json, chat_badge, favorites_json, bags_json, updated_at, favorite_characters_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          active_character_id = excluded.active_character_id,
          default_flavor = excluded.default_flavor,
          default_partition = excluded.default_partition,
          default_faction = excluded.default_faction,
          language = excluded.language,
          scene_id = excluded.scene_id,
          bag_icons_json = excluded.bag_icons_json,
          chat_badge = excluded.chat_badge,
          favorites_json = excluded.favorites_json,
          bags_json = excluded.bags_json,
          updated_at = excluded.updated_at,
          favorite_characters_json = excluded.favorite_characters_json`,
      )
      .bind(
        userId,
        merged.activeCharacterId,
        merged.defaultFlavor,
        merged.defaultPartition,
        merged.defaultFaction,
        merged.language ?? null,
        merged.sceneId ?? null,
        merged.bagIcons ? JSON.stringify(merged.bagIcons) : null,
        merged.chatBadge ?? null,
        JSON.stringify(merged.favorites),
        merged.bags ? JSON.stringify(merged.bags) : null,
        merged.updatedAt,
        JSON.stringify(merged.favoriteCharacters ?? []),
      )
      .run();

    return merged;
  }

  async listUserLists(userId: string): Promise<SyncedListRecord[]> {
    const res = await this.db
      .prepare(
        `SELECT * FROM synced_lists WHERE user_id = ? ORDER BY updated_at DESC`,
      )
      .bind(userId)
      .all<SqlRow>();
    return (res.results ?? []).map(mapSyncedListRow);
  }

  async createUserList(input: CreateSyncedListInput): Promise<SyncedListRecord> {
    const id = `lst_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO synced_lists (
          id, user_id, name, flavor, partition_key, faction, character_id,
          ms1_string, list_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.userId,
        input.name,
        input.flavor ?? null,
        input.partitionKey ?? null,
        input.faction ?? null,
        input.characterId ?? null,
        input.ms1String,
        JSON.stringify(input.list),
        now,
        now,
      )
      .run();
    const row = await this.db
      .prepare(`SELECT * FROM synced_lists WHERE id = ?`)
      .bind(id)
      .first<SqlRow>();
    if (!row) {
      throw new Error(`Failed to load created synced list "${id}"`);
    }
    return mapSyncedListRow(row);
  }

  async deleteUserList(userId: string, listId: string): Promise<boolean> {
    const res = await this.db
      .prepare(`DELETE FROM synced_lists WHERE id = ? AND user_id = ?`)
      .bind(listId, userId)
      .run();
    return Number(res.meta?.changes ?? 0) > 0;
  }

  async listUserAlerts(userId: string): Promise<AlertRule[]> {
    const res = await this.db
      .prepare(
        `SELECT * FROM alert_rules WHERE user_id = ? ORDER BY created_at DESC`,
      )
      .bind(userId)
      .all<SqlRow>();
    return (res.results ?? []).map(mapAlertRuleRow);
  }

  async listEnabledAlerts(flavor?: FlavorId): Promise<AlertRule[]> {
    const res = flavor
      ? await this.db
          .prepare(
            `SELECT * FROM alert_rules WHERE enabled = 1 AND flavor = ? ORDER BY created_at ASC`,
          )
          .bind(flavor)
          .all<SqlRow>()
      : await this.db
          .prepare(
            `SELECT * FROM alert_rules WHERE enabled = 1 ORDER BY created_at ASC`,
          )
          .all<SqlRow>();
    return (res.results ?? []).map(mapAlertRuleRow);
  }

  async getAlertById(
    userId: string,
    alertId: string,
  ): Promise<AlertRule | null> {
    const row = await this.db
      .prepare(`SELECT * FROM alert_rules WHERE id = ? AND user_id = ?`)
      .bind(alertId, userId)
      .first<SqlRow>();
    return row ? mapAlertRuleRow(row) : null;
  }

  async createAlert(
    userId: string,
    input: CreateAlertRuleInput,
  ): Promise<AlertRule> {
    const { condition, maxPriceCopper, thresholdValue } =
      resolveCreateAlertThresholds(input);
    const id = `alt_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const note = input.note?.trim() ? input.note.trim() : null;

    await this.db
      .prepare(
        `INSERT INTO alert_rules (
          id, user_id, character_id, list_id, flavor, partition_key, faction, item_key,
          condition, max_price_copper, threshold_value, urgent, note,
          enabled, notify_onsite, email_enabled, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        userId,
        input.characterId ?? null,
        input.listId ?? null,
        input.flavor,
        input.partitionKey,
        input.faction,
        input.itemKey,
        condition,
        maxPriceCopper,
        thresholdValue,
        input.urgent ? 1 : 0,
        note,
        input.enabled === false ? 0 : 1,
        input.notifyOnsite === false ? 0 : 1,
        input.emailEnabled === false ? 0 : 1,
        now,
        now,
      )
      .run();

    const created = await this.getAlertById(userId, id);
    if (!created) {
      throw new Error(`Failed to load created alert "${id}"`);
    }
    return created;
  }

  async updateAlert(
    userId: string,
    alertId: string,
    patch: UpdateAlertRuleInput,
  ): Promise<AlertRule | null> {
    const existing = await this.getAlertById(userId, alertId);
    if (!existing) return null;

    const { condition, maxPriceCopper, thresholdValue } =
      resolveUpdateAlertThresholds(existing, patch);
    const characterId =
      patch.characterId === null
        ? null
        : (patch.characterId ?? existing.characterId ?? null);
    const listId =
      patch.listId === null ? null : (patch.listId ?? existing.listId ?? null);
    const partitionKey = patch.partitionKey ?? existing.partitionKey;
    const faction = patch.faction ?? existing.faction;
    const urgent =
      patch.urgent !== undefined ? patch.urgent : Boolean(existing.urgent);
    const note =
      patch.note === null
        ? null
        : patch.note !== undefined
          ? patch.note.trim() || null
          : (existing.note ?? null);
    const enabled = patch.enabled !== undefined ? patch.enabled : existing.enabled;
    const notifyOnsite =
      patch.notifyOnsite !== undefined
        ? patch.notifyOnsite
        : existing.notifyOnsite;
    const emailEnabled =
      patch.emailEnabled !== undefined
        ? patch.emailEnabled
        : existing.emailEnabled;
    const now = new Date().toISOString();

    await this.db
      .prepare(
        `UPDATE alert_rules
         SET character_id = ?, list_id = ?, partition_key = ?, faction = ?,
             condition = ?, max_price_copper = ?, threshold_value = ?, urgent = ?, note = ?,
             enabled = ?, notify_onsite = ?, email_enabled = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .bind(
        characterId,
        listId,
        partitionKey,
        faction,
        condition,
        maxPriceCopper,
        thresholdValue,
        urgent ? 1 : 0,
        note,
        enabled ? 1 : 0,
        notifyOnsite ? 1 : 0,
        emailEnabled ? 1 : 0,
        now,
        alertId,
        userId,
      )
      .run();

    return this.getAlertById(userId, alertId);
  }

  async deleteAlert(userId: string, alertId: string): Promise<boolean> {
    const res = await this.db
      .prepare(`DELETE FROM alert_rules WHERE id = ? AND user_id = ?`)
      .bind(alertId, userId)
      .run();
    return Number(res.meta?.changes ?? 0) > 0;
  }

  async listUserNotifications(
    userId: string,
    options?: { unreadOnly?: boolean; limit?: number },
  ): Promise<NotificationItem[]> {
    const limit = normalizeSafeLimit(options?.limit);
    const sql = options?.unreadOnly
      ? `SELECT * FROM notifications WHERE user_id = ? AND is_read = 0 ORDER BY created_at DESC LIMIT ?`
      : `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`;
    const res = await this.db.prepare(sql).bind(userId, limit).all<SqlRow>();
    return (res.results ?? []).map(mapNotificationRow);
  }

  async createNotificationIfAbsent(
    input: CreateNotificationInput,
  ): Promise<NotificationItem | null> {
    const observed = clampCopperPrice(input.observedPriceCopper);
    const threshold = assertCopperPrice(input.thresholdPriceCopper);
    const condition: AlertCondition =
      input.condition && isAlertCondition(input.condition)
        ? input.condition
        : 'below';
    const observedValue =
      input.observedValue !== undefined && Number.isFinite(input.observedValue)
        ? input.observedValue
        : observed;
    const thresholdValue =
      input.thresholdValue !== undefined && Number.isFinite(input.thresholdValue)
        ? input.thresholdValue
        : threshold;
    const deltaQty =
      input.deltaQty !== undefined && Number.isFinite(input.deltaQty)
        ? Math.trunc(input.deltaQty)
        : null;
    const soldPerDay =
      input.soldPerDay !== undefined && Number.isFinite(input.soldPerDay)
        ? input.soldPerDay
        : null;
    const id = `ntf_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    const res = await this.db
      .prepare(
        `INSERT OR IGNORE INTO notifications (
          id, user_id, alert_rule_id, flavor, partition_key, faction, item_key, item_name,
          observed_price_copper, threshold_price_copper, condition, observed_value, threshold_value,
          delta_qty, sold_per_day, urgent, snapshot_timestamp, is_read, emailed, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.userId,
        input.alertRuleId ?? null,
        input.flavor,
        input.partitionKey,
        input.faction,
        input.itemKey,
        input.itemName,
        observed,
        threshold,
        condition,
        observedValue,
        thresholdValue,
        deltaQty,
        soldPerDay,
        input.urgent ? 1 : 0,
        input.snapshotTimestamp,
        input.read ? 1 : 0,
        input.emailed ? 1 : 0,
        now,
      )
      .run();

    if (Number(res.meta?.changes ?? 0) === 0) {
      return null;
    }

    const row = await this.db
      .prepare(`SELECT * FROM notifications WHERE id = ?`)
      .bind(id)
      .first<SqlRow>();
    if (!row) {
      throw new Error(`Failed to load created notification "${id}"`);
    }
    return mapNotificationRow(row);
  }

  async createNotification(
    input: CreateNotificationInput,
  ): Promise<NotificationItem> {
    const created = await this.createNotificationIfAbsent(input);
    if (created) return created;
    if (input.alertRuleId) {
      const existing = await this.db
        .prepare(
          `SELECT * FROM notifications WHERE alert_rule_id = ? AND snapshot_timestamp = ? LIMIT 1`,
        )
        .bind(input.alertRuleId, input.snapshotTimestamp)
        .first<SqlRow>();
      if (existing) {
        return mapNotificationRow(existing);
      }
    }
    throw new Error('Failed to create notification');
  }

  async markNotificationRead(
    userId: string,
    notificationId: string,
  ): Promise<NotificationItem | null> {
    const res = await this.db
      .prepare(
        `UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?`,
      )
      .bind(notificationId, userId)
      .run();
    if (Number(res.meta?.changes ?? 0) === 0) return null;
    const row = await this.db
      .prepare(`SELECT * FROM notifications WHERE id = ? AND user_id = ?`)
      .bind(notificationId, userId)
      .first<SqlRow>();
    return row ? mapNotificationRow(row) : null;
  }

  async markNotificationEmailed(notificationId: string): Promise<void> {
    await this.db
      .prepare(`UPDATE notifications SET emailed = 1 WHERE id = ?`)
      .bind(notificationId)
      .run();
  }

  async hasNotificationForSnapshot(
    alertRuleId: string,
    snapshotTimestamp: number,
  ): Promise<boolean> {
    const row = await this.db
      .prepare(
        `SELECT 1 AS found FROM notifications WHERE alert_rule_id = ? AND snapshot_timestamp = ? LIMIT 1`,
      )
      .bind(alertRuleId, snapshotTimestamp)
      .first<SqlRow>();
    return Boolean(row);
  }

  async getSnapshotCursor(
    flavor: FlavorId,
    scopeKey = '__global__',
  ): Promise<SnapshotCursorRecord | null> {
    const normalizedScope = scopeKey || '__global__';
    const row = await this.db
      .prepare(
        `SELECT * FROM snapshot_cursors WHERE scope_key = ? AND flavor = ?`,
      )
      .bind(normalizedScope, flavor)
      .first<SqlRow>();
    return row ? mapSnapshotCursorRow(row, normalizedScope) : null;
  }

  async upsertSnapshotCursor(cursor: SnapshotCursorRecord): Promise<void> {
    const scopeKey = cursor.scopeKey || '__global__';
    await this.db
      .prepare(
        `INSERT INTO snapshot_cursors (scope_key, flavor, snapshot_path, snapshot_timestamp, evaluated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(scope_key, flavor) DO UPDATE SET
           snapshot_path = excluded.snapshot_path,
           snapshot_timestamp = excluded.snapshot_timestamp,
           evaluated_at = excluded.evaluated_at`,
      )
      .bind(
        scopeKey,
        cursor.flavor,
        cursor.snapshotPath,
        cursor.snapshotTimestamp,
        cursor.evaluatedAt,
      )
      .run();
  }

  async listAdmins(): Promise<AdminUserRecord[]> {
    const res = await this.db
      .prepare(
        `SELECT * FROM admin_users
         ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, created_at ASC`,
      )
      .all<SqlRow>();
    return (res.results ?? []).map(mapAdminUserRow);
  }

  async getAdminByBnetId(bnetId: string): Promise<AdminUserRecord | null> {
    const row = await this.db
      .prepare(`SELECT * FROM admin_users WHERE bnet_id = ?`)
      .bind(bnetId)
      .first<SqlRow>();
    return row ? mapAdminUserRow(row) : null;
  }

  async grantAdmin(input: GrantAdminInput): Promise<AdminUserRecord> {
    const role: AdminRole = input.role === 'owner' ? 'owner' : 'admin';
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO admin_users (bnet_id, battletag, role, granted_by, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(bnet_id) DO UPDATE SET
           battletag = excluded.battletag,
           role = CASE WHEN admin_users.role = 'owner' THEN 'owner' ELSE excluded.role END,
           granted_by = excluded.granted_by`,
      )
      .bind(input.bnetId, input.battletag, role, input.grantedBy, now)
      .run();
    const record = await this.getAdminByBnetId(input.bnetId);
    if (!record) {
      throw new Error(`Failed to load granted admin "${input.bnetId}"`);
    }
    return record;
  }

  async revokeAdmin(bnetId: string): Promise<boolean> {
    const res = await this.db
      .prepare(`DELETE FROM admin_users WHERE bnet_id = ? AND role != 'owner'`)
      .bind(bnetId)
      .run();
    return Number(res.meta?.changes ?? 0) > 0;
  }

  async searchUsers(query: string, limit = 25): Promise<UserRecord[]> {
    const safeLimit = normalizeSafeLimit(limit);
    const pattern = buildUserSearchPattern(query);
    const res = pattern
      ? await this.db
          .prepare(
            `SELECT * FROM users
             WHERE LOWER(battletag) LIKE LOWER(?) ESCAPE '\\'
                OR LOWER(bnet_id) LIKE LOWER(?) ESCAPE '\\'
             ORDER BY updated_at DESC
             LIMIT ?`,
          )
          .bind(pattern, pattern, safeLimit)
          .all<SqlRow>()
      : await this.db
          .prepare(`SELECT * FROM users ORDER BY updated_at DESC LIMIT ?`)
          .bind(safeLimit)
          .all<SqlRow>();
    return (res.results ?? []).map(mapUserRow);
  }

  async createChatReport(input: CreateChatReportInput): Promise<ChatReportRecord> {
    const id = `rep_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    try {
      await this.db
        .prepare(
          `INSERT INTO chat_reports (
            id, message_id, message_author, message_user_id, message_battletag,
            message_text, message_faction, message_flavor, message_created_at,
            reporter_user_id, reporter_battletag, reason, details,
            status, resolved_by, resolution_note, created_at, resolved_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, NULL, ?, NULL)`,
        )
        .bind(
          id,
          input.messageId,
          input.messageAuthor,
          input.messageUserId ?? null,
          input.messageBattletag ?? null,
          input.messageText,
          input.messageFaction,
          input.messageFlavor,
          input.messageCreatedAt,
          input.reporterUserId,
          input.reporterBattletag,
          input.reason,
          input.details ?? null,
          now,
        )
        .run();
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new DuplicateChatReportError();
      }
      throw err;
    }
    const created = await this.getChatReportById(id);
    if (!created) {
      throw new Error(`Failed to load created chat report "${id}"`);
    }
    return created;
  }

  async listChatReports(options?: {
    status?: ChatReportStatus;
    limit?: number;
  }): Promise<ChatReportRecord[]> {
    const limit = normalizeSafeLimit(options?.limit);
    const res = options?.status
      ? await this.db
          .prepare(
            `SELECT * FROM chat_reports WHERE status = ? ORDER BY created_at DESC LIMIT ?`,
          )
          .bind(options.status, limit)
          .all<SqlRow>()
      : await this.db
          .prepare(
            `SELECT * FROM chat_reports
             ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, created_at DESC
             LIMIT ?`,
          )
          .bind(limit)
          .all<SqlRow>();
    return (res.results ?? []).map(mapChatReportRow);
  }

  async getChatReportById(reportId: string): Promise<ChatReportRecord | null> {
    const row = await this.db
      .prepare(`SELECT * FROM chat_reports WHERE id = ?`)
      .bind(reportId)
      .first<SqlRow>();
    return row ? mapChatReportRow(row) : null;
  }

  async updateChatReport(
    reportId: string,
    patch: UpdateChatReportInput,
  ): Promise<ChatReportRecord | null> {
    const existing = await this.getChatReportById(reportId);
    if (!existing) return null;

    const resolvedAt =
      patch.status === 'open' ? null : new Date().toISOString();
    await this.db
      .prepare(
        `UPDATE chat_reports
         SET status = ?, resolved_by = ?, resolution_note = ?, resolved_at = ?
         WHERE id = ?`,
      )
      .bind(
        patch.status,
        patch.resolvedBy,
        patch.resolutionNote ?? null,
        resolvedAt,
        reportId,
      )
      .run();
    return this.getChatReportById(reportId);
  }

  async createChatModeration(
    input: CreateChatModerationInput,
  ): Promise<ChatModerationRecord> {
    const id = `mod_${crypto.randomUUID()}`;
    const action: ChatModerationAction =
      input.action === 'ban' ? 'ban' : 'mute';
    const expiresAt =
      input.expiresAt !== undefined && input.expiresAt !== null
        ? Math.trunc(input.expiresAt)
        : null;
    const now = new Date().toISOString();

    await this.db
      .prepare(
        `INSERT INTO chat_moderations (
          id, target_user_id, target_battletag, action, reason,
          issued_by, expires_at, revoked_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .bind(
        id,
        input.targetUserId,
        input.targetBattletag ?? null,
        action,
        input.reason ?? null,
        input.issuedBy,
        expiresAt,
        now,
      )
      .run();

    const row = await this.db
      .prepare(`SELECT * FROM chat_moderations WHERE id = ?`)
      .bind(id)
      .first<SqlRow>();
    if (!row) {
      throw new Error(`Failed to load created chat moderation "${id}"`);
    }
    return mapChatModerationRow(row);
  }

  async listChatModerations(options?: {
    activeOnly?: boolean;
    limit?: number;
    nowMs?: number;
  }): Promise<ChatModerationRecord[]> {
    const limit = normalizeSafeLimit(options?.limit);
    const nowMs = options?.nowMs ?? Date.now();
    const res = options?.activeOnly
      ? await this.db
          .prepare(
            `SELECT * FROM chat_moderations
             WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)
             ORDER BY created_at DESC
             LIMIT ?`,
          )
          .bind(nowMs, limit)
          .all<SqlRow>()
      : await this.db
          .prepare(
            `SELECT * FROM chat_moderations ORDER BY created_at DESC LIMIT ?`,
          )
          .bind(limit)
          .all<SqlRow>();
    return (res.results ?? []).map(mapChatModerationRow);
  }

  async getActiveChatModeration(
    userId: string,
    nowMs = Date.now(),
  ): Promise<ChatModerationStatus> {
    const res = await this.db
      .prepare(
        `SELECT * FROM chat_moderations
         WHERE target_user_id = ? AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY created_at DESC`,
      )
      .bind(userId, nowMs)
      .all<SqlRow>();
    const rows = (res.results ?? []).map(mapChatModerationRow);
    return resolveActiveChatModerationFromRows(rows, nowMs);
  }

  async revokeChatModeration(id: string): Promise<boolean> {
    const now = Date.now();
    const res = await this.db
      .prepare(
        `UPDATE chat_moderations
         SET revoked_at = ?
         WHERE id = ? AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > ?)`,
      )
      .bind(new Date(now).toISOString(), id, now)
      .run();
    return Number(res.meta?.changes ?? 0) > 0;
  }

  async listAnnouncements(limit = 50): Promise<AnnouncementRecord[]> {
    const safeLimit = normalizeSafeLimit(limit);
    const res = await this.db
      .prepare(
        `SELECT * FROM announcements ORDER BY pinned DESC, created_at DESC LIMIT ?`,
      )
      .bind(safeLimit)
      .all<SqlRow>();
    return (res.results ?? []).map(mapAnnouncementRow);
  }

  async createAnnouncement(
    input: CreateAnnouncementInput,
  ): Promise<AnnouncementRecord> {
    const id = `ann_${crypto.randomUUID()}`;
    const category = normalizeAnnouncementCategory(input.category);
    const pinned = input.pinned ? 1 : 0;
    const now = new Date().toISOString();

    await this.db
      .prepare(
        `INSERT INTO announcements (
          id, title, body, category, pinned, author_battletag, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.title,
        input.body,
        category,
        pinned,
        input.authorBattletag,
        now,
      )
      .run();

    const row = await this.db
      .prepare(`SELECT * FROM announcements WHERE id = ?`)
      .bind(id)
      .first<SqlRow>();
    if (!row) {
      throw new Error(`Failed to load created announcement "${id}"`);
    }
    return mapAnnouncementRow(row);
  }

  async deleteAnnouncement(id: string): Promise<boolean> {
    const res = await this.db
      .prepare(`DELETE FROM announcements WHERE id = ?`)
      .bind(id)
      .run();
    return Number(res.meta?.changes ?? 0) > 0;
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}
