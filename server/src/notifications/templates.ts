import {
  FLAVORS,
  HTML_LANG,
  formatCopper,
  getItemIconUrl,
  normalizeWebLanguageCode,
  splitCopper,
  toIntlLocale,
  type AlertCondition,
  type FactionPartition,
  type FlavorId,
  type LanguageCode,
} from '@marketsync/shared';
import { DEFAULT_PUBLIC_BASE_URL, resolvePublicBaseUrl } from './provider.js';

export interface AlertEmailTemplateData {
  condition: AlertCondition;
  urgent?: boolean;
  language?: string | null;
  flavor: FlavorId;
  flavorLabel?: string;
  partitionKey: string;
  partitionLabel?: string;
  faction: FactionPartition;
  itemKey: string;
  itemId?: number;
  itemName: string;
  quality?: number;
  iconUrl?: string;
  observedPriceCopper: number;
  thresholdPriceCopper: number;
  observedValue: number;
  thresholdValue: number;
  totalQty?: number;
  numAuctions?: number;
  deltaQty?: number | null;
  soldPerDay?: number | null;
  shelfDays?: number | null;
  snapshotTimestamp: number;
  characterName?: string;
  characterRealm?: string;
  note?: string;
  publicBaseUrl?: string;
}

export interface RenderedAlertEmail {
  subject: string;
  preheader: string;
  html: string;
  text: string;
}

interface SignalPresentation {
  badgeLabel: string;
  accentColor: string;
  badgeBg: string;
  badgeBorder: string;
  headline: string;
  primaryLabel: string;
  primaryValueHtml: string;
  primaryValueText: string;
  targetLabel: string;
  targetValueHtml: string;
  targetValueText: string;
  secondaryLabel: string;
  secondaryValueHtml: string;
  secondaryValueText: string;
  contextLabel: string;
  contextValueHtml: string;
  contextValueText: string;
  subjectAction: string;
  preheaderSummary: string;
}

interface MetricCell {
  label: string;
  valueHtml: string;
  valueText: string;
}

