/**
 * WoW: Forever armory data for the character sheet.
 *
 * Forever characters are realmless: the profile path is `/profile/wow/character/{name}-{surname}` (lowercase) in the
 * `profile-forever-{region}` namespace. The profile summary is required; every other section is fetched alongside it
 * and reported as its own status, so one failing section does not hide the rest of the sheet.
 *
 * Responses are server-side only and use the app (client-credentials) token. Client secrets never reach the browser.
 */

import { getBlizzardRenderIconUrl, SEED_ITEM_CATALOG, toBlizzardLocale } from '@marketsync/shared';
import {
  getApiBaseUrl,
  extractLocalizedString,
  type BnetOAuthConfig,
  type BnetRegion,
} from '../auth/battlenet.js';
import { getBlizzardAppToken } from '../proxy.js';

export const FOREVER_PROFILE_PREFIX = 'profile-forever';
const CACHE_TTL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8000;
const ICON_LOOKUP_TIMEOUT_MS = 3500;
const MAX_ICON_LOOKUPS = 20;
const ICON_LOOKUP_BATCH_SIZE = 6;

export type SectionStatus = 'ok' | 'not_found' | 'error';

type ArmoryTooltipLine = {
  text: string;
  kind: 'normal' | 'effect' | 'restriction' | 'flavor';
};

export interface ArmoryEquippedItem {
  slot: string;
  slotType?: string;
  name: string | null;
  quality: string | null;
  itemId: number | null;
  mediaId: number | null;
  iconUrl: string | null;
  /** Weapon damage per second, when the item is a weapon. */
  dps: number | null;
  /** Item level from the static item record; null when the lookup did not return one. */
  itemLevel?: number | null;
  tooltip: { subclass: string | null; lines: ArmoryTooltipLine[] };
}

export interface ArmoryProfession {
  name: string;
  skillPoints: number | null;
  maxSkillPoints: number | null;
  specialization: string | null;
}

export interface ArmoryTalentGroup {
  isActive: boolean;
  specializations: { name: string; spentPoints: number }[];
}

export interface ArmoryBattlegroundStat {
  name: string;
  played: number;
  won: number;
  lost: number;
}

export interface ForeverArmorySheet {
  region: BnetRegion;
  slug: string;
  fetchedAt: string;
  identity: {
    name: string | null;
    surname: string | null;
    level: number | null;
    className: string | null;
    raceName: string | null;
    gender: string | null;
    faction: string | null;
    ruleset: string | null;
    averageItemLevel: number | null;
    equippedItemLevel: number | null;
    achievementPoints: number | null;
    lastLoginTimestamp: number | null;
  };
  guild: { name: string | null; slug: string | null; faction: string | null } | null;
  media: { avatarUrl: string | null; renderUrl: string | null };
  powerType: string | null;
  /** Published attributes and combat statistics. Full raw data is not returned. */
  stats: Record<string, number | null>;
  equipment: ArmoryEquippedItem[];
  professions: { primaries: ArmoryProfession[]; secondaries: ArmoryProfession[] };
  talents: { groups: ArmoryTalentGroup[] };
  pvp: {
    honorableKills: number | null;
    pvpRank: number | null;
    battlegrounds: ArmoryBattlegroundStat[];
  } | null;
  sections: Record<
    'profile' | 'media' | 'statistics' | 'equipment' | 'professions' | 'specializations' | 'pvp',
    SectionStatus
  >;
}

export class ArmoryNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArmoryNotFoundError';
  }
}

export class ArmoryConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArmoryConfigError';
  }
}

export class ArmoryUpstreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArmoryUpstreamError';
  }
}

const cache = new Map<string, { expiresAt: number; sheet: ForeverArmorySheet }>();

/** Clears the in-memory sheet cache. Exposed for tests. */
export function clearForeverArmoryCache(): void {
  cache.clear();
}

/** Builds the Forever character slug, `{name}-{surname}` in lowercase. */
export function foreverCharacterSlug(name: string, surname: string): string {
  return `${name}-${surname}`.toLowerCase();
}

