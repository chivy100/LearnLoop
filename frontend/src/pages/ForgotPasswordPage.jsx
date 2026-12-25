import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { authApi } from '../api/auth.js';
import { firstInvalidField, getValidationSummary, validateEmailOnlyForm } from '../auth/form-validation.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import { FieldValidationMessage, FormValidationSummary } from '../components/FormValidationMessages.jsx';
import Button from '../components/ui/button.jsx';
import Input from '../components/ui/input.jsx';
import { Card } from '../components/ui/card.jsx';
import { t } from '../i18n/locale.js';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const submitting = useRef(false);

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting.current) return;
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
    setBusy(true);
    try {
      await authApi.requestPasswordReset(email.trim());
      setSubmitted(true);
    } catch (requestError) {
      setError(requestError);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <Card className="auth-card" aria-labelledby="forgot-title">
      <p className="eyebrow">{t('Khôi phục tài khoản')}</p>
      <h1 id="forgot-title" className="font-editorial">{t('Đặt lại mật khẩu')}</h1>
      <p className="muted-copy text-sm">{t('Nhập địa chỉ email gắn với tài khoản LearnLoop của bạn.')}</p>
      <CanonicalErrorAlert error={error} />
      {submitted ? (
        <p className="notice mt-4" role="status">
          {t('Nếu có tài khoản hợp lệ khớp với địa chỉ này, hướng dẫn đặt lại mật khẩu sẽ được gửi qua email.')}
        </p>
      ) : (
        <form onSubmit={handleSubmit} noValidate aria-busy={busy}>
          <FormValidationSummary message={getValidationSummary(fieldErrors)} errors={fieldErrors} id="forgot-validation-summary" />
          <label className="field" htmlFor="forgot-email">
            <span>Email</span>
            <Input
              id="forgot-email"
              name="email"
              autoComplete="email"
              type="email"
              maxLength={255}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setError(null);
                if (Object.keys(fieldErrors).length) setFieldErrors(validateEmailOnlyForm({ email: event.target.value }));
              }}
              required
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? 'forgot-email-error' : undefined}
            />
            <FieldValidationMessage id="forgot-email-error">{fieldErrors.email}</FieldValidationMessage>
          </label>
          <Button type="submit" disabled={busy} className="button-wide">
            {busy ? t('Đang gửi…') : t('Gửi hướng dẫn đặt lại mật khẩu')}
          </Button>
        </form>
      )}
      <p className="fine-print"><Link to="/login">{t('Quay lại trang đăng nhập')}</Link></p>
    </Card>
  );
}