const QUALITY_COLORS: Readonly<Record<number, string>> = {
  0: '#9d9d9d',
  1: '#f5efe6',
  2: '#1eff00',
  3: '#4ea3ff',
  4: '#c678ff',
  5: '#ff9c2a',
  6: '#e6cc80',
  7: '#00ccff',
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHeaderText(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function sanitizeHrefAttr(url: string): string {
  return url
    .replace(/"/g, '%22')
    .replace(/'/g, '%27')
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E');
}

function sanitizeIconUrl(
  rawUrl: string | undefined,
  baseUrl: string,
): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) return null;
    return `${baseUrl}${trimmed}`;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }

  return null;
}

function normalizeCopperValue(copper: number): number {
  if (!Number.isFinite(copper)) return 0;
  const truncated = Math.trunc(copper);
  return truncated < 0 ? 0 : truncated;
}

interface EmailLocaleStrings {
  coins: { gold: string; silver: string; copper: string };
  urgent: string;
  alertTag: string;
  watchingAs: string;
  note: string;
  openAe: string;
  openWeb: string;
  manageAlerts: string;
  snapshot: string;
  item: string;
  units: string;
  auctions: string;
  perDay: string;
  aboveTarget: string;
  belowTarget: string;
  atTarget: string;
  aboveBadge: string;
  belowBadge: string;
  qtyBelowBadge: string;
  qtyAboveBadge: string;
  salesBadge: string;
}

const DEFAULT_EMAIL_STRINGS: EmailLocaleStrings = {
  coins: { gold: 'g', silver: 's', copper: 'c' },
  urgent: 'URGENT',
  alertTag: 'MarketSync Alert',
  watchingAs: 'Watching as',
  note: 'Note:',
  openAe: 'Open in Azeroth Experience',
  openWeb: 'Open on MarketSync',
  manageAlerts: 'Manage or Pause Alerts',
  snapshot: 'Snapshot',
  item: 'Item',
  units: 'units',
  auctions: 'auctions',
  perDay: '/day',
  aboveTarget: 'above target',
  belowTarget: 'below target',
  atTarget: 'At target',
  aboveBadge: 'SELL SIGNAL · PRICE SPIKE',
  belowBadge: 'BUY SIGNAL · PRICE DROP',
  qtyBelowBadge: 'SUPPLY SQUEEZE',
  qtyAboveBadge: 'SUPPLY FLOOD',
  salesBadge: 'THROUGHPUT BREAKOUT',
};

const EMAIL_LOCALE_OVERRIDES: Partial<Record<LanguageCode, Partial<EmailLocaleStrings>>> = {
  frFR: {
    coins: { gold: 'po', silver: 'pa', copper: 'pc' },
    urgent: 'URGENT',
    alertTag: 'Alerte MarketSync',
    watchingAs: 'Suivi avec',
    note: 'Note :',
    openAe: 'Ouvrir dans Azeroth Experience',
    openWeb: 'Ouvrir sur MarketSync',
    manageAlerts: 'Gérer ou suspendre les alertes',
    snapshot: 'Capture',
    item: 'Objet',
    units: 'unités',
    auctions: 'enchères',
    perDay: '/jour',
    aboveTarget: 'au-dessus du seuil',
    belowTarget: 'sous le seuil',
    atTarget: 'Au seuil',
    aboveBadge: 'SIGNAL DE VENTE · HAUSSE',
    belowBadge: 'SIGNAL D\'ACHAT · BAISSE',
    qtyBelowBadge: 'RUPTURE DE STOCK',
    qtyAboveBadge: 'SURPLUS D\'OFFRE',
    salesBadge: 'PIC DE VENTES',
  },
  deDE: {
    coins: { gold: 'G', silver: 'S', copper: 'K' },
    urgent: 'DRINGEND',
    alertTag: 'MarketSync-Alarm',
    watchingAs: 'Beobachtet als',
    note: 'Hinweis:',
    openAe: 'In Azeroth Experience öffnen',
    openWeb: 'Auf MarketSync öffnen',
    manageAlerts: 'Alarme verwalten oder pausieren',
    snapshot: 'Schnappschuss',
    item: 'Gegenstand',
    units: 'Stück',
    auctions: 'Auktionen',
    perDay: '/Tag',
    aboveTarget: 'über Zielwert',
    belowTarget: 'unter Zielwert',
    atTarget: 'Am Zielwert',
    aboveBadge: 'VERKAUFSSIGNAL · PREISANSTIEG',
    belowBadge: 'KAUFSIGNAL · PREISFALL',
    qtyBelowBadge: 'ANGEBOTSKNAPPHEIT',
    qtyAboveBadge: 'ANGEBOTSSCHWEMME',
    salesBadge: 'UMSATZ-AUSBRUCH',
  },
  koKR: {
    coins: { gold: '골드', silver: '실버', copper: '코퍼' },
    urgent: '긴급',
    alertTag: 'MarketSync 알림',
    watchingAs: '추적 캐릭터:',
    note: '메모:',
    openAe: '아제로스 체험에서 열기',
    openWeb: 'MarketSync에서 열기',
    manageAlerts: '알림 관리 또는 일시정지',
    snapshot: '스냅샷',
    item: '아이템',
    units: '개',
    auctions: '경매',
    perDay: '/일',
    aboveTarget: '목표가 상회',
    belowTarget: '목표가 하회',
    atTarget: '목표가 도달',
    aboveBadge: '판매 신호 · 가격 급등',
    belowBadge: '구매 신호 · 가격 하락',
    qtyBelowBadge: '공급 감소',
    qtyAboveBadge: '공급 급증',
    salesBadge: '판매량 급증',
  },
  zhTW: {
    coins: { gold: '金', silver: '銀', copper: '銅' },
    urgent: '緊急',
    alertTag: 'MarketSync 提醒',
    watchingAs: '追蹤角色：',
    note: '備註：',
    openAe: '在艾澤拉斯體驗開啟',
    openWeb: '在 MarketSync 開啟',
    manageAlerts: '管理或暫停提醒',
    snapshot: '快照',
    item: '物品',
    units: '件',
    auctions: '筆拍賣',
    perDay: '/天',
    aboveTarget: '高於目標',
    belowTarget: '低於目標',
    atTarget: '達到目標',
    aboveBadge: '賣出訊號 · 價格飆升',
    belowBadge: '買入訊號 · 價格下跌',
    qtyBelowBadge: '供應緊縮',
    qtyAboveBadge: '供應過剩',
    salesBadge: '銷量突破',
  },
};

function getEmailStrings(language?: string | null): { code: LanguageCode; intl: string; s: EmailLocaleStrings } {
  const code = normalizeWebLanguageCode(language);
  const intl = HTML_LANG[code];
  const override = EMAIL_LOCALE_OVERRIDES[code];
  return {
    code,
    intl,
    s: override ? { ...DEFAULT_EMAIL_STRINGS, ...override } : DEFAULT_EMAIL_STRINGS,
  };
}

/**
 * Formats a copper value into plain text WoW coin notation (e.g. "12g 34s 56c").
 */
export function formatCopperText(copper: number, language?: string | null): string {
  const { intl, s } = getEmailStrings(language);
  return formatCopper(normalizeCopperValue(copper), { locale: intl, coinUnits: s.coins });
}

/**
 * Formats a copper value into inline colored HTML spans without external coin images.
 */
export function formatCopperHtml(copper: number, language?: string | null): string {
  const { intl, s } = getEmailStrings(language);
  const { gold, silver, copper: cop } = splitCopper(normalizeCopperValue(copper));
  const parts: string[] = [];

  if (gold > 0) {
    parts.push(
      `<span style="color:#ffd100;font-weight:700;">${gold.toLocaleString(intl)}${s.coins.gold}</span>`,
    );
    parts.push(
      `<span style="color:#c0c0c0;font-weight:700;">${String(silver).padStart(2, '0')}${s.coins.silver}</span>`,
    );
    parts.push(
      `<span style="color:#cd7f32;font-weight:700;">${String(cop).padStart(2, '0')}${s.coins.copper}</span>`,
    );
  } else if (silver > 0) {
    parts.push(
      `<span style="color:#c0c0c0;font-weight:700;">${silver}${s.coins.silver}</span>`,
    );
    parts.push(
      `<span style="color:#cd7f32;font-weight:700;">${String(cop).padStart(2, '0')}${s.coins.copper}</span>`,
    );
  } else {
    parts.push(
      `<span style="color:#cd7f32;font-weight:700;">${cop}${s.coins.copper}</span>`,
    );
  }

  return `<span style="white-space:nowrap;font-variant-numeric:tabular-nums;">${parts.join(' ')}</span>`;
}

function formatCount(value: number | undefined | null, intlLocale = 'en-US'): string {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return '—';
  }
  return Math.trunc(value).toLocaleString(intlLocale);
}

