import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, X } from 'lucide-react';
import { t } from '../../i18n/locale.js';

const SHOWN_MS = 7000;

/** What an action did, shown where it can be seen however far the page is scrolled. */
export default function Toast({ children, onDismiss = null }) {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    setHidden(false);
    const timer = setTimeout(() => setHidden(true), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [children]);

  if (hidden) return null;

  const toast = (
    <div className="ll-toast" role="status" aria-live="polite">
      <CheckCircle2 size={20} aria-hidden="true" />
      <span>{children}</span>
      <button type="button" aria-label={t('Đóng {label}', { label: t('thông báo') })} onClick={() => { setHidden(true); onDismiss?.(); }}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(toast, document.body) : toast;
}
