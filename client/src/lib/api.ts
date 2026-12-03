import type {
  AlertCondition,
  AlertRule,
  Capabilities,
  CustomCharacterInput,
  FactionPartition,
  FlavorId,
  LinkedCharacter,
  NotificationItem,
  ShoppingList,
  UserPreferences,
  WowheadItemMatch,
} from '@marketsync/shared';

import { fmt, getActiveLanguage, t } from '../i18n/core.js';

export interface AuthUser {
  id?: string;
  battletag: string;
  email?: string;
  notificationEmail?: string;
}

export interface AuthMeResponse {
  authenticated: boolean;
  user?: AuthUser;
  characters?: LinkedCharacter[];
  notificationEmail?: string;
  preferences?: UserPreferences | null;
}

export interface CreateAlertInput {
  flavor: FlavorId;
  partitionKey: string;
  faction: FactionPartition;
  itemKey: string;
  condition?: AlertCondition;
  maxPriceCopper?: number;
  thresholdValue?: number;
  urgent?: boolean;
  note?: string | null;
  emailEnabled?: boolean;
  notifyOnsite?: boolean;
  characterId?: string;
  listId?: string;
}

export interface UpdateAlertInput {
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
  characterId?: string | null;
  listId?: string | null;
}

export interface TestEmailResult {
  ok: boolean;
  sent: boolean;
  configured: boolean;
  provider: string;
  message?: string;
  error?: string;
}

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

async function requestJson<T>(
  url: string,
  init?: RequestInit,
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
      ...init,
    });
    let parsed: unknown;
    const text = await res.text();
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = undefined;
      }
    }
    if (!res.ok) {
      const errObj = parsed as { error?: string; message?: string } | undefined;
      return {
        ok: false,
        status: res.status,
        error:
          errObj?.error ??
          errObj?.message ??
          fmt('WEB_MISC_ERR_HTTP_STATUS', { status: res.status }),
      };
    }
    return {
      ok: true,
      status: res.status,
      data: parsed as T,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : t('WEB_MISC_ERR_NETWORK'),
    };
  }
}

export const DEFAULT_CAPABILITIES: Capabilities = {
  mode: 'cloudflare',
  persistence: false,
  oauth: false,
  email: false,
  flavors: ['forever', 'classicEra', 'anniversary', 'classic', 'retail'],
};

export async function fetchCapabilities(): Promise<Capabilities> {
  const res = await requestJson<Capabilities>('/api/capabilities');
  if (res.ok && res.data) {
    return res.data;
  }
  return DEFAULT_CAPABILITIES;
}

export async function fetchDatasetIndexRaw(): Promise<ApiResult<unknown>> {
  return requestJson<unknown>('/api/datasets/index.json');
}

export async function fetchItemMatches(
  name: string,
  flavor: FlavorId,
  signal: AbortSignal,
  locale: string = getActiveLanguage(),
): Promise<WowheadItemMatch[]> {
  const params = new URLSearchParams({ q: name, flavor, locale });
  const res = await requestJson<{ items: WowheadItemMatch[] }>(`/api/items/search?${params}`, { signal });
  if (!res.ok) throw new Error(t('WEB_MISC_ERR_WOWHEAD_LOOKUP'));
  return res.data?.items ?? [];
}

export async function fetchAuthMe(): Promise<AuthMeResponse> {
  const res = await requestJson<AuthMeResponse>('/api/auth/me');
  if (res.ok && res.data) {
    return res.data;
  }
  return { authenticated: false };
}

