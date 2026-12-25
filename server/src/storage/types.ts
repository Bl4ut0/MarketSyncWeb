import type {
  AdminRole,
  AdminUserRecord,
  AlertCondition,
  AlertRule,
  AnnouncementCategory,
  AnnouncementRecord,
  ChatBadgeId,
  ChatModerationAction,
  ChatModerationRecord,
  ChatModerationStatus,
  ChatReportReason,
  ChatReportRecord,
  ChatReportStatus,
  CustomCharacterInput,
  FactionPartition,
  FlavorId,
  LinkedCharacter,
  NotificationItem,
  ShoppingList,
  UserBagEntry,
  UserFavoriteItem,
  UserPreferences,
} from '@marketsync/shared';

export interface UserRecord {
  id: string;
  bnetId: string;
  battletag: string;
  region: string;
  notificationEmail: string | null;
  emailEnabled: boolean;
  onSiteEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertUserInput {
  id: string;
  bnetId: string;
  battletag: string;
  region: string;
}

export interface UpdateNotificationSettingsInput {
  notificationEmail?: string | null;
  emailEnabled?: boolean;
  onSiteEnabled?: boolean;
}

export interface SessionRecord {
  id: string;
  userId: string;
  accessToken: string;
  refreshToken: string | null;
  region: string;
  expiresAt: number;
  createdAt: string;
}

export interface SyncedListRecord {
  id: string;
  userId: string;
  name: string;
  flavor?: FlavorId;
  partitionKey?: string;
  faction?: FactionPartition;
  characterId?: string;
  ms1String: string;
  list: ShoppingList;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSyncedListInput {
  userId: string;
  name: string;
  flavor?: FlavorId;
  partitionKey?: string;
  faction?: FactionPartition;
  characterId?: string;
  ms1String: string;
  list: ShoppingList;
}

export interface CreateAlertRuleInput {
  characterId?: string;
  listId?: string;
  flavor: FlavorId;
  partitionKey: string;
  faction: FactionPartition;
  itemKey: string;
  condition?: AlertCondition;
  maxPriceCopper?: number;
  thresholdValue?: number;
  urgent?: boolean;
  note?: string;
  enabled?: boolean;
  notifyOnsite?: boolean;
  emailEnabled?: boolean;
}

export interface UpdateAlertRuleInput {
  characterId?: string | null;
  listId?: string | null;
  partitionKey?: string;
  faction?: FactionPartition;
  condition?: AlertCondition;
  maxPriceCopper?: number;
  thresholdValue?: number;
  urgent?: boolean;
  note?: string | null;
  enabled?: boolean;
  notifyOnsite?: boolean;
  emailEnabled?: boolean;
}

export interface CreateNotificationInput {
  userId: string;
  alertRuleId?: string;
  flavor: FlavorId;
  partitionKey: string;
  faction: FactionPartition;
  itemKey: string;
  itemName: string;
  observedPriceCopper: number;
  thresholdPriceCopper: number;
  condition?: AlertCondition;
  observedValue?: number;
  thresholdValue?: number;
  deltaQty?: number;
  soldPerDay?: number;
  urgent?: boolean;
  snapshotTimestamp: number;
  read?: boolean;
  emailed?: boolean;
}

export interface UpsertUserPreferencesInput {
  activeCharacterId?: string | null;
  defaultFlavor?: FlavorId | null;
  defaultPartition?: string | null;
  defaultFaction?: FactionPartition | null;
  language?: string | null;
  sceneId?: string | null;
  bagIcons?: Record<string, string> | null;
  chatBadge?: ChatBadgeId | null;
  favorites?: UserFavoriteItem[];
  favoriteCharacters?: string[];
  bags?: Record<string, UserBagEntry> | null;
}

export interface GrantAdminInput {
  bnetId: string;
  battletag: string;
  role?: AdminRole;
  grantedBy: string;
}

export interface CreateChatReportInput {
  messageId: number;
  messageAuthor: string;
  messageUserId?: string | null;
  messageBattletag?: string | null;
  messageText: string;
  messageFaction: string;
  messageFlavor: string;
  messageCreatedAt: number;
  reporterUserId: string;
  reporterBattletag: string;
  reason: ChatReportReason;
  details?: string | null;
}

export interface UpdateChatReportInput {
  status: ChatReportStatus;
  resolvedBy: string;
  resolutionNote?: string | null;
}

export interface CreateChatModerationInput {
  targetUserId: string;
  targetBattletag?: string | null;
  action: ChatModerationAction;
  reason?: string | null;
  issuedBy: string;
  expiresAt?: number | null;
}

export interface CreateAnnouncementInput {
  title: string;
  body: string;
  category?: AnnouncementCategory;
  pinned?: boolean;
  authorBattletag: string;
}

export interface SnapshotCursorRecord {
  scopeKey?: string;
  flavor: FlavorId;
  snapshotPath: string;
  snapshotTimestamp: number;
  evaluatedAt: string;
}

export class PersistenceUnavailableError extends Error {
  readonly status = 501;
  readonly code = 'persistence_unavailable';

  constructor(
    message = 'Persistent storage is unavailable in zero-database mode.',
  ) {
    super(message);
    this.name = 'PersistenceUnavailableError';
  }
}

export interface StorageAdapter {
  readonly supportsPersistence: boolean;

