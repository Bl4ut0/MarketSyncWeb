import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { DATA_PACKS } from '../lib/dataPacks.js';
import { localizeFlavorShort } from '../i18n/format.js';
import { fmt, t } from '../i18n/index.js';

/** Data packs by game version, realms in alphabetical order. */
export function DataPackList() {
  const flavors = [...new Set(DATA_PACKS.map((pack) => pack.flavor))];
  return (
    <div className="ms-packs" data-testid="data-pack-list">
      {flavors.map((flavor) => {
        const packs = DATA_PACKS.filter((pack) => pack.flavor === flavor);
        const live = packs.filter((pack) => pack.live).length;
        return (
          <details key={flavor} data-testid={`data-packs-${flavor}`}>
            <summary>
              <span>{localizeFlavorShort(flavor)}</span>
              <small>{fmt('DL_AVAILABLE', { live, total: packs.length })}</small>
            </summary>
            <ul>
              {packs.map((pack) => (
                <li key={pack.slug}>
                  {pack.live ? (
                    <a href={`https://www.curseforge.com/wow/addons/${pack.slug}`} target="_blank" rel="noopener noreferrer">
                      {pack.realm} · {pack.region} ↗
                    </a>
                  ) : (
                    <>
                      <span>{pack.realm} · {pack.region}</span>
                      <em>{t('DL_WAITING')}</em>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </details>
        );
      })}
    </div>
  );
}

/** The desktop header button and the window it opens. */
export function DataPacksButton() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <>
      <button type="button" className="ms-btn ms-btn-curseforge" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} data-testid="data-packs-btn">
        {t('DL_PACKS')}
      </button>
      {open && createPortal(
        <div className="ms-packs-backdrop" onClick={() => setOpen(false)}>
          <div className="ms-packs-window" role="dialog" aria-modal="true" aria-label={t('DL_PACKS')} onClick={(event) => event.stopPropagation()}>
            <div className="ms-packs-head">
              <h2>{t('DL_PACKS')}</h2>
              <button type="button" className="ms-btn ms-btn-ghost ms-btn-xs" onClick={() => setOpen(false)} aria-label={t('AH_CLOSE')} autoFocus>✕</button>
            </div>
            <p className="ms-muted">{t('DL_PACKS_HINT')}</p>
            <DataPackList />
          </div>
        </div>,
        // Theme colours and fonts are defined on the app shell, not on the body.
        document.querySelector('[data-testid="app-shell"]') ?? document.body,
      )}
    </>
  );
}
