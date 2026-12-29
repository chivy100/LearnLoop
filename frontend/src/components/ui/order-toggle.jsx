import { ArrowDownWideNarrow, ArrowUpNarrowWide } from 'lucide-react';
import { t } from '../../i18n/locale.js';

/** Ascending or descending is one press, not a list of two. */
export default function OrderToggle({ value, onChange }) {
  const ascending = value === 'asc';
  const label = ascending ? t('Tăng dần') : t('Giảm dần');
  return (
    <button type="button" className="ll-icon-button self-end" aria-label={label} title={label} onClick={() => onChange(ascending ? 'desc' : 'asc')}>
      {ascending ? <ArrowUpNarrowWide size={18} aria-hidden="true" /> : <ArrowDownWideNarrow size={18} aria-hidden="true" />}
    </button>
  );
}