function formatRate(value: number | undefined | null, intlLocale = 'en-US'): string {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return '0';
  }
  const nonNegative = Math.max(0, value);
  if (nonNegative >= 100 || Number.isInteger(nonNegative)) {
    return Math.round(nonNegative).toLocaleString(intlLocale);
  }
  return (Math.round(nonNegative * 10) / 10).toLocaleString(intlLocale);
}

function formatShelfDays(days: number | undefined | null, intlLocale = 'en-US'): string | null {
  if (days === undefined || days === null || !Number.isFinite(days)) {
    return null;
  }
  if (days < 1) return '< 1 day supply';
  const rounded = Math.round(days * 10) / 10;
  return `${rounded.toLocaleString(intlLocale)} ${rounded === 1 ? 'day' : 'days'} supply`;
}

function formatDeltaQty(deltaQty: number | undefined | null, intlLocale = 'en-US', unitLabel = 'units'): string {
  if (deltaQty === undefined || deltaQty === null || !Number.isFinite(deltaQty)) {
    return 'First observed scan';
  }
  const intDelta = Math.trunc(deltaQty);
  if (intDelta === 0) return `0 ${unitLabel} vs prior scan`;
  const sign = intDelta > 0 ? '+' : '';
  return `${sign}${intDelta.toLocaleString(intlLocale)} ${unitLabel} vs prior scan`;
}

function formatPercentDelta(
  observed: number,
  threshold: number,
  direction: 'below' | 'above',
  intlLocale = 'en-US',
  s = DEFAULT_EMAIL_STRINGS,
): string {
  if (!Number.isFinite(threshold) || threshold <= 0 || !Number.isFinite(observed)) {
    return s.atTarget;
  }
  const rawPct =
    direction === 'below'
      ? ((threshold - observed) / threshold) * 100
      : ((observed - threshold) / threshold) * 100;
  const clamped = Math.max(0, rawPct);
  const pctStr = (clamped / 100).toLocaleString(intlLocale, {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return `${pctStr} ${direction === 'below' ? s.belowTarget : s.aboveTarget}`;
}

function formatUtcTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return 'Unknown snapshot time';
  }
  const ms = timestamp > 1e12 ? timestamp : timestamp * 1000;
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
}

function resolveFlavorLabel(flavor: FlavorId, explicit?: string): string {
  const trimmed = explicit?.trim();
  if (trimmed) return trimmed;
  return FLAVORS[flavor]?.label ?? flavor;
}

function buildSupplyText(totalQty?: number, numAuctions?: number, intlLocale = 'en-US', unitLabel = 'units', auctionLabel = 'auctions'): string {
  const qtyText =
    totalQty !== undefined && Number.isFinite(totalQty)
      ? `${formatCount(totalQty, intlLocale)} ${unitLabel}`
      : '—';
  if (numAuctions !== undefined && Number.isFinite(numAuctions)) {
    return `${qtyText} (${formatCount(numAuctions, intlLocale)} ${auctionLabel})`;
  }
  return qtyText;
}

