import { useEffect, useState } from 'react';
import {
  ALERT_CONDITIONS,
  FLAVORS,
  FLAVOR_IDS,
  formatCopper,
  isAlertCondition,
  MAX_COPPER,
  normalizeItemKey,
  normalizePartitionKey,
  parseCopper,
  resolveItemMetadata,
  type AlertCondition,
  type AlertRule,
  type Capabilities,
  type CustomCharacterInput,
  type FactionPartition,
  type FlavorId,
  type LinkedCharacter,
  type NotificationItem,
} from '@marketsync/shared';
import {
  getEmailPreviewUrl,
  type AuthMeResponse,
  type CreateAlertInput,
  type TestEmailResult,
} from '../lib/api.js';
import { CopperDisplay } from './CopperDisplay.js';

interface AlertsPanelProps {
  capabilities: Capabilities;
  auth: AuthMeResponse;
  activeFlavor: FlavorId;
  activePartition: string;
  activeFaction: FactionPartition;
  activeCharacterId: string | null;
  initialItemKey?: string;
  notificationEmail: string;
  alerts: AlertRule[];
  notifications: NotificationItem[];
  statusMessage: string | null;
  onSaveEmail: (email: string) => Promise<void>;
  onSendTestEmail: (input: {
    condition: AlertCondition;
    urgent: boolean;
    to?: string;
  }) => Promise<TestEmailResult>;
  onSelectCharacter: (character: LinkedCharacter) => Promise<void>;
  onCreateCustomCharacter: (input: CustomCharacterInput) => Promise<void>;
  onDeleteCharacter: (id: string) => Promise<void>;
  onCreateAlert: (payload: CreateAlertInput) => Promise<void>;
  onToggleAlert: (id: string, enabled: boolean) => Promise<void>;
  onDeleteAlert: (id: string) => Promise<void>;
  onMarkRead: (id: string) => Promise<void>;
  onEvaluateNow: () => Promise<void>;
}

interface ConditionMeta {
  label: string;
  badge: string;
  operator: '≤' | '≥';
  kind: 'price' | 'qty' | 'velocity';
  inputLabel: string;
  placeholder: string;
  helperText: string;
  defaultInput: string;
}

const CONDITION_META: Record<AlertCondition, ConditionMeta> = {
  below: {
    label: 'Price Drop ≤ (Buy / Put)',
    badge: 'Put',
    operator: '≤',
    kind: 'price',
    inputLabel: 'Target Max Price',
    placeholder: '4g 50s, 450s, or 4.5',
    helperText: 'Supports copper/gold strings (4g 50s, 450s) or decimal gold (4.5 = 4g 50s).',
    defaultInput: '10g 00s',
  },
  above: {
    label: 'Price Spike ≥ (Sell / Call)',
    badge: 'Call',
    operator: '≥',
    kind: 'price',
    inputLabel: 'Target Min Price',
    placeholder: '25g, 4g 50s, or 25.5',
    helperText: 'Supports copper/gold strings (25g, 4g 50s) or decimal gold (25.5 = 25g 50s).',
    defaultInput: '25g 00s',
  },
  qty_below: {
    label: 'Supply Squeeze ≤ (Qty)',
    badge: 'Supply-',
    operator: '≤',
    kind: 'qty',
    inputLabel: 'Max Supply (Qty)',
    placeholder: 'e.g. 25',
    helperText: 'Triggers when total auction quantity falls at or below this unit count.',
    defaultInput: '25',
  },
  qty_above: {
    label: 'Supply Flood ≥ (Qty)',
    badge: 'Supply+',
    operator: '≥',
    kind: 'qty',
    inputLabel: 'Min Supply (Qty)',
    placeholder: 'e.g. 500',
    helperText: 'Triggers when total auction quantity reaches or exceeds this unit count.',
    defaultInput: '500',
  },
  sales_above: {
    label: 'Sales Velocity ≥ (Units/Day)',
    badge: 'Velocity+',
    operator: '≥',
    kind: 'velocity',
    inputLabel: 'Min Velocity (Units/Day)',
    placeholder: 'e.g. 12.5',
    helperText: 'Triggers when estimated units sold per day reaches or exceeds this rate.',
    defaultInput: '10',
  },
};

