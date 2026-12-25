import { describe, expect, it } from 'vitest';
import { getCachedWowheadTooltipMeta, normalizeTooltipCacheLocale, registerWowheadTooltipMeta, type WowheadTooltipMeta } from '@marketsync/shared';

describe('saved tooltip languages', () => {
  it('keeps a cache code as it is when a saved tooltip is loaded again', () => {
    for (const lang of ['enUS', 'deDE', 'esMX', 'ptBR', 'koKR', 'zhCN', 'zhTW']) {
      const code = normalizeTooltipCacheLocale(lang);
      expect(normalizeTooltipCacheLocale(code)).toBe(code);
    }
  });

  it('never lets a saved Chinese tooltip reach the English cache', () => {
    registerWowheadTooltipMeta(3030, { name: '銳鋒箭' } as WowheadTooltipMeta, 'forever', 'tw');
    expect(getCachedWowheadTooltipMeta(3030, 'forever', 'enUS')).toBeUndefined();
    expect(getCachedWowheadTooltipMeta(3030, 'forever', 'zhTW')?.name).toBe('銳鋒箭');
  });
});
