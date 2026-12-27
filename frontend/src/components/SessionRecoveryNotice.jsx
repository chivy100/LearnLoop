import { useAuth } from '../auth/AuthProvider.jsx';
import { t } from '../i18n/locale.js';
import Button from './ui/button.jsx';
import StatusNotice from './ui/status-notice.jsx';

/** Says why the session could not be checked: no answer from the server, or too many page loads in a row. */
export function recoveryText(tooManyRequests) {
  return tooManyRequests
    ? { title: t('Bạn đang mở trang quá nhanh'), body: t('Máy chủ tạm dừng nhận yêu cầu từ mạng của bạn trong ít phút. Nếu bạn đang đăng nhập, phiên vẫn được giữ và LearnLoop sẽ tự mở lại.') }
    : { title: t('Mất kết nối với máy chủ'), body: t('LearnLoop đang tự thử kết nối lại. Nếu bạn đang đăng nhập, không gian làm việc sẽ tự mở lại khi máy chủ hoạt động.') };
}

/** Shown on public pages while the server cannot be reached, so it does not look like being signed out. */
export default function SessionRecoveryNotice() {
  const { retrySessionRecovery, tooManyRequests } = useAuth();
  const { title, body } = recoveryText(tooManyRequests);
  return (
    <StatusNotice variant="warning" title={title}>
      <span>{body}</span>
      <div className="mt-2"><Button type="button" variant="secondary" onClick={retrySessionRecovery}>{t('Thử lại ngay')}</Button></div>
    </StatusNotice>
  );
}
