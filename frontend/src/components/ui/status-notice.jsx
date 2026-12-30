import { AlertOctagon, AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { cn } from './utils.js';
import { t } from '../../i18n/locale.js';

const CONFIG = {
  success: { icon: CheckCircle2, role: 'status', live: 'polite', className: 'status-notice-success', label: t('thành công') },
  error: { icon: AlertOctagon, role: 'alert', live: 'assertive', className: 'status-notice-error', label: t('lỗi') },
  warning: { icon: AlertTriangle, role: 'status', live: 'polite', className: 'status-notice-warning', label: t('cảnh báo') },
  info: { icon: Info, role: 'status', live: 'polite', className: 'status-notice-info', label: t('thông báo') },
  loading: { icon: Loader2, role: 'status', live: 'polite', className: 'status-notice-info', label: t('đang tải') },
};

/**
 * Accessible multi-signal status notice (icon + text + aria-live; never color-only).
 */
export default function StatusNotice({
  variant = 'info',
  title = null,
  children,
  onDismiss = null,
  className = '',
}) {
  const cfg = CONFIG[variant] || CONFIG.info;
  const Icon = cfg.icon;
  return (
    <div
      role={cfg.role}
      data-loading={variant === 'loading' || undefined}
      aria-live={cfg.live}
      className={cn('status-notice', cfg.className, className)}
    >
      <Icon
        size={18}
        aria-hidden="true"
        className={cn('status-notice-icon', variant === 'loading' && 'status-notice-spin')}
      />
      <div className="status-notice-content">
        {title && <strong className="status-notice-title">{title}</strong>}
        <span className="status-notice-text">{children}</span>
      </div>
      {typeof onDismiss === 'function' && (
        <button
          type="button"
          className="status-notice-dismiss"
          onClick={onDismiss}
          aria-label={t('Đóng {label}', { label: cfg.label })}
        >
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