const DEFAULT_THRESHOLD_INPUTS = new Set(
  Object.values(CONDITION_META).map((m) => m.defaultInput),
);

const WOW_CLASSES = [
  'Warrior',
  'Paladin',
  'Hunter',
  'Rogue',
  'Priest',
  'Death Knight',
  'Shaman',
  'Mage',
  'Warlock',
  'Monk',
  'Druid',
  'Demon Hunter',
  'Evoker',
] as const;

const WOW_RACES = [
  'Human',
  'Dwarf',
  'Night Elf',
  'Gnome',
  'Draenei',
  'Worgen',
  'Orc',
  'Undead',
  'Tauren',
  'Troll',
  'Blood Elf',
  'Goblin',
  'Pandaren',
  'Dracthyr',
] as const;

const URGENT_BADGE_STYLE = {
  background: 'rgba(220, 53, 69, 0.2)',
  borderColor: 'rgba(235, 92, 92, 0.55)',
  color: '#ffb3b3',
} as const;

function formatCharacterLabel(char: LinkedCharacter): string {
  if (char.flavor === 'forever' && char.surname) {
    return `${char.name} ${char.surname}`;
  }
  return char.realmSlug ? `${char.name} — ${char.realmSlug}` : char.name;
}

function formatMetric(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value)
    ? value.toLocaleString('en-US')
    : value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

type ThresholdParseResult =
  | { ok: true; maxPriceCopper: number; thresholdValue: number }
  | { ok: false; error: string };

/** Parse gold/silver/copper inputs (including decimal gold like 4.5) or unit counts/rates. */
function parseThresholdInput(
  raw: string,
  condition: AlertCondition,
): ThresholdParseResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Please enter a threshold value.' };
  }

  const meta = CONDITION_META[condition];
  if (meta.kind === 'price') {
    let copper: number;
    try {
      if (/^\d+\.\d+$/.test(trimmed)) {
        // Interpret bare decimals like "4.5" as gold (4g 50s) for ergonomic trading entry.
        copper = parseCopper(`${trimmed}g`);
      } else {
        copper = parseCopper(trimmed);
      }
    } catch {
      return {
        ok: false,
        error: 'Invalid price threshold (try 4g 50s, 450s, or 4.5).',
      };
    }

    if (copper <= 0 || copper > MAX_COPPER) {
      return {
        ok: false,
        error: `Price threshold must be between 1c and ${formatCopper(MAX_COPPER)}.`,
      };
    }
    return { ok: true, maxPriceCopper: copper, thresholdValue: copper };
  }

  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return {
      ok: false,
      error:
        meta.kind === 'velocity'
          ? 'Enter a positive number for units/day (e.g. 12.5).'
          : 'Enter a positive unit count (e.g. 25).',
    };
  }

  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 1_000_000_000) {
    return {
      ok: false,
      error: 'Threshold must be greater than 0 and at most 1,000,000,000.',
    };
  }
  return { ok: true, maxPriceCopper: 0, thresholdValue: numeric };
}

function renderThresholdValue(
  condition: AlertCondition,
  copperValue: number,
  numericValue: number,
) {
  const kind = CONDITION_META[condition].kind;
  if (kind === 'price') {
    return <CopperDisplay copper={copperValue} />;
  }
  if (kind === 'qty') {
    return <span>{formatMetric(numericValue)} units</span>;
  }
  return <span>{formatMetric(numericValue)}/day</span>;
}

