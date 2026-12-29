import { Link } from 'react-router-dom';
import { CircleHelp } from 'lucide-react';
import CountUp from './count-up.jsx';
import { t } from '../../i18n/locale.js';

/** The top of every home page: where you are, the one next thing, and how far along you are. */
export default function Hero({ eyebrow, title, note = null, actions = null, percent = null, percentLabel = '', percentText = '' }) {
  return (
    <header className="ll-hero">
      <span className="ll-hero-glow" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="ll-hero-eyebrow">{eyebrow}</p>
        <h1 className="ll-hero-title">{title}</h1>
        {note && <p className="ll-hero-note">{note}</p>}
        <div className="ll-hero-actions">
          {actions}
          <Link className="ll-hero-help" to="/help" aria-label={t('Hướng dẫn trang này')} title={t('Hướng dẫn trang này')}><CircleHelp size={18} aria-hidden="true" /></Link>
        </div>
      </div>
      {percent !== null && (
        <div className="ll-hero-ring" role="img" aria-label={percentText}>
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle className="ll-hero-ring-track" cx="50" cy="50" r="42" />
            {percent > 0 && <circle className="ll-hero-ring-value" cx="50" cy="50" r="42" pathLength="100" style={{ strokeDashoffset: 100 - percent }} />}
          </svg>
          <span aria-hidden="true"><strong><CountUp value={percent} />%</strong>{percentLabel}</span>
        </div>
      )}
    </header>
  );
}
