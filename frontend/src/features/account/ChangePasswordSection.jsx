import { useRef, useState } from 'react';
import { useAuth } from '../../auth/AuthProvider.jsx';
import { firstInvalidField, getValidationSummary, validatePasswordChangeForm } from '../../auth/form-validation.js';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import { FieldValidationMessage, FormValidationSummary } from '../../components/FormValidationMessages.jsx';
import Button from '../../components/ui/button.jsx';
import Input from '../../components/ui/input.jsx';
import { t } from '../../i18n/locale.js';

const EMPTY = Object.freeze({ currentPassword: '', newPassword: '', confirmPassword: '' });
const FIELDS = Object.freeze([
  { name: 'currentPassword', label: t('Mật khẩu hiện tại'), autoComplete: 'current-password' },
  { name: 'newPassword', label: t('Mật khẩu mới'), autoComplete: 'new-password', help: t('Từ 15 đến 128 ký tự Unicode. Máy chủ áp dụng đầy đủ chính sách mật khẩu.') },
  { name: 'confirmPassword', label: t('Xác nhận mật khẩu mới'), autoComplete: 'new-password' },
]);

/** A signed-in person changes their password; this browser stays signed in and every other one is signed out. */
export default function ChangePasswordSection() {
  const { changePassword } = useAuth();
  const [form, setForm] = useState(EMPTY);
  const [fieldErrors, setFieldErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  const submitting = useRef(false);

  function change(name, value) {
    const next = { ...form, [name]: value };
    setForm(next);
    setError(null);
    setDone(false);
    if (Object.keys(fieldErrors).length > 0) setFieldErrors(validatePasswordChangeForm(next));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting.current) return;
    const { elements } = event.currentTarget;
    const errors = validatePasswordChangeForm(form);
    setFieldErrors(errors);
    setError(null);
    setDone(false);
    if (Object.keys(errors).length > 0) {
      elements[firstInvalidField(errors, FIELDS.map((field) => field.name))]?.focus();
      return;
    }
    submitting.current = true;
    setBusy(true);
    try {
      await changePassword({ currentPassword: form.currentPassword, newPassword: form.newPassword });
      setForm(EMPTY);
      setDone(true);
    } catch (requestError) {
      setError(requestError);
      setForm((current) => ({ ...current, currentPassword: '' }));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 border-t border-hairline pt-6" aria-labelledby="change-password-title">
      <h2 id="change-password-title" className="mt-0">{t('Đổi mật khẩu')}</h2>
      <p className="muted-copy mt-1 mb-4 text-sm">{t('Sau khi đổi, các thiết bị khác bị đăng xuất, thiết bị này vẫn đăng nhập. Hệ thống gửi email báo cho bạn nếu máy chủ đã bật gửi email.')}</p>
      <CanonicalErrorAlert error={error} />
      {done && <p className="notice mb-4" role="status">{t('Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.')}</p>}
      <form className="grid gap-4" onSubmit={handleSubmit} noValidate aria-busy={busy}>
        <FormValidationSummary message={getValidationSummary(fieldErrors)} errors={fieldErrors} id="change-password-summary" />
        {FIELDS.map(({ name, label, autoComplete, help }) => {
          const helpId = help ? `change-password-${name}-help` : '';
          const errorId = fieldErrors[name] ? `change-password-${name}-error` : '';
          return (
            <label key={name} className="field" htmlFor={`change-password-${name}`}>
              <span>{label}</span>
              <Input
                id={`change-password-${name}`}
                name={name}
                type="password"
                autoComplete={autoComplete}
                value={form[name]}
                onChange={(event) => change(name, event.target.value)}
                required
                disabled={busy}
                aria-invalid={Boolean(fieldErrors[name])}
                aria-describedby={[helpId, errorId].filter(Boolean).join(' ') || undefined}
              />
              {help && <small id={helpId}>{help}</small>}
              <FieldValidationMessage id={errorId || undefined}>{fieldErrors[name]}</FieldValidationMessage>
            </label>
          );
        })}
        <div><Button type="submit" disabled={busy}>{busy ? t('Đang lưu…') : t('Đổi mật khẩu')}</Button></div>
      </form>
    </section>
  );
}
