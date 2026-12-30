import { getItemIconUrl, type ItemQuality } from '@marketsync/shared';
import { CopperDisplay } from '../components/CopperDisplay.js';
import { ItemBadge } from '../components/ItemBadge.js';
import { t } from '../i18n/index.js';
import { TrendLine } from './items.js';
import type { Dv2WidgetType } from './layoutSchema.js';

// Made-up figures that show the shape of each module. They are never market data.
const ITEMS: Array<{ name: string; quality: ItemQuality; icon: string; price: number; trend: number[]; change: number }> = [
  { name: 'Runecloth', quality: 1, icon: 'inv_fabric_purplefire_01', price: 1845, trend: [4, 4, 5, 5, 6, 5, 7], change: -12 },
  { name: 'Arcane Crystal', quality: 2, icon: 'inv_misc_gem_crystal_01', price: 214500, trend: [8, 7, 7, 6, 5, 6, 4], change: 8.5 },
  { name: 'Black Lotus', quality: 2, icon: 'inv_misc_herb_blacklotus', price: 1189000, trend: [3, 4, 4, 6, 5, 7, 8], change: -4.1 },
];

function Name({ item }: { item: (typeof ITEMS)[number] }) {
  return (
    <span className="ms-dv2-item">
      <ItemBadge quality={item.quality} category="" isPetCage={false} iconUrl={getItemIconUrl(item.icon, 'medium')} size="sm" />
      <span className={`ms-dv2-q${item.quality}`}>{item.name}</span>
    </span>
  );
}

function Rows({ value }: { value: 'price' | 'under' | 'over' | 'trend' }) {
  return (
    <table className="ms-dv2-table">
      <tbody>
        {ITEMS.map((item) => (
          <tr key={item.name}>
            <td><Name item={item} /></td>
            <td className="is-num">
              {value === 'price' && <CopperDisplay copper={item.price} />}
              {value === 'under' && <span className="ms-dv2-down">-{Math.abs(item.change)}%</span>}
              {value === 'over' && <span className="ms-dv2-up">+{Math.abs(item.change)}%</span>}
              {value === 'trend' && <TrendLine values={item.trend} />}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function body(type: Dv2WidgetType) {
  switch (type) {
    case 'trends': return <Rows value="trend" />;
    case 'volume':
    case 'velocity': return <table className="ms-dv2-table"><tbody>{ITEMS.map((item, i) =>
      <tr key={item.name}><td><Name item={item} /></td><td className="is-num">{type === 'volume' ? [840, 321, 120][i] : [98, 45, 17][i]}</td></tr>
    )}</tbody></table>;
    case 'kpi-summary':
      return (
        <div className="ms-dv2-kpis">
          <div><span>{t('DV2_LISTINGS')}</span><b>35,000</b></div>
          <div><span>{t('DV2_LAST_SCAN')}</span><b>08:00</b></div>
          <div><span>{t('DV2_WATCHED')}</span><b>12</b></div>
          <div><span>{t('NAV_SHOPPING_LISTS')}</span><b>3</b></div>
        </div>
      );
    case 'auction-table': return <Rows value="price" />;
    case 'money-makers': return <Rows value="under" />;
    case 'market-analytics': return <Rows value="over" />;
    case 'bid-watch': return <Rows value="price" />;
    case 'watchlist': return <Rows value="trend" />;
    case 'price-chart':
      return (
        <>
          <Name item={ITEMS[2]!} />
          <svg className="ms-dv2-spark" viewBox="0 0 300 80" preserveAspectRatio="none">
            <polygon points="0,80 0,60 50,52 100,56 150,34 200,40 250,18 300,24 300,80" fill="var(--dv2-up)" opacity="0.12" />
            <polyline points="0,60 50,52 100,56 150,34 200,40 250,18 300,24" fill="none" stroke="var(--dv2-up)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          </svg>
        </>
      );
    case 'item-stat':
      return (
        <>
          <Name item={ITEMS[1]!} />
          <dl className="ms-dv2-stats">
            <dt>{t('AH_BUYOUT')}</dt><dd><CopperDisplay copper={214500} /></dd>
            <dt>{t('INSIGHTS_COL_LISTED')}</dt><dd>96</dd>
            <dt>{t('DV2_SOLD_DAY')}</dt><dd>41</dd>
          </dl>
        </>
      );
    case 'craft-profit':
      return (
        <table className="ms-dv2-table">
          <tbody>
            {ITEMS.map((item, index) => (
              <tr key={item.name}>
                <td><Name item={item} /></td>
                <td className="is-num ms-dv2-up">+<CopperDisplay copper={[5200, 31000, 120500][index]!} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    case 'shopping-list':
      return (
        <table className="ms-dv2-table">
          <tbody>
            {ITEMS.map((item, index) => (
              <tr key={item.name}><td>{[60, 5, 2][index]}× {item.name}</td><td className="is-num"><CopperDisplay copper={item.price} /></td></tr>
            ))}
          </tbody>
        </table>
      );
    case 'note': return <p className="ms-dv2-sample-note">{t('DV2_M_NOTE_D')}</p>;
    default: return null;
  }
}

export function ModulePreview({ type }: { type: Dv2WidgetType }) {
  return (
    <figure className="ms-dv2-preview" aria-hidden="true">
      <figcaption>{t('DV2_SAMPLE')}</figcaption>
      {body(type)}
    </figure>
  );
}
