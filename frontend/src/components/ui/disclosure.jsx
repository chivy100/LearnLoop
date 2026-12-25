import { useEffect, useId, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import Button from './button.jsx';
import { t } from '../../i18n/locale.js';

/**
 * A create or edit form that stays closed until asked for. Opening moves focus to
 * the first field; closing returns it to the button. The caller owns the form
 * state, so closing does not discard what was typed.
 */
export default function Disclosure({ label, closeLabel = t('Đóng biểu mẫu'), variant = 'primary', open: controlled, onOpenChange, children }) {
  const [internal, setInternal] = useState(false);
  const open = controlled ?? internal;
  const panelId = useId();
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const wasOpen = useRef(open);

  const setOpen = (next) => {
    setInternal(next);
    onOpenChange?.(next);
  };

  useEffect(() => {
    if (open === wasOpen.current) return;
    wasOpen.current = open;
    if (open) panelRef.current?.querySelector('input, select, textarea')?.focus();
    else if (document.activeElement === document.body || panelRef.current?.contains(document.activeElement)) triggerRef.current?.focus();
  }, [open]);

  return (
    <div className="ll-disclosure">
      <Button
        ref={triggerRef}
        variant={open ? 'quiet' : variant}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
      >
        {open ? <X size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
        {open ? closeLabel : label}
      </Button>
      <div id={panelId} ref={panelRef} hidden={!open} className="ll-disclosure-panel">
        {children}
      </div>
    </div>
  );
}
