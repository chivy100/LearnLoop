import { useNavigate } from 'react-router-dom';
import { ShieldBan } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import ThemeSwitcher from '../components/ui/theme-switcher.jsx';
import LanguageSwitcher from '../components/ui/language-switcher.jsx';
import { t } from '../i18n/locale.js';

/**
 * Global fail-closed notice for 403 ACCOUNT_SUSPENDED.
 * Route: /account-suspended (outside both GuestOnlyRoute and RequireAuth to prevent redirect loops).
 * Displays zero account PII and clears suspended state cleanly on navigation out.
 */
export default function AccountSuspendedPage() {
  const { clearSuspendedState } = useAuth();
  const navigate = useNavigate();

  function leaveTo(path) {
    clearSuspendedState?.();
    navigate(path, { replace: true });
  }

  return (
    <main className="center-state">
      <div className="mb-2">
        <LanguageSwitcher />
        <ThemeSwitcher />
      </div>
      <Card className="state-card text-left ll-enter" aria-labelledby="account-suspended-title">
        <div className="flex items-center gap-2 text-danger mb-2">
          <ShieldBan size={20} aria-hidden="true" />
          <span className="eyebrow mb-0 text-danger">{t('Hạn chế truy cập')}</span>
        </div>
        <h1 id="account-suspended-title" className="font-editorial">{t('Tài khoản đang bị tạm khóa')}</h1>
        <p className="muted-copy mt-2">
          {t('Tài khoản này hiện không thể đăng nhập hoặc truy cập không gian làm việc LearnLoop. Mọi dữ liệu phiên hoạt động đã được xóa khỏi trình duyệt.')}
        </p>
        <p className="fine-print">
          {t('Nếu bạn cho rằng đây là nhầm lẫn, vui lòng liên hệ Quản trị viên nền tảng. Không hỗ trợ tự mở lại tài khoản.')}
        </p>
        <div className="button-row mt-6">
          <Button type="button" variant="primary" onClick={() => leaveTo('/login')}>
            {t('Đăng nhập bằng tài khoản khác')}
          </Button>
          <Button type="button" variant="secondary" onClick={() => leaveTo('/market/jobs')}>
            {t('Khám phá thị trường công khai')}
          </Button>
        </div>
      </Card>
    </main>
  );
}
