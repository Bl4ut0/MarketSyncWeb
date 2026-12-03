import {
  FLAVORS,
  formatCopper as sharedFormatCopper,
  type FactionPartition,
  type FlavorId,
} from '@marketsync/shared';
import { ERA_THEMES } from '../themes/themes.js';
import { HTML_LANG, fmt, getActiveLanguage, t, type LanguageCode, type MessageKey } from './core.js';

const numberFormatterCache = new Map<string, Intl.NumberFormat>();
const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();

export function getLocaleBcp47(lang: LanguageCode = getActiveLanguage()): string {
  return HTML_LANG[lang] ?? 'en-US';
}

function getNumberFormatter(
  options: Intl.NumberFormatOptions,
  lang: LanguageCode = getActiveLanguage(),
): Intl.NumberFormat {
  const bcp47 = getLocaleBcp47(lang);
  const key = `${bcp47}:${JSON.stringify(options)}`;
  let cached = numberFormatterCache.get(key);
  if (!cached) {
    cached = new Intl.NumberFormat(bcp47, options);
    numberFormatterCache.set(key, cached);
  }
  return cached;
}

function getDateFormatter(
  options: Intl.DateTimeFormatOptions,
  lang: LanguageCode = getActiveLanguage(),
): Intl.DateTimeFormat {
  const bcp47 = getLocaleBcp47(lang);
  const key = `${bcp47}:${JSON.stringify(options)}`;
  let cached = dateFormatterCache.get(key);
  if (!cached) {
    cached = new Intl.DateTimeFormat(bcp47, options);
    dateFormatterCache.set(key, cached);
  }
  return cached;
}

export function formatInt(value: number, lang: LanguageCode = getActiveLanguage()): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  return getNumberFormatter({ maximumFractionDigits: 0 }, lang).format(safe);
}

export function formatNumber(
  value: number,
  options: Intl.NumberFormatOptions = { maximumFractionDigits: 1 },
  lang: LanguageCode = getActiveLanguage(),
): string {
  const safe = Number.isFinite(value) ? value : 0;
  return getNumberFormatter(options, lang).format(safe);
}

export function formatPercent(
  percentValue: number,
  digits = 1,
  signed = false,
  lang: LanguageCode = getActiveLanguage(),
): string {
  const safe = Number.isFinite(percentValue) ? percentValue : 0;
  return getNumberFormatter(
    {
      style: 'percent',
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
      ...(signed ? { signDisplay: 'exceptZero' as const } : {}),
    },
    lang,
  ).format(safe / 100);
}

export function formatLocalizedCopper(
  copper: number,
  lang: LanguageCode = getActiveLanguage(),
): string {
  return sharedFormatCopper(copper, {
    locale: getLocaleBcp47(lang),
    coinUnits: {
      gold: t('MSG_COIN_GOLD'),
      silver: t('MSG_COIN_SILVER'),
      copper: t('MSG_COIN_COPPER'),
    },
  });
}

function toDate(value: number | string | Date): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const parsed = typeof value === 'number' ? new Date(value) : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatCaptureDate(
  value: number | string | Date,
  lang: LanguageCode = getActiveLanguage(),
): string {
  const date = toDate(value);
  if (!date) return '—';
  return getDateFormatter({ dateStyle: 'medium', timeStyle: 'short' }, lang).format(date);
}

export function formatCheckedDate(
  value: number | string | Date,
  lang: LanguageCode = getActiveLanguage(),
): string {
  const date = toDate(value);
  if (!date) return '—';
  return getDateFormatter(
    {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    },
    lang,
  ).format(date);
}

export function formatDateTime(
  value: number | string | Date,
  options: Intl.DateTimeFormatOptions,
  lang: LanguageCode = getActiveLanguage(),
): string {
  const date = toDate(value);
  if (!date) return '—';
  return getDateFormatter(options, lang).format(date);
}

const FLAVOR_SHORT_KEY: Record<FlavorId, MessageKey> = {
  forever: 'FLAVOR_FOREVER',
  classicEra: 'FLAVOR_CLASSIC_ERA',
  anniversary: 'FLAVOR_ANNIVERSARY',
  classic: 'FLAVOR_CLASSIC',
  retail: 'FLAVOR_RETAIL',
};

export function localizeFlavorShort(flavor: FlavorId): string {
  return t(FLAVOR_SHORT_KEY[flavor]) || FLAVORS[flavor]?.shortLabel || flavor;
}

const THEME_KEYS: Record<
  FlavorId,
  {
    eraBadge: MessageKey;
    subtitle: MessageKey;
    armoryTitle: MessageKey;
    partitionLabel: MessageKey;
  }
> = {
  forever: {
    eraBadge: 'THEME_FOREVER_BADGE',
    subtitle: 'THEME_FOREVER_SUB',
    armoryTitle: 'THEME_FOREVER_TITLE',
    partitionLabel: 'THEME_PARTITION_RULESET',
  },
  classicEra: {
    eraBadge: 'THEME_CLASSIC_ERA_BADGE',
    subtitle: 'THEME_CLASSIC_ERA_SUB',
    armoryTitle: 'THEME_CLASSIC_ERA_TITLE',
    partitionLabel: 'THEME_PARTITION_REALM',
  },
  anniversary: {
    eraBadge: 'THEME_ANNIVERSARY_BADGE',
    subtitle: 'THEME_ANNIVERSARY_SUB',
    armoryTitle: 'THEME_ANNIVERSARY_TITLE',
    partitionLabel: 'THEME_PARTITION_REALM',
  },
  classic: {
    eraBadge: 'THEME_CLASSIC_BADGE',
    subtitle: 'THEME_CLASSIC_SUB',
    armoryTitle: 'THEME_CLASSIC_TITLE',
    partitionLabel: 'THEME_PARTITION_REALM',
  },
  retail: {
    eraBadge: 'THEME_RETAIL_BADGE',
    subtitle: 'THEME_RETAIL_SUB',
    armoryTitle: 'THEME_RETAIL_TITLE',
    partitionLabel: 'THEME_PARTITION_REGION',
  },
};

