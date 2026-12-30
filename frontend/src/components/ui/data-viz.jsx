import { Link } from 'react-router-dom';
import { CheckCircle2, Circle, Clock, Lock, PauseCircle } from 'lucide-react';
import { cn } from './utils.js';
import CountUp from './count-up.jsx';
import { t } from '../../i18n/locale.js';

/**
 * Zero-dependency, accessible data visualization primitives built strictly
 * with semantic HTML, CSS custom properties, and lightweight inline SVG.
 * Never fabricates data and respects `prefers-reduced-motion`.
 */

export function KpiStrip({ items = [], className = '' }) {
  if (!items.length) return null;
  return (
    <section className={cn('ll-kpi-strip', className)} aria-label={t('Chỉ số tổng quan')}>
      {items.map((item) => {
        const Icon = item.icon;
        const inner = (
          <>
            <div className="flex items-start justify-between gap-2">
              <span className="ll-kpi-label">{item.label}</span>
              {Icon && (
                <span className={cn('ll-kpi-icon', item.tone && `is-${item.tone}`)} aria-hidden="true">
                  <Icon size={15} />
                </span>
              )}
            </div>
            <div className="ll-kpi-value tabular-nums">
              {item.value === null || item.value === undefined ? '—' : Number.isInteger(item.value) ? <CountUp value={item.value} /> : item.value}
            </div>
            {item.hint && <p className="ll-kpi-hint">{item.hint}</p>}
          </>
        );
        if (item.to) {
          return (
            <Link key={item.key || item.label} to={item.to} className="ll-kpi-card ll-kpi-link">
              {inner}
            </Link>
          );
        }
        return (
          <div key={item.key || item.label} className="ll-kpi-card">
            {inner}
          </div>
        );
      })}
    </section>
  );
}

/**
 * Accessible horizontal bar chart supporting:
 * - direct numeric & percentage labels (never hover-only)
 * - locked/hatched suppression rows for privacy-protected cells (N < 10)
 * - title, metric definition, unit, and provenance footer
 */
export function HorizontalBarChart({
  title,
  description = null,
  unit = '',
  items = [],
  sourceNote = null,
  maxValue = null,
  emptyMessage = t('Chưa đủ dữ liệu để hiển thị biểu đồ.'),
  className = '',
}) {
  const visibleValues = items
    .filter((item) => !item.suppressed && Number.isFinite(Number(item.value)))
    .map((item) => Math.max(0, Number(item.value)));
  const computedMax = maxValue && maxValue > 0
    ? maxValue
    : visibleValues.length > 0
      ? Math.max(...visibleValues, 1)
      : 1;

  return (
    <figure className={cn('ll-chart-card', className)}>
      {(title || description) && (
        <figcaption className="ll-chart-header">
          {title && <h2 className="ll-chart-title">{title}</h2>}
          {description && <p className="ll-chart-desc">{description}</p>}
        </figcaption>
      )}

      {items.length === 0 ? (
        <p data-empty className="text-sm text-muted py-4">{emptyMessage}</p>
      ) : (
        <ul className="ll-bar-list">
          {items.map((item, idx) => {
            if (item.suppressed) {
              return (
                <li
                  key={item.key || `${item.label}-${idx}`}
                  className="ll-bar-row is-suppressed"
                  title={item.suppressedDescription || undefined}
                >
                  <div className="ll-bar-meta">
                    <span className="ll-bar-label">{item.label}</span>
                    <span className="ll-bar-suppressed-badge">
                      <Lock size={12} aria-hidden="true" />
                      <span>{item.suppressedLabel || t('Đã ẩn để bảo vệ quyền riêng tư')}</span>
                    </span>
                  </div>
                  <div className="ll-bar-track is-hatched" aria-hidden="true" />
                </li>
              );
            }
            const rawVal = Number(item.value);
            const safeVal = Number.isFinite(rawVal) ? Math.max(0, rawVal) : 0;
            const pct = Math.min(100, Math.max(safeVal > 0 ? 4 : 0, (safeVal / computedMax) * 100));
            const valueLabel = item.displayValue
              ?? `${safeVal}${unit ? ` ${unit}` : ''}${item.ratioPct !== undefined && item.ratioPct !== null ? ` (${String(item.ratioPct).replace(/%+$/u, '')}%)` : ''}`;
            return (
              <li key={item.key || `${item.label}-${idx}`} className="ll-bar-row">
                <div className="ll-bar-meta">
                  <span className="ll-bar-label">{item.label}</span>
                  <span className="ll-bar-value tabular-nums">{valueLabel}</span>
                </div>
                <div className="ll-bar-track" aria-hidden="true">
                  <div
                    className={cn('ll-bar-fill', item.tone && `is-${item.tone}`)}
                    style={{
                      width: `${pct}%`,
                      animationDelay: `${Math.min(idx * 35, 210)}ms`,
                    }}
                  />
                </div>
                {item.sublabel && <span className="ll-bar-sublabel">{item.sublabel}</span>}
              </li>
            );
          })}
        </ul>
      )}

      {sourceNote && <p className="ll-chart-source">{sourceNote}</p>}
    </figure>
  );
}

