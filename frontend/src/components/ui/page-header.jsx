import { Link, useLocation } from 'react-router-dom';
import { BarChart3, Bell, BookMarked, Bookmark, Building2, ChevronRight, CircleHelp, CircleUserRound, ClipboardCheck, Contact, Database, HeartPulse, Inbox, Lightbulb, Megaphone, MessageSquareText, NotebookPen, School, ScrollText, Search, ShieldAlert, ShieldCheck, Sprout, Tags, Upload, UserCog, UsersRound } from 'lucide-react';
import { cn } from './utils.js';
import { t } from '../../i18n/locale.js';

// The same pictogram as the menu entry that leads to the page.
const PAGE_ICONS = [
  [/moderation/, ShieldCheck], [/platform-admin\/orgs/, Building2], [/platform-admin\/users/, Contact],
  [/audit/, ScrollText], [/support-audit/, ShieldAlert], [/market\/sources/, Database], [/market\/imports/, Upload],
  [/platform-admin\/market\/taxonomy/, BookMarked], [/growth\/pulses/, HeartPulse], [/growth/, Sprout],
  [/feedback-cases/, Inbox], [/support\/cases/, ClipboardCheck], [/support/, MessageSquareText], [/market\/jobs/, Search],
  [/market\/reports/, BarChart3], [/market\/taxonomy/, Tags], [/watchlists/, Bookmark], [/settings/, CircleUserRound],
  [/notifications/, Bell], [/help/, CircleHelp], [/community/, UsersRound], [/reviews\/evidence/, ClipboardCheck],
  [/shared-journals/, NotebookPen], [/education\/proposals/, Lightbulb], [/you-said-we-did/, Megaphone],
  [/education/, School], [/admin\/members/, UserCog],
];

/**
 * Consistent domain page header with optional breadcrumb, editorial title,
 * concise subtitle, primary actions slot, and optional contextual help link.
 */
export default function PageHeader({
  eyebrow = null,
  title,
  description = null,
  breadcrumbs = [],
  actions = null,
  helpTo = null,
  helpLabel = t('Hướng dẫn trang này'),
  titleId = undefined,
  className = '',
}) {
  const { pathname } = useLocation();
  const Icon = PAGE_ICONS.find(([pattern]) => pattern.test(pathname))?.[1] ?? null;
  // A small line that only repeats the title is noise.
  const repeats = typeof eyebrow === 'string' && typeof title === 'string' && title.toLowerCase().includes(eyebrow.toLowerCase());

  return (
    <header className={cn('ll-page-header', className)}>
      {Icon && <span className="ll-page-icon" aria-hidden="true"><Icon size={24} /></span>}
      <div className="ll-page-header-main">
        {breadcrumbs.length > 0 && (
          <nav className="ll-breadcrumbs" aria-label={t('Đường dẫn')}>
            <ol>
              {breadcrumbs.map((item, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <li key={`${item.label}-${idx}`}>
                    {item.to && !isLast ? (
                      <Link to={item.to}>{item.label}</Link>
                    ) : (
                      <span aria-current={isLast ? 'page' : undefined}>{item.label}</span>
                    )}
                    {!isLast && <ChevronRight size={13} aria-hidden="true" className="opacity-50" />}
                  </li>
                );
              })}
            </ol>
          </nav>
        )}
        {eyebrow && !repeats && <p className="eyebrow">{eyebrow}</p>}
        <h1 id={titleId} className="ll-page-title font-editorial">{title}</h1>
        {description && <p className="ll-page-desc">{description}</p>}
      </div>
      {(actions || helpTo) && (
        <div className="ll-page-header-actions">
          {actions}
          {helpTo && (
            <Link className="ll-page-help-link" to={helpTo} aria-label={helpLabel} title={helpLabel}>
              <CircleHelp size={15} aria-hidden="true" />
              <span>{helpLabel}</span>
            </Link>
          )}
        </div>
      )}
    </header>
  );
}