export async function logoutAuth(): Promise<ApiResult<{ ok: boolean }>> {
  return requestJson<{ ok: boolean }>('/api/auth/logout', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function updateNotificationSettings(
  email: string,
  emailEnabled = true,
): Promise<ApiResult<{ ok: boolean; email?: string }>> {
  return requestJson<{ ok: boolean; email?: string }>(
    '/api/settings/notifications',
    {
      method: 'PUT',
      body: JSON.stringify({ email, notificationEmail: email, emailEnabled }),
    },
  );
}

export async function fetchCloudLists(): Promise<ApiResult<unknown[]>> {
  const res = await requestJson<unknown[] | { lists: unknown[] }>('/api/lists');
  if (!res.ok) return { ok: false, status: res.status, error: res.error };
  const raw = res.data;
  const lists = Array.isArray(raw)
    ? raw
    : raw && Array.isArray(raw.lists)
      ? raw.lists
      : [];
  return { ok: true, status: res.status, data: lists };
}

export async function syncCloudList(payload: {
  name: string;
  list: ShoppingList;
  characterId?: string;
}): Promise<ApiResult<unknown>> {
  return requestJson<unknown>('/api/lists', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchAlerts(): Promise<ApiResult<AlertRule[]>> {
  const res = await requestJson<AlertRule[] | { alerts: AlertRule[] }>(
    '/api/alerts',
  );
  if (!res.ok) return { ok: false, status: res.status, error: res.error };
  const raw = res.data;
  const alerts = Array.isArray(raw)
    ? raw
    : raw && Array.isArray(raw.alerts)
      ? raw.alerts
      : [];
  return { ok: true, status: res.status, data: alerts };
}

function requireData<T>(res: ApiResult<T>, fallbackError: string): T {
  if (!res.ok || res.data === undefined) {
    throw new Error(res.error ?? fallbackError);
  }
  return res.data;
}

export async function createAlertRule(
  payload: CreateAlertInput,
): Promise<ApiResult<{ alert?: AlertRule } & Partial<AlertRule>>> {
  return requestJson('/api/alerts', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAlertRule(
  id: string,
  patch: UpdateAlertInput,
): Promise<ApiResult<{ alert?: AlertRule } & Partial<AlertRule>>> {
  return requestJson(`/api/alerts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function toggleAlertRule(
  id: string,
  enabled: boolean,
): Promise<ApiResult<unknown>> {
  return updateAlertRule(id, { enabled });
}

export async function deleteAlertRule(id: string): Promise<ApiResult<unknown>> {
  return requestJson(`/api/alerts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function createCustomCharacter(
  input: CustomCharacterInput,
): Promise<{ character: LinkedCharacter }> {
  const res = await requestJson<{ character: LinkedCharacter }>(
    '/api/characters',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
  return requireData(res, t('WEB_MISC_ERR_CREATE_CHARACTER'));
}

export async function deleteCustomCharacter(
  id: string,
): Promise<{ ok: boolean }> {
  const res = await requestJson<{ ok?: boolean }>(
    `/api/characters/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    },
  );
  if (!res.ok) {
    throw new Error(res.error ?? t('WEB_MISC_ERR_DELETE_CHARACTER'));
  }
  return { ok: res.data?.ok ?? true };
}

export async function fetchPreferences(): Promise<{
  preferences: UserPreferences;
}> {
  const res = await requestJson<{ preferences: UserPreferences }>(
    '/api/preferences',
  );
  return requireData(res, t('WEB_MISC_ERR_FETCH_PREFERENCES'));
}

export async function savePreferences(
  input: Partial<UserPreferences>,
): Promise<{ preferences: UserPreferences }> {
  const res = await requestJson<{ preferences: UserPreferences }>(
    '/api/preferences',
    {
      method: 'PUT',
      body: JSON.stringify(input),
    },
  );
  return requireData(res, t('WEB_MISC_ERR_SAVE_PREFERENCES'));
}

export async function fetchNotifications(): Promise<
  ApiResult<NotificationItem[]>
> {
  const res = await requestJson<
    NotificationItem[] | { notifications: NotificationItem[] }
  >('/api/notifications');
  if (!res.ok) return { ok: false, status: res.status, error: res.error };
  const raw = res.data;
  const notifications = Array.isArray(raw)
    ? raw
    : raw && Array.isArray(raw.notifications)
      ? raw.notifications
      : [];
  return { ok: true, status: res.status, data: notifications };
}

export async function markNotificationRead(
  id: string,
): Promise<ApiResult<unknown>> {
  return requestJson(`/api/notifications/${encodeURIComponent(id)}/read`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function evaluateNotificationsNow(): Promise<ApiResult<unknown>> {
  return requestJson('/api/notifications/evaluate', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

/** Send a diagnostic test notification email for the selected rule trigger. */
export async function sendTestEmail(input?: {
  condition?: AlertCondition;
  urgent?: boolean;
  to?: string;
}): Promise<TestEmailResult> {
  try {
    const res = await fetch('/api/notifications/test-email', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input ?? {}),
    });
    const text = await res.text();
    let parsed: Record<string, unknown> | undefined;
    if (text) {
      try {
        const raw = JSON.parse(text) as unknown;
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          parsed = raw as Record<string, unknown>;
        }
      } catch {
        parsed = undefined;
      }
    }
    const provider =
      typeof parsed?.provider === 'string' ? parsed.provider : 'unknown';
    const message =
      typeof parsed?.message === 'string' ? parsed.message : undefined;
    const error =
      typeof parsed?.error === 'string'
        ? parsed.error
        : !res.ok
          ? (message ?? fmt('WEB_MISC_ERR_HTTP_STATUS', { status: res.status }))
          : undefined;
    return {
      ok: typeof parsed?.ok === 'boolean' ? parsed.ok : res.ok,
      sent: Boolean(parsed?.sent),
      configured: Boolean(parsed?.configured),
      provider,
      ...(message !== undefined ? { message } : {}),
      ...(error !== undefined ? { error } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      sent: false,
      configured: false,
      provider: 'unknown',
      error: err instanceof Error ? err.message : t('WEB_MISC_ERR_NETWORK'),
    };
  }
}

/** Build the preview URL for a server-rendered alert email template. */
export function getEmailPreviewUrl(
  condition: AlertCondition,
  urgent?: boolean,
): string {
  const params = new URLSearchParams({ kind: condition });
  if (urgent) {
    params.set('urgent', '1');
  }
  return `/api/notifications/email-preview?${params.toString()}`;
}
