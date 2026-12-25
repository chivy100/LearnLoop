import { createPortal } from 'react-dom';
import { useId, useRef } from 'react';
import { X } from 'lucide-react';
import { cn } from './utils.js';
import { useModalFocus } from './use-modal-focus.js';
import { useExitAnimation } from './use-exit-animation.js';
import { t } from '../../i18n/locale.js';

/**
 * Accessible modal Dialog with:
 * - role="dialog" + aria-modal="true" + labelled/described semantics
 * - initial focus inside dialog
 * - Tab / Shift+Tab focus trap
 * - Escape key dismissal
 * - focus restoration to previously focused trigger element
 */
export default function Dialog({
  open,
  title,
  description,
  onClose,
  closeOnBackdrop = true,
  closeLabel = t('Đóng hộp thoại'),
  children,
  footer = null,
  className = '',
}) {
  const titleId = useId();
  const descId = useId();
  const panelRef = useRef(null);
  const backdropRef = useRef(null);
  const backdropMouseDownRef = useRef(false);

  useModalFocus(open, panelRef, onClose);
  useExitAnimation(open, backdropRef);

  if (!open) return null;

  const content = (
    <div
      ref={backdropRef}
      className="dialog-backdrop"
      onMouseDown={(event) => {
        backdropMouseDownRef.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (closeOnBackdrop && backdropMouseDownRef.current && event.target === event.currentTarget) {
          onClose?.();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={cn('dialog-panel', className)}
      >
        <div className="dialog-header">
          <div>
            <h2 id={titleId} className="dialog-title">{title}</h2>
            {description && <p id={descId} className="muted-copy dialog-description">{description}</p>}
          </div>
          <button
            type="button"
            className="dialog-close"
            onClick={onClose}
            aria-label={closeLabel}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-footer">{footer}</div>}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
