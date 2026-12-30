import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { authApi } from '../../api/auth.js';
import { useAuth } from '../../auth/AuthProvider.jsx';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import Button from '../../components/ui/button.jsx';
import Input from '../../components/ui/input.jsx';
import { t } from '../../i18n/locale.js';
import ClosureEffects from './ClosureEffects.jsx';
import { closureBlockers } from './closure-model.js';
import { useClosurePreview } from './useClosurePreview.js';

/** The owner closes their own account, after seeing what that does. */
export default function CloseAccountSection() {
  const { closeAccount } = useAuth();
  const navigate = useNavigate();
  const { preview, error: previewError, reload } = useClosurePreview(authApi.closurePreview);
  const [confirmed, setConfirmed] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const blocked = preview ? closureBlockers(preview, { self: true }).length > 0 : true;

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy || blocked || !confirmed || !password) return;
    setBusy(true);
    setError(null);
    try {
      await closeAccount(password);
      navigate('/login', { replace: true, state: { message: t('Tài khoản của bạn đã được đóng.') } });
    } catch (requestError) {
      setError(requestError);
      // Something may have changed since the page was opened, such as a new group to hand over.
      reload();
    } finally {
      setPassword('');
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 grid gap-4 border-t border-hairline pt-6" aria-labelledby="close-account-title">
      <div>
        <h2 id="close-account-title" className="mt-0 text-danger">{t('Đóng tài khoản')}</h2>
        <p className="muted-copy mt-1 text-sm">{t('Tài khoản đóng ngay lập tức và không thể hoàn tác.')}</p>
      </div>
      <CanonicalErrorAlert error={previewError} onRetry={reload} />
      {!preview && !previewError && <p className="text-sm text-muted" role="status" data-loading>{t('Đang kiểm tra những gì sẽ thay đổi…')}</p>}
      {preview && <ClosureEffects preview={preview} self />}
      <CanonicalErrorAlert error={error} />
      {preview && !blocked && (
        <form className="grid gap-4" onSubmit={handleSubmit} aria-busy={busy}>
          <label className="flex items-start gap-3 text-sm text-ink" htmlFor="close-account-confirm">
            <input
              id="close-account-confirm"
              name="closureConfirmed"
              className="mt-1 size-4 accent-teal-700"
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
              required
              disabled={busy}
            />
            <span>{t('Tôi hiểu thao tác này là vĩnh viễn và không thể hủy bỏ.')}</span>
          </label>
          <label className="field" htmlFor="close-account-password">
            <span>{t('Mật khẩu hiện tại để đóng tài khoản')}</span>
            <Input
              id="close-account-password"
              name="closeAccountPassword"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              disabled={busy}
            />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="danger" type="submit" disabled={busy || !confirmed || !password}>
              {busy ? t('Đang đóng tài khoản…') : t('Đóng tài khoản của tôi')}
            </Button>
            {!busy && (!confirmed || !password) && <span className="text-sm text-muted">{t('Hãy đánh dấu ô xác nhận và nhập mật khẩu trước.')}</span>}
          </div>
        </form>
      )}
    </section>
  );
}
