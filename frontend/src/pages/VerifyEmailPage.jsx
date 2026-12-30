import { useEffect, useReducer, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../api/auth.js';
import { firstInvalidField, getValidationSummary, validateEmailOnlyForm } from '../auth/form-validation.js';
import { initialResendRequestState, resendRequestReducer } from '../auth/resend-request-state.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import { FieldValidationMessage, FormValidationSummary } from '../components/FormValidationMessages.jsx';
import Button, { buttonStyles } from '../components/ui/button.jsx';
import Input from '../components/ui/input.jsx';
import { Card } from '../components/ui/card.jsx';
import { t } from '../i18n/locale.js';

export default function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const tokenFromUrl = searchParams.get('token') || '';
  const attemptedToken = useRef(null);
  const mounted = useRef(true);
  const [status, setStatus] = useState(tokenFromUrl ? 'verifying' : 'ready');
  const [error, setError] = useState(null);
  const [email, setEmail] = useState('');
  const [resendState, dispatchResend] = useReducer(resendRequestReducer, initialResendRequestState);
  const [fieldErrors, setFieldErrors] = useState({});
  const submitting = useRef(false);
  const resendRequestId = useRef(0);
  const busy = resendState.status === 'pending';

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!tokenFromUrl || attemptedToken.current === tokenFromUrl) return;
    attemptedToken.current = tokenFromUrl;
    navigate('/verify-email', { replace: true });
    authApi.verifyEmail(tokenFromUrl)
      .then(() => { if (mounted.current) setStatus('verified'); })
      .catch((verificationError) => {
        if (mounted.current) {
          setError(verificationError);
          setStatus('failed');
        }
      });
  }, [tokenFromUrl, navigate]);

  async function resend(event) {
    event.preventDefault();
    if (submitting.current) return;
    const requestId = ++resendRequestId.current;
    dispatchResend({ type: 'attempt', requestId });
    setError(null);
    const errors = validateEmailOnlyForm({ email });
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      const first = firstInvalidField(errors, ['email']);
      if (first) event.currentTarget.elements[first]?.focus();
      return;
    }
    setFieldErrors({});
    submitting.current = true;
    dispatchResend({ type: 'pending', requestId });
    try {
      await authApi.resendVerification(email.trim());
      if (mounted.current) dispatchResend({
        type: 'succeeded',
        requestId,
        message: t('Nếu địa chỉ này đang chờ xác minh, hệ thống sẽ gửi lại thư chứa liên kết xác minh hoặc liên kết đặt mật khẩu. Nếu chưa thấy thư, hãy chờ ít nhất một phút rồi yêu cầu lại.'),
      });
    } catch (resendError) {
      if (mounted.current) dispatchResend({ type: 'failed', requestId, error: resendError });
    } finally {
      if (resendRequestId.current === requestId) submitting.current = false;
    }
  }

  return (
    <Card className="auth-card" aria-labelledby="verify-title">
      <p className="eyebrow">{t('Xác minh email')}</p>
      <h1 id="verify-title" className="font-editorial">{t('Xác minh tài khoản')}</h1>
      {status === 'verifying' && <p className="notice mt-3" role="status" data-loading>{t('Đang kiểm tra liên kết xác minh…')}</p>}
      {status === 'verified' && <p className="notice mt-3" role="status">{t('Email đã được xác minh. Bạn có thể đăng nhập ngay bây giờ.')}</p>}
      {status === 'ready' && <p className="muted-copy text-sm">{t('Mở liên kết dùng một lần đã gửi tới email của bạn, hoặc yêu cầu gửi lại bên dưới.')}</p>}
      <CanonicalErrorAlert error={resendState.error || error} />
      {status === 'verified' ? (
        <Link className={`${buttonStyles({ variant: 'primary', wide: true })} button-wide mt-4`} to="/login">{t('Tiếp tục đăng nhập')}</Link>
      ) : (
        <>
          <form onSubmit={resend} noValidate aria-busy={busy}>
            <FormValidationSummary message={getValidationSummary(fieldErrors)} errors={fieldErrors} id="verify-validation-summary" />
            <label className="field" htmlFor="verify-email-address">
              <span>{t('Email cần gửi lại liên kết xác minh')}</span>
              <Input
                id="verify-email-address"
                name="email"
                autoComplete="email"
                type="email"
                maxLength={255}
                value={email}
                onChange={(event) => {
                  const nextRequestId = ++resendRequestId.current;
                  submitting.current = false;
                  dispatchResend({ type: 'attempt', requestId: nextRequestId });
                  setEmail(event.target.value);
                  setError(null);
                  if (Object.keys(fieldErrors).length) setFieldErrors(validateEmailOnlyForm({ email: event.target.value }));
                }}
                required
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={fieldErrors.email ? 'verify-email-error' : undefined}
              />
              <FieldValidationMessage id="verify-email-error">{fieldErrors.email}</FieldValidationMessage>
            </label>
            <Button variant="secondary" type="submit" disabled={busy} className="button-wide">
              {busy ? t('Đang gửi…') : t('Gửi lại email xác minh')}
            </Button>
          </form>
          {resendState.status === 'success' && resendState.message && <p className="notice mt-4" role="status">{resendState.message}</p>}
          <p className="fine-print"><Link to="/login">{t('Quay lại trang đăng nhập')}</Link></p>
        </>
      )}
    </Card>
  );
}
