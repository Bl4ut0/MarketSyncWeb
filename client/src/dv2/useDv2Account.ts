import { useEffect, useState, type ComponentProps } from 'react';
import { normalizePartitionKey, normalizeFaction, type AlertRule, type Capabilities, type FactionPartition, type FlavorId, type NotificationItem, type ShoppingList, type UserPreferences } from '@marketsync/shared';
import type { AlertsPanel } from '../components/AlertsPanel.js';
import type { ShoppingListsPanel } from '../components/ShoppingListsPanel.js';
import { t } from '../i18n/index.js';
import {
  DEFAULT_CAPABILITIES, createAlertRule, createCustomCharacter, deleteAlertRule, deleteCustomCharacter,
  evaluateNotificationsNow, fetchAlerts, fetchAuthMe, fetchCapabilities, fetchNotifications, logoutAuth,
  markNotificationRead, savePreferences, sendTestEmail, syncCloudList, toggleAlertRule,
  updateNotificationSettings, type AuthMeResponse,
} from '../lib/api.js';
import {
  createDefaultList, loadActiveListId, loadShoppingLists, saveActiveListId, saveShoppingLists, upsertItemInList,
  type StoredShoppingList,
} from '../lib/shoppingListStore.js';
import type { EnrichedAuctionRow } from '../lib/snapshotClient.js';

interface Scope {
  flavor: FlavorId;
  partitionKey: string;
  faction: FactionPartition;
  onMarket: (flavor: FlavorId, partitionKey: string, faction: FactionPartition) => void;
}

