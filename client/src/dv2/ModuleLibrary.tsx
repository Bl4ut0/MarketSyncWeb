import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n/index.js';
import { examples, type Example } from './moduleExamples.js';
import { addWidget, MODULES } from './Dashboard.js';
import { ModuleGuide } from './ModuleGuide.js';
import { ModulePreview } from './ModulePreview.js';
import { CustomModule } from './CustomModule.js';
import { loadModules, safeMode, starter, type LocalModule } from './moduleV1.js';
import { DV2_MAX_WIDGETS, type Dv2DashboardLayout } from './layoutSchema.js';
import type { Dv2Market } from './useDv2Market.js';

function fromExample(example: Example): LocalModule {
  return { id: crypto.randomUUID(), framework: 1, title: example.title, search: '', source: example.source };
}

export function ModuleLibrary({ scope, market, layout, onSave, initial }: {
  initial?: Example;
  scope: string; market: Dv2Market; layout: Dv2DashboardLayout;
  onSave: (next: Dv2DashboardLayout) => boolean;
}) {
  const [modules, setModules] = useState(() => loadModules(scope));
  const [draft, setDraft] = useState<LocalModule | undefined>(() =>
    initial && !safeMode() && modules.length < 24 ? fromExample(initial) : undefined);
  const editor = useRef<HTMLElement>(null);
  useEffect(() => { editor.current?.scrollIntoView({ block: 'start' }); }, [draft?.id]);
  const [preview, setPreview] = useState<LocalModule>();
  const [run, setRun] = useState(0);
  const [valid, setValid] = useState(false);
  const [failed, setFailed] = useState(false);
  const [guide, setGuide] = useState(false);
  const [query, setQuery] = useState('');
  const matches = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const full = layout.widgets.length >= DV2_MAX_WIDGETS;
  function edit(next?: LocalModule) {
    setValid(false);
    setPreview(undefined);
    setDraft(next);
    setFailed(false);
  }
  function persist(next: LocalModule[]) {
    try {
      localStorage.setItem('ms.modules.v1:' + scope, JSON.stringify(next));
      setModules(next);
      edit();
      setQuery('');
    } catch { setFailed(true); }
  }
  return <>
    <div className="ms-dv2-row ms-dv2-toolbar">
      <input type="search" aria-label={t('SEARCH_LABEL')} placeholder={t('SEARCH_LABEL')}
        value={query} onChange={e => setQuery(e.target.value)} />
      <button className="ms-dv2-btn is-on" disabled={!!draft || modules.length >= 24 || safeMode()}
        onClick={() => edit({ framework: 1, id: crypto.randomUUID(), title: '', source: starter, search: '' })}>
        + {t('DV2_CUSTOM')} · JS v1
      </button>
      <button className="ms-dv2-btn" aria-expanded={guide} onClick={() => setGuide(!guide)}>{t('DV2_GUIDE')}</button>
      <span>{t('DV2_DASHBOARD')} · {layout.widgets.length}/{DV2_MAX_WIDGETS}</span>
    </div>
    {guide && <ModuleGuide tryExample={draft || modules.length >= 24 ? undefined : item => {
      setGuide(false);
      edit(fromExample(item));
    }} />}
    {safeMode() && <p>{t('DV2_DISABLED')}</p>}
    {failed && <p role="alert">{t('DV2_SAVE_FAILED')}</p>}
    {draft && <section ref={editor} className="ms-dv2-card ms-dv2-code">
      <h3>{t('DV2_CUSTOM')} · JavaScript v1</h3>
      <p>{t('DV2_LOCAL')}</p>
      <div className="ms-dv2-row ms-dv2-toolbar">
        <label>{t('DV2_CELL_TITLE')} <input maxLength={60} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
        <label>{t('SEARCH_LABEL')} <input maxLength={60} value={draft.search} onChange={e => edit({ ...draft, search: e.target.value })} /></label>
      </div>
      <textarea aria-label="JavaScript v1" spellCheck={false} autoCapitalize="off" autoCorrect="off" maxLength={16384}
        value={draft.source} onChange={e => edit({ ...draft, source: e.target.value })} />
      <div className="ms-dv2-row">
        <button className="ms-dv2-btn is-on" onClick={() => { setValid(false); setRun(run + 1); setPreview(draft); }}>{t('DV2_RUN')}</button>
        <button className="ms-dv2-btn" disabled={!valid || !preview || !draft.title.trim()}
          onClick={() => persist([draft, ...modules.filter(m => m.id !== draft.id)])}>{t('DEAL_BTN_SAVE')}</button>
        <button className="ms-dv2-btn" onClick={() => edit()}>{t('WEB_ALERT_BTN_CANCEL')}</button>
      </div>
      {preview && <CustomModule key={run} mod={preview} market={market} onValid={setValid} />}
      <details>
        <summary>JavaScript v1 · API</summary>
        <p>Write a synchronous function body. Search runs before selecting the 200 most listed matches. total counts all matches.
          market contains flavor, region, partitionKey, faction and timestamp (Unix seconds).</p>
        <p>quotes[] contains itemId, name, buyoutMin, buyoutMax, buyoutQty, bidMin, bidMax, bidQty, bidSeparated,
          typicalPrice, soldPerDay, restockedPerDay, shelfDays, minPrice24h, maxPrice24h and trend (oldest first).
          Prices are copper. Missing prices and estimates are null. Sales are estimates. Stats can arrive later.</p>
        <pre>{`return { kind: "stat", value: total };
return { kind: "table", columns: ["Items"], rows: [[total]] };
return { kind: "trend", values: [12, 15, 11] };`}</pre>
        <p>Return one result. Tables support 8 columns and 100 rows of numbers or text up to 160 characters.
          Trends take 2–200 numbers. No browser APIs, networking or imports. Execution budget 150 ms, 8 MiB.</p>
      </details>
    </section>}
    {!draft && <details className="ms-dv2-card ms-dv2-examples" open={!!query || undefined}>
      <summary>{t('DV2_EXAMPLES')} · JavaScript v1 ({examples.length})</summary>
      <div className="ms-dv2-modules">
        {examples.filter(e => matches(e.title + ' ' + e.description)).map(e =>
          <article className="ms-dv2-card ms-dv2-module" key={e.title}>
            <small>{e.kind.toUpperCase()}</small><h3>{e.title}</h3>
            <p>{e.description}</p>
            <button className="ms-dv2-btn" disabled={safeMode() || modules.length >= 24}
              onClick={() => edit(fromExample(e))}>{t('DV2_TRY')}</button>
          </article>)}
      </div>
    </details>}
    <div className="ms-dv2-modules">
      {modules.filter(m => matches(m.title)).map(m => <section className="ms-dv2-card ms-dv2-module" key={m.id}>
        <h3>{m.title}</h3>
        <p>{t('DV2_CUSTOM')} · JS v{m.framework}</p>
        <div className="ms-dv2-row">
          <button className="ms-dv2-btn" disabled={!!draft || safeMode()} onClick={() => edit(m)}>JavaScript ✎</button>
          <button className="ms-dv2-btn" disabled={!!draft || layout.widgets.some(w => w.filters?.localId === m.id)}
            onClick={() => { if (confirm(t('DEAL_TIP_REMOVE') + ' ' + m.title + '?')) persist(modules.filter(x => x.id !== m.id)); }}>{t('DEAL_TIP_REMOVE')}</button>
        </div>
        <button className="ms-dv2-btn" disabled={full || !!draft || safeMode()} onClick={() => setFailed(!onSave({
          ...layout, widgets: [...layout.widgets, { id: crypto.randomUUID(), type: 'custom-transform',
            title: m.title, colSpan: 6, rowSpan: 4, filters: { localId: m.id, framework: m.framework } }],
        }))}>+ {t('DV2_ADD_DASH')}</button>
      </section>)}
      {MODULES.filter(([, title, desc]) => matches(t(title) + ' ' + t(desc))).map(([type, title, description]) =>
        <section key={type} className="ms-dv2-card ms-dv2-module">
          <h3>{t(title)}</h3>
          <ModulePreview type={type} />
          <p className="ms-dv2-muted">{t(description)}</p>
          <button className="ms-dv2-btn" disabled={full || !!draft} data-testid={`dv2-add-${type}`} onClick={() => {
            const next = addWidget(layout, type);
            setFailed(!next || !onSave(next));
          }}>+ {t('DV2_ADD_DASH')}</button>
        </section>)}
    </div>
  </>;
}