  upsertUser(input: UpsertUserInput): UserRecord | Promise<UserRecord>;
  getUserById(userId: string): UserRecord | null | Promise<UserRecord | null>;
  updateNotificationSettings(
    userId: string,
    input: UpdateNotificationSettingsInput,
  ): UserRecord | null | Promise<UserRecord | null>;

  createSession(session: SessionRecord): SessionRecord | Promise<SessionRecord>;
  getSession(sessionId: string): SessionRecord | null | Promise<SessionRecord | null>;
  deleteSession(sessionId: string): void | Promise<void>;
  purgeExpiredSessions(nowMs?: number): number | Promise<number>;

  replaceUserCharacters(
    userId: string,
    characters: LinkedCharacter[],
  ): LinkedCharacter[] | Promise<LinkedCharacter[]>;
  listUserCharacters(
    userId: string,
  ): LinkedCharacter[] | Promise<LinkedCharacter[]>;
  createCustomCharacter(
    userId: string,
    input: CustomCharacterInput,
  ): LinkedCharacter | Promise<LinkedCharacter>;
  deleteCustomCharacter(
    userId: string,
    characterId: string,
  ): boolean | Promise<boolean>;

  getUserPreferences(
    userId: string,
  ): UserPreferences | null | Promise<UserPreferences | null>;
  upsertUserPreferences(
    userId: string,
    input: UpsertUserPreferencesInput,
  ): UserPreferences | Promise<UserPreferences>;

  listUserLists(userId: string): SyncedListRecord[] | Promise<SyncedListRecord[]>;
  createUserList(
    input: CreateSyncedListInput,
  ): SyncedListRecord | Promise<SyncedListRecord>;
  deleteUserList(userId: string, listId: string): boolean | Promise<boolean>;

  listUserAlerts(userId: string): AlertRule[] | Promise<AlertRule[]>;
  listEnabledAlerts(flavor?: FlavorId): AlertRule[] | Promise<AlertRule[]>;
  getAlertById(
    userId: string,
    alertId: string,
  ): AlertRule | null | Promise<AlertRule | null>;
  createAlert(
    userId: string,
    input: CreateAlertRuleInput,
  ): AlertRule | Promise<AlertRule>;
  updateAlert(
    userId: string,
    alertId: string,
    patch: UpdateAlertRuleInput,
  ): AlertRule | null | Promise<AlertRule | null>;
  deleteAlert(userId: string, alertId: string): boolean | Promise<boolean>;

  listUserNotifications(
    userId: string,
    options?: { unreadOnly?: boolean; limit?: number },
  ): NotificationItem[] | Promise<NotificationItem[]>;
  createNotification(
    input: CreateNotificationInput,
  ): NotificationItem | Promise<NotificationItem>;
  createNotificationIfAbsent(
    input: CreateNotificationInput,
  ): NotificationItem | null | Promise<NotificationItem | null>;
  markNotificationRead(
    userId: string,
    notificationId: string,
  ): NotificationItem | null | Promise<NotificationItem | null>;
  markNotificationEmailed(notificationId: string): void | Promise<void>;
  hasNotificationForSnapshot(
    alertRuleId: string,
    snapshotTimestamp: number,
  ): boolean | Promise<boolean>;

  getSnapshotCursor(
    flavor: FlavorId,
    scopeKey?: string,
  ): SnapshotCursorRecord | null | Promise<SnapshotCursorRecord | null>;
  upsertSnapshotCursor(
    cursor: SnapshotCursorRecord,
  ): void | Promise<void>;

  listAdmins(): AdminUserRecord[] | Promise<AdminUserRecord[]>;
  getAdminByBnetId(
    bnetId: string,
  ): AdminUserRecord | null | Promise<AdminUserRecord | null>;
  grantAdmin(input: GrantAdminInput): AdminUserRecord | Promise<AdminUserRecord>;
  revokeAdmin(bnetId: string): boolean | Promise<boolean>;
  searchUsers(
    query: string,
    limit?: number,
  ): UserRecord[] | Promise<UserRecord[]>;

  createChatReport(
    input: CreateChatReportInput,
  ): ChatReportRecord | Promise<ChatReportRecord>;
  listChatReports(options?: {
    status?: ChatReportStatus;
    limit?: number;
  }): ChatReportRecord[] | Promise<ChatReportRecord[]>;
  getChatReportById(
    reportId: string,
  ): ChatReportRecord | null | Promise<ChatReportRecord | null>;
  updateChatReport(
    reportId: string,
    patch: UpdateChatReportInput,
  ): ChatReportRecord | null | Promise<ChatReportRecord | null>;

  createChatModeration(
    input: CreateChatModerationInput,
  ): ChatModerationRecord | Promise<ChatModerationRecord>;
  listChatModerations(options?: {
    activeOnly?: boolean;
    limit?: number;
    nowMs?: number;
  }): ChatModerationRecord[] | Promise<ChatModerationRecord[]>;
  getActiveChatModeration(
    userId: string,
    nowMs?: number,
  ): ChatModerationStatus | Promise<ChatModerationStatus>;
  revokeChatModeration(id: string): boolean | Promise<boolean>;

  listAnnouncements(limit?: number): AnnouncementRecord[] | Promise<AnnouncementRecord[]>;
  createAnnouncement(
    input: CreateAnnouncementInput,
  ): AnnouncementRecord | Promise<AnnouncementRecord>;
  deleteAnnouncement(id: string): boolean | Promise<boolean>;

  close(): void | Promise<void>;
}