/**
 * Accepts letters (including accented ones), apostrophes and hyphens, 2 to 24 characters. Anything else is
 * rejected before it reaches a URL.
 */
export function isValidArmoryNamePart(value: unknown): value is string {
  return typeof value === 'string' && /^[\p{L}\p{M}'-]{2,24}$/u.test(value);
}

type Raw = Record<string, any>;

function str(value: unknown): string | null {
  return extractLocalizedString(value) ?? null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function positiveId(value: unknown): number | null {
  return typeof value === 'number' && value > 0 && Number.isSafeInteger(value) ? value : null;
}

function typeName(value: unknown): string | null {
  return value && typeof (value as Raw).name !== 'undefined' ? str((value as Raw).name) : null;
}

/** Base and effective pair (e.g. strength): use effective, falling back to base. */
function effective(value: unknown): number | null {
  if (!value || typeof value !== 'object') return num(value);
  const v = value as Raw;
  return num(v.effective) ?? num(v.base);
}

/** Rating object (e.g. melee_crit): use its percentage value. */
function ratingValue(value: unknown): number | null {
  if (!value || typeof value !== 'object') return num(value);
  return num((value as Raw).value);
}

function normalizeProfile(raw: Raw): ForeverArmorySheet['identity'] & { guild: ForeverArmorySheet['guild'] } {
  const g = raw.guild as Raw | undefined;
  return {
    name: str(raw.name),
    surname: typeof raw.surname === 'string' ? raw.surname : null,
    level: num(raw.level),
    className: typeName(raw.character_class),
    raceName: typeName(raw.race),
    gender: typeName(raw.gender),
    faction: typeName(raw.faction),
    ruleset: typeName(raw.ruleset),
    averageItemLevel: num(raw.average_item_level),
    equippedItemLevel: num(raw.equipped_item_level),
    achievementPoints: num(raw.achievement_points),
    lastLoginTimestamp: num(raw.last_login_timestamp),
    guild: g
      ? { name: str(g.name), slug: typeof g.slug === 'string' ? g.slug : null, faction: typeName(g.faction) }
      : null,
  };
}

function normalizeStats(raw: Raw): Record<string, number | null> {
  return {
    health: num(raw.health),
    power: num(raw.power),
    attackPower: num(raw.attack_power),
    rangedAttackPower: num(raw.ranged_attack_power),
    spellPower: num(raw.spell_power),
    spellHealing: num(raw.spell_healing),
    strength: effective(raw.strength),
    agility: effective(raw.agility),
    intellect: effective(raw.intellect),
    stamina: effective(raw.stamina),
    spirit: effective(raw.spirit),
    armor: effective(raw.armor),
    defense: effective(raw.defense),
    meleeCrit: ratingValue(raw.melee_crit),
    meleeHaste: ratingValue(raw.melee_haste),
    meleeHit: ratingValue(raw.melee_hit),
    rangedCrit: ratingValue(raw.ranged_crit),
    rangedHaste: ratingValue(raw.ranged_haste),
    rangedHit: ratingValue(raw.ranged_hit),
    spellCrit: ratingValue(raw.spell_crit),
    spellHaste: ratingValue(raw.spell_haste),
    spellHit: ratingValue(raw.spell_hit),
    mastery: ratingValue(raw.mastery),
    versatility: num(raw.versatility),
    dodge: ratingValue(raw.dodge),
    parry: ratingValue(raw.parry),
    block: ratingValue(raw.block),
    fireResistance: effective(raw.fire_resistance),
    natureResistance: effective(raw.nature_resistance),
    frostResistance: effective(raw.frost_resistance),
    shadowResistance: effective(raw.shadow_resistance),
    arcaneResistance: effective(raw.arcane_resistance),
  };
}

function blizzardImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (
      url.origin !== 'https://render.worldofwarcraft.com' ||
      url.username || url.password ||
      !/\.(?:jpe?g|png|webp)$/i.test(url.pathname)
    ) return null;
    return `${url.origin}${url.pathname}`;
  } catch {
    return null;
  }
}

