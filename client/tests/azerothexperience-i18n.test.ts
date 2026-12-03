import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MESSAGES } from '../src/i18n/core.js';
import { enUS } from '../src/i18n/locales/enUS.js';

// The Azeroth Experience page marks its translatable elements in the markup. Its English text is
// the fallback, so it must match the English locale file. Every marked key must exist there.
const pageHtml = readFileSync(
  fileURLToPath(new URL('../azerothexperience/index.html', import.meta.url)),
  'utf8',
);

const decode = (text: string) => text.replace(/&amp;/g, '&');

describe('Azeroth Experience page translations', () => {
  it('every data-i18n key exists in the English locale', () => {
    const keys = [...pageHtml.matchAll(/data-i18n(?:-title|-aria|-html)?="([A-Z0-9_]+)"/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(enUS, `missing key ${key}`).toHaveProperty(key);
    }
  });

  it('visible English text in the markup matches the English locale', () => {
    // Elements whose text is a single run of plain text: <tag ... data-i18n="KEY" ...>text</tag>
    const pattern = /<[a-z0-9]+\b[^>]*\sdata-i18n="([A-Z0-9_]+)"([^>]*)>([^<]*)</g;
    let checked = 0;
    for (const match of pageHtml.matchAll(pattern)) {
      const [, key, attrs = '', text = ''] = match;
      const count = attrs.match(/data-count="(\d+)"/)?.[1];
      const expected = (enUS as Record<string, string>)[key ?? ''];
      const shown = decode(text).trim();
      const want = count ? expected?.replace('{count}', count) : expected;
      expect(shown, `markup text for ${key}`).toBe(want);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(40);
  });

  it('every key the page scripts pass to t() exists in the English locale', () => {
    const jsDir = fileURLToPath(new URL('../azerothexperience/js/', import.meta.url));
    const files = readdirSync(jsDir).filter((name) => name.endsWith('.js'));
    let used = 0;
    for (const file of files) {
      const source = readFileSync(path.join(jsDir, file), 'utf8');
      for (const match of source.matchAll(/(?<![\w.])t\(\s*["']([A-Z][A-Z0-9_]*)["']/g)) {
        used += 1;
        expect(enUS, `${file} uses missing key ${match[1]}`).toHaveProperty(match[1] ?? '');
      }
    }
    expect(used).toBeGreaterThan(0);
  });

  it('HTML fallbacks match the English locale', () => {
    for (const match of pageHtml.matchAll(/data-i18n-html="([A-Z0-9_]+)"[^>]*>([\s\S]*?)<\/(?:li|p|span|div)>/g)) {
      expect(match[2]?.trim(), `html for ${match[1]}`).toBe((enUS as Record<string, string>)[match[1] ?? '']);
    }
  });

  it('title and aria-label fallbacks match the English locale', () => {
    for (const match of pageHtml.matchAll(/data-i18n-title="([A-Z0-9_]+)"\s+title="([^"]*)"/g)) {
      expect(decode(match[2] ?? ''), `title for ${match[1]}`).toBe((enUS as Record<string, string>)[match[1] ?? '']);
    }
    for (const match of pageHtml.matchAll(/data-i18n-aria="([A-Z0-9_]+)"[^>]*?aria-label="([^"]*)"/g)) {
      expect(decode(match[2] ?? ''), `aria-label for ${match[1]}`).toBe((enUS as Record<string, string>)[match[1] ?? '']);
    }
  });

  it('every language has the page strings', () => {
    for (const [code, messages] of Object.entries(MESSAGES)) {
      for (const key of Object.keys(enUS)) {
        expect((messages as Record<string, string>)[key], `${code}.${key}`).toBeTruthy();
      }
    }
  });
});
