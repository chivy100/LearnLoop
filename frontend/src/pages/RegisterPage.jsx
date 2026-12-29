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
      await register({ displayName: form.displayName.trim(), email: form.email.trim(), password: form.password });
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
        <h1 id="register-success-title" className="font-editorial">{t('Kiểm tra email của bạn')}</h1>
        <p className="notice mt-3 mb-3" role="status">
          {t('Một thư đang được gửi tới địa chỉ bạn vừa nhập và có thể mất vài phút. Hãy mở liên kết trong thư trước khi đăng nhập.')}
        </p>
        <p className="muted-copy mb-5 text-sm">
          {t('Nếu địa chỉ này đã được đăng ký trước đó, thư sẽ chứa liên kết đặt mật khẩu mới thay cho liên kết xác minh.')}
        </p>
        <Link className={`${buttonStyles({ variant: 'primary', wide: true })} button-wide`} to="/verify-email">
          {t('Tiếp tục xác minh email')}
        </Link>
      </Card>
    );
  }

  return (
    <Card className="auth-card" aria-labelledby="register-title">
      <p className="eyebrow">{t('Tài khoản cá nhân')}</p>
      <h1 id="register-title" className="font-editorial">{t('Tạo tài khoản mới')}</h1>
      <p className="muted-copy text-sm">{t('Bạn sẽ có tài khoản cá nhân để học, sau khi xác minh email. Vai trò giảng viên, tuyển dụng hay quản trị do tổ chức hoặc nền tảng cấp thêm.')}</p>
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