function mediaAsset(assets: unknown, key: string): string | null {
  if (!Array.isArray(assets)) return null;
  return blizzardImageUrl(assets.find((asset) => asset?.key === key)?.value);
}

function normalizeCharacterMedia(raw: Raw | undefined): ForeverArmorySheet['media'] {
  const assets = raw?.assets;
  return {
    avatarUrl: mediaAsset(assets, 'avatar') ?? mediaAsset(assets, 'avatar-sd'),
    renderUrl: mediaAsset(assets, 'main-raw') ?? mediaAsset(assets, 'main-sd-raw') ?? mediaAsset(assets, 'main'),
  };
}

function itemMediaIdFromLink(href: unknown, apiOrigin: string): number | null {
  if (typeof href !== 'string') return null;
  try {
    const url = new URL(href);
    if (url.origin !== apiOrigin || url.username || url.password) return null;
    const match = /^\/data\/wow\/media\/item\/(\d+)$/.exec(url.pathname);
    return match ? positiveId(Number(match[1])) : null;
  } catch {
    return null;
  }
}

const numberText = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

function records(value: unknown): Raw[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is Raw => entry !== null && typeof entry === 'object' && !Array.isArray(entry))
    : [];
}

/**
 * "Sell Price: 3 Silver 68 Copper" from the armory's sell_price. Zero denominations are dropped, as in game; a
 * fully zero price is left out.
 */
function sellPriceText(price: unknown): string | null {
  const parts = (price as Raw | null | undefined)?.display_strings as Raw | undefined;
  if (!parts || typeof parts !== 'object') return null;
  const coins = [
    ['gold', 'Gold'],
    ['silver', 'Silver'],
    ['copper', 'Copper'],
  ] as const;
  const shown = coins
    .map(([key, label]) => {
      const value = Number(parts[key]);
      return Number.isFinite(value) && value > 0 ? `${numberText.format(value)} ${label}` : null;
    })
    .filter((part): part is string => part !== null);
  return shown.length ? `Sell Price: ${shown.join(' ')}` : null;
}

function normalizeEquipmentTooltip(item: Raw): ArmoryEquippedItem['tooltip'] {
  const lines: ArmoryTooltipLine[] = [];
  const seen = new Set<string>();
  function add(value: unknown, kind: ArmoryTooltipLine['kind'] = 'normal'): void {
    const text = str(value)?.trim().slice(0, 500);
    // Heavily enchanted or socketed items can run past 30 lines; the cap is
    // only a guard against malformed payloads, so the flavor text at the end
    // of a long tooltip is not dropped.
    if (!text || seen.has(text) || lines.length >= 60) return;
    seen.add(text);
    lines.push({ text, kind });
  }

  const level = positiveId(item.level?.value);
  add(str(item.level?.display_string) ?? (level === null ? null : `Item Level ${level}`));
  add(typeName(item.binding));
  add(item.unique_equipped);
  add(item.limit_category);

  const damage = item.weapon?.damage;
  const min = num(damage?.min_value);
  const max = num(damage?.max_value);
  const damageRange = min !== null && max !== null && min >= 0 && min <= max
    ? `${numberText.format(min)}–${numberText.format(max)} Damage`
    : null;
  add(str(damage?.display_string) ?? damageRange);
  const speed = positiveId(item.weapon?.attack_speed?.value);
  add(str(item.weapon?.attack_speed?.display_string) ?? (speed === null ? null : `Speed ${(speed / 1000).toFixed(2)}`));
  const dps = num(item.weapon?.dps?.value);
  add(str(item.weapon?.dps?.display_string) ?? (dps === null ? null : `${numberText.format(dps)} DPS`));

  const armor = num(item.armor?.value);
  add(str(item.armor?.display?.display_string) ?? (armor === null ? null : `${numberText.format(armor)} Armor`));
  add(item.shield_block?.display?.display_string);
  for (const stat of records(item.stats)) {
    const value = num(stat.value);
    const name = typeName(stat.type);
    const fallback = value === null || !name ? null : `${value > 0 ? '+' : ''}${numberText.format(value)} ${name}`;
    add(str(stat.display?.display_string) ?? fallback, stat.is_negated ? 'restriction' : stat.is_equip_bonus ? 'effect' : 'normal');
  }
  for (const enchantment of records(item.enchantments)) add(enchantment.display_string, 'effect');
  for (const socket of records(item.sockets)) add(socket.display_string);

  const durability = num(item.durability?.value);
  add(str(item.durability?.display_string) ?? (durability === null ? null : `Durability ${numberText.format(durability)}`));
  const requiredLevel = positiveId(item.requirements?.level?.value);
  add(str(item.requirements?.level?.display_string) ?? (requiredLevel === null ? null : `Requires Level ${requiredLevel}`), 'restriction');
  for (const key of ['playable_classes', 'playable_races', 'playable_specializations', 'faction', 'skill', 'reputation']) {
    add(item.requirements?.[key]?.display_string, 'restriction');
  }

  add(sellPriceText(item.sell_price));
  for (const spell of records(item.spells)) add(spell.description, 'effect');
  add(item.set?.display_string, 'flavor');
  for (const effect of records(item.set?.effects)) add(effect.display_string, effect.is_active ? 'effect' : 'restriction');
  add(item.description, 'flavor');
  return { subclass: item.is_subclass_hidden === true ? null : typeName(item.item_subclass)?.trim().slice(0, 80) || null, lines };
}

