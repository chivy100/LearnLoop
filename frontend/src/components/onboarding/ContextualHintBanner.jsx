import Button from '../ui/button.jsx';
import { t } from '../../i18n/locale.js';

export default function ContextualHintBanner({ hint, busy = false, onDismiss }) {
  if (!hint) return null;
  return <aside className="rounded-xl border border-teal-700/30 bg-info-soft p-4" aria-label={t('Gợi ý không gian làm việc')}>
    <p className="text-sm">{hint.description}</p>
    <Button className="mt-2" variant="quiet" disabled={busy} onClick={onDismiss}>{t('Đã hiểu')}</Button>
  </aside>;
}
