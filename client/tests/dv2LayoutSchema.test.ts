import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DV2_PRESETS,
  DV2_LAYOUT_SCHEMA_VERSION,
  DV2_MAX_LAYOUT_BYTES,
  DV2_MAX_WIDGETS,
  clampSpan,
  loadLocalDraft,
  reorderWidgets,
  saveLocalDraft,
  validateDv2Layout,
  type Dv2DashboardLayout,
} from '../src/dv2/layoutSchema.js';

const VALID_SHA256 = 'a'.repeat(64);

function makeLayout(overrides: Partial<Dv2DashboardLayout> = {}): Dv2DashboardLayout {
  return {
    schemaVersion: DV2_LAYOUT_SCHEMA_VERSION,
    id: 'my-dashboard',
    title: 'My Dashboard',
    updatedAt: 1766400000000,
    widgets: [
      { id: 'w-1', type: 'kpi-summary', title: 'KPIs', colSpan: 12, rowSpan: 1 },
    ],
    ...overrides,
  };
}

function installMemoryStorage() {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  } satisfies Storage;

  vi.stubGlobal('localStorage', mockStorage);
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('dv2 layout schema', () => {
  it('validates all built-in starter presets', () => {
    expect(Object.keys(DEFAULT_DV2_PRESETS).sort()).toEqual(['crafter', 'flipper', 'overview']);
    for (const preset of Object.values(DEFAULT_DV2_PRESETS)) {
      const result = validateDv2Layout(preset);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.layout.schemaVersion).toBe(1);
        expect(result.layout.widgets.length).toBeGreaterThan(0);
      }
    }
  });

  it('rejects unsupported schema versions', () => {
    const result = validateDv2Layout({ ...makeLayout(), schemaVersion: 2 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/schemaVersion/i);
  });

  it('accepts exactly DV2_MAX_WIDGETS and rejects more', () => {
    const maxWidgets = Array.from({ length: DV2_MAX_WIDGETS }, (_, i) => ({
      id: `widget-${i}`,
      type: 'kpi-summary' as const,
      title: `W${i}`,
      colSpan: 3,
    }));
    expect(validateDv2Layout(makeLayout({ widgets: maxWidgets })).ok).toBe(true);

    const tooMany = [
      ...maxWidgets,
      { id: 'widget-overflow', type: 'kpi-summary' as const, title: 'Extra', colSpan: 3 },
    ];
    const result = validateDv2Layout(makeLayout({ widgets: tooMany }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/24/);
  });

  it('rejects layouts exceeding the UTF-8 byte cap including multibyte characters', () => {
    const oversized = makeLayout({
      widgets: [
        {
          id: 'big-filter',
          type: 'auction-table',
          title: 'Big',
          colSpan: 12,
          filters: { note: 'é'.repeat(DV2_MAX_LAYOUT_BYTES / 2) },
        },
      ],
    });
    const result = validateDv2Layout(oversized);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/8192/);
  });

  it('rejects invalid colSpan and rowSpan bounds', () => {
    for (const colSpan of [0, 13, -1, 4.5, Number.NaN]) {
      const result = validateDv2Layout(
        makeLayout({ widgets: [{ id: 'w1', type: 'kpi-summary', title: 'Bad', colSpan }] }),
      );
      expect(result.ok).toBe(false);
    }

    for (const rowSpan of [0, 11, 1.5]) {
      const result = validateDv2Layout(
        makeLayout({ widgets: [{ id: 'w1', type: 'kpi-summary', title: 'Bad', colSpan: 6, rowSpan }] }),
      );
      expect(result.ok).toBe(false);
    }
  });

  it('rejects unsafe or duplicate IDs and unknown widget types', () => {
    expect(validateDv2Layout(makeLayout({ id: '../escape' })).ok).toBe(false);
    expect(validateDv2Layout(makeLayout({ id: 'has space' })).ok).toBe(false);
    expect(
      validateDv2Layout(
        makeLayout({
          widgets: [
            { id: 'dup', type: 'kpi-summary', title: 'One', colSpan: 6 },
            { id: 'dup', type: 'bid-watch', title: 'Two', colSpan: 6 },
          ],
        }),
      ).ok,
    ).toBe(false);
    expect(
      validateDv2Layout({
        ...makeLayout(),
        widgets: [{ id: 'w1', type: 'html-iframe', title: 'Nope', colSpan: 6 }],
      }).ok,
    ).toBe(false);
  });

  it('validates pinned module fields strictly', () => {
    const valid = makeLayout({
      widgets: [
        {
          id: 'mod-1',
          type: 'custom-transform',
          title: 'Custom Spread',
          colSpan: 6,
          modulePin: {
            moduleId: 'spread_calc',
            version: 3,
            sha256: VALID_SHA256,
            config: { minMarginPct: 12 },
          },
        },
      ],
    });
    expect(validateDv2Layout(valid).ok).toBe(true);

    const badCases = [
      { moduleId: '../bad', version: 1, sha256: VALID_SHA256 },
      { moduleId: 'ok', version: 0, sha256: VALID_SHA256 },
      { moduleId: 'ok', version: 1.2, sha256: VALID_SHA256 },
      { moduleId: 'ok', version: 1, sha256: 'A'.repeat(64) },
      { moduleId: 'ok', version: 1, sha256: 'deadbeef' },
      { moduleId: 'ok', version: 1, sha256: VALID_SHA256, config: ['not-an-object'] },
    ];
    for (const modulePin of badCases) {
      const result = validateDv2Layout({
        ...makeLayout(),
        widgets: [{ id: 'mod-1', type: 'custom-transform', title: 'Bad', colSpan: 6, modulePin }],
      });
      expect(result.ok).toBe(false);
    }
  });

  it('round-trips valid layouts through JSON and localStorage drafts', () => {
    installMemoryStorage();
    const layout = makeLayout({
      id: 'round-trip',
      title: '  Round Trip  ',
      widgets: [
        {
          id: 'rt-1',
          type: 'craft-profit',
          title: '  Crafts  ',
          colSpan: 8,
          rowSpan: 4,
          filters: { profession: 'alchemy', minProfit: 500 },
        },
      ],
    });

    expect(saveLocalDraft('user:123', layout)).toBe(true);
    const loaded = loadLocalDraft('user:123');
    expect(loaded).not.toBeNull();
    expect(loaded?.title).toBe('Round Trip');
    expect(loaded?.widgets[0]?.title).toBe('Crafts');
    expect(loaded).toEqual(validateDv2Layout(JSON.parse(JSON.stringify(loaded))).ok ? loaded : null);

    // Separate scope stays isolated
    expect(loadLocalDraft('guest')).toBeNull();
  });

  it('fails gracefully when localStorage is unavailable or holds corrupt data', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
    });
    expect(loadLocalDraft('guest')).toBeNull();
    expect(saveLocalDraft('guest', makeLayout())).toBe(false);

    const store = installMemoryStorage();
    store.set('marketsync_dv2_draft_v1:guest', '{broken json');
    expect(loadLocalDraft('guest')).toBeNull();
  });
});

describe('dv2 grid editing', () => {
  it('keeps resized cells inside the grid', () => {
    expect(clampSpan(1, 1)).toEqual({ colSpan: 3, rowSpan: 2 });
    expect(clampSpan(20, 40)).toEqual({ colSpan: 12, rowSpan: 10 });
    expect(clampSpan(6.4, 3.6)).toEqual({ colSpan: 6, rowSpan: 4 });
  });

  it('reorders a cell onto another and ignores unknown ids', () => {
    const widgets = DEFAULT_DV2_PRESETS.overview.widgets;
    const ids = widgets.map((w) => w.id);
    expect(reorderWidgets(widgets, ids[2]!, ids[0]!).map((w) => w.id).slice(0, 3)).toEqual([ids[2], ids[0], ids[1]]);
    expect(reorderWidgets(widgets, 'missing', ids[0]!).map((w) => w.id)).toEqual(ids);
  });
});
