import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useModalFocus } from './use-modal-focus.js';
import { t } from '../../i18n/locale.js';

/** A panel that slides in from the right for working on one record without leaving the list. */
export default function Drawer({ title, description = null, onClose, children }) {
  const panelRef = useRef(null);
  const closeRef = useRef(null);
  useModalFocus(true, panelRef, onClose, { initialFocusRef: closeRef });
  const drawer = (
    <>
      <div className="ll-drawer-backdrop" onClick={onClose} aria-hidden="true" />
      <div ref={panelRef} tabIndex={-1} className="ll-drawer-panel" role="dialog" aria-modal="true" aria-label={title}>
        <div className="flex items-start justify-between gap-3 border-b border-hairline pb-4">
          <div className="min-w-0">
            <h2 className="text-xl font-bold text-ink">{title}</h2>
            {description && <p className="mt-1 text-sm text-muted">{description}</p>}
          </div>
          <button ref={closeRef} type="button" className="ll-icon-button" aria-label={t('Đóng')} title={t('Đóng')} onClick={onClose}><X size={18} aria-hidden="true" /></button>
        </div>
        <div className="grid content-start gap-4 py-5">{children}</div>
      </div>
    </>
  );
  return typeof document === 'undefined' ? drawer : createPortal(drawer, document.body);
}
