import { useState } from 'react';
import { t } from '../i18n/index.js';
import {
  approximateDisenchantNotice,
  isForeverDisenchantBetaEnabled,
  setForeverDisenchantBetaEnabled,
} from '../lib/disenchant.js';

/** The viewer's Forever disenchant Beta choice, kept in this browser. */
export function useForeverDisenchantBeta(): [boolean, (enabled: boolean) => void] {
  const [enabled, setEnabled] = useState(isForeverDisenchantBetaEnabled);
  const update = (next: boolean) => {
    setForeverDisenchantBetaEnabled(next);
    setEnabled(next);
  };
  return [enabled, update];
}

/**
 * Notice for Forever disenchant values. Hidden values: says they are in Beta and
 * offers to show them. Shown values: a Beta badge, the reason, and a hide button.
 */
export function ForeverDisenchantBetaNotice({
  enabled,
  onToggle,
  testId,
}: {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  testId?: string;
}) {
  return (
    <p className="ms-mm-warning" role="note" data-testid={testId}>
      <strong>{t('WEB_DE_BETA_BADGE')}</strong>{' '}
      {enabled ? approximateDisenchantNotice() : t('WEB_DE_BETA_HIDDEN')}{' '}
      <button type="button" className="ms-btn ms-btn-ghost ms-btn-xs" onClick={() => onToggle(!enabled)}>
        {enabled ? t('WEB_DE_BETA_HIDE') : t('WEB_DE_BETA_SHOW')}
      </button>
    </p>
  );
}
