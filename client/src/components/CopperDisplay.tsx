import { splitCopper } from '@marketsync/shared';
import { t, useLanguage } from '../i18n/index.js';
import { formatInt, formatLocalizedCopper } from '../i18n/format.js';

interface CopperDisplayProps {
  copper: number;
  className?: string;
}

export function CopperDisplay({ copper, className }: CopperDisplayProps) {
  const lang = useLanguage();
  const safe = Number.isSafeInteger(copper) && copper >= 0 ? copper : 0;
  const parts = splitCopper(safe);
  const title = formatLocalizedCopper(safe, lang);
  const goldUnit = t('MSG_COIN_GOLD');
  const silverUnit = t('MSG_COIN_SILVER');
  const copperUnit = t('MSG_COIN_COPPER');

  return (
    <span className={`ms-copper ${className ?? ''}`} title={title} aria-label={title}>
      {parts.gold > 0 && (
        <span className="ms-coin ms-coin-g">
          {formatInt(parts.gold, lang)}
          <span className="ms-coin-unit" aria-hidden="true">{goldUnit}</span>
        </span>
      )}
      {(parts.gold > 0 || parts.silver > 0) && (
        <span className="ms-coin ms-coin-s">
          {parts.gold > 0 ? String(parts.silver).padStart(2, '0') : parts.silver}
          <span className="ms-coin-unit" aria-hidden="true">{silverUnit}</span>
        </span>
      )}
      <span className="ms-coin ms-coin-c">
        {parts.gold > 0 || parts.silver > 0
          ? String(parts.copper).padStart(2, '0')
          : parts.copper}
        <span className="ms-coin-unit" aria-hidden="true">{copperUnit}</span>
      </span>
    </span>
  );
}
