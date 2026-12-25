import { useEffect, useId, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { SlidersHorizontal } from 'lucide-react';
import ThemeSwitcher from './theme-switcher.jsx';
import LanguageSwitcher from './language-switcher.jsx';
import { t } from '../../i18n/locale.js';

/** Language and theme controls. Phones fold them into one menu so the header keeps a single row. */
export default function DisplayPrefs() {
  const { pathname } = useLocation();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const toggleRef = useRef(null);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="ll-header-prefs">
      <button
        ref={toggleRef}
        type="button"
        className="ll-header-prefs-toggle"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={t('Tùy chọn hiển thị')}
        onClick={() => setOpen((value) => !value)}
      >
        <SlidersHorizontal size={18} aria-hidden="true" />
      </button>
      <div id={panelId} className={`ll-header-prefs-panel ${open ? 'is-open' : ''}`}>
        <LanguageSwitcher />
        <ThemeSwitcher />
      </div>
    </div>
  );
}
