import { Link } from 'react-router-dom';
import { CircleHelp } from 'lucide-react';
import { t } from '../../i18n/locale.js';

/** The top of every home page: where you are and the one next thing. */
export default function Hero({ eyebrow, title, note = null, actions = null, greeting = false, pending = false }) {
  return (
    <header className="ll-hero">
      <span className="ll-hero-glow" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {eyebrow && <p className={`ll-hero-eyebrow${greeting ? ' is-greeting' : ''}`}>{eyebrow}</p>}
        <h1 className="ll-hero-title">{pending ? <><span className="ll-pending is-title" aria-hidden="true" /><span className="sr-only">{title}</span></> : <span key={title} className="ll-arrive">{title}</span>}</h1>
        {note && <p className="ll-hero-note">{note}</p>}
        <div className={`ll-hero-actions${pending ? ' is-pending' : ''}`}>
          {actions}
          <Link className="ll-hero-help" to="/help" aria-label={t('Hướng dẫn trang này')} title={t('Hướng dẫn trang này')}><CircleHelp size={18} aria-hidden="true" /></Link>
        </div>
      </div>
    </header>
  );
}
