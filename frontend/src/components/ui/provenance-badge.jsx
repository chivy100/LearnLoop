import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Database, FileSpreadsheet, Info, ShieldCheck, Sparkles, SlidersHorizontal, CircleDashed } from 'lucide-react';
import { PROVENANCE_LABELS } from './display-hygiene.js';
import { cn } from './utils.js';
import { t } from '../../i18n/locale.js';

const TONE_MAP = {
  LIVE_BACKEND_DATABASE: { tone: 'success', icon: ShieldCheck },
  SYNTHETIC_DEMO_DATABASE: { tone: 'info', icon: Database },
  CSV_IMPORTED: { tone: 'info', icon: FileSpreadsheet },
  MOCK_FIXTURE: { tone: 'warning', icon: Database },
  DETERMINISTIC_DERIVED: { tone: 'info', icon: SlidersHorizontal },
  AI_GENERATED: { tone: 'success', icon: Sparkles },
  EMPTY_STATE: { tone: 'neutral', icon: CircleDashed },
  UNVERIFIED: { tone: 'warning', icon: Info },
  STATIC_CONTENT: { tone: 'neutral', icon: Info },
};

/**
 * Subtle user-facing provenance indicator with optional accessible info popover.
 * Never fabricates source names, timestamps, or limitations.
 */
export default function ProvenanceBadge({
  classification = 'UNVERIFIED',
  label = null,
  sourceName = null,
  updatedAt = null,
  limitation = null,
  className = '',
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const popoverRef = useRef(null);
  const popoverId = useId();
  const cfg = TONE_MAP[classification] || TONE_MAP.UNVERIFIED;
  const Icon = cfg.icon;
  const text = label || PROVENANCE_LABELS[classification] || PROVENANCE_LABELS.UNVERIFIED;
  const hasDetails = Boolean(sourceName || updatedAt || limitation);

  // The note opens under the badge and moves left only as far as it must to stay on the screen.
  useLayoutEffect(() => {
    const note = popoverRef.current;
    if (!open || !note) return;
    const over = note.getBoundingClientRect().right - (document.documentElement.clientWidth - 16);
    if (over > 0) note.style.marginLeft = `${-over}px`;
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    function onDocClick(event) {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false);
    }
    function onKey(event) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!hasDetails) {
    return (
      <span className={cn('ll-prov-pill', `ll-prov-${cfg.tone}`, className)}>
        <Icon size={12} aria-hidden="true" />
        <span>{text}</span>
      </span>
    );
  }

  return (
    <span ref={wrapRef} className={cn('ll-prov-wrap', className)}>
      <button
        type="button"
        className={cn('ll-prov-pill ll-prov-interactive', `ll-prov-${cfg.tone}`)}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon size={12} aria-hidden="true" />
        <span>{text}</span>
        <Info size={11} aria-hidden="true" className="opacity-70" />
      </button>
      {open && (
        <span ref={popoverRef} id={popoverId} role="region" aria-label={t('Thông tin nguồn dữ liệu')} className="ll-prov-popover">
          <strong className="block text-xs font-semibold text-teal-900 mb-1">{text}</strong>
          {sourceName && <span className="block text-xs text-text-secondary">{t('Nguồn: {sourceName}', { sourceName })}</span>}
          {updatedAt && <span className="block text-xs text-text-secondary mt-0.5">{t('Cập nhật: {updatedAt}', { updatedAt })}</span>}
          {limitation && <span className="block text-xs text-muted mt-1 leading-relaxed">{limitation}</span>}
        </span>
      )}
    </span>
  );
}