function buildListingDepthText(numAuctions?: number, totalQty?: number, intlLocale = 'en-US', unitLabel = 'units', auctionLabel = 'auctions'): string {
  if (numAuctions !== undefined && Number.isFinite(numAuctions)) {
    const qtySuffix =
      totalQty !== undefined && Number.isFinite(totalQty)
        ? ` · ${formatCount(totalQty, intlLocale)} ${unitLabel}`
        : '';
    return `${formatCount(numAuctions, intlLocale)} ${auctionLabel}${qtySuffix}`;
  }
  return totalQty !== undefined && Number.isFinite(totalQty)
    ? `${formatCount(totalQty, intlLocale)} ${unitLabel}`
    : '—';
}

function buildSignalPresentation(
  data: AlertEmailTemplateData,
  safeItemName: string,
  safeFlavorLabel: string,
  safePartitionLabel: string,
): SignalPresentation {
  const { intl, s } = getEmailStrings(data.language);
  const observedPriceHtml = formatCopperHtml(data.observedPriceCopper, data.language);
  const observedPriceText = formatCopperText(data.observedPriceCopper, data.language);
  const thresholdPriceCopper =
    data.condition === 'below' || data.condition === 'above'
      ? data.thresholdValue || data.thresholdPriceCopper
      : data.thresholdPriceCopper;
  const thresholdPriceHtml = formatCopperHtml(thresholdPriceCopper, data.language);
  const thresholdPriceText = formatCopperText(thresholdPriceCopper, data.language);

  switch (data.condition) {
    case 'above': {
      const pctText = formatPercentDelta(
        data.observedPriceCopper,
        thresholdPriceCopper,
        'above',
        intl,
        s,
      );
      const depthText = buildListingDepthText(data.numAuctions, data.totalQty, intl, s.units, s.auctions);
      return {
        badgeLabel: s.aboveBadge,
        accentColor: '#f59e0b',
        badgeBg: '#2b200d',
        badgeBorder: '#8a6116',
        headline: `${safeItemName} spiked above your sell target`,
        primaryLabel: 'Observed Buyout',
        primaryValueHtml: observedPriceHtml,
        primaryValueText: observedPriceText,
        targetLabel: 'Sell Target',
        targetValueHtml: thresholdPriceHtml,
        targetValueText: thresholdPriceText,
        secondaryLabel: 'Spike Margin',
        secondaryValueHtml: `<span style="color:#ffd100;font-weight:700;">${escapeHtml(pctText)}</span>`,
        secondaryValueText: pctText,
        contextLabel: 'Listing Depth',
        contextValueHtml: escapeHtml(depthText),
        contextValueText: depthText,
        subjectAction: `rose to ${observedPriceText}`,
        preheaderSummary: `${data.itemName} on ${data.flavorLabel ?? data.flavor} (${data.partitionLabel ?? data.partitionKey}) rose to ${observedPriceText}, ${pctText}.`,
      };
    }

    case 'qty_below': {
      const observedQty = Number.isFinite(data.observedValue)
        ? data.observedValue
        : (data.totalQty ?? 0);
      const observedQtyText = `${formatCount(observedQty, intl)} ${s.units}`;
      const targetQtyText = `≤ ${formatCount(data.thresholdValue, intl)} ${s.units}`;
      const deltaText = formatDeltaQty(data.deltaQty, intl, s.units);
      return {
        badgeLabel: s.qtyBelowBadge,
        accentColor: '#22d3ee',
        badgeBg: '#0b2830',
        badgeBorder: '#16687c',
        headline: `${safeItemName} inventory thinned out`,
        primaryLabel: 'Observed Supply',
        primaryValueHtml: `<span style="color:#22d3ee;font-weight:700;">${escapeHtml(observedQtyText)}</span>`,
        primaryValueText: observedQtyText,
        targetLabel: 'Target Supply',
        targetValueHtml: escapeHtml(targetQtyText),
        targetValueText: targetQtyText,
        secondaryLabel: 'Supply Delta',
        secondaryValueHtml: escapeHtml(deltaText),
        secondaryValueText: deltaText,
        contextLabel: 'Current Min Buyout',
        contextValueHtml: observedPriceHtml,
        contextValueText: observedPriceText,
        subjectAction: `supply dropped to ${formatCount(observedQty, intl)} ${s.units}`,
        preheaderSummary: `${data.itemName} supply dropped to ${observedQtyText} (${deltaText}). Min buyout ${observedPriceText}.`,
      };
    }

    case 'qty_above': {
      const observedQty = Number.isFinite(data.observedValue)
        ? data.observedValue
        : (data.totalQty ?? 0);
      const observedQtyText = `${formatCount(observedQty, intl)} ${s.units}`;
      const targetQtyText = `≥ ${formatCount(data.thresholdValue, intl)} ${s.units}`;
      const deltaText = formatDeltaQty(data.deltaQty, intl, s.units);
      return {
        badgeLabel: s.qtyAboveBadge,
        accentColor: '#fb7185',
        badgeBg: '#33131b',
        badgeBorder: '#8b2c40',
        headline: `${safeItemName} listings surged in volume`,
        primaryLabel: 'Observed Supply',
        primaryValueHtml: `<span style="color:#fb7185;font-weight:700;">${escapeHtml(observedQtyText)}</span>`,
        primaryValueText: observedQtyText,
        targetLabel: 'Target Supply',
        targetValueHtml: escapeHtml(targetQtyText),
        targetValueText: targetQtyText,
        secondaryLabel: 'Supply Delta',
        secondaryValueHtml: escapeHtml(deltaText),
        secondaryValueText: deltaText,
        contextLabel: 'Current Min Buyout',
        contextValueHtml: observedPriceHtml,
        contextValueText: observedPriceText,
        subjectAction: `supply surged to ${formatCount(observedQty, intl)} ${s.units}`,
        preheaderSummary: `${data.itemName} supply surged to ${observedQtyText} (${deltaText}). Min buyout ${observedPriceText}.`,
      };
    }

    case 'sales_above': {
      const rateValue = data.soldPerDay ?? data.observedValue;
      const rateText = `${formatRate(rateValue, intl)}${s.perDay}`;
      const targetRateText = `≥ ${formatRate(data.thresholdValue, intl)}${s.perDay}`;
      const shelfText = formatShelfDays(data.shelfDays, intl);
      const stockText = `${formatCount(data.totalQty, intl)} ${s.units}${shelfText ? ` · ${shelfText}` : ''}`;
      return {
        badgeLabel: s.salesBadge,
        accentColor: '#a78bfa',
        badgeBg: '#211638',
        badgeBorder: '#6548a8',
        headline: `${safeItemName} sales velocity broke out`,
        primaryLabel: 'Estimated Sales',
        primaryValueHtml: `<span style="color:#a78bfa;font-weight:700;">${escapeHtml(rateText)}</span>`,
        primaryValueText: rateText,
        targetLabel: 'Velocity Target',
        targetValueHtml: `<span style="color:#ffd100;font-weight:700;">${escapeHtml(targetRateText)}</span>`,
        targetValueText: targetRateText,
        secondaryLabel: 'Stock & Shelf Life',
        secondaryValueHtml: escapeHtml(stockText),
        secondaryValueText: stockText,
        contextLabel: 'Current Min Buyout',
        contextValueHtml: observedPriceHtml,
        contextValueText: observedPriceText,
        subjectAction: `sales velocity hit ${rateText}`,
        preheaderSummary: `${data.itemName} on ${safeFlavorLabel} (${safePartitionLabel}) is selling at ~${rateText} (${stockText}).`,
      };
    }

    case 'below':
    default: {
      const pctText = formatPercentDelta(
        data.observedPriceCopper,
        thresholdPriceCopper,
        'below',
        intl,
        s,
      );
      const supplyText = buildSupplyText(data.totalQty, data.numAuctions, intl, s.units, s.auctions);
      return {
        badgeLabel: s.belowBadge,
        accentColor: '#34d399',
        badgeBg: '#0d2b22',
        badgeBorder: '#1d6f53',
        headline: `${safeItemName} fell within your buy threshold`,
        primaryLabel: 'Observed Buyout',
        primaryValueHtml: observedPriceHtml,
        primaryValueText: observedPriceText,
        targetLabel: 'Target Buyout',
        targetValueHtml: thresholdPriceHtml,
        targetValueText: thresholdPriceText,
        secondaryLabel: 'Discount vs Target',
        secondaryValueHtml: `<span style="color:#34d399;font-weight:700;">${escapeHtml(pctText)}</span>`,
        secondaryValueText: pctText,
        contextLabel: 'Current Supply',
        contextValueHtml: escapeHtml(supplyText),
        contextValueText: supplyText,
        subjectAction: `dropped to ${observedPriceText}`,
        preheaderSummary: `${data.itemName} on ${data.flavorLabel ?? data.flavor} (${data.partitionLabel ?? data.partitionKey}) dropped to ${observedPriceText}, ${pctText}.`,
      };
    }
  }
}

