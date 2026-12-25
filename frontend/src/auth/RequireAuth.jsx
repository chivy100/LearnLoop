import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from './AuthProvider.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import { t } from '../i18n/locale.js';

export function LoadingState({ label = t('Đang kiểm tra phiên đăng nhập…') }) {
  return <main className="center-state" aria-live="polite"><span className="spinner" aria-hidden="true" />{label}</main>;
}

export function SessionRecoveryState() {
  const { message, retrySessionRecovery } = useAuth();
  return (
    <main className="center-state" aria-labelledby="recovery-title">
      <Card className="state-card">
        <h1 id="recovery-title">{t('Cần kiểm tra lại phiên đăng nhập')}</h1>
        <p>{message || t('Chưa thể kiểm tra phiên đăng nhập.')}</p>
        <Button type="button" onClick={retrySessionRecovery}>{t('Thử lại')}</Button>
      </Card>
    </main>
  );
}

export default function RequireAuth() {
  const session = useAuth();
  const location = useLocation();
  if (session.status === 'initializing') return <LoadingState />;
  if (session.status === 'recovery') return <SessionRecoveryState />;
  if (session.status === 'suspended') {
    return <Navigate to="/account-suspended" replace />;
  }
  if (session.status !== 'authenticated') {
    return <Navigate to="/login" replace state={session.signedOut ? null : { from: location.pathname }} />;
  }
  return <Outlet />;
}
