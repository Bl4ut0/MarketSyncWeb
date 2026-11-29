import type {
  AdminUserRecord,
  AlertCondition,
  AlertRule,
  AnnouncementRecord,
  ChatModerationRecord,
  ChatModerationStatus,
  ChatReportRecord,
  ChatReportStatus,
  CustomCharacterInput,
  FactionPartition,
  FlavorId,
  LinkedCharacter,
  NotificationItem,
  UserPreferences,
} from '@marketsync/shared';
import { describe, expect, it, vi } from 'vitest';
import { MockEmailAdapter } from '../src/notifications/email.js';
import { evaluatePriceAlerts } from '../src/notifications/evaluator.js';
import {
  BREVO_SMTP_EMAIL_ENDPOINT,
  BrevoEmailAdapter,
  DEFAULT_PUBLIC_BASE_URL,
  createEmailAdapterFromEnv,
  resolvePublicBaseUrl,
} from '../src/notifications/provider.js';
import {
  buildSampleAlertTemplateData,
  formatCopperHtml,
  formatCopperText,
  renderAlertEmail,
} from '../src/notifications/templates.js';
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
} from '../src/storage/types.js';

class InMemoryAlertStorage implements StorageAdapter {
  readonly supportsPersistence = true;
  private users = new Map<string, UserRecord>();
  private characters = new Map<string, LinkedCharacter[]>();
  private alerts = new Map<string, AlertRule>();
  private notifications: NotificationItem[] = [];
  private cursors = new Map<string, SnapshotCursorRecord>();
  private seq = 1;

