import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import ActionDialog from '../features/community/ActionDialog.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import ChangePasswordSection from '../features/account/ChangePasswordSection.jsx';
import CloseAccountSection from '../features/account/CloseAccountSection.jsx';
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
  const { logout, user } = useAuth();
  const { preference } = useTheme();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confirmingAll, setConfirmingAll] = useState(false);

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

  return (
    <div className="ll-page-reading ll-enter grid gap-4">
    <PageHeader eyebrow={t('Tài khoản')} title={t('Tài khoản và phiên đăng nhập')} titleId="account-title" />
    <Card className="content-card" aria-labelledby="account-title">
      <dl className="profile-list">
        <div><dt>{t('Họ và tên')}</dt><dd>{user?.displayName || t('Người học')}</dd></div>
        <div><dt>Email</dt><dd>{user?.email || t('Không có dữ liệu')}<small className="muted-copy block text-sm font-normal">{t('Chưa hỗ trợ đổi email.')}</small></dd></div>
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

      <ChangePasswordSection />

      <section className="mt-6 border-t border-hairline pt-6">
        <h2 className="mt-0">{t('Quản lý phiên đăng nhập')}</h2>
        <p className="muted-copy text-sm mt-1 mb-4">{t('Đăng xuất khỏi thiết bị hiện tại hoặc kết thúc toàn bộ phiên đang hoạt động.')}</p>
        <CanonicalErrorAlert error={error} />
        <div className="button-row">
          <Button variant="secondary" onClick={() => endSession(false)} disabled={busy}>{t('Đăng xuất')}</Button>
          <Button variant="danger" onClick={() => setConfirmingAll(true)} disabled={busy}>{t('Đăng xuất trên mọi thiết bị')}</Button>
        </div>
        {confirmingAll && (
          <ActionDialog
            danger
            title={t('Đăng xuất trên mọi thiết bị?')}
            description={t('Mọi phiên đăng nhập của bạn, kể cả phiên này, sẽ kết thúc. Bạn cần đăng nhập lại trên từng thiết bị.')}
            confirmLabel={t('Đăng xuất tất cả')}
            onConfirm={() => endSession(true)}
            onClose={() => setConfirmingAll(false)}
          />
        )}
      </section>

      <CloseAccountSection />
    </Card>
    </div>
  );
}
