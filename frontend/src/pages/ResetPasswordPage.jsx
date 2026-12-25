import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../api/auth.js';
import { firstInvalidField, getValidationSummary, validatePasswordResetForm } from '../auth/form-validation.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import { FieldValidationMessage, FormValidationSummary } from '../components/FormValidationMessages.jsx';
import Button, { buttonStyles } from '../components/ui/button.jsx';
import Input from '../components/ui/input.jsx';
import { Card } from '../components/ui/card.jsx';
import { t } from '../i18n/locale.js';

export default function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token') || '';
  const tokenRef = useRef(token);
  const tokenHandled = useRef(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [complete, setComplete] = useState(false);
  const submitting = useRef(false);

  useEffect(() => {
    if (!token || tokenHandled.current) return;
    tokenHandled.current = true;
    navigate('/reset-password', { replace: true });
  }, [token, navigate]);

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting.current) return;
    setError(null);
    const errors = validatePasswordResetForm({ newPassword: password, confirmPassword });
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      const first = firstInvalidField(errors, ['newPassword', 'confirmPassword']);
      if (first) event.currentTarget.elements[first]?.focus();
      return;
    }
    if (!tokenRef.current) {
      setError(t('Liên kết đặt lại mật khẩu thiếu mã xác thực. Vui lòng yêu cầu liên kết mới.'));
      return;
    }
    setFieldErrors({});
    submitting.current = true;
    setBusy(true);
    try {
      await authApi.confirmPasswordReset({ token: tokenRef.current, newPassword: password });
      setComplete(true);
      setPassword('');
      setConfirmPassword('');
      tokenRef.current = '';
    } catch (resetError) {
      setError(resetError);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <Card className="auth-card" aria-labelledby="reset-title">
      <p className="eyebrow">{t('Khôi phục tài khoản')}</p>
      <h1 id="reset-title" className="font-editorial">{t('Chọn mật khẩu mới')}</h1>
      <CanonicalErrorAlert error={error} message={typeof error === 'string' ? error : undefined} />
      {complete ? (
        <>
          <p className="notice mt-4 mb-5" role="status">{t('Mật khẩu đã được đặt lại thành công. Vui lòng đăng nhập bằng mật khẩu mới.')}</p>
          <Link className={`${buttonStyles({ variant: 'primary', wide: true })} button-wide`} to="/login">{t('Tiếp tục đăng nhập')}</Link>
        </>
      ) : (
        <form onSubmit={handleSubmit} noValidate aria-busy={busy}>
          <FormValidationSummary message={getValidationSummary(fieldErrors)} errors={fieldErrors} id="reset-validation-summary" />
          <label className="field" htmlFor="reset-new-password">
            <span>{t('Mật khẩu mới')}</span>
            <Input
              id="reset-new-password"
              name="newPassword"
              autoComplete="new-password"
              type="password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setError(null);
                if (Object.keys(fieldErrors).length) setFieldErrors(validatePasswordResetForm({ newPassword: event.target.value, confirmPassword }));
              }}
              required
              aria-invalid={Boolean(fieldErrors.newPassword)}
              aria-describedby={`reset-password-help${fieldErrors.newPassword ? ' reset-password-error' : ''}`}
            />
            <small id="reset-password-help">{t('Từ 15 đến 128 ký tự Unicode. Máy chủ áp dụng đầy đủ chính sách mật khẩu.')}</small>
            <FieldValidationMessage id="reset-password-error">{fieldErrors.newPassword}</FieldValidationMessage>
          </label>
          <label className="field" htmlFor="reset-confirm-password">
            <span>{t('Xác nhận mật khẩu mới')}</span>
            <Input
              id="reset-confirm-password"
              name="confirmPassword"
              autoComplete="new-password"
              type="password"
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                setError(null);
                if (Object.keys(fieldErrors).length) setFieldErrors(validatePasswordResetForm({ newPassword: password, confirmPassword: event.target.value }));
              }}
              required
              aria-invalid={Boolean(fieldErrors.confirmPassword)}
              aria-describedby={fieldErrors.confirmPassword ? 'reset-confirm-password-error' : undefined}
            />
            <FieldValidationMessage id="reset-confirm-password-error">{fieldErrors.confirmPassword}</FieldValidationMessage>
          </label>
          <Button type="submit" disabled={busy} className="button-wide">
            {busy ? t('Đang lưu…') : t('Cập nhật mật khẩu mới')}
          </Button>
        </form>
      )}
      <p className="fine-print"><Link to="/forgot-password">{t('Yêu cầu liên kết đặt lại mới')}</Link></p>
    </Card>
  );
}
