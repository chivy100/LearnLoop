import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/** Open modal layers, oldest first. */
const layers = [];

/**
 * Focus management for a modal layer (dialog, navigation drawer): moves focus
 * inside, keeps Tab there, closes on Escape and gives focus back on close.
 * Do not use it for non-modal panels, which must not trap focus.
 */
export function useModalFocus(open, panelRef, onClose, { initialFocusRef, returnFocusRef } = {}) {
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const trigger = returnFocusRef?.current || previous;
    const panel = panelRef.current;

    function focusableElements() {
      if (!panel) return [];
      return Array.from(panel.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
        (el) => el instanceof HTMLElement && el.offsetParent !== null,
      );
    }

    (initialFocusRef?.current || focusableElements()[0] || panel)?.focus?.();

    const layer = {};
    layers.push(layer);

    function handleKeyDown(event) {
      if (layers[layers.length - 1] !== layer) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (event.key !== 'Tab' || !panel) return;
      const focusable = focusableElements();
      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const outside = !panel.contains(document.activeElement);
      if (event.shiftKey && (outside || document.activeElement === first || document.activeElement === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (outside || document.activeElement === last)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      layers.splice(layers.indexOf(layer), 1);
      trigger?.focus?.();
    };
  }, [open, panelRef, initialFocusRef, returnFocusRef]);
}
