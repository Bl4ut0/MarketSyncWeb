export interface LocalModule {
  id: string;
  framework: 1;
  title: string;
  source: string;
  search: string;
}

type Tile = {
  label: string;
  value: number | string;
  tone: 'normal' | 'positive' | 'negative' | 'muted';
  span: number;
};

export type Output = { kind: 'grid'; columns: number; tiles: Tile[] }
  | { kind: 'stat'; value: string | number }
  | { kind: 'table'; columns: string[]; rows: (string | number)[][] }
  | { kind: 'trend'; values: number[] };

export const starter = `// Prices are in copper.
return {
  kind: "table",
  columns: ["Item", "Listed", "Buyout (g)"],
  rows: quotes.filter(q => q.buyoutMin !== null)
    .slice(0, 10)
    .map(q => [q.name || q.itemId, q.buyoutQty,
      (q.buyoutMin / 10000).toFixed(4)])
};`;

const cell = (v: unknown) => Number.isFinite(v) || (typeof v === 'string' && v.length <= 160);
export function parseOutput(raw: unknown): Output {
  if (typeof raw !== 'string' || raw.length > 32768) throw Error('Expected a result under 32,768 characters.');
  const data = JSON.parse(raw);
  if (data?.kind === 'grid') {
    const { columns, tiles } = data;
    if (!Number.isInteger(columns) || columns < 1 || columns > 4 ||
        !Array.isArray(tiles) || !tiles.length || tiles.length > 24)
      throw Error('Use 1-4 columns and 1-24 tiles.');
    return { kind: 'grid', columns, tiles: tiles.map(tile => {
      const { label, value, tone = 'normal', span = 1 } = tile ?? {};
      if (typeof label !== 'string' || !cell(label) || !cell(value) ||
          !['normal', 'positive', 'negative', 'muted'].includes(tone) ||
          !Number.isInteger(span) || span < 1 || span > columns)
        throw Error('Invalid tile label, value, tone or span.');
      return { label, value, tone, span };
    }) };
  }
  if (data?.kind === 'stat' && cell(data.value)) return { kind: 'stat', value: data.value };
  if (data?.kind === 'trend' && Array.isArray(data.values) && data.values.length >= 2 &&
      data.values.length <= 200 && data.values.every((v: unknown) => Number.isFinite(v) && Math.abs(Number(v)) <= 1e15))
    return { kind: 'trend', values: data.values };
  if (data?.kind === 'table' && Array.isArray(data.columns) && data.columns.length && data.columns.length <= 8 &&
      data.columns.every((v: unknown) => typeof v === 'string' && cell(v)) &&
      Array.isArray(data.rows) && data.rows.length <= 100 &&
      data.rows.every((r: unknown) => Array.isArray(r) && r.length === data.columns.length && r.every(cell)))
    return { kind: 'table', columns: data.columns, rows: data.rows };
  throw Error('Invalid v1 result. Check kind, dimensions and cell types.');
}

export function loadModules(scope: string): LocalModule[] {
  try {
    const list = JSON.parse(localStorage.getItem('ms.modules.v1:' + scope) ?? '[]');
    return list.slice(0, 24).filter((m: LocalModule) => m?.framework === 1 &&
      typeof m.id === 'string' && /^[a-f0-9-]{36}$/.test(m.id) &&
      typeof m.title === 'string' && m.title.length <= 60 && typeof m.search === 'string' &&
      m.search.length <= 60 && typeof m.source === 'string' && m.source.length <= 16384);
  } catch { return []; }
}

export const safeMode = () => new URLSearchParams(location.search).get('safe') === '1';