function normalizeEquipment(raw: Raw, apiOrigin: string): ArmoryEquippedItem[] {
  return records(raw.equipped_items).map((item) => ({
      slot: typeName(item.slot) ?? 'UNKNOWN',
      ...(typeof item.slot?.type === 'string' && item.slot.type ? { slotType: item.slot.type } : {}),
      name: str(item.name),
      quality: typeName(item.quality),
      itemId: positiveId(item.item?.id),
      // A media link can supply a missing ID. Rebuild the request with the configured host and namespace.
      mediaId: positiveId(item.media?.id) ?? itemMediaIdFromLink(item.media?.key?.href, apiOrigin),
      iconUrl: null,
      dps: num(item.weapon?.dps?.value),
      tooltip: normalizeEquipmentTooltip(item),
  }));
}

function normalizeProfessionList(list: unknown): ArmoryProfession[] {
  if (!Array.isArray(list)) return [];
  return list.map((entry) => {
    const p = entry as Raw;
    return {
      name: str(p.profession?.name) ?? 'Unknown',
      skillPoints: num(p.skill_points),
      maxSkillPoints: num(p.max_skill_points),
      specialization: str(p.specialization?.name),
    };
  });
}

function normalizeTalents(raw: Raw): ArmoryTalentGroup[] {
  const groups: unknown[] = Array.isArray(raw.specialization_groups) ? raw.specialization_groups : [];
  return groups.map((entry) => {
    const g = entry as Raw;
    const specs: unknown[] = Array.isArray(g.specializations) ? g.specializations : [];
    return {
      isActive: g.is_active === true,
      specializations: specs.map((s) => {
        const spec = s as Raw;
        return {
          name: str(spec.specialization_name) ?? str(spec.specialization?.name) ?? 'Unknown',
          spentPoints: num(spec.spent_points) ?? 0,
        };
      }),
    };
  });
}

function normalizePvp(raw: Raw): NonNullable<ForeverArmorySheet['pvp']> {
  const maps: unknown[] = Array.isArray(raw.pvp_map_statistics) ? raw.pvp_map_statistics : [];
  return {
    honorableKills: num(raw.honorable_kills),
    pvpRank: num(raw.pvp_rank),
    battlegrounds: maps.map((entry) => {
      const m = entry as Raw;
      return {
        name: str(m.world_map?.name) ?? 'Unknown',
        played: num(m.match_statistics?.played) ?? 0,
        won: num(m.match_statistics?.won) ?? 0,
        lost: num(m.match_statistics?.lost) ?? 0,
      };
    }),
  };
}

/**
 * Fetches one Forever section. 404 means the section has no data yet (for example a character below level 10).
 * Any other failure is reported as an error for that section only.
 */