export function localizeThemeMeta(flavor: FlavorId) {
  const fallback = ERA_THEMES[flavor];
  const keys = THEME_KEYS[flavor];
  return {
    ...fallback,
    eraBadge: t(keys.eraBadge) || fallback.eraBadge,
    subtitle: t(keys.subtitle) || fallback.subtitle,
    armoryTitle: t(keys.armoryTitle) || fallback.armoryTitle,
    partitionLabel: t(keys.partitionLabel) || fallback.partitionLabel,
  };
}

export function localizeFactionName(faction: FactionPartition | string): string {
  switch (faction) {
    case 'Alliance':
      return t('HELP_FACTION_ALLIANCE');
    case 'Horde':
      return t('HELP_FACTION_HORDE');
    case 'Neutral':
      return t('MSG_FACTION_NEUTRAL');
    case 'CrossFaction':
      return t('MARKET_CROSS_FACTION');
    case 'Commodities':
      return t('MARKET_REGION_COMMODITIES');
    default:
      return faction;
  }
}

export function localizeFactionTab(faction: FactionPartition | string): string {
  switch (faction) {
    case 'Alliance':
      return t('MARKET_ALLIANCE_AH');
    case 'Horde':
      return t('MARKET_HORDE_AH');
    case 'Neutral':
      return t('MARKET_NEUTRAL_AH');
    case 'CrossFaction':
      return t('MARKET_CROSS_FACTION_AH');
    case 'Commodities':
      return t('MARKET_REGION_COMMODITIES');
    default:
      return faction;
  }
}

export function localizePartitionLabel(rawLabel: string): string {
  const trimmed = rawLabel.trim();
  const normalized = trimmed.toLowerCase();
  if (normalized === 'pvp') return t('HELP_RULESET_PVP');
  if (normalized === 'normal') return t('HELP_RULESET_NORMAL');
  if (normalized === 'roleplay') return t('HELP_RULESET_ROLEPLAY');
  if (normalized === 'roleplay pvp' || normalized === 'rp pvp') return t('HELP_RULESET_RPPVP');
  if (normalized === 'hardcore') return t('HELP_RULESET_HARDCORE');
  if (normalized === 'region-wide' || normalized === 'region wide' || normalized === 'region') {
    return t('MARKET_REGION_WIDE');
  }
  if (normalized === 'region-wide (region)') {
    return `${t('MARKET_REGION_WIDE')} (${t('MARKET_REGION_TAG')})`;
  }
  if (trimmed.endsWith('(Hardcore)')) {
    return `${trimmed.slice(0, -'(Hardcore)'.length).trim()} (${t('HELP_RULESET_HARDCORE')})`;
  }
  return trimmed;
}

export function localizeRulesetTag(tag?: string): string {
  if (!tag) return '';
  return localizePartitionLabel(tag);
}

/**
 * Localizes single or compound market labels like "PvP Horde", "RP PvP Alliance",
 * "Region-Wide Commodities", or "Nightslayer Neutral".
 */
export function localizeMarketLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return trimmed;
  if (trimmed === 'Region-Wide' || trimmed === 'Region') return t('MARKET_REGION_WIDE');
  if (trimmed === 'Commodities' || trimmed === 'Region-Wide Commodities') {
    return t('MARKET_REGION_COMMODITIES');
  }
  if (trimmed === 'CrossFaction' || trimmed === 'Cross-Faction') {
    return t('MARKET_CROSS_FACTION');
  }
  const directFactions = ['Alliance', 'Horde', 'Neutral'] as const;
  for (const faction of directFactions) {
    if (trimmed === faction) return localizeFactionName(faction);
    if (trimmed.endsWith(` ${faction}`)) {
      const prefix = trimmed.slice(0, -(faction.length + 1)).trim();
      const locPrefix = prefix === 'RP' ? t('HELP_RULESET_ROLEPLAY')
        : prefix === 'RP PvP' ? t('HELP_RULESET_RPPVP')
          : localizePartitionLabel(prefix);
      return `${locPrefix} ${localizeFactionName(faction)}`;
    }
  }
  if (trimmed.endsWith(' CrossFaction') || trimmed.endsWith(' Cross-Faction')) {
    const prefix = trimmed.replace(/\s+Cross-?Faction$/, '').trim();
    return `${localizePartitionLabel(prefix)} ${t('MARKET_CROSS_FACTION')}`;
  }
  if (trimmed.endsWith(' Commodities')) {
    const prefix = trimmed.slice(0, -' Commodities'.length).trim();
    return `${localizePartitionLabel(prefix)} · ${t('MARKET_REGION_COMMODITIES')}`;
  }
  return localizePartitionLabel(trimmed);
}

export function formatRelativeAge(timestampMs: number): string {
  const elapsedSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (elapsedSec < 60) return t('DEAL_JUST_NOW');
  const mins = Math.floor(elapsedSec / 60);
  if (mins < 60) return fmt('DEAL_MINUTES_AGO', { count: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return fmt('DEAL_HOURS_AGO', { count: hours });
  const days = Math.floor(hours / 24);
  return fmt('DEAL_DAYS_AGO', { count: days });
}
