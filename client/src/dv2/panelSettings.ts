/** How the user wants the item panel to open and what it holds. Saved on this device. */
export interface Dv2PanelSettings {
  mode: 'overlay' | 'side';
  width: 'small' | 'medium' | 'large';
  tooltip: boolean;
  chart: boolean;
  stats: boolean;
}

export const DEFAULT_PANEL_SETTINGS: Dv2PanelSettings = {
  mode: 'overlay', width: 'medium', tooltip: true, chart: true, stats: false,
};

export const PANEL_WIDTHS: Record<Dv2PanelSettings['width'], number> = { small: 280, medium: 340, large: 440 };

const KEY = 'marketsync_dv2_panel';

export function parsePanelSettings(raw: string | null): Dv2PanelSettings {
  let value: Partial<Record<keyof Dv2PanelSettings, unknown>> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (parsed && typeof parsed === 'object') value = parsed;
  } catch {
    // A broken value falls back to the defaults.
  }
  const flag = (key: 'tooltip' | 'chart' | 'stats') => (typeof value[key] === 'boolean' ? value[key] as boolean : DEFAULT_PANEL_SETTINGS[key]);
  return {
    mode: value.mode === 'side' ? 'side' : 'overlay',
    width: value.width === 'small' || value.width === 'large' ? value.width : 'medium',
    tooltip: flag('tooltip'), chart: flag('chart'), stats: flag('stats'),
  };
}

export function loadPanelSettings(): Dv2PanelSettings {
  try {
    return parsePanelSettings(localStorage.getItem(KEY));
  } catch {
    return DEFAULT_PANEL_SETTINGS;
  }
}

export function savePanelSettings(settings: Dv2PanelSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Storage can be blocked; the choice then lasts for this visit.
  }
}
