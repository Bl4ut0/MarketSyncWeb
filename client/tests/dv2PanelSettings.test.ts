import { describe, expect, it } from 'vitest';
import { DEFAULT_PANEL_SETTINGS, parsePanelSettings } from '../src/dv2/panelSettings.js';

describe('dv2 item panel settings', () => {
  it('defaults to an overlay panel when nothing or junk is stored', () => {
    for (const raw of [null, '', '{broken', '"text"', 'null']) {
      expect(parsePanelSettings(raw)).toEqual(DEFAULT_PANEL_SETTINGS);
    }
  });

  it('keeps valid choices and replaces invalid ones', () => {
    expect(parsePanelSettings(JSON.stringify({ mode: 'side', width: 'huge', chart: false, stats: 'yes' })))
      .toEqual({ ...DEFAULT_PANEL_SETTINGS, mode: 'side', chart: false });
  });
});