export function AlertsPanel({
  capabilities,
  auth,
  activeFlavor,
  activePartition,
  activeFaction,
  activeCharacterId,
  initialItemKey,
  notificationEmail,
  alerts,
  notifications,
  statusMessage,
  onSaveEmail,
  onSendTestEmail,
  onSelectCharacter,
  onCreateCustomCharacter,
  onDeleteCharacter,
  onCreateAlert,
  onToggleAlert,
  onDeleteAlert,
  onMarkRead,
  onEvaluateNow,
}: AlertsPanelProps) {
  const [emailInput, setEmailInput] = useState(notificationEmail);
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [testEmailNotice, setTestEmailNotice] = useState<{
    tone: 'info' | 'error';
    text: string;
  } | null>(null);

  const [flavor, setFlavor] = useState<FlavorId>(activeFlavor);
  const [partitionKey, setPartitionKey] = useState(activePartition);
  const [faction, setFaction] = useState<FactionPartition>(activeFaction);

  const [condition, setCondition] = useState<AlertCondition>('below');
  const [itemKeyInput, setItemKeyInput] = useState(initialItemKey ?? '13468');
  const [thresholdInput, setThresholdInput] = useState(
    CONDITION_META.below.defaultInput,
  );
  const [urgent, setUrgent] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [emailEnabled, setEmailEnabled] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const [showCustomCharForm, setShowCustomCharForm] = useState(false);
  const [charFlavor, setCharFlavor] = useState<FlavorId>(activeFlavor);
  const [charFaction, setCharFaction] = useState<'Alliance' | 'Horde'>(
    activeFaction === 'Horde' ? 'Horde' : 'Alliance',
  );
  const [charPartition, setCharPartition] = useState(activePartition);
  const [charRace, setCharRace] = useState('');
  const [charClass, setCharClass] = useState('');
  const [charName, setCharName] = useState('');
  const [customCharError, setCustomCharError] = useState<string | null>(null);
  const [savingCustomChar, setSavingCustomChar] = useState(false);

  useEffect(() => {
    setEmailInput(notificationEmail);
  }, [notificationEmail]);

  useEffect(() => {
    setFlavor(activeFlavor);
    setPartitionKey(activePartition);
    setFaction(activeFaction);
  }, [activeFlavor, activePartition, activeFaction]);

  useEffect(() => {
    if (initialItemKey) {
      setItemKeyInput(initialItemKey);
    }
  }, [initialItemKey]);

  const isPersistent = capabilities.persistence;
  const isLoggedIn = auth.authenticated;
  const characters = auth.characters ?? [];
  const condMeta = CONDITION_META[condition];

  const handleSaveEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    await onSaveEmail(emailInput.trim());
  };

  const handleSendTestEmail = async () => {
    setSendingTestEmail(true);
    setTestEmailNotice(null);
    try {
      const res = await onSendTestEmail({
        condition,
        urgent,
        ...(emailInput.trim() ? { to: emailInput.trim() } : {}),
      });
      if (res.sent) {
        setTestEmailNotice({
          tone: 'info',
          text:
            res.message ??
            `Test email sent via ${res.provider}. Check your inbox.`,
        });
      } else if (!res.configured) {
        setTestEmailNotice({
          tone: 'info',
          text:
            res.message ??
            'Email delivery provider is not configured yet (awaiting domain setup). Live emails are paused, while "Preview Email Template ↗" renders the live HTML template right now.',
        });
      } else if (!res.ok) {
        setTestEmailNotice({
          tone: 'error',
          text: res.error ?? res.message ?? 'Failed to send test email.',
        });
      } else {
        setTestEmailNotice({
          tone: 'info',
          text: res.message ?? 'Test email request processed.',
        });
      }
    } catch (err) {
      setTestEmailNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to send test email.',
      });
    } finally {
      setSendingTestEmail(false);
    }
  };

  const handleConditionChange = (next: AlertCondition) => {
    const prevKind = CONDITION_META[condition].kind;
    const nextMeta = CONDITION_META[next];
    setCondition(next);
    setFormError(null);
    if (
      prevKind !== nextMeta.kind ||
      DEFAULT_THRESHOLD_INPUTS.has(thresholdInput.trim())
    ) {
      setThresholdInput(nextMeta.defaultInput);
    }
  };

  const handleCreateAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    let canonicalKey: string;
    try {
      canonicalKey = normalizeItemKey(itemKeyInput.trim()).canonicalKey;
    } catch {
      setFormError('Invalid Item ID or key (e.g. 13468 or 82800:1125)');
      return;
    }

    const parsed = parseThresholdInput(thresholdInput, condition);
    if (!parsed.ok) {
      setFormError(parsed.error);
      return;
    }

    const trimmedNote = noteInput.trim();
    await onCreateAlert({
      flavor,
      partitionKey: partitionKey.trim() || activePartition,
      faction,
      itemKey: canonicalKey,
      condition,
      maxPriceCopper: parsed.maxPriceCopper,
      thresholdValue: parsed.thresholdValue,
      urgent,
      ...(trimmedNote ? { note: trimmedNote } : {}),
      emailEnabled,
    });
    setNoteInput('');
  };

  const handleToggleCustomCharForm = () => {
    setCustomCharError(null);
    if (!showCustomCharForm) {
      setCharFlavor(activeFlavor);
      setCharFaction(activeFaction === 'Horde' ? 'Horde' : 'Alliance');
      setCharPartition(activePartition);
    }
    setShowCustomCharForm((prev) => !prev);
  };

  const handleCustomCharFlavorChange = (nextFlavor: FlavorId) => {
    setCharFlavor(nextFlavor);
    const known = FLAVORS[nextFlavor].knownPartitions[0]?.slug;
    if (known) {
      setCharPartition(known);
    } else if (nextFlavor === 'retail') {
      setCharPartition('region');
    } else {
      setCharPartition('');
    }
  };

  const handleCreateCustomCharSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCustomCharError(null);

    const trimmedName = charName.trim();
    if (!trimmedName) {
      setCustomCharError('Character name is required.');
      return;
    }

    const rawPartition = charPartition.trim();
    const normalizedPartition = rawPartition
      ? normalizePartitionKey(charFlavor, rawPartition).key
      : undefined;

    setSavingCustomChar(true);
    try {
      await onCreateCustomCharacter({
        name: trimmedName,
        flavor: charFlavor,
        faction: charFaction,
        ...(normalizedPartition
          ? charFlavor === 'forever'
            ? { ruleset: normalizedPartition }
            : { realmSlug: normalizedPartition }
          : {}),
        ...(charRace.trim() ? { race: charRace.trim() } : {}),
        ...(charClass.trim() ? { className: charClass.trim() } : {}),
      });
      setCharName('');
      setShowCustomCharForm(false);
    } catch (err) {
      setCustomCharError(
        err instanceof Error ? err.message : 'Failed to add custom character.',
      );
    } finally {
      setSavingCustomChar(false);
    }
  };

  const previewUrl = getEmailPreviewUrl(condition, urgent);
  const partitionSuggestions = FLAVORS[charFlavor].knownPartitions;

  return (
    <section
      className="ms-panel ms-alerts-panel"
      data-testid="alerts-panel"
      aria-label="Alerts and Notifications"
    >
      <div className="ms-panel-header">
        <div>
          <h2 className="ms-panel-title">Market Alerts &amp; Battle.net Account</h2>
          <p className="ms-muted">
            {isPersistent
              ? 'Select or add characters, configure price/supply/velocity triggers, and manage on-site + email notifications.'
              : 'Running in Zero-DB / Cloudflare Worker mode. Auction browsing and !MS1! shopping lists remain fully active; OAuth and server-side alerts require self-hosted mode.'}
          </p>
        </div>
        {isPersistent && isLoggedIn && (
          <button
            type="button"
            className="ms-btn ms-btn-secondary"
            data-testid="alerts-evaluate-btn"
            onClick={() => void onEvaluateNow()}
          >
            Evaluate Alerts Now
          </button>
        )}
      </div>

      {statusMessage && (
        <div className="ms-status-note" role="status">
          {statusMessage}
        </div>
      )}

      {!isPersistent && (
        <div className="ms-empty-box">
          <p>
            <strong>Serverless Mode ({capabilities.mode}):</strong> Server-side
            OAuth, linked characters, and email notifications are disabled on
            this deployment. Use local Shopping Lists &amp; <code>!MS1!</code>{' '}
            export without any account required.
          </p>
        </div>
      )}

      <div className="ms-alerts-grid">
        {/* Linked & Custom Characters Card */}
        <div className="ms-subpanel">
          <div className="ms-panel-header" style={{ alignItems: 'center' }}>
            <h3>Linked Battle.net Characters</h3>
            {isPersistent && isLoggedIn && (
              <button
                type="button"
                className="ms-btn ms-btn-secondary ms-btn-xs"
                data-testid="toggle-custom-char-form-btn"
                onClick={handleToggleCustomCharForm}
              >
                {showCustomCharForm ? 'Cancel' : '+ Add Custom Character'}
              </button>
            )}
          </div>

          {showCustomCharForm && isPersistent && isLoggedIn && (
            <form
              onSubmit={(e) => void handleCreateCustomCharSubmit(e)}
              className="ms-add-item-form"
              data-testid="custom-char-form"
            >
              <div className="ms-field-group">
                <label htmlFor="custom-char-flavor">Flavor</label>
                <select
                  id="custom-char-flavor"
                  className="ms-select"
                  value={charFlavor}
                  onChange={(e) =>
                    handleCustomCharFlavorChange(e.target.value as FlavorId)
                  }
                >
                  {FLAVOR_IDS.map((f) => (
                    <option key={f} value={f}>
                      {FLAVORS[f].shortLabel}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ms-field-group">
                <label htmlFor="custom-char-faction">Faction</label>
                <select
                  id="custom-char-faction"
                  className="ms-select"
                  value={charFaction}
                  onChange={(e) =>
                    setCharFaction(
                      e.target.value === 'Horde' ? 'Horde' : 'Alliance',
                    )
                  }
                >
                  <option value="Alliance">Alliance</option>
                  <option value="Horde">Horde</option>
                </select>
              </div>

              <div className="ms-field-group">
                <label htmlFor="custom-char-partition">Realm / Ruleset</label>
                <input
                  id="custom-char-partition"
                  type="text"
                  list="ms-custom-char-partitions"
                  className="ms-input"
                  placeholder="e.g. pvp or nightslayer"
                  value={charPartition}
                  onChange={(e) => setCharPartition(e.target.value)}
                />
                <datalist id="ms-custom-char-partitions">
                  {partitionSuggestions.map((p) => (
                    <option key={p.slug} value={p.slug}>
                      {p.label}
                    </option>
                  ))}
                </datalist>
              </div>

              <div className="ms-field-group">
                <label htmlFor="custom-char-race">Race</label>
                <input
                  id="custom-char-race"
                  type="text"
                  list="ms-custom-char-races"
                  className="ms-input"
                  placeholder="Optional"
                  value={charRace}
                  onChange={(e) => setCharRace(e.target.value)}
                />
                <datalist id="ms-custom-char-races">
                  {WOW_RACES.map((r) => (
                    <option key={r} value={r} />
                  ))}
                </datalist>
              </div>

              <div className="ms-field-group">
                <label htmlFor="custom-char-class">Class</label>
                <select
                  id="custom-char-class"
                  className="ms-select"
                  value={charClass}
                  onChange={(e) => setCharClass(e.target.value)}
                >
                  <option value="">Optional</option>
                  {WOW_CLASSES.map((cls) => (
                    <option key={cls} value={cls}>
                      {cls}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ms-field-group">
                <label htmlFor="custom-char-name">Name</label>
                <input
                  id="custom-char-name"
                  type="text"
                  className="ms-input"
                  placeholder="Character name"
                  value={charName}
                  onChange={(e) => setCharName(e.target.value)}
                  maxLength={24}
                  required
                />
              </div>

              <div className="ms-field-group ms-field-submit">
                <button
                  type="submit"
                  className="ms-btn ms-btn-primary ms-btn-xs"
                  data-testid="create-custom-char-btn"
                  disabled={savingCustomChar}
                >
                  {savingCustomChar ? 'Adding…' : 'Save Character'}
                </button>
              </div>

              {customCharError && (
                <p
                  className="ms-alert-inline"
                  style={{ gridColumn: '1 / -1' }}
                  role="alert"
                >
                  {customCharError}
                </p>
              )}
            </form>
          )}

          <div data-testid="linked-characters">
            {!isLoggedIn ? (
              <p className="ms-muted">
                {capabilities.oauth
                  ? 'Sign in with Battle.net in the top bar to link Forever, Classic, and Retail characters.'
                  : 'Battle.net OAuth is not configured on this server.'}
              </p>
            ) : characters.length === 0 ? (
              <p className="ms-muted">
                No WoW characters returned for this Battle.net account yet. Add a
                custom character above to track your preferred market.
              </p>
            ) : (
              <ul className="ms-char-list">
                {characters.map((ch) => {
                  const isActiveChar = activeCharacterId === ch.id;
                  const isCustom =
                    ch.source === 'custom' || ch.id.startsWith('custom_');
                  const subLocation = ch.ruleset ?? ch.realmSlug;
                  return (
                    <li
                      key={ch.id}
                      className="ms-char-card"
                      style={
                        isActiveChar
                          ? {
                              borderColor: 'var(--accent-primary)',
                              boxShadow: '0 0 0 1px var(--accent-primary)',
                            }
                          : undefined
                      }
                      data-testid={`character-card-${ch.id}`}
                    >
                      <button
                        type="button"
                        onClick={() => void onSelectCharacter(ch)}
                        aria-pressed={isActiveChar}
                        title="Select character to switch Flavor, Partition, and Faction"
                        style={{
                          background: 'transparent',
                          border: 0,
                          padding: 0,
                          color: 'inherit',
                          textAlign: 'left',
                          cursor: 'pointer',
                          flex: 1,
                          minWidth: 0,
                        }}
                      >
                        <strong>{formatCharacterLabel(ch)}</strong>
                        <div className="ms-muted">
                          {FLAVORS[ch.flavor]?.shortLabel ?? ch.flavor}
                          {ch.faction ? ` • ${ch.faction}` : ''}
                          {subLocation ? ` • ${subLocation}` : ''}
                          {ch.race ? ` • ${ch.race}` : ''}
                        </div>
                      </button>
                      <div className="ms-inline-row">
                        {isActiveChar && <span className="ms-badge">Active</span>}
                        {isCustom && <span className="ms-badge">Custom</span>}
                        <span className="ms-badge">
                          {ch.level ? `Lv ${ch.level}` : ch.region.toUpperCase()}
                          {ch.className ? ` ${ch.className}` : ''}
                        </span>
                        {isCustom && (
                          <button
                            type="button"
                            className="ms-btn ms-btn-danger ms-btn-xs"
                            data-testid={`delete-custom-char-${ch.id}`}
                            disabled={!isPersistent || !isLoggedIn}
                            aria-label={`Delete custom character ${ch.name}`}
                            onClick={() => void onDeleteCharacter(ch.id)}
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* Notification Email Settings */}
        <div className="ms-subpanel">
          <h3>Notification Email Settings</h3>
          <form onSubmit={(e) => void handleSaveEmail(e)} className="ms-stack">
            <div className="ms-field-group">
              <label htmlFor="notification-email-input">Notification Email</label>
              <input
                id="notification-email-input"
                data-testid="notification-email-input"
                type="email"
                className="ms-input"
                placeholder="you@example.com"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                disabled={!isPersistent || !isLoggedIn}
              />
            </div>
            <div className="ms-toolbar-actions">
              <button
                type="submit"
                className="ms-btn ms-btn-primary"
                data-testid="save-notification-settings-btn"
                disabled={!isPersistent || !isLoggedIn}
              >
                Save Notification Settings
              </button>
              <button
                type="button"
                className="ms-btn ms-btn-secondary"
                data-testid="alerts-send-test-email-btn"
                disabled={!isPersistent || !isLoggedIn || sendingTestEmail}
                onClick={() => void handleSendTestEmail()}
              >
                {sendingTestEmail ? 'Sending Test…' : 'Send Test Email'}
              </button>
              <a
                href={previewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ms-btn ms-btn-ghost"
                data-testid="alerts-preview-email-link"
              >
                Preview Email Template ↗
              </a>
            </div>
          </form>
          {testEmailNotice && (
            <p
              className={
                testEmailNotice.tone === 'error'
                  ? 'ms-alert-inline'
                  : 'ms-status-note'
              }
              role="status"
              data-testid="alerts-test-email-status"
            >
              {testEmailNotice.text}
            </p>
          )}
        </div>
      </div>

      {/* Create Alert Form */}
      <div className="ms-subpanel">
        <h3>Create Market Alert Rule</h3>
        <form
          onSubmit={(e) => void handleCreateAlert(e)}
          className="ms-add-item-form"
        >
          <div className="ms-field-group">
            <label htmlFor="alert-flavor">Era</label>
            <select
              id="alert-flavor"
              className="ms-select"
              value={flavor}
              onChange={(e) => setFlavor(e.target.value as FlavorId)}
              disabled={!isPersistent || !isLoggedIn}
            >
              {FLAVOR_IDS.map((f) => (
                <option key={f} value={f}>
                  {FLAVORS[f].shortLabel}
                </option>
              ))}
            </select>
          </div>

          <div className="ms-field-group">
            <label htmlFor="alert-partition">Ruleset / Realm</label>
            <input
              id="alert-partition"
              type="text"
              className="ms-input"
              value={partitionKey}
              onChange={(e) => setPartitionKey(e.target.value)}
              disabled={!isPersistent || !isLoggedIn}
            />
          </div>

          <div className="ms-field-group">
            <label htmlFor="alert-faction">Market</label>
            <select
              id="alert-faction"
              className="ms-select"
              value={faction}
              onChange={(e) => setFaction(e.target.value as FactionPartition)}
              disabled={!isPersistent || !isLoggedIn}
            >
              <option value="Alliance">Alliance</option>
              <option value="Horde">Horde</option>
              <option value="Neutral">Neutral</option>
              <option value="CrossFaction">CrossFaction</option>
              <option value="Commodities">Commodities</option>
            </select>
          </div>

          <div className="ms-field-group">
            <label htmlFor="alert-condition">Trigger</label>
            <select
              id="alert-condition"
              data-testid="alerts-condition-select"
              className="ms-select"
              value={condition}
              onChange={(e) =>
                handleConditionChange(e.target.value as AlertCondition)
              }
              disabled={!isPersistent || !isLoggedIn}
            >
              {ALERT_CONDITIONS.map((cond) => (
                <option key={cond} value={cond}>
                  {CONDITION_META[cond].label}
                </option>
              ))}
            </select>
          </div>

          <div className="ms-field-group">
            <label htmlFor="alert-item-key">Item ID / Key</label>
            <input
              id="alert-item-key"
              data-testid="alerts-item-input"
              type="text"
              className="ms-input"
              value={itemKeyInput}
              onChange={(e) => setItemKeyInput(e.target.value)}
              disabled={!isPersistent || !isLoggedIn}
            />
          </div>

          <div className="ms-field-group">
            <label htmlFor="alert-max-price">{condMeta.inputLabel}</label>
            <input
              id="alert-max-price"
              data-testid="alerts-price-input"
              type="text"
              className="ms-input"
              placeholder={condMeta.placeholder}
              value={thresholdInput}
              onChange={(e) => setThresholdInput(e.target.value)}
              disabled={!isPersistent || !isLoggedIn}
            />
          </div>

          <div className="ms-field-group">
            <label htmlFor="alert-note">Note</label>
            <input
              id="alert-note"
              data-testid="alerts-note-input"
              type="text"
              className="ms-input"
              placeholder="Optional note"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              maxLength={140}
              disabled={!isPersistent || !isLoggedIn}
            />
          </div>

          <div className="ms-field-group ms-checkbox-field">
            <label>
              <input
                type="checkbox"
                checked={emailEnabled}
                onChange={(e) => setEmailEnabled(e.target.checked)}
                disabled={!isPersistent || !isLoggedIn}
              />{' '}
              Email Alert
            </label>
          </div>

          <div className="ms-field-group ms-checkbox-field">
            <label>
              <input
                type="checkbox"
                data-testid="alerts-urgent-checkbox"
                checked={urgent}
                onChange={(e) => setUrgent(e.target.checked)}
                disabled={!isPersistent || !isLoggedIn}
              />{' '}
              Urgent
            </label>
          </div>

          <div className="ms-field-group ms-field-submit">
            <button
              type="submit"
              className="ms-btn ms-btn-primary"
              data-testid="create-alert-btn"
              disabled={!isPersistent || !isLoggedIn}
            >
              Create Alert
            </button>
          </div>
        </form>
        <p className="ms-muted">{condMeta.helperText}</p>
        {formError && (
          <p className="ms-alert-inline" role="alert">
            {formError}
          </p>
        )}
      </div>

      {/* Alert Rules & Notification Inbox */}
      <div className="ms-alerts-grid">
        <div className="ms-subpanel">
          <h3>Active Alert Rules ({alerts.length})</h3>
          <div data-testid="alert-rules-list">
            {alerts.length === 0 ? (
              <p className="ms-muted">No alert rules configured.</p>
            ) : (
              <ul className="ms-rule-list">
                {alerts.map((rule) => {
                  const meta = resolveItemMetadata(rule.itemKey, rule.flavor);
                  const ruleCond: AlertCondition = isAlertCondition(rule.condition)
                    ? rule.condition
                    : 'below';
                  const ruleMeta = CONDITION_META[ruleCond];
                  const ruleCopper =
                    rule.thresholdCopper > 0
                      ? rule.thresholdCopper
                      : rule.maxPriceCopper;
                  return (
                    <li key={rule.id} className="ms-rule-item">
                      <div>
                        <div className="ms-inline-row" style={{ flexWrap: 'wrap' }}>
                          <strong>{meta.name}</strong>
                          <span className="ms-muted ms-mono">#{rule.itemKey}</span>
                          <span className="ms-badge">{ruleMeta.badge}</span>
                          {rule.urgent && (
                            <span className="ms-badge" style={URGENT_BADGE_STYLE}>
                              Urgent
                            </span>
                          )}
                        </div>
                        <div className="ms-muted">
                          {rule.flavor} / {rule.partitionKey} / {rule.faction} •{' '}
                          {ruleMeta.operator}{' '}
                          {renderThresholdValue(
                            ruleCond,
                            ruleCopper,
                            rule.thresholdValue ?? ruleCopper,
                          )}
                          {rule.note ? ` • ${rule.note}` : ''}
                        </div>
                      </div>
                      <div className="ms-inline-row">
                        <button
                          type="button"
                          className="ms-btn ms-btn-ghost ms-btn-xs"
                          onClick={() =>
                            void onToggleAlert(rule.id, !rule.enabled)
                          }
                        >
                          {rule.enabled ? 'Pause' : 'Resume'}
                        </button>
                        <button
                          type="button"
                          className="ms-btn ms-btn-danger ms-btn-xs"
                          onClick={() => void onDeleteAlert(rule.id)}
                        >
                          Delete
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <div className="ms-subpanel">
          <h3>Notification Inbox ({notifications.length})</h3>
          <div data-testid="notification-inbox">
            {notifications.length === 0 ? (
              <p className="ms-muted">No notifications yet.</p>
            ) : (
              <ul className="ms-rule-list">
                {notifications.map((n) => {
                  const notifCond: AlertCondition = isAlertCondition(n.condition)
                    ? n.condition
                    : 'below';
                  const notifMeta = CONDITION_META[notifCond];
                  const observedNumeric =
                    notifCond === 'sales_above'
                      ? (n.observedValue ?? n.soldPerDay ?? 0)
                      : (n.observedValue ?? 0);
                  return (
                    <li
                      key={n.id}
                      className={`ms-rule-item ${n.read ? 'ms-notif-read' : 'ms-notif-unread'}`}
                    >
                      <div>
                        <div className="ms-inline-row" style={{ flexWrap: 'wrap' }}>
                          <strong>{n.itemName}</strong>
                          <span className="ms-badge">
                            {n.read ? 'Read' : 'New'}
                          </span>
                          <span className="ms-badge">{notifMeta.badge}</span>
                          {n.urgent && (
                            <span className="ms-badge" style={URGENT_BADGE_STYLE}>
                              Urgent
                            </span>
                          )}
                        </div>
                        <div className="ms-muted">
                          {n.flavor} / {n.partitionKey} / {n.faction} • Observed{' '}
                          {renderThresholdValue(
                            notifCond,
                            n.observedPriceCopper,
                            observedNumeric,
                          )}{' '}
                          (Target {notifMeta.operator}{' '}
                          {renderThresholdValue(
                            notifCond,
                            n.thresholdPriceCopper,
                            n.thresholdValue ?? 0,
                          )}
                          )
                        </div>
                      </div>
                      {!n.read && (
                        <button
                          type="button"
                          className="ms-btn ms-btn-secondary ms-btn-xs"
                          onClick={() => void onMarkRead(n.id)}
                        >
                          Mark Read
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