/** Sign-in, shopping lists and alerts, using the same storage and API as the classic site. */
export function useDv2Account({ flavor, partitionKey, faction, onMarket }: Scope) {
  const [capabilities, setCapabilities] = useState<Capabilities>(DEFAULT_CAPABILITIES);
  const [auth, setAuth] = useState<AuthMeResponse>({ authenticated: false });
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [email, setEmail] = useState('');
  const [alerts, setAlerts] = useState<AlertRule[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [lists, setLists] = useState<StoredShoppingList[]>(() => loadShoppingLists());
  const [activeListId, setActiveListId] = useState(() => loadActiveListId(loadShoppingLists()));

  useEffect(() => {
    let active = true;
    void (async () => {
      const caps = await fetchCapabilities();
      if (!active) return;
      setCapabilities(caps);
      if (!caps.oauth && !caps.persistence) return;
      const me = await fetchAuthMe();
      if (!active) return;
      setAuth(me);
      setPreferences(me.preferences ?? null);
      setEmail(me.notificationEmail ?? me.user?.notificationEmail ?? me.user?.email ?? '');
      if (!me.authenticated || !caps.persistence) return;
      const [alertsRes, notifRes] = await Promise.all([fetchAlerts(), fetchNotifications()]);
      if (!active) return;
      if (alertsRes.ok && alertsRes.data) setAlerts(alertsRes.data);
      if (notifRes.ok && notifRes.data) setNotifications(notifRes.data);
    })().catch(() => undefined);
    return () => { active = false; };
  }, []);

  const selectList = (id: string) => {
    setActiveListId(id);
    saveActiveListId(id);
  };
  const storeLists = (next: StoredShoppingList[], nextActive?: string) => {
    setLists(next);
    saveShoppingLists(next);
    if (nextActive !== undefined) selectList(nextActive);
    else if (!next.some((l) => l.id === activeListId)) selectList(next[0]?.id ?? '');
  };
  const activeList = lists.find((l) => l.id === activeListId) ?? lists[0];

  const addToList = (item: EnrichedAuctionRow) => {
    const target = activeList ?? createDefaultList();
    const list = upsertItemInList(target.list, {
      id: item.itemId, ...(item.suffixId > 0 ? { s: item.suffixId } : {}), q: 1, nm: item.name,
      ...(item.minPrice > 0 ? { m: item.minPrice } : {}),
    });
    const updated = { ...target, list, updatedAt: new Date().toISOString() };
    storeLists(lists.some((l) => l.id === target.id)
      ? lists.map((l) => (l.id === target.id ? updated : l))
      : [...lists, updated], target.id);
  };

  const listsProps: ComponentProps<typeof ShoppingListsPanel> = {
    lists, activeListId,
    activeFlavor: flavor, activePartition: partitionKey, activeFaction: faction,
    canCloudSync: Boolean(capabilities.persistence && auth.authenticated),
    onSelectList: selectList,
    onCreateList: (name) => {
      const created = createDefaultList(name);
      created.list.f = flavor;
      created.list.r = partitionKey;
      created.list.fa = faction;
      storeLists([...lists, created], created.id);
    },
    onDeleteList: (id) => {
      const rest = lists.filter((l) => l.id !== id);
      storeLists(rest.length ? rest : [createDefaultList()]);
    },
    onUpdateList: (id, list: ShoppingList) =>
      storeLists(lists.map((l) => (l.id === id ? { ...l, list, updatedAt: new Date().toISOString() } : l))),
    onImportList: (list) => {
      const imported = { id: createDefaultList(list.n).id, list, updatedAt: new Date().toISOString() };
      storeLists([...lists, imported], imported.id);
    },
    onSyncListToCloud: (stored) => syncCloudList({ name: stored.list.n, list: stored.list }),
  };

  const report = (res: { ok: boolean; error?: string }) => {
    if (!res.ok) setStatus(res.error ?? t('DV2_SAVE_FAILED'));
    return res.ok;
  };

  const alertsProps: ComponentProps<typeof AlertsPanel> = {
    capabilities, auth,
    activeFlavor: flavor, activePartition: partitionKey, activeFaction: faction,
    activeCharacterId: preferences?.activeCharacterId ?? null,
    notificationEmail: email, alerts, notifications, statusMessage: status,
    onSaveEmail: async (next) => {
      if (report(await updateNotificationSettings(next, true))) setEmail(next);
    },
    onSendTestEmail: async (input) => {
      const res = await sendTestEmail(input);
      setStatus(res.message ?? res.error ?? null);
      return res;
    },
    favoriteCharacterIds: preferences?.favoriteCharacters ?? [],
    onToggleFavoriteCharacter: async (id) => {
      const current = preferences?.favoriteCharacters ?? [];
      const next = current.includes(id) ? current.filter((other) => other !== id) : [...current, id];
      try {
        const res = await savePreferences({ favoriteCharacters: next });
        setPreferences(res.preferences);
      } catch (err) {
        setStatus(err instanceof Error ? err.message : t('DV2_SAVE_FAILED'));
      }
    },
    onSelectCharacter: async (character) => {
      const realm = character.ruleset ?? character.realmSlug;
      const nextPartition = realm ? normalizePartitionKey(character.flavor, realm).key : partitionKey;
      const nextFaction = character.faction ? normalizeFaction(character.faction) : faction;
      onMarket(character.flavor, nextPartition, nextFaction);
      if (auth.authenticated && capabilities.persistence) {
        const res = await savePreferences({
          activeCharacterId: character.id, defaultFlavor: character.flavor,
          defaultPartition: nextPartition, defaultFaction: nextFaction,
        });
        setPreferences(res.preferences);
      }
    },
    onCreateCustomCharacter: async (input) => {
      const { character } = await createCustomCharacter(input);
      setAuth((prev) => ({ ...prev, characters: [...(prev.characters ?? []), character] }));
    },
    onDeleteCharacter: async (id) => {
      await deleteCustomCharacter(id);
      setAuth((prev) => ({ ...prev, characters: (prev.characters ?? []).filter((c) => c.id !== id) }));
    },
    onCreateAlert: async (payload) => {
      if (!report(await createAlertRule(payload))) return;
      const res = await fetchAlerts();
      if (res.ok && res.data) setAlerts(res.data);
    },
    onToggleAlert: async (id, enabled) => {
      if (report(await toggleAlertRule(id, enabled))) setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, enabled } : a)));
    },
    onDeleteAlert: async (id) => {
      if (report(await deleteAlertRule(id))) setAlerts((prev) => prev.filter((a) => a.id !== id));
    },
    onMarkRead: async (id) => {
      if (report(await markNotificationRead(id))) setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    },
    onEvaluateNow: async () => {
      if (!report(await evaluateNotificationsNow())) return;
      const res = await fetchNotifications();
      if (res.ok && res.data) setNotifications(res.data);
    },
  };

  const logout = async () => {
    await logoutAuth();
    setAuth({ authenticated: false });
    setPreferences(null);
    setEmail('');
    setAlerts([]);
    setNotifications([]);
  };

  return { auth, capabilities, activeList, addToList, listsProps, alertsProps, logout };
}