function renderMetricGridHtml(metrics: readonly [MetricCell, MetricCell, MetricCell, MetricCell]): string {
  const renderCell = (cell: MetricCell): string => `
    <td width="50%" valign="top" style="padding:6px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#1c1712;border:1px solid #35291c;border-radius:6px;">
        <tr>
          <td style="padding:12px 14px;">
            <div style="font-size:11px;line-height:14px;text-transform:uppercase;letter-spacing:0.08em;color:#a89a84;margin-bottom:5px;">
              ${escapeHtml(cell.label)}
            </div>
            <div style="font-size:16px;line-height:22px;color:#f5efe6;font-weight:700;">
              ${cell.valueHtml}
            </div>
          </td>
        </tr>
      </table>
    </td>
  `;

  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0 8px 0;">
      <tr>
        ${renderCell(metrics[0])}
        ${renderCell(metrics[1])}
      </tr>
      <tr>
        ${renderCell(metrics[2])}
        ${renderCell(metrics[3])}
      </tr>
    </table>
  `;
}

/**
 * Renders both HTML and plain-text email representations for any of the 5 alert conditions,
 * escaping all untrusted metadata and building deep links to MarketSync and Azeroth Experience.
 */
export function renderAlertEmail(
  data: AlertEmailTemplateData,
): RenderedAlertEmail {
  const baseUrl = resolvePublicBaseUrl(
    data.publicBaseUrl
      ? { EMAIL_PUBLIC_BASE_URL: data.publicBaseUrl }
      : undefined,
  );
  const enc = encodeURIComponent;
  const azerothExperienceUrl = `${baseUrl}/azerothexperience/?flavor=${enc(data.flavor)}&realm=${enc(data.partitionKey)}&market=${enc(data.faction)}&item=${enc(String(data.itemId ?? data.itemKey))}`;
  const marketSyncUrl = `${baseUrl}/?flavor=${enc(data.flavor)}&partition=${enc(data.partitionKey)}&faction=${enc(data.faction)}&item=${enc(data.itemKey)}`;
  const manageAlertsUrl = `${baseUrl}/?tab=alerts`;

  const flavorLabel = resolveFlavorLabel(data.flavor, data.flavorLabel);
  const partitionLabel = data.partitionLabel?.trim() || data.partitionKey;
  const safeItemName = escapeHtml(data.itemName);
  const safeFlavorLabel = escapeHtml(flavorLabel);
  const safePartitionLabel = escapeHtml(partitionLabel);
  const safeFaction = escapeHtml(data.faction);
  const safeItemKey = escapeHtml(data.itemKey);

  const signal = buildSignalPresentation(
    data,
    safeItemName,
    safeFlavorLabel,
    safePartitionLabel,
  );

  const { intl, s } = getEmailStrings(data.language);
  const urgentPrefix = data.urgent ? `[${s.urgent}] ` : '';
  const subject = sanitizeHeaderText(
    `${urgentPrefix}[${s.alertTag}] ${data.itemName} ${signal.subjectAction} (${partitionLabel})`,
  );
  const preheader = sanitizeHeaderText(
    `${data.urgent ? `${s.urgent}: ` : ''}${signal.preheaderSummary}`,
  );
  const utcTimestamp = formatUtcTimestamp(data.snapshotTimestamp);
  const itemColor = QUALITY_COLORS[data.quality ?? 1] ?? '#f5efe6';
  const safeIconUrl = sanitizeIconUrl(data.iconUrl, baseUrl);

  const characterBadgeText = data.characterName?.trim()
    ? `${s.watchingAs} ${data.characterName.trim()}${data.characterRealm?.trim() ? ` (${data.characterRealm.trim()})` : ''}`
    : null;
  const cleanNote = data.note?.trim() ? data.note.trim() : null;
  const htmlLang = intl;

  const metrics: [MetricCell, MetricCell, MetricCell, MetricCell] = [
    {
      label: signal.primaryLabel,
      valueHtml: signal.primaryValueHtml,
      valueText: signal.primaryValueText,
    },
    {
      label: signal.targetLabel,
      valueHtml: signal.targetValueHtml,
      valueText: signal.targetValueText,
    },
    {
      label: signal.secondaryLabel,
      valueHtml: signal.secondaryValueHtml,
      valueText: signal.secondaryValueText,
    },
    {
      label: signal.contextLabel,
      valueHtml: signal.contextValueHtml,
      valueText: signal.contextValueText,
    },
  ];

  const iconCellHtml = safeIconUrl
    ? `
      <td width="56" valign="top" style="padding-right:14px;">
        <img src="${escapeHtml(safeIconUrl)}" width="48" height="48" alt="${safeItemName}" style="display:block;width:48px;height:48px;border-radius:6px;border:2px solid #ffd100;background-color:#1c1712;" />
      </td>
    `
    : `
      <td width="56" valign="top" style="padding-right:14px;">
        <table role="presentation" width="48" height="48" cellpadding="0" cellspacing="0" style="border-radius:6px;border:2px solid #ffd100;background-color:#1c1712;">
          <tr>
            <td align="center" valign="middle" style="font-size:18px;font-weight:700;color:#ffd100;">MS</td>
          </tr>
        </table>
      </td>
    `;

  const urgentPillHtml = data.urgent
    ? `<span style="display:inline-block;margin-left:8px;padding:4px 9px;border-radius:999px;background-color:#451313;border:1px solid #ef4444;color:#fca5a5;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;">${escapeHtml(s.urgent)}</span>`
    : '';

  const characterBadgeHtml = characterBadgeText
    ? `
      <div style="margin-top:8px;">
        <span style="display:inline-block;padding:4px 10px;border-radius:4px;background-color:#1f1912;border:1px solid #4a3924;color:#ffd100;font-size:12px;line-height:16px;font-weight:600;">
          ${escapeHtml(characterBadgeText)}
        </span>
      </div>
    `
    : '';

  const noteBlockHtml = cleanNote
    ? `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:10px 0 4px 0;background-color:#1b1610;border-left:3px solid #ffd100;border-radius:4px;">
        <tr>
          <td style="padding:10px 14px;font-size:13px;line-height:19px;color:#e5dccf;">
            <strong style="color:#ffd100;">${escapeHtml(s.note)}</strong> ${escapeHtml(cleanNote)}
          </td>
        </tr>
      </table>
    `
    : '';

  const html = `<!DOCTYPE html>
<html lang="${escapeHtml(htmlLang)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#0b0907;color:#f5efe6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <span style="display:none !important;visibility:hidden;mso-hide:all;font-size:1px;color:#0b0907;line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;">${escapeHtml(preheader)}</span>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#0b0907;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background-color:#14110e;border:1px solid #3f3121;border-top:3px solid #ffd100;border-radius:10px;overflow:hidden;">
          <tr>
            <td style="padding:18px 24px;border-bottom:1px solid #2b2218;background-color:#181410;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="left" valign="middle" style="font-size:16px;font-weight:800;letter-spacing:0.06em;color:#ffd100;text-transform:uppercase;">
                    MarketSync
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;padding:4px 10px;border-radius:999px;background-color:${signal.badgeBg};border:1px solid ${signal.badgeBorder};color:${signal.accentColor};font-size:11px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;">
                      ${escapeHtml(signal.badgeLabel)}
                    </span>
                    ${urgentPillHtml}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  ${iconCellHtml}
                  <td valign="top">
                    <div style="font-size:20px;line-height:26px;font-weight:800;color:${itemColor};">
                      ${safeItemName}
                    </div>
                    <div style="margin-top:4px;font-size:13px;line-height:18px;color:#b8ab96;">
                      ${safeFlavorLabel} &middot; ${safePartitionLabel} &middot; ${safeFaction} &middot; ${escapeHtml(s.item)} ${safeItemKey}
                    </div>
                    ${characterBadgeHtml}
                  </td>
                </tr>
              </table>

              <div style="margin-top:16px;font-size:14px;line-height:20px;color:#ded4c5;">
                ${signal.headline}
              </div>

              ${renderMetricGridHtml(metrics)}
              ${noteBlockHtml}

              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;">
                <tr>
                  <td align="left" style="padding:4px 0;">
                    <a href="${sanitizeHrefAttr(azerothExperienceUrl)}" style="display:inline-block;padding:11px 18px;margin-right:10px;margin-bottom:8px;border-radius:6px;background-color:#ffd100;color:#14110e;font-size:13px;font-weight:800;text-decoration:none;">
                      ${escapeHtml(s.openAe)}
                    </a>
                    <a href="${sanitizeHrefAttr(marketSyncUrl)}" style="display:inline-block;padding:10px 16px;margin-bottom:8px;border-radius:6px;background-color:#221c15;border:1px solid #ffd100;color:#ffd100;font-size:13px;font-weight:700;text-decoration:none;">
                      ${escapeHtml(s.openWeb)}
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 24px;border-top:1px solid #2b2218;background-color:#100d0a;font-size:12px;line-height:18px;color:#938571;">
              <div>${escapeHtml(s.snapshot)}: ${escapeHtml(utcTimestamp)}</div>
              <div style="margin-top:6px;">
                <a href="${sanitizeHrefAttr(manageAlertsUrl)}" style="color:#ffd100;text-decoration:underline;">${escapeHtml(s.manageAlerts)}</a>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines: string[] = [
    `${urgentPrefix}[${signal.badgeLabel}] ${data.itemName}`,
    `Market: ${flavorLabel} | ${partitionLabel} (${data.faction}) | ${s.item} ${data.itemKey}`,
    ...(characterBadgeText ? [characterBadgeText] : []),
    '',
    ...metrics.map((m) => `${m.label}: ${m.valueText}`),
    ...(cleanNote ? [`${s.note} ${cleanNote}`] : []),
    `${s.snapshot}: ${utcTimestamp}`,
    '',
    `${s.openAe}: ${azerothExperienceUrl}`,
    `${s.openWeb}: ${marketSyncUrl}`,
    `${s.manageAlerts}: ${manageAlertsUrl}`,
  ];

  return {
    subject,
    preheader,
    html,
    text: textLines.join('\n'),
  };
}