export function ProgressRing({
  value = 0,
  total = 0,
  label = t('Tiến độ'),
  caption = null,
  size = 86,
  stroke = 8,
  className = '',
}) {
  const safeTotal = Number(total) > 0 ? Number(total) : 0;
  const safeValue = Math.max(0, Math.min(Number(value) || 0, safeTotal || 0));
  const pct = safeTotal > 0 ? Math.round((safeValue / safeTotal) * 100) : 0;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (pct / 100) * c;

  return (
    <div className={cn('ll-progress-ring-wrap', className)}>
      <div className="relative inline-flex items-center justify-center" role="img" aria-label={`${label}: ${pct}%`} style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(var(--ll-border-hairline))" strokeWidth={stroke} />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="rgb(var(--ll-teal-700))"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={offset}
            className="ll-progress-ring-arc"
            style={{ '--ll-ring-length': c }}
          />
        </svg>
        <span className="absolute text-base font-bold text-teal-900 tabular-nums">{pct}%</span>
      </div>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-ink">{label}</p>
        <p className="text-xs text-muted mt-0.5 tabular-nums">
          {caption || (safeTotal > 0 ? t('{safeValue}/{safeTotal} mục hoàn thành', { safeValue, safeTotal }) : t('Chưa có mục để tính tiến độ'))}
        </p>
      </div>
    </div>
  );
}

const SEGMENT_TONE_CLASSES = {
  success: 'bg-success',
  info: 'bg-teal-700',
  warning: 'bg-warning',
  danger: 'bg-danger',
  neutral: 'bg-border',
};

export function StatusDistributionBar({
  title = null,
  segments = [],
  total = null,
  className = '',
}) {
  const computedTotal = total ?? segments.reduce((sum, seg) => sum + (Number(seg.value) || 0), 0);
  if (computedTotal <= 0) {
    return (
      <div className={cn('ll-dist-wrap', className)}>
        {title && <p className="text-xs font-semibold uppercase tracking-wide text-muted mb-2">{title}</p>}
        <p className="text-sm text-muted">{t('Chưa có dữ liệu phân bố.')}</p>
      </div>
    );
  }

  return (
    <div className={cn('ll-dist-wrap', className)}>
      {title && <p className="text-xs font-semibold uppercase tracking-wide text-muted mb-2">{title}</p>}
      <div className="ll-dist-bar" role="img" aria-label={segments.map((s) => `${s.label}: ${s.value}`).join(', ')}>
        {segments.map((seg) => {
          const val = Math.max(0, Number(seg.value) || 0);
          if (val === 0) return null;
          const pct = (val / computedTotal) * 100;
          return (
            <span
              key={seg.key || seg.label}
              className={cn('ll-dist-seg', SEGMENT_TONE_CLASSES[seg.tone] || SEGMENT_TONE_CLASSES.neutral)}
              style={{ width: `${pct}%` }}
              title={`${seg.label}: ${val} (${Math.round(pct)}%)`}
            />
          );
        })}
      </div>
      <ul className="ll-dist-legend">
        {segments.map((seg) => {
          const val = Math.max(0, Number(seg.value) || 0);
          const pct = computedTotal > 0 ? Math.round((val / computedTotal) * 100) : 0;
          return (
            <li key={seg.key || seg.label} className="ll-dist-legend-item">
              <span className={cn('ll-dist-dot', SEGMENT_TONE_CLASSES[seg.tone] || SEGMENT_TONE_CLASSES.neutral)} aria-hidden="true" />
              <span className="text-xs text-text-secondary">{seg.label}</span>
              <strong className="text-xs font-semibold text-ink tabular-nums">{val} ({pct}%)</strong>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const MILESTONE_ICONS = {
  completed: { icon: CheckCircle2, cls: 'is-completed', label: t('Hoàn thành') },
  in_progress: { icon: Clock, cls: 'is-progress', label: t('Đang thực hiện') },
  blocked: { icon: PauseCircle, cls: 'is-blocked', label: t('Đang vướng') },
  skipped: { icon: Circle, cls: 'is-skipped', label: t('Bỏ qua') },
  not_started: { icon: Circle, cls: 'is-pending', label: t('Chưa bắt đầu') },
};

export function MilestoneTimeline({ items = [], emptyMessage = t('Chưa có mốc nào trong lộ trình.'), className = '' }) {
  if (!items.length) return <p data-empty className="text-sm text-muted py-2">{emptyMessage}</p>;
  return (
    <ol className={cn('ll-timeline', className)}>
      {items.map((item, idx) => {
        const cfg = MILESTONE_ICONS[item.status] || MILESTONE_ICONS.not_started;
        const Icon = cfg.icon;
        return (
          <li
            key={item.key || item.id || idx}
            className={cn('ll-timeline-item', cfg.cls)}
            style={{ animationDelay: `${Math.min(idx * 35, 210)}ms` }}
          >
            <span className="ll-timeline-marker" aria-hidden="true">
              <Icon size={15} />
            </span>
            <div className="ll-timeline-body">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm font-semibold text-ink">{item.title}</strong>
                {!item.hideStatus && <span className={cn('ll-timeline-status', cfg.cls)}>{item.statusLabel || cfg.label}</span>}
              </div>
              {item.meta && <p className="text-xs text-muted mt-0.5">{item.meta}</p>}
              {item.action && <div className="mt-2">{item.action}</div>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
