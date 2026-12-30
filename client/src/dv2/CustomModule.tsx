import { useEffect, useState } from 'react';
import { t } from '../i18n/index.js';
import { toDv2PriceQuote } from './dataBridge.js';
import { TrendLine, useRows } from './items.js';
import { parseOutput, type LocalModule, type Output } from './moduleV1.js';
import type { Dv2Market } from './useDv2Market.js';

// Keep mobile memory bounded even when every cell contains a transform.
const waiting = new Set<() => void>();
let active = 0;
function pump() {
  for (const start of waiting) {
    if (active >= 2) break;
    waiting.delete(start);
    start();
  }
}

function Result({ output }: { output: Output }) {
  if (output.kind === 'grid') return (
    <div className="ms-dv2-tile-grid" style={{ gridTemplateColumns: `repeat(${output.columns}, minmax(0, 1fr))` }}>
      {output.tiles.map((tile, i) => (
        <div key={i} style={{ gridColumn: `span ${tile.span}` }}>
          <small>{tile.label}</small>
          <strong data-tone={tile.tone}>{tile.value}</strong>
        </div>
      ))}
    </div>
  );
  if (output.kind === 'stat') return <h2>{output.value}</h2>;
  if (output.kind === 'trend') return <TrendLine values={output.values} />;
  return <table className="ms-dv2-table">
    <thead><tr>{output.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
    <tbody>{output.rows.map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody>
  </table>;
}

export function CustomModule({ mod, market, onValid }: {
  mod: LocalModule; market: Dv2Market; onValid?: (valid: boolean) => void;
}) {
  const { rows, total, loading } = useRows(market, { search: mod.search, pageSize: 200 }, true);
  const { flavor, region, partitionKey, faction, stats, block, ready } = market;
  const [result, setResult] = useState<{ output?: Output; error?: string }>({});
  useEffect(() => {
    setResult(prev => prev.output || prev.error ? {} : prev);
    onValid?.(false);
    if (loading || !ready || !block) return;
    let worker: Worker | undefined;
    let timer: number;
    let running = false;
    const stop = () => {
      if (!running) return;
      running = false;
      worker?.terminate();
      clearTimeout(timer);
      active--;
      pump();
    };
    const fail = (error: string) => {
      if (!running) return;
      setResult({ error });
      stop();
    };
    const start = () => {
      active++;
      running = true;
      try {
        worker = new Worker(new URL('./module.worker.ts', import.meta.url), { type: 'module' });
        timer = window.setTimeout(() => fail('Module timed out.'), 4000);
        worker.onerror = () => fail('Module worker failed.');
        worker.onmessage = ({ data }) => {
          if (!running) return;
          if (typeof data?.error === 'string') return fail(data.error.slice(0, 300));
          try {
            setResult({ output: parseOutput(JSON.stringify(data?.output)) });
          } catch { return fail('Invalid module response.'); }
          onValid?.(true);
          stop();
        };
        const timestamp = block.timestamp;
        const quotes = rows.slice(0, 200).map(row => {
          const s = stats?.[row.itemId];
          return { ...toDv2PriceQuote(row, timestamp, row.name),
            typicalPrice: s?.typicalPrice ?? null, soldPerDay: s?.soldPerDay ?? null,
            restockedPerDay: s?.restockedPerDay ?? null, shelfDays: s?.shelfDays ?? null,
            minPrice24h: s?.minPrice24h ?? null, maxPrice24h: s?.maxPrice24h ?? null,
            trend: s?.trend ?? [] };
        });
        worker.postMessage({ framework: mod.framework, source: mod.source,
          input: { version: 1, market: { flavor, region, partitionKey, faction, timestamp }, total, quotes } });
      } catch { fail('Could not start module.'); }
    };
    waiting.add(start);
    pump();
    return () => { waiting.delete(start); stop(); };
  }, [mod.source, mod.framework, mod.search, rows, total, loading, ready, flavor, region, partitionKey, faction, stats, block, onValid]);

  if (market.error || result.error) return <p role="alert" className="ms-dv2-down">{market.error || result.error}</p>;
  return result.output ? <div className="ms-dv2-output"><Result output={result.output} /></div> : <p>{t('MSG_LOADING')}</p>;
}
