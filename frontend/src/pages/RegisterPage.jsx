import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider.jsx';
import { firstInvalidField, getValidationSummary, validateRegistrationForm } from '../auth/form-validation.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import { FieldValidationMessage, FormValidationSummary } from '../components/FormValidationMessages.jsx';
import Button, { buttonStyles } from '../components/ui/button.jsx';
import Input from '../components/ui/input.jsx';
import { Card } from '../components/ui/card.jsx';
import { t } from '../i18n/locale.js';

export default function RegisterPage() {
  const { register } = useAuth();
  const [form, setForm] = useState({ displayName: '', email: '', password: '' });
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [emailFailed, setEmailFailed] = useState(false);
  const [emailQueued, setEmailQueued] = useState(false);
  const submitting = useRef(false);

  function update(key, value) {
    const next = { ...form, [key]: value, confirmPassword };
    setForm((current) => ({ ...current, [key]: value }));
    setError(null);
    if (Object.keys(fieldErrors).length > 0) setFieldErrors(validateRegistrationForm(next));
  }

  function updateConfirmPassword(value) {
    setConfirmPassword(value);
    setError(null);
    if (Object.keys(fieldErrors).length > 0) setFieldErrors(validateRegistrationForm({ ...form, confirmPassword: value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting.current) return;
    setError(null);
    const values = { ...form, confirmPassword };
    const errors = validateRegistrationForm(values);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      const first = firstInvalidField(errors, ['displayName', 'email', 'password', 'confirmPassword']);
      if (first) event.currentTarget.elements[first]?.focus();
      return;
    }
    setFieldErrors({});
    submitting.current = true;
    setBusy(true);
    try {
      const result = await register({ displayName: form.displayName.trim(), email: form.email.trim(), password: form.password });
      setEmailFailed(result?.verificationEmail === 'failed');
      setEmailQueued(result?.verificationEmail === 'queued');
      setSubmitted(true);
    } catch (submitError) {
      setError(submitError);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (submitted) {
    return (
      <Card className="auth-card" aria-labelledby="register-success-title">
        <p className="eyebrow">{t('Đã gửi yêu cầu đăng ký')}</p>
        <h1 id="register-success-title" className="font-editorial">{emailFailed ? t('Chưa gửi được email xác minh') : t('Kiểm tra email của bạn')}</h1>
        <p className="notice mt-3 mb-5" role={emailFailed ? 'alert' : 'status'}>
          {emailFailed
            ? t('Tài khoản đã được tạo nhưng hệ thống chưa gửi được email xác minh. Hãy sang bước tiếp theo và yêu cầu gửi lại sau ít phút.')
            : emailQueued
              ? t('Nếu email này chưa có tài khoản, thư xác minh đang được gửi và có thể mất vài phút. Hãy mở liên kết trong thư trước khi đăng nhập. Nếu bạn đã có tài khoản, hãy đăng nhập hoặc đặt lại mật khẩu.')
              : t('Nếu yêu cầu đăng ký được chấp nhận, hãy mở liên kết xác minh được gửi tới email trước khi đăng nhập.')}
        </p>
        <Link className={`${buttonStyles({ variant: 'primary', wide: true })} button-wide`} to="/verify-email">
          {t('Tiếp tục xác minh email')}
        </Link>
      </Card>
    );
  }

  return (
    <Card className="auth-card" aria-labelledby="register-title">
      <p className="eyebrow">{t('Tài khoản người học')}</p>
      <h1 id="register-title" className="font-editorial">{t('Tạo tài khoản mới')}</h1>
      <p className="muted-copy text-sm">{t('Tài khoản mới ở trạng thái chờ xác minh email. Vai trò quản trị không thể tự đăng ký.')}</p>
      <CanonicalErrorAlert error={error} message={typeof error === 'string' ? error : undefined} />
      <form onSubmit={handleSubmit} noValidate aria-busy={busy}>
        <FormValidationSummary
          message={getValidationSummary(fieldErrors, { allRequiredEmpty: !form.displayName.trim() && !form.email.trim() && !form.password.trim() && !confirmPassword.trim() })}
          errors={fieldErrors}
          id="register-validation-summary"
        />
        <label className="field" htmlFor="register-name">
          <span>{t('Họ và tên')}</span>
          <Input id="register-name" name="displayName" autoComplete="name" maxLength={120} value={form.displayName} onChange={(event) => update('displayName', event.target.value)} required aria-invalid={Boolean(fieldErrors.displayName)} aria-describedby={fieldErrors.displayName ? 'register-name-error' : undefined} />
          <FieldValidationMessage id="register-name-error">{fieldErrors.displayName}</FieldValidationMessage>
        </label>
        <label className="field" htmlFor="register-email">
          <span>Email</span>
          <Input id="register-email" name="email" autoComplete="email" type="email" maxLength={255} value={form.email} onChange={(event) => update('email', event.target.value)} required aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? 'register-email-error' : undefined} />
          <FieldValidationMessage id="register-email-error">{fieldErrors.email}</FieldValidationMessage>
        </label>
        <label className="field" htmlFor="register-password">
          <span>{t('Mật khẩu')}</span>
          <Input id="register-password" name="password" autoComplete="new-password" type={showPassword ? 'text' : 'password'} value={form.password} onChange={(event) => update('password', event.target.value)} required aria-invalid={Boolean(fieldErrors.password)} aria-describedby={`register-password-help${fieldErrors.password ? ' register-password-error' : ''}`} />
          <small id="register-password-help">{t('Từ 15 đến 128 ký tự Unicode. Máy chủ sẽ kiểm tra đầy đủ chính sách mật khẩu.')}</small>
          <FieldValidationMessage id="register-password-error">{fieldErrors.password}</FieldValidationMessage>
        </label>
        <label className="field" htmlFor="register-confirm-password">
          <span>{t('Xác nhận mật khẩu')}</span>
          <Input id="register-confirm-password" name="confirmPassword" autoComplete="new-password" type={showPassword ? 'text' : 'password'} value={confirmPassword} onChange={(event) => updateConfirmPassword(event.target.value)} required aria-invalid={Boolean(fieldErrors.confirmPassword)} aria-describedby={fieldErrors.confirmPassword ? 'register-confirm-password-error' : undefined} />
          <FieldValidationMessage id="register-confirm-password-error">{fieldErrors.confirmPassword}</FieldValidationMessage>
        </label>
        <button className="text-button inline-flex items-center gap-2" type="button" aria-pressed={showPassword} onClick={() => setShowPassword((visible) => !visible)}>
          {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
          {showPassword ? t('Ẩn mật khẩu') : t('Hiện mật khẩu')}
        </button>
        <Button type="submit" disabled={busy} className="button-wide">
          {busy ? t('Đang gửi…') : t('Tạo tài khoản')}
        </Button>
      </form>
      <p className="fine-print">{t('Đã có tài khoản?')}{' '}<Link to="/login">{t('Đăng nhập')}</Link>.</p>
    </Card>
  );
}
