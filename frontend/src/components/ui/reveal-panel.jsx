import { useEffect, useRef } from 'react';

const FIRST_FIELD = 'input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled)';

/**
 * A form or detail panel that appears after a button is pressed, often far from that button. It scrolls
 * into view and takes focus: a heading with tabIndex -1 when there is one, otherwise the first field.
 * Focus goes back to the button when the panel closes. Give it a `key` when it can switch to another item.
 */
export default function RevealPanel({ className = '', children }) {
  const panelRef = useRef(null);
  const openerRef = useRef(null);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel.contains(document.activeElement)) openerRef.current = document.activeElement;
    panel.scrollIntoView({ block: 'nearest' });
    (panel.querySelector('[tabindex="-1"]') ?? panel.querySelector(FIRST_FIELD))?.focus({ preventScroll: true });
    return () => {
      const opener = openerRef.current;
      // Only when closing left focus nowhere; the reader may already have moved on to something else.
      if (document.activeElement === document.body && opener?.isConnected) opener.focus();
    };
  }, []);

  return <div ref={panelRef} className={`ll-reveal ${className}`.trim()}>{children}</div>;
}