async function fetchSection(
  url: string,
  token: string,
  namespace: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS),
): Promise<{ status: SectionStatus; data?: Raw }> {
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      // Workers support manual redirects. The non-OK check below rejects a redirect without forwarding the token.
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${token}`,
        'Battlenet-Namespace': namespace,
        Accept: 'application/json',
      },
      signal,
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { status: res.status === 404 ? 'not_found' : 'error' };
    }
    return { status: 'ok', data: (await res.json()) as Raw };
  } catch {
    return { status: 'error' };
  }
}

function itemMediaId(item: ArmoryEquippedItem): number | null {
  return item.mediaId ?? item.itemId;
}

function seededItemIcon(item: ArmoryEquippedItem): string | null {
  const seed = item.itemId !== null ? SEED_ITEM_CATALOG[item.itemId] : undefined;
  return seed && seed.name === item.name ? getBlizzardRenderIconUrl(seed.icon) : null;
}

async function addEquipmentIcons(
  items: ArmoryEquippedItem[],
  apiBase: string,
  region: BnetRegion,
  token: string,
  fetchImpl: typeof fetch,
  bnetLocale = 'en_US',
): Promise<void> {
  const ids = [...new Set(items.map(itemMediaId).filter((id) => id !== null))].slice(0, MAX_ICON_LOOKUPS);
  const icons = new Map<number, string>();
  const signal = AbortSignal.timeout(ICON_LOOKUP_TIMEOUT_MS);
  const namespace = `static-forever-${region}`;
  const query = `?namespace=${encodeURIComponent(namespace)}&locale=${encodeURIComponent(bnetLocale)}`;
  for (let offset = 0; offset < ids.length && !signal.aborted; offset += ICON_LOOKUP_BATCH_SIZE) {
    const batch = ids.slice(offset, offset + ICON_LOOKUP_BATCH_SIZE);
    await Promise.all(batch.map(async (id) => {
      const result = await fetchSection(`${apiBase}/data/wow/media/item/${id}${query}`, token, namespace, fetchImpl, signal);
      const icon = mediaAsset(result.data?.assets, 'icon');
      if (icon) icons.set(id, icon);
    }));
  }

  for (const item of items) {
    const id = itemMediaId(item);
    item.iconUrl = (id === null ? null : icons.get(id)) ?? seededItemIcon(item);
  }
}

/**
 * The equipment payload has no item level, so each equipped item's level comes from the static item record. Items
 * whose lookup fails keep their tooltip without the line.
 */
async function addEquipmentItemLevels(
  items: ArmoryEquippedItem[],
  apiBase: string,
  region: BnetRegion,
  token: string,
  fetchImpl: typeof fetch,
  bnetLocale = 'en_US',
): Promise<void> {
  const ids = [...new Set(items.map((item) => item.itemId).filter((id): id is number => id !== null))].slice(0, MAX_ICON_LOOKUPS);
  const levels = new Map<number, number>();
  // Item levels need every equipped item, so they get the full request budget rather than the icon budget.
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  // Forever's item records are tried first. Items Forever does not publish (it returns 404 for some) fall back to
  // the Classic record, which matched Forever's level on every item both had in testing.
  for (const namespace of [`static-forever-${region}`, `static-classic-${region}`]) {
    const query = `?namespace=${encodeURIComponent(namespace)}&locale=${encodeURIComponent(bnetLocale)}`;
    const missing = ids.filter((id) => !levels.has(id));
    for (let offset = 0; offset < missing.length && !signal.aborted; offset += ICON_LOOKUP_BATCH_SIZE) {
      const batch = missing.slice(offset, offset + ICON_LOOKUP_BATCH_SIZE);
      await Promise.all(batch.map(async (id) => {
        const result = await fetchSection(`${apiBase}/data/wow/item/${id}${query}`, token, namespace, fetchImpl, signal);
        const level = positiveId(result.data?.level);
        if (level !== null) levels.set(id, level);
      }));
    }
  }

  for (const item of items) {
    const level = item.itemId === null ? undefined : levels.get(item.itemId);
    if (level === undefined) continue;
    item.itemLevel = level;
    const text = `Item Level ${level}`;
    if (!item.tooltip.lines.some((line) => line.text === text)) item.tooltip.lines.unshift({ text, kind: 'normal' });
  }
}

/**
 * Builds the Forever character sheet for one character. Throws ArmoryNotFoundError when the profile does not exist
 * yet, ArmoryConfigError when the app credentials are missing, and ArmoryUpstreamError when the profile itself fails.
 */
export async function fetchForeverArmorySheet(params: {
  oauth: BnetOAuthConfig;
  region: BnetRegion;
  name: string;
  surname: string;
  locale?: string | null;
  now?: () => number;
}): Promise<ForeverArmorySheet> {
  const now = params.now ?? Date.now;
  const bnetLocale = toBlizzardLocale(params.locale);
  const slug = foreverCharacterSlug(params.name, params.surname);
  const cacheKey = `${params.region}:${bnetLocale}:${slug}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > now()) return cached.sheet;

  const fetchImpl = params.oauth.fetchImpl ?? fetch;
  const token = await getBlizzardAppToken(params.oauth, fetchImpl);
  if (!token) {
    throw new ArmoryConfigError('Battle.net client credentials are not configured.');
  }

  const namespace = `${FOREVER_PROFILE_PREFIX}-${params.region}`;
  const apiBase = getApiBaseUrl(params.oauth, params.region);
  const base = `${apiBase}/profile/wow/character/${encodeURIComponent(slug)}`;
  const query = `?namespace=${encodeURIComponent(namespace)}&locale=${encodeURIComponent(bnetLocale)}`;

  const [profile, statistics, equipment, professions, specializations, pvp, media] = await Promise.all([
    fetchSection(`${base}${query}`, token, namespace, fetchImpl),
    fetchSection(`${base}/statistics${query}`, token, namespace, fetchImpl),
    fetchSection(`${base}/equipment${query}`, token, namespace, fetchImpl),
    fetchSection(`${base}/professions${query}`, token, namespace, fetchImpl),
    fetchSection(`${base}/specializations${query}`, token, namespace, fetchImpl),
    fetchSection(`${base}/pvp-summary${query}`, token, namespace, fetchImpl),
    fetchSection(`${base}/character-media${query}`, token, namespace, fetchImpl),
  ]);

  if (profile.status === 'not_found') {
    throw new ArmoryNotFoundError(
      'This Forever character is not in the armory yet. Characters appear from level 10, after logging out.',
    );
  }
  if (profile.status === 'error' || !profile.data) {
    throw new ArmoryUpstreamError('The armory profile request failed. Try again shortly.');
  }

  const identity = normalizeProfile(profile.data);
  const { guild, ...identityFields } = identity;
  const equippedItems = equipment.data ? normalizeEquipment(equipment.data, new URL(apiBase).origin) : [];
  if (equippedItems.length) {
    await addEquipmentIcons(equippedItems, apiBase, params.region, token, fetchImpl, bnetLocale);
    await addEquipmentItemLevels(equippedItems, apiBase, params.region, token, fetchImpl, bnetLocale);
  }

  const sheet: ForeverArmorySheet = {
    region: params.region,
    slug,
    fetchedAt: new Date(now()).toISOString(),
    identity: identityFields,
    guild,
    media: normalizeCharacterMedia(media.data),
    powerType: typeName(statistics.data?.power_type) ?? typeName(profile.data.power_type),
    stats: statistics.data ? normalizeStats(statistics.data) : {},
    equipment: equippedItems,
    professions: {
      primaries: normalizeProfessionList(professions.data?.primaries),
      secondaries: normalizeProfessionList(professions.data?.secondaries),
    },
    talents: { groups: specializations.data ? normalizeTalents(specializations.data) : [] },
    pvp: pvp.data ? normalizePvp(pvp.data) : null,
    sections: {
      profile: profile.status,
      media: media.status,
      statistics: statistics.status,
      equipment: equipment.status,
      professions: professions.status,
      specializations: specializations.status,
      pvp: pvp.status,
    },
  };

  cache.set(cacheKey, { expiresAt: now() + CACHE_TTL_MS, sheet });
  return sheet;
}
