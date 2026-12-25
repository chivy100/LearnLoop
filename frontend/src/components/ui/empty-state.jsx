import { cn } from './utils.js';

/**
 * Calm, illustrative empty state with a lightweight bespoke inline SVG motif,
 * clear explanation, and optional next-step action.
 */
export default function EmptyState({
  title,
  description = null,
  icon: Icon = null,
  action = null,
  compact = false,
  className = '',
}) {
  return (
    <div className={cn('ll-empty-state', compact && 'll-empty-state-compact', className)} role="status">
      <div className="ll-empty-visual" aria-hidden="true">
        {Icon ? (
          <span className="ll-empty-icon-wrap">
            <Icon size={compact ? 20 : 24} />
          </span>
        ) : (
          <svg width="56" height="44" viewBox="0 0 56 44" fill="none" xmlns="http://www.w3.org/2000/svg">
            <rect x="4" y="6" width="48" height="32" rx="9" fill="currentColor" fillOpacity="0.06" stroke="currentColor" strokeOpacity="0.18" />
            <circle cx="19" cy="22" r="5" fill="currentColor" fillOpacity="0.18" />
            <path d="M29 18h14M29 25h9" stroke="currentColor" strokeOpacity="0.28" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        )}
      </div>
      <h2 className={cn('font-semibold text-ink', compact ? 'text-sm' : 'text-base')}>{title}</h2>
      {description && <p className="mt-1 max-w-md text-sm text-muted leading-relaxed">{description}</p>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
