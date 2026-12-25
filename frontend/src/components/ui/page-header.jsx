import { Link } from 'react-router-dom';
import { ChevronRight, CircleHelp } from 'lucide-react';
import { cn } from './utils.js';
import { t } from '../../i18n/locale.js';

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
  return (
    <header className={cn('ll-page-header', className)}>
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
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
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