  upsertUser(input: UpsertUserInput): UserRecord {
    const now = new Date().toISOString();
    const existing = this.users.get(input.id);
    const user: UserRecord = {
      id: input.id,
      bnetId: input.bnetId,
      battletag: input.battletag,
      region: input.region,
      notificationEmail: existing?.notificationEmail ?? null,
      emailEnabled: existing?.emailEnabled ?? false,
      onSiteEnabled: existing?.onSiteEnabled ?? true,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.users.set(input.id, user);
    return user;
  }

  getUserById(userId: string): UserRecord | null {
    return this.users.get(userId) ?? null;
  }

  updateNotificationSettings(
    userId: string,
    input: UpdateNotificationSettingsInput,
  ): UserRecord | null {
    const user = this.users.get(userId);
    if (!user) return null;
    const updated: UserRecord = {
      ...user,
      notificationEmail:
        input.notificationEmail !== undefined
          ? input.notificationEmail
          : user.notificationEmail,
      emailEnabled:
        input.emailEnabled !== undefined
          ? input.emailEnabled
          : user.emailEnabled,
      onSiteEnabled:
        input.onSiteEnabled !== undefined
          ? input.onSiteEnabled
          : user.onSiteEnabled,
      updatedAt: new Date().toISOString(),
    };
    this.users.set(userId, updated);
    return updated;
  }

  createSession(session: SessionRecord): SessionRecord {
    return session;
  }
  getSession(): SessionRecord | null {
    return null;
  }
  deleteSession(): void {}
  purgeExpiredSessions(): number {
    return 0;
  }

  replaceUserCharacters(
    userId: string,
    characters: LinkedCharacter[],
  ): LinkedCharacter[] {
    this.characters.set(userId, [...characters]);
    return [...characters];
  }
  listUserCharacters(userId: string): LinkedCharacter[] {
    return [...(this.characters.get(userId) ?? [])];
  }
  createCustomCharacter(
    userId: string,
    input: CustomCharacterInput,
  ): LinkedCharacter {
    const char: LinkedCharacter = {
      id: `char_${this.seq++}`,
      userId,
      region: input.region ?? 'us',
      flavor: input.flavor,
      namespace: `${input.flavor}-us`,
      name: input.name,
      realmSlug: input.realmSlug,
      ruleset: input.ruleset,
      faction: input.faction,
      source: 'custom',
    };
    const existing = this.characters.get(userId) ?? [];
    existing.push(char);
    this.characters.set(userId, existing);
    return char;
  }
  deleteCustomCharacter(): boolean {
    return false;
  }

  getUserPreferences(): UserPreferences | null {
    return null;
  }
  upsertUserPreferences(
    _userId: string,
    input: UpsertUserPreferencesInput,
  ): UserPreferences {
    return {
      activeCharacterId: input.activeCharacterId ?? null,
      defaultFlavor: input.defaultFlavor ?? null,
      defaultPartition: input.defaultPartition ?? null,
      defaultFaction: input.defaultFaction ?? null,
      favorites: input.favorites ?? [],
      bags: input.bags ?? null,
      updatedAt: new Date().toISOString(),
    };
  }

  listUserLists(): SyncedListRecord[] {
    return [];
  }
  createUserList(input: CreateSyncedListInput): SyncedListRecord {
    const now = new Date().toISOString();
    return {
      id: `lst_${this.seq++}`,
      userId: input.userId,
      name: input.name,
      flavor: input.flavor,
      partitionKey: input.partitionKey,
      faction: input.faction,
      characterId: input.characterId,
      ms1String: input.ms1String,
      list: input.list,
      createdAt: now,
      updatedAt: now,
    };
  }
  deleteUserList(): boolean {
    return false;
  }

  listUserAlerts(userId: string): AlertRule[] {
    return Array.from(this.alerts.values()).filter((a) => a.userId === userId);
  }
  listEnabledAlerts(flavor?: FlavorId): AlertRule[] {
    return Array.from(this.alerts.values()).filter(
      (a) => a.enabled && (!flavor || a.flavor === flavor),
    );
  }
  getAlertById(userId: string, alertId: string): AlertRule | null {
    const found = this.alerts.get(alertId);
    return found && found.userId === userId ? found : null;
  }
  createAlert(userId: string, input: CreateAlertRuleInput): AlertRule {
    const id = `alt_${this.seq++}`;
    const now = new Date().toISOString();
    const thresholdValue = input.thresholdValue ?? input.maxPriceCopper ?? 0;
    const maxPriceCopper = input.maxPriceCopper ?? thresholdValue;
    const rule: AlertRule = {
      id,
      userId,
      ...(input.characterId ? { characterId: input.characterId } : {}),
      ...(input.listId ? { listId: input.listId } : {}),
      flavor: input.flavor,
      partitionKey: input.partitionKey,
      faction: input.faction,
      itemKey: input.itemKey,
      condition: input.condition ?? 'below',
      maxPriceCopper,
      thresholdCopper: maxPriceCopper,
      thresholdValue,
      ...(input.urgent !== undefined ? { urgent: input.urgent } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
      enabled: input.enabled ?? true,
      notifyOnsite: input.notifyOnsite ?? true,
      emailEnabled: input.emailEnabled ?? true,
      createdAt: now,
      updatedAt: now,
    };
    this.alerts.set(id, rule);
    return rule;
  }
  updateAlert(
    userId: string,
    alertId: string,
    patch: UpdateAlertRuleInput,
  ): AlertRule | null {
    const existing = this.getAlertById(userId, alertId);
    if (!existing) return null;
    const updated: AlertRule = {
      ...existing,
      ...(patch.condition !== undefined ? { condition: patch.condition } : {}),
      ...(patch.maxPriceCopper !== undefined
        ? {
            maxPriceCopper: patch.maxPriceCopper,
            thresholdCopper: patch.maxPriceCopper,
          }
        : {}),
      ...(patch.thresholdValue !== undefined
        ? { thresholdValue: patch.thresholdValue }
        : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      updatedAt: new Date().toISOString(),
    };
    this.alerts.set(alertId, updated);
    return updated;
  }
  deleteAlert(userId: string, alertId: string): boolean {
    const existing = this.getAlertById(userId, alertId);
    if (!existing) return false;
    return this.alerts.delete(alertId);
  }

  listUserNotifications(
    userId: string,
    options?: { unreadOnly?: boolean; limit?: number },
  ): NotificationItem[] {
    return this.notifications
      .filter(
        (n) => n.userId === userId && (!options?.unreadOnly || !n.read),
      )
      .slice(0, options?.limit ?? 100);
  }
  createNotificationIfAbsent(
    input: CreateNotificationInput,
  ): NotificationItem | null {
    if (
      input.alertRuleId &&
      this.hasNotificationForSnapshot(input.alertRuleId, input.snapshotTimestamp)
    ) {
      return null;
    }
    const item: NotificationItem = {
      id: `ntf_${this.seq++}`,
      userId: input.userId,
      ...(input.alertRuleId ? { alertRuleId: input.alertRuleId } : {}),
      flavor: input.flavor,
      partitionKey: input.partitionKey,
      faction: input.faction,
      itemKey: input.itemKey,
      itemName: input.itemName,
      observedPriceCopper: input.observedPriceCopper,
      thresholdPriceCopper: input.thresholdPriceCopper,
      ...(input.condition !== undefined ? { condition: input.condition } : {}),
      ...(input.observedValue !== undefined
        ? { observedValue: input.observedValue }
        : {}),
      ...(input.thresholdValue !== undefined
        ? { thresholdValue: input.thresholdValue }
        : {}),
      ...(input.deltaQty !== undefined ? { deltaQty: input.deltaQty } : {}),
      ...(input.soldPerDay !== undefined
        ? { soldPerDay: input.soldPerDay }
        : {}),
      ...(input.urgent !== undefined ? { urgent: input.urgent } : {}),
      snapshotTimestamp: input.snapshotTimestamp,
      read: Boolean(input.read),
      emailed: Boolean(input.emailed),
      createdAt: new Date().toISOString(),
    };
    this.notifications.push(item);
    return item;
  }
  createNotification(input: CreateNotificationInput): NotificationItem {
    const created = this.createNotificationIfAbsent(input);
    if (created) return created;
    const existing = this.notifications.find(
      (n) =>
        n.alertRuleId === input.alertRuleId &&
        n.snapshotTimestamp === input.snapshotTimestamp,
    );
    if (!existing) throw new Error('Failed to create notification');
    return existing;
  }
  markNotificationRead(
    userId: string,
    notificationId: string,
  ): NotificationItem | null {
    const found = this.notifications.find(
      (n) => n.id === notificationId && n.userId === userId,
    );
    if (!found) return null;
    found.read = true;
    return found;
  }
  markNotificationEmailed(notificationId: string): void {
    const found = this.notifications.find((n) => n.id === notificationId);
    if (found) found.emailed = true;
  }
  hasNotificationForSnapshot(
    alertRuleId: string,
    snapshotTimestamp: number,
  ): boolean {
    return this.notifications.some(
      (n) =>
        n.alertRuleId === alertRuleId &&
        n.snapshotTimestamp === snapshotTimestamp,
    );
  }

  getSnapshotCursor(
    flavor: FlavorId,
    scopeKey = '__global__',
  ): SnapshotCursorRecord | null {
    return this.cursors.get(`${scopeKey}:${flavor}`) ?? null;
  }
  upsertSnapshotCursor(cursor: SnapshotCursorRecord): void {
    const scope = cursor.scopeKey || '__global__';
    this.cursors.set(`${scope}:${cursor.flavor}`, cursor);
  }
  listAdmins(): AdminUserRecord[] {
    return [];
  }
  getAdminByBnetId(): AdminUserRecord | null {
    return null;
  }
  grantAdmin(input: GrantAdminInput): AdminUserRecord {
    return {
      bnetId: input.bnetId,
      battletag: input.battletag,
      role: input.role ?? 'admin',
      grantedBy: input.grantedBy,
      createdAt: new Date().toISOString(),
    };
  }
  revokeAdmin(): boolean {
    return false;
  }
  searchUsers(): UserRecord[] {
    return [];
  }
  createChatReport(input: CreateChatReportInput): ChatReportRecord {
    return {
      id: `rep_${this.seq++}`,
      messageId: input.messageId,
      messageAuthor: input.messageAuthor,
      messageUserId: input.messageUserId ?? null,
      messageBattletag: input.messageBattletag ?? null,
      messageText: input.messageText,
      messageFaction: input.messageFaction,
      messageFlavor: input.messageFlavor,
      messageCreatedAt: input.messageCreatedAt,
      reporterUserId: input.reporterUserId,
      reporterBattletag: input.reporterBattletag,
      reason: input.reason,
      details: input.details ?? null,
      status: 'open',
      resolvedBy: null,
      resolutionNote: null,
      createdAt: new Date().toISOString(),
      resolvedAt: null,
    };
  }
  listChatReports(_options?: {
    status?: ChatReportStatus;
    limit?: number;
  }): ChatReportRecord[] {
    return [];
  }
  getChatReportById(): ChatReportRecord | null {
    return null;
  }
  updateChatReport(
    _reportId: string,
    _patch: UpdateChatReportInput,
  ): ChatReportRecord | null {
    return null;
  }
  createChatModeration(input: CreateChatModerationInput): ChatModerationRecord {
    return {
      id: `mod_${this.seq++}`,
      targetUserId: input.targetUserId,
      targetBattletag: input.targetBattletag ?? null,
      action: input.action,
      reason: input.reason ?? null,
      issuedBy: input.issuedBy,
      expiresAt: input.expiresAt ?? null,
      revokedAt: null,
      createdAt: new Date().toISOString(),
    };
  }
  listChatModerations(): ChatModerationRecord[] {
    return [];
  }
  getActiveChatModeration(): ChatModerationStatus {
    return { muted: false, banned: false, reason: null, expiresAt: null };
  }
  revokeChatModeration(): boolean {
    return false;
  }
  listAnnouncements(): AnnouncementRecord[] {
    return [];
  }
  createAnnouncement(input: CreateAnnouncementInput): AnnouncementRecord {
    return {
      id: `ann_${this.seq++}`,
      title: input.title,
      body: input.body,
      category: input.category ?? 'update',
      pinned: Boolean(input.pinned),
      authorBattletag: input.authorBattletag,
      createdAt: new Date().toISOString(),
    };
  }
  deleteAnnouncement(): boolean {
    return false;
  }
  close(): void {}
}

describe('Pluggable Email Provider Framework', () => {
  it('resolvePublicBaseUrl normalizes trailing slashes and rejects unsafe schemes', () => {
    expect(resolvePublicBaseUrl()).toBe(DEFAULT_PUBLIC_BASE_URL);
    expect(resolvePublicBaseUrl({ EMAIL_PUBLIC_BASE_URL: '   ' })).toBe(
      DEFAULT_PUBLIC_BASE_URL,
    );
    expect(
      resolvePublicBaseUrl({
        EMAIL_PUBLIC_BASE_URL: ' https://alerts.example.com/// ',
      }),
    ).toBe('https://alerts.example.com');
    expect(
      resolvePublicBaseUrl({ EMAIL_PUBLIC_BASE_URL: 'javascript:alert(1)' }),
    ).toBe(DEFAULT_PUBLIC_BASE_URL);
  });

  it('createEmailAdapterFromEnv selects none, webhook, brevo, and smtp fallbacks safely', async () => {
    // Default / empty -> none
    const empty = createEmailAdapterFromEnv({});
    expect(empty.name).toBe('null');
    expect(empty.configured).toBe(false);

    // Explicit none suppresses inferred webhook/brevo credentials
    const forcedNone = createEmailAdapterFromEnv({
      EMAIL_PROVIDER: 'none',
      EMAIL_WEBHOOK_URL: 'https://hooks.marketsync.test/send',
      BREVO_API_KEY: 'xkeysib-test',
      EMAIL_FROM_ADDRESS: 'alerts@marketsync.test',
    });
    expect(forcedNone.name).toBe('null');
    expect(forcedNone.configured).toBe(false);

    // Infer webhook when EMAIL_PROVIDER omitted and EMAIL_WEBHOOK_URL set
    const inferredWebhook = createEmailAdapterFromEnv({
      EMAIL_WEBHOOK_URL: 'https://hooks.marketsync.test/send',
      EMAIL_WEBHOOK_TOKEN: 'secret-tok',
      EMAIL_FROM_ADDRESS: 'alerts@marketsync.test',
    });
    expect(inferredWebhook.name).toBe('webhook');
    expect(inferredWebhook.configured).toBe(true);

    // Infer brevo when BREVO_API_KEY + EMAIL_FROM_ADDRESS set
    const inferredBrevo = createEmailAdapterFromEnv({
      BREVO_API_KEY: 'xkeysib-test',
      EMAIL_FROM_ADDRESS: 'alerts@marketsync.test',
      EMAIL_FROM_NAME: 'MarketSync Watcher',
    });
    expect(inferredBrevo.name).toBe('brevo');
    expect(inferredBrevo.configured).toBe(true);

    // Partial brevo credentials -> NullEmailAdapter
    expect(
      createEmailAdapterFromEnv({
        BREVO_API_KEY: 'xkeysib-test',
      }).configured,
    ).toBe(false);
    expect(
      createEmailAdapterFromEnv({
        EMAIL_PROVIDER: 'brevo',
        BREVO_API_KEY: 'xkeysib-test',
      }).configured,
    ).toBe(false);

    // Worker runtime fallback for EMAIL_PROVIDER=smtp (no createSmtpAdapter hook)
    const workerSmtp = createEmailAdapterFromEnv({
      EMAIL_PROVIDER: 'smtp',
      SMTP_HOST: 'smtp.example.test',
    });
    expect(workerSmtp.name).toBe('smtp');
    expect(workerSmtp.configured).toBe(false);
    expect(
      await workerSmtp.send({
        to: 'user@example.com',
        subject: 'Test',
        text: 'Hello',
      }),
    ).toEqual({
      ok: false,
      error:
        'SMTP requires Node runtime; use EMAIL_PROVIDER=brevo or webhook on Cloudflare Workers.',
    });

    // Custom createSmtpAdapter hook receives normalized env
    const customMock = new MockEmailAdapter();
    const createSmtpAdapter = vi.fn(() => customMock);
    const hooked = createEmailAdapterFromEnv(
      {
        EMAIL_PROVIDER: 'smtp',
        SMTP_HOST: 'smtp.internal',
        SMTP_PORT: '587',
      },
      { createSmtpAdapter },
    );
    expect(createSmtpAdapter).toHaveBeenCalledWith(
      expect.objectContaining({
        EMAIL_PROVIDER: 'smtp',
        SMTP_HOST: 'smtp.internal',
        SMTP_PORT: '587',
      }),
    );
    expect(hooked).toBe(customMock);
  });

  it('BrevoEmailAdapter posts Brevo transactional payload and handles errors gracefully', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ messageId: '<brevo-msg-42>' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const adapter = new BrevoEmailAdapter({
      apiKey: 'xkeysib-abc123',
      fromAddress: 'alerts@mstest.bl4ut0.dev',
      fromName: 'MarketSync Bot',
      fetchImpl: fetchMock,
    });
    expect(adapter.name).toBe('brevo');
    expect(adapter.configured).toBe(true);

    const okRes = await adapter.send({
      to: 'trader@example.com',
      subject: '[MarketSync Alert] Dreamfoil dropped to 98s 00c',
      html: '<p>Dreamfoil alert</p>',
      text: 'Dreamfoil alert',
    });
    expect(okRes).toEqual({ ok: true, id: '<brevo-msg-42>' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(BREVO_SMTP_EMAIL_ENDPOINT);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual(
      expect.objectContaining({
        'api-key': 'xkeysib-abc123',
        'Content-Type': 'application/json',
      }),
    );
    const sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(sentBody).toEqual({
      sender: { email: 'alerts@mstest.bl4ut0.dev', name: 'MarketSync Bot' },
      to: [{ email: 'trader@example.com' }],
      subject: '[MarketSync Alert] Dreamfoil dropped to 98s 00c',
      htmlContent: '<p>Dreamfoil alert</p>',
      textContent: 'Dreamfoil alert',
    });

    // HTTP failure -> { ok: false, error }
    fetchMock.mockResolvedValueOnce(
      new Response('{"message":"Invalid API key"}', { status: 401 }),
    );
    const errRes = await adapter.send({
      to: 'trader@example.com',
      subject: 'Subj',
      text: 'Body',
    });
    expect(errRes.ok).toBe(false);
    expect(errRes.error).toContain('401');

    // Network rejection -> { ok: false, error }
    fetchMock.mockRejectedValueOnce(new Error('TLS handshake failed'));
    const netRes = await adapter.send({
      to: 'trader@example.com',
      subject: 'Subj',
      text: 'Body',
    });
    expect(netRes).toEqual({ ok: false, error: 'TLS handshake failed' });

    // Unconfigured instance does not touch fetch
    const unconfigured = new BrevoEmailAdapter({
      apiKey: '',
      fromAddress: 'alerts@mstest.bl4ut0.dev',
      fetchImpl: fetchMock,
    });
    expect(unconfigured.configured).toBe(false);
    const unconfRes = await unconfigured.send({
      to: 'trader@example.com',
      subject: 'Subj',
      text: 'Body',
    });
    expect(unconfRes.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('Alert Email Templates & Copper Formatting', () => {
  it('formats copper values into plain text and inline colored HTML without external coin images', () => {
    expect(formatCopperText(123456)).toBe('12g 34s 56c');
    expect(formatCopperText(2505)).toBe('25s 05c');
    expect(formatCopperText(42)).toBe('42c');
    expect(formatCopperText(0)).toBe('0c');
    expect(formatCopperText(-50)).toBe('0c');

    const htmlGold = formatCopperHtml(123456);
    expect(htmlGold).toContain('#ffd100');
    expect(htmlGold).toContain('#c0c0c0');
    expect(htmlGold).toContain('#cd7f32');
    expect(htmlGold).toContain('12g');
    expect(htmlGold).toContain('34s');
    expect(htmlGold).toContain('56c');
    expect(htmlGold).not.toContain('<img');
  });

  it('renders distinct signal layouts, urgent prefixes, and deep links for all 5 conditions', () => {
    const expectations: Array<{
      condition: AlertCondition;
      badge: string;
      subjectToken: string;
      detailToken: string;
    }> = [
      {
        condition: 'below',
        badge: 'BUY SIGNAL · PRICE DROP',
        subjectToken: 'dropped to',
        detailToken: 'below target',
      },
      {
        condition: 'above',
        badge: 'SELL SIGNAL · PRICE SPIKE',
        subjectToken: 'rose to',
        detailToken: 'above target',
      },
      {
        condition: 'qty_below',
        badge: 'SUPPLY SQUEEZE',
        subjectToken: 'supply dropped to',
        detailToken: '-9 units vs prior scan',
      },
      {
        condition: 'qty_above',
        badge: 'SUPPLY FLOOD',
        subjectToken: 'supply surged to',
        detailToken: '+310 units vs prior scan',
      },
      {
        condition: 'sales_above',
        badge: 'THROUGHPUT BREAKOUT',
        subjectToken: 'sales velocity hit',
        detailToken: '1.5 days supply',
      },
    ];

    for (const item of expectations) {
      const sample = buildSampleAlertTemplateData(
        item.condition,
        'https://preview.marketsync.test/',
        true,
      );
      const rendered = renderAlertEmail(sample);

      expect(rendered.subject.startsWith('[URGENT] ')).toBe(true);
      expect(rendered.subject).toContain(item.subjectToken);
      expect(rendered.html).toContain(item.badge);
      expect(rendered.html).toContain('#14110e');
      expect(rendered.html).toContain('#0b0907');
      expect(rendered.html).toContain('#ffd100');
      expect(rendered.html).toContain(item.detailToken);
      expect(rendered.html).toContain('UTC');
      expect(rendered.html).toContain('Open in Azeroth Experience');
      expect(rendered.html).toContain('Open on MarketSync');
      expect(rendered.html).toContain('Manage or Pause Alerts');
      expect(rendered.html).toContain(
        `https://preview.marketsync.test/azerothexperience/?flavor=${encodeURIComponent(sample.flavor)}&realm=${encodeURIComponent(sample.partitionKey)}&market=${encodeURIComponent(sample.faction)}&item=${encodeURIComponent(String(sample.itemId ?? sample.itemKey))}`,
      );
      expect(rendered.html).toContain(
        `https://preview.marketsync.test/?flavor=${encodeURIComponent(sample.flavor)}&partition=${encodeURIComponent(sample.partitionKey)}&faction=${encodeURIComponent(sample.faction)}&item=${encodeURIComponent(sample.itemKey)}`,
      );
      expect(rendered.html).toContain('https://preview.marketsync.test/?tab=alerts');
      expect(rendered.text).toContain(item.badge);
      expect(rendered.text).toContain('https://preview.marketsync.test/?tab=alerts');

      const nonUrgent = renderAlertEmail({ ...sample, urgent: false });
      expect(nonUrgent.subject.startsWith('[URGENT] ')).toBe(false);
    }
  });

  it('escapes untrusted HTML strings and sanitizes unsafe iconUrl values', () => {
    const xssPayload = '<script>alert("xss")</script>';
    const renderedUnsafeIcon = renderAlertEmail({
      condition: 'below',
      flavor: 'forever',
      flavorLabel: `Forever ${xssPayload}`,
      partitionKey: 'pvp',
      partitionLabel: `PvP "onmouseover=alert(1) ${xssPayload}`,
      faction: 'Alliance',
      itemKey: '13464',
      itemId: 13464,
      itemName: `Dreamfoil ${xssPayload}`,
      iconUrl: 'javascript:alert(1)',
      observedPriceCopper: 9500,
      thresholdPriceCopper: 12000,
      observedValue: 9500,
      thresholdValue: 12000,
      snapshotTimestamp: 1795342469,
      characterName: `Thrall ${xssPayload}`,
      characterRealm: `Nightslayer ${xssPayload}`,
      note: `Buy fast ${xssPayload}`,
    });

    expect(renderedUnsafeIcon.html).not.toContain('<script>');
    expect(renderedUnsafeIcon.html).not.toContain('javascript:alert');
    expect(renderedUnsafeIcon.html).toContain('&lt;script&gt;');
    expect(renderedUnsafeIcon.html).not.toContain('<img ');

    const renderedHttpRejected = renderAlertEmail({
      ...buildSampleAlertTemplateData('below'),
      iconUrl: 'http://insecure.example.com/icon.png',
    });
    expect(renderedHttpRejected.html).not.toContain('http://insecure.example.com');

    const renderedProtocolRelRejected = renderAlertEmail({
      ...buildSampleAlertTemplateData('below'),
      iconUrl: '//evil.example.com/icon.png',
    });
    expect(renderedProtocolRelRejected.html).not.toContain('evil.example.com');

    const renderedRelativeAllowed = renderAlertEmail({
      ...buildSampleAlertTemplateData('below'),
      iconUrl: '/icons/dreamfoil.png',
      publicBaseUrl: 'https://mstest.bl4ut0.dev/',
    });
    expect(renderedRelativeAllowed.html).toContain(
      '<img src="https://mstest.bl4ut0.dev/icons/dreamfoil.png"',
    );
  });
});

describe('Alert Evaluator across all 5 AlertCondition modes', () => {
  function buildMockSnapshotFetch(options?: { includeOnlyHour07?: boolean }) {
    const timestamps = {
      '07': 1795331669,
      '08': 1795335269,
      '09': 1795338869,
      '10': 1795342469,
    } as const;

    const hours = options?.includeOnlyHour07
      ? (['07'] as const)
      : (['07', '08', '09', '10'] as const);

    const blocks = hours.map((hour) => ({
      flavor: 'forever',
      date: '2026-11-22',
      hour,
      path: `datasets/forever/2026-11-22/${hour}-00.json`,
      items: 5,
      volume: 1000,
      timestamp: timestamps[hour],
      simulated: false,
    }));

    const snapshotsByPath: Record<string, unknown> = {
      'datasets/forever/2026-11-22/07-00.json': {
        version: '1.0',
        flavor: 'forever',
        timestamp: timestamps['07'],
        isoDate: new Date(timestamps['07'] * 1000).toISOString(),
        region: 'us',
        rulesets: {
          pvp: {
            Alliance: {
              '13464': { minPrice: 15000, maxPrice: 18000, totalQty: 200, listings: 20, time: timestamps['07'] },
              '13468': { minPrice: 1800000, maxPrice: 2000000, totalQty: 18, listings: 9, time: timestamps['07'] },
              '2447': { minPrice: 900, maxPrice: 1200, totalQty: 100, listings: 10, time: timestamps['07'] },
              '13005:4512': { minPrice: 9000, maxPrice: 12000, totalQty: 5, listings: 2, time: timestamps['07'] },
              '190396': { minPrice: 15000, maxPrice: 19000, totalQty: 300, listings: 15, time: timestamps['07'] },
            },
          },
        },
        stats: { totalItems: 5, totalVolume: 623, status: 'live' },
      },
      'datasets/forever/2026-11-22/08-00.json': {
        version: '1.0',
        flavor: 'forever',
        timestamp: timestamps['08'],
        isoDate: new Date(timestamps['08'] * 1000).toISOString(),
        region: 'us',
        rulesets: {
          pvp: {
            Alliance: {
              '13464': { minPrice: 15000, maxPrice: 18000, totalQty: 180, listings: 18, time: timestamps['08'] },
              '13468': { minPrice: 1800000, maxPrice: 2000000, totalQty: 12, listings: 6, time: timestamps['08'] },
              '2447': { minPrice: 900, maxPrice: 1200, totalQty: 120, listings: 12, time: timestamps['08'] },
              '13005:4512': { minPrice: 8800, maxPrice: 12000, totalQty: 5, listings: 2, time: timestamps['08'] },
              '190396': { minPrice: 16000, maxPrice: 19000, totalQty: 300, listings: 15, time: timestamps['08'] },
            },
          },
        },
        stats: { totalItems: 5, totalVolume: 617, status: 'live' },
      },
      'datasets/forever/2026-11-22/09-00.json': {
        version: '1.0',
        flavor: 'forever',
        timestamp: timestamps['09'],
        isoDate: new Date(timestamps['09'] * 1000).toISOString(),
        region: 'us',
        rulesets: {
          pvp: {
            Alliance: {
              '13464': { minPrice: 15000, maxPrice: 18000, totalQty: 150, listings: 16, time: timestamps['09'] },
              '13468': { minPrice: 1800000, maxPrice: 2000000, totalQty: 8, listings: 5, time: timestamps['09'] },
              '2447': { minPrice: 900, maxPrice: 1200, totalQty: 150, listings: 14, time: timestamps['09'] },
              '13005:4512': { minPrice: 8900, maxPrice: 12000, totalQty: 6, listings: 3, time: timestamps['09'] },
              '190396': { minPrice: 15000, maxPrice: 19000, totalQty: 300, listings: 15, time: timestamps['09'] },
            },
          },
        },
        stats: { totalItems: 5, totalVolume: 614, status: 'live' },
      },
      'datasets/forever/2026-11-22/10-00.json': {
        version: '1.0',
        flavor: 'forever',
        timestamp: timestamps['10'],
        isoDate: new Date(timestamps['10'] * 1000).toISOString(),
        region: 'us',
        rulesets: {
          pvp: {
            Alliance: {
              // drops: 20+30+30 = 80 over 3 hours => 640/day, deltaQty = -30
              '13464': { minPrice: 15000, maxPrice: 18000, totalQty: 120, listings: 14, time: timestamps['10'] },
              // qty drops 8 -> 4 (deltaQty = -4)
              '13468': { minPrice: 1800000, maxPrice: 2000000, totalQty: 4, listings: 3, time: timestamps['10'] },
              // qty surges 150 -> 500 (deltaQty = +350)
              '2447': { minPrice: 900, maxPrice: 1200, totalQty: 500, listings: 45, time: timestamps['10'] },
              // price drops to 4200
              '13005:4512': { minPrice: 4200, maxPrice: 6500, totalQty: 6, listings: 3, time: timestamps['10'] },
              // price spikes to 42000
              '190396': { minPrice: 42000, maxPrice: 49000, totalQty: 300, listings: 18, time: timestamps['10'] },
            },
          },
        },
        stats: { totalItems: 5, totalVolume: 930, status: 'live' },
      },
    };

    const fetchedPaths: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const rel = url.replace('https://data.marketsync.test/', '');
      fetchedPaths.push(rel);
      if (rel === 'datasets/index.json') {
        return new Response(
          JSON.stringify({
            blocks,
            lastUpdated: new Date(timestamps['10'] * 1000).toISOString(),
          }),
          { status: 200 },
        );
      }
      const snap = snapshotsByPath[rel];
      if (!snap) {
        return new Response('Not found', { status: 404 });
      }
      return new Response(JSON.stringify(snap), { status: 200 });
    };

    return { fetchImpl, fetchedPaths, timestamps };
  }

  it('evaluates triggering and non-triggering rules for below, above, qty_below, qty_above, and sales_above, renders HTML/text emails, and deduplicates', async () => {
    const storage = new InMemoryAlertStorage();
    const emailAdapter = new MockEmailAdapter();
    const { fetchImpl, timestamps } = buildMockSnapshotFetch();

    storage.upsertUser({
      id: 'bnet:1',
      bnetId: '1',
      battletag: 'AuctionPro#1001',
      region: 'us',
    });
    storage.updateNotificationSettings('bnet:1', {
      notificationEmail: 'pro@marketsync.test',
      emailEnabled: true,
      onSiteEnabled: true,
    });
    const char = storage.createCustomCharacter('bnet:1', {
      name: 'Bankalt',
      flavor: 'forever',
      ruleset: 'pvp',
      faction: 'Alliance' as FactionPartition,
    });

    // Triggering rules for all 5 conditions
    storage.createAlert('bnet:1', {
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Alliance',
      itemKey: '13005:4512',
      condition: 'below',
      maxPriceCopper: 5000,
      thresholdValue: 5000,
    });
    storage.createAlert('bnet:1', {
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Alliance',
      itemKey: '190396',
      condition: 'above',
      maxPriceCopper: 30000,
      thresholdValue: 30000,
    });
    storage.createAlert('bnet:1', {
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Alliance',
      itemKey: '13468',
      condition: 'qty_below',
      maxPriceCopper: 0,
      thresholdValue: 5,
      urgent: true,
      characterId: char.id,
      note: 'Check lotus spawns now!',
    });
    storage.createAlert('bnet:1', {
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Alliance',
      itemKey: '2447',
      condition: 'qty_above',
      maxPriceCopper: 0,
      thresholdValue: 400,
    });
    storage.createAlert('bnet:1', {
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Alliance',
      itemKey: '13464',
      condition: 'sales_above',
      maxPriceCopper: 0,
      thresholdValue: 500, // computed is 640/day -> triggers!
    });

    // Non-triggering rules for all 5 conditions
    storage.createAlert('bnet:1', {
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Alliance',
      itemKey: '13005:4512',
      condition: 'below',
      maxPriceCopper: 4000, // 4200 > 4000
      thresholdValue: 4000,
    });
    storage.createAlert('bnet:1', {
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Alliance',
      itemKey: '190396',
      condition: 'above',
      maxPriceCopper: 50000, // 42000 < 50000
      thresholdValue: 50000,
    });
    storage.createAlert('bnet:1', {
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Alliance',
      itemKey: '13468',
      condition: 'qty_below',
      maxPriceCopper: 0,
      thresholdValue: 3, // 4 > 3
    });
    storage.createAlert('bnet:1', {
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Alliance',
      itemKey: '2447',
      condition: 'qty_above',
      maxPriceCopper: 0,
      thresholdValue: 600, // 500 < 600
    });
    storage.createAlert('bnet:1', {
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Alliance',
      itemKey: '13464',
      condition: 'sales_above',
      maxPriceCopper: 0,
      thresholdValue: 700, // 640 < 700
    });

    const res = await evaluatePriceAlerts({
      storage,
      emailAdapter,
      dataBaseUrl: 'https://data.marketsync.test',
      fetchImpl,
      userId: 'bnet:1',
      publicBaseUrl: 'https://custom.marketsync.test/',
    });

    expect(res.triggeredCount).toBe(5);
    expect(res.emailedCount).toBe(5);
    expect(res.skippedDuplicateCount).toBe(0);
    expect(res.notifications).toHaveLength(5);
    expect(res.notifications.every((n) => n.emailed === true)).toBe(true);

    const byCond = new Map(res.notifications.map((n) => [n.condition, n]));
    expect(byCond.get('below')?.observedValue).toBe(4200);
    expect(byCond.get('above')?.observedValue).toBe(42000);

    const qtyBelow = byCond.get('qty_below');
    expect(qtyBelow?.observedValue).toBe(4);
    expect(qtyBelow?.thresholdValue).toBe(5);
    expect(qtyBelow?.deltaQty).toBe(-4);
    expect(qtyBelow?.urgent).toBe(true);

    const qtyAbove = byCond.get('qty_above');
    expect(qtyAbove?.observedValue).toBe(500);
    expect(qtyAbove?.thresholdValue).toBe(400);
    expect(qtyAbove?.deltaQty).toBe(350);

    const salesAbove = byCond.get('sales_above');
    expect(salesAbove?.observedValue).toBeCloseTo(640, 2);
    expect(salesAbove?.soldPerDay).toBeCloseTo(640, 2);
    expect(salesAbove?.deltaQty).toBe(-30);
    expect(salesAbove?.snapshotTimestamp).toBe(timestamps['10']);

    expect(emailAdapter.sent).toHaveLength(5);
    const urgentEmail = emailAdapter.sent.find((m) =>
      m.subject.startsWith('[URGENT] '),
    );
    expect(urgentEmail).toBeDefined();
    expect(urgentEmail?.html).toContain('SUPPLY SQUEEZE');
    expect(urgentEmail?.html).toContain('Watching as Bankalt (pvp)');
    expect(urgentEmail?.html).toContain('Check lotus spawns now!');
    expect(urgentEmail?.html).toContain('https://custom.marketsync.test/?tab=alerts');
    expect(urgentEmail?.text).toContain('SUPPLY SQUEEZE');

    // Re-evaluating the same explicit snapshot deduplicates all 5 triggers
    const rerun = await evaluatePriceAlerts({
      storage,
      emailAdapter,
      dataBaseUrl: 'https://data.marketsync.test',
      fetchImpl,
      snapshotPath: 'datasets/forever/2026-11-22/10-00.json',
      userId: 'bnet:1',
    });
    expect(rerun.triggeredCount).toBe(0);
    expect(rerun.emailedCount).toBe(0);
    expect(rerun.skippedDuplicateCount).toBe(5);
    expect(emailAdapter.sent).toHaveLength(5);
  });

  it('does not trigger sales_above without at least 1 hour of paired history and minimizes fetches for price-only rules', async () => {
    // 1. Single snapshot -> pairedHours < 1 -> soldPerDay === null -> no sales_above trigger
    const singleStorage = new InMemoryAlertStorage();
    singleStorage.upsertUser({
      id: 'bnet:2',
      bnetId: '2',
      battletag: 'Single#2',
      region: 'us',
    });
    singleStorage.createAlert('bnet:2', {
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Alliance',
      itemKey: '13464',
      condition: 'sales_above',
      maxPriceCopper: 0,
      thresholdValue: 1,
    });
    const singleFetch = buildMockSnapshotFetch({ includeOnlyHour07: true });
    const singleRes = await evaluatePriceAlerts({
      storage: singleStorage,
      emailAdapter: new MockEmailAdapter(),
      dataBaseUrl: 'https://data.marketsync.test',
      fetchImpl: singleFetch.fetchImpl,
      userId: 'bnet:2',
    });
    expect(singleRes.triggeredCount).toBe(0);

    // 2. Price-only rules fetch only index.json + target snapshot (zero historical fetches)
    const priceStorage = new InMemoryAlertStorage();
    priceStorage.upsertUser({
      id: 'bnet:3',
      bnetId: '3',
      battletag: 'PriceOnly#3',
      region: 'us',
    });
    priceStorage.createAlert('bnet:3', {
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Alliance',
      itemKey: '13005:4512',
      condition: 'below',
      maxPriceCopper: 5000,
    });
    const priceFetch = buildMockSnapshotFetch();
    const priceRes = await evaluatePriceAlerts({
      storage: priceStorage,
      emailAdapter: new MockEmailAdapter(),
      dataBaseUrl: 'https://data.marketsync.test',
      fetchImpl: priceFetch.fetchImpl,
      userId: 'bnet:3',
    });
    expect(priceRes.triggeredCount).toBe(1);
    expect(priceFetch.fetchedPaths).toEqual([
      'datasets/index.json',
      'datasets/forever/2026-11-22/10-00.json',
    ]);
  });
});
