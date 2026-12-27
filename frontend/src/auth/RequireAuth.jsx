import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from './AuthProvider.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import { recoveryText } from '../components/SessionRecoveryNotice.jsx';
import { t } from '../i18n/locale.js';

export function LoadingState({ label = t('Đang kiểm tra phiên đăng nhập…') }) {
  return <main className="center-state" aria-live="polite"><span className="spinner" aria-hidden="true" />{label}</main>;
}

export function SessionRecoveryState() {
  const { retrySessionRecovery, tooManyRequests } = useAuth();
  const { title, body } = recoveryText(tooManyRequests);
  return (
    <main className="center-state" aria-labelledby="recovery-title">
      <Card className="state-card">
        <h1 id="recovery-title">{title}</h1>
        <p>{body}</p>
        <Button type="button" className="mt-4" onClick={retrySessionRecovery}>{t('Thử lại ngay')}</Button>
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
