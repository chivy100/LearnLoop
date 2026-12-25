import { RefreshCw, WifiOff } from 'lucide-react';
import Button from './button.jsx';
import { cn } from './utils.js';
import { t } from '../../i18n/locale.js';

/**
 * Calm, honest state displayed when the backend service is unreachable.
 * Never falls back to mock fixtures or fabricates empty success states.
 */
export default function ConnectionErrorState({
  title = t('Chưa thể kết nối tới hệ thống dữ liệu'),
  description = t('Dịch vụ máy chủ hiện chưa sẵn sàng hoặc kết nối mạng bị gián đoạn. Vui lòng kiểm tra kết nối và thử lại sau ít phút.'),
  hint = t('Mẹo: Nếu bạn đang mở ứng dụng trên máy cá nhân, hãy đảm bảo dịch vụ Backend đã được khởi động.'),
  onRetry = null,
  busy = false,
  compact = false,
  className = '',
}) {
  return (
    <div
      role="alert"
      className={cn(
        'll-conn-error',
        compact && 'll-conn-error-compact',
        className,
      )}
    >
      <span className="ll-conn-error-icon" aria-hidden="true">
        <WifiOff size={compact ? 18 : 22} />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className={cn('font-semibold text-ink', compact ? 'text-sm' : 'text-base')}>{title}</h2>
        <p className="mt-1 text-sm text-text-secondary leading-relaxed">{description}</p>
        {!compact && hint && <p className="mt-1.5 text-xs text-muted">{hint}</p>}
        {typeof onRetry === 'function' && (
          <div className="mt-3">
            <Button type="button" variant="secondary" disabled={busy} onClick={onRetry}>
              <RefreshCw size={15} aria-hidden="true" className={busy ? 'status-notice-spin' : ''} />
              <span>{busy ? t('Đang thử kết nối…') : t('Thử kết nối lại')}</span>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
