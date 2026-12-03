import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Checks the background config and the page markup that the background code depends on.
const pageDir = fileURLToPath(new URL('../azerothexperience/', import.meta.url));
const clientDir = fileURLToPath(new URL('../', import.meta.url));
const read = (file: string) => readFileSync(path.join(pageDir, file), 'utf8');

interface BackgroundEntry {
  id: string;
  type: 'static' | 'video' | 'animated';
  src?: string;
  poster?: string;
  reducedMotion: string;
}

const config = JSON.parse(read('js/backgrounds.json')) as {
  defaultType: string;
  backgrounds: BackgroundEntry[];
};

describe('azerothexperience backgrounds config', () => {
  it('defaults to the static image', () => {
    expect(config.defaultType).toBe('static');
  });

  it('has one entry per scene in data.js, with the same id and image', () => {
    const data = read('js/data.js');
    const consts = Object.fromEntries([...data.matchAll(/export const (\w+) = "([^"]+)";/g)].map((m) => [m[1], m[2]]));
    const block = data.slice(data.indexOf('export const SCENES = ['));
    const scenes = block.slice(0, block.indexOf('\n];'));
    const ids = [...scenes.matchAll(/^ {4}id: ([^,\n]+),/gm)].map((m) => {
      const raw = m[1] ?? '';
      return raw.startsWith('"') ? raw.slice(1, -1) : consts[raw];
    });
    const srcs = [...scenes.matchAll(/^ {4}src: "([^"]+)"/gm)].map((m) => m[1]);
    expect(config.backgrounds.map((b) => b.id)).toEqual(ids);
    expect(config.backgrounds.map((b) => b.src)).toEqual(srcs);
  });

  it('gives every entry a known type, a poster and a reduced-motion flag', () => {
    for (const entry of config.backgrounds) {
      expect(['static', 'video', 'animated']).toContain(entry.type);
      expect(entry.poster, `${entry.id} poster`).toBeTruthy();
      expect(entry.reducedMotion, `${entry.id} reducedMotion`).toBe('poster');
      if (entry.type === 'static') expect(entry.src, `${entry.id} src`).toBeTruthy();
      if (entry.type === 'video') expect(entry.src, `${entry.id} src`).toMatch(/\.(mp4|webm)$/);
    }
  });

  it('points only at image files that exist in public/', () => {
    for (const entry of config.backgrounds) {
      for (const file of [entry.src, entry.poster]) {
        if (!file) continue;
        const onDisk = path.join(clientDir, 'public', file);
        expect(existsSync(onDisk), `${entry.id}: ${file}`).toBe(true);
      }
    }
  });
});

describe('azerothexperience background markup and behaviour', () => {
  const html = read('index.html');

  it('keeps the background in one .az-bg container', () => {
    expect(html.match(/class="world-scene az-bg"/g)?.length).toBe(1);
    expect(html).toContain('id="sceneBackdrop"');
    expect(html).toContain('id="sceneVideoBackdrop"');
  });

  it('never autoplays video in the markup or the scripts', () => {
    const video = html.match(/<video[^>]*id="sceneVideoBackdrop"[^>]*>/)?.[0] ?? '';
    expect(video).not.toMatch(/\bautoplay\b/);
    expect(video).toMatch(/preload="none"/);
    expect(read('js/background.js')).not.toMatch(/\.autoplay\s*=|setAttribute\(\s*['"]autoplay/);
  });

  it('gates motion on the setting, reduced motion and small screens', () => {
    const source = read('js/background.js');
    expect(source).toContain('prefers-reduced-motion: reduce');
    expect(source).toContain('max-width: 768px');
    expect(source).toMatch(/motionAllowed\(\)\s*\{[\s\S]*reducedMotion\.matches[\s\S]*smallScreen\.matches/);
    expect(source).toMatch(/document\.hidden[\s\S]*video\.pause\(\)/);
  });
});
