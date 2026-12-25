import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import Input from '../components/ui/input.jsx';
import OrgMembershipSection from '../features/account/OrgMembershipSection.jsx';
import ThemeSwitcher from '../components/ui/theme-switcher.jsx';
import LanguageSwitcher from '../components/ui/language-switcher.jsx';
import { useTheme } from '../theme/ThemeProvider.jsx';
import { t } from '../i18n/locale.js';
import PageHeader from '../components/ui/page-header.jsx';

const THEME_LABELS = Object.freeze({
  light: t('Giao diện sáng'),
  dark: t('Giao diện tối'),
  system: t('Theo thiết bị'),
});

export default function AccountSettingsPage() {
  const { logout, closeAccount, user } = useAuth();
  const { preference } = useTheme();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [closureConfirmed, setClosureConfirmed] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');

  async function endSession(allDevices) {
    setBusy(true);
    setError(null);
    try {
      await logout({ allDevices });
      navigate('/login', { replace: true });
    } catch (requestError) {
      setError(requestError);
      navigate('/login', { replace: true });
    } finally {
      setBusy(false);
    }
  }

  async function handleCloseAccount(event) {
    event.preventDefault();
    if (busy || !closureConfirmed || !currentPassword) return;
    setBusy(true);
    setError(null);
    try {
      await closeAccount(currentPassword);
      setCurrentPassword('');
      navigate('/login', { replace: true, state: { message: t('Tài khoản của bạn đã được đóng.') } });
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ll-page-reading ll-enter grid gap-4">
    <PageHeader eyebrow={t('Tài khoản')} title={t('Tài khoản và phiên đăng nhập')} titleId="account-title" />
    <Card className="content-card" aria-labelledby="account-title">
      <dl className="profile-list">
        <div><dt>{t('Họ và tên')}</dt><dd>{user?.displayName || t('Người học')}</dd></div>
        <div><dt>Email</dt><dd>{user?.email || t('Không có dữ liệu')}</dd></div>
      </dl>

      <section className="mt-6 border-t border-hairline pt-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="mt-0">{t('Giao diện hiển thị')}</h2>
          <p className="muted-copy text-sm mt-1">{t('Hiện đang chọn:')}{' '}<strong>{THEME_LABELS[preference] || THEME_LABELS.system}</strong>{t('. Tùy chọn được lưu trên trình duyệt này.')}</p>
        </div>
        <LanguageSwitcher />
        <ThemeSwitcher />
      </section>

      <OrgMembershipSection />

      <section className="mt-6 border-t border-hairline pt-6">
        <h2 className="mt-0">{t('Quản lý phiên đăng nhập')}</h2>
        <p className="muted-copy text-sm mt-1 mb-4">{t('Đăng xuất khỏi thiết bị hiện tại hoặc kết thúc toàn bộ phiên đang hoạt động.')}</p>
        <CanonicalErrorAlert error={error} />
        <div className="button-row">
          <Button variant="secondary" onClick={() => endSession(false)} disabled={busy}>{t('Đăng xuất')}</Button>
          <Button variant="danger" onClick={() => endSession(true)} disabled={busy}>{t('Đăng xuất trên mọi thiết bị')}</Button>
        </div>
      </section>

      <section className="mt-6 border-t border-hairline pt-6">
        <h2 className="mt-0 text-danger">{t('Đóng tài khoản')}</h2>
        <p className="muted-copy text-sm mt-1">
          {t('Thao tác này sẽ đóng tài khoản ngay lập tức và không thể hoàn tác. Dữ liệu định danh sẽ được ẩn danh hóa và mọi phiên đăng nhập bị thu hồi. Các quy tắc bảo vệ quản trị viên cuối cùng vẫn được áp dụng.')}
        </p>
        <form className="mt-4 grid gap-4" onSubmit={handleCloseAccount}>
          <label className="flex items-start gap-3 text-sm text-ink" htmlFor="close-account-confirm">
            <input
              id="close-account-confirm"
              name="closureConfirmed"
              className="mt-1 size-4 accent-teal-700"
              type="checkbox"
              checked={closureConfirmed}
              onChange={(event) => setClosureConfirmed(event.target.checked)}
              disabled={busy}
            />
            <span>{t('Tôi hiểu thao tác này là vĩnh viễn và không thể hủy bỏ.')}</span>
          </label>
          <label className="field" htmlFor="close-account-password">
            <span>{t('Mật khẩu hiện tại')}</span>
            <Input
              id="close-account-password"
              name="currentPassword"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              required
              disabled={busy}
            />
          </label>
          <div>
            <Button variant="danger" type="submit" disabled={busy || !closureConfirmed || !currentPassword}>
              {busy ? t('Đang đóng tài khoản…') : t('Đóng tài khoản của tôi')}
            </Button>
          </div>
        </form>
      </section>
    </Card>
    </div>
  );
}
