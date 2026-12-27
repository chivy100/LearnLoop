import { Link, NavLink, Outlet } from 'react-router-dom';
import { LayoutDashboard } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider.jsx';
import SessionRecoveryNotice from './SessionRecoveryNotice.jsx';
import SkipLink from './SkipLink.jsx';
import BrandLogo from './BrandLogo.jsx';
import { buttonStyles } from './ui/button.jsx';
import DisplayPrefs from './ui/display-prefs.jsx';
import { t } from '../i18n/locale.js';

/**
 * Cohesive public shell for Market Intelligence and Community routes.
 * Applies bespoke brand logo, unified responsive gutters, theme toggle, and clean single-row navigation.
 */
export default function PublicShell() {
  const { status } = useAuth();
  const isAuthenticated = status === 'authenticated';
  return (
    <div className="public-frame">
      <SkipLink />
      <header className="public-header">
        <div className="ll-container public-header-inner">
          <Link to={isAuthenticated ? '/app' : '/market/jobs'} aria-label={t('Trang chủ LearnLoop')} className="no-underline">
            <BrandLogo />
          </Link>

          <nav className="public-nav" aria-label={t('Điều hướng công khai')}>
            <NavLink to="/market/jobs">{t('Việc làm IT')}</NavLink>
            <NavLink to="/market/reports">{t('Báo cáo thị trường')}</NavLink>
            <NavLink to="/market/taxonomy">{t('Từ điển kỹ năng')}</NavLink>
            <NavLink to="/community">{t('Cộng đồng')}</NavLink>
          </nav>

          <div className="public-header-actions">
            <DisplayPrefs />
            {isAuthenticated ? (
              <Link className={buttonStyles({ variant: 'primary' })} to="/app" aria-label={t('Không gian làm việc')}>
                <LayoutDashboard size={18} aria-hidden="true" className="ll-header-app-icon" />
                <span className="ll-header-app-label">{t('Không gian làm việc')}</span>
              </Link>
            ) : status !== 'recovery' && (
              <Link className={buttonStyles({ variant: 'primary' })} to="/login">
                {t('Đăng nhập')}
              </Link>
            )}
          </div>
        </div>
      </header>
      <main id="noi-dung" tabIndex={-1} className="ll-container ll-public-main">
        {status === 'recovery' && <div className="mb-4"><SessionRecoveryNotice /></div>}
        <Outlet />
      </main>
      <div id="ll-onboarding-inline-slot" className="ll-container pb-6 empty:hidden" />
    </div>
  );
}