/**
 * Generates realistic sample template payloads for previewing and testing each alert condition.
 */
export function buildSampleAlertTemplateData(
  condition: AlertCondition,
  baseUrl?: string,
  urgent = false,
): AlertEmailTemplateData {
  const resolvedBase = baseUrl ?? DEFAULT_PUBLIC_BASE_URL;
  const snapshotTimestamp = 1795342469;

  switch (condition) {
    case 'above':
      return {
        condition: 'above',
        urgent,
        flavor: 'retail',
        flavorLabel: FLAVORS.retail.label,
        partitionKey: 'region',
        partitionLabel: 'Region-Wide',
        faction: 'Commodities',
        itemKey: '190396',
        itemId: 190396,
        itemName: 'Hochenblume',
        quality: 1,
        iconUrl: getItemIconUrl('inv_misc_herb_17'),
        observedPriceCopper: 42000,
        thresholdPriceCopper: 25000,
        observedValue: 42000,
        thresholdValue: 25000,
        totalQty: 1420,
        numAuctions: 68,
        snapshotTimestamp,
        characterName: 'Gallywix',
        characterRealm: 'Area 52',
        note: 'Unload bank herbs during raid night reset.',
        publicBaseUrl: resolvedBase,
      };

    case 'qty_below':
      return {
        condition: 'qty_below',
        urgent,
        flavor: 'forever',
        flavorLabel: FLAVORS.forever.label,
        partitionKey: 'pvp',
        partitionLabel: 'PvP',
        faction: 'Alliance',
        itemKey: '13468',
        itemId: 13468,
        itemName: 'Black Lotus',
        quality: 2,
        iconUrl: getItemIconUrl('inv_misc_herb_blacklotus'),
        observedPriceCopper: 1850000,
        thresholdPriceCopper: 0,
        observedValue: 6,
        thresholdValue: 10,
        totalQty: 6,
        numAuctions: 4,
        deltaQty: -9,
        snapshotTimestamp,
        characterName: 'Loatheb',
        characterRealm: 'PvP',
        note: 'Thin supply — consider resetting floor.',
        publicBaseUrl: resolvedBase,
      };

    case 'qty_above':
      return {
        condition: 'qty_above',
        urgent,
        flavor: 'forever',
        flavorLabel: FLAVORS.forever.label,
        partitionKey: 'pvp',
        partitionLabel: 'PvP',
        faction: 'Horde',
        itemKey: '13464',
        itemId: 13464,
        itemName: 'Dreamfoil',
        quality: 1,
        iconUrl: getItemIconUrl('inv_misc_herb_19'),
        observedPriceCopper: 11500,
        thresholdPriceCopper: 0,
        observedValue: 940,
        thresholdValue: 750,
        totalQty: 940,
        numAuctions: 82,
        deltaQty: 310,
        snapshotTimestamp,
        characterName: 'Kargath',
        characterRealm: 'PvP',
        note: 'Heavy bot/farmer dump — wait for price bottom.',
        publicBaseUrl: resolvedBase,
      };

    case 'sales_above':
      return {
        condition: 'sales_above',
        urgent,
        flavor: 'anniversary',
        flavorLabel: FLAVORS.anniversary.label,
        partitionKey: 'nightslayer',
        partitionLabel: 'Nightslayer',
        faction: 'Horde',
        itemKey: '14344',
        itemId: 14344,
        itemName: 'Large Brilliant Shard',
        quality: 3,
        iconUrl: getItemIconUrl('inv_enchant_shardbrilliantlarge'),
        observedPriceCopper: 52500,
        thresholdPriceCopper: 0,
        observedValue: 168.5,
        thresholdValue: 120,
        totalQty: 253,
        numAuctions: 34,
        deltaQty: -14,
        soldPerDay: 168.5,
        shelfDays: 1.5,
        snapshotTimestamp,
        characterName: 'Thaurissan',
        characterRealm: 'Nightslayer',
        note: 'Enchanting mats moving fast ahead of raid.',
        publicBaseUrl: resolvedBase,
      };

    case 'below':
    default:
      return {
        condition: 'below',
        urgent,
        flavor: 'forever',
        flavorLabel: FLAVORS.forever.label,
        partitionKey: 'pvp',
        partitionLabel: 'PvP',
        faction: 'Alliance',
        itemKey: '13464',
        itemId: 13464,
        itemName: 'Dreamfoil',
        quality: 1,
        iconUrl: getItemIconUrl('inv_misc_herb_19'),
        observedPriceCopper: 9800,
        thresholdPriceCopper: 12500,
        observedValue: 9800,
        thresholdValue: 12500,
        totalQty: 320,
        numAuctions: 42,
        snapshotTimestamp,
        characterName: 'Jaina',
        characterRealm: 'PvP',
        note: 'Stock up for Tuesday consumables.',
        publicBaseUrl: resolvedBase,
      };
  }
}
