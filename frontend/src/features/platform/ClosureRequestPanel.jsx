import { useCallback, useState } from 'react';
import { listClosureSuccessors, previewAccountClosure, requestAccountClosure } from '../../api/platform-admin.js';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import Button from '../../components/ui/button.jsx';
import Input from '../../components/ui/input.jsx';
import StatusNotice from '../../components/ui/status-notice.jsx';
import { intlLocale, t } from '../../i18n/locale.js';
import ClosureEffects from '../account/ClosureEffects.jsx';
import { closureBlockers } from '../account/closure-model.js';
import { useClosurePreview } from '../account/useClosurePreview.js';
import GroupSuccessorPicker from '../community/GroupSuccessorPicker.jsx';
import Toast from '../../components/ui/toast.jsx';

/** One Platform Admin asks for an account to be closed; nothing changes until another one confirms. */
export default function ClosureRequestPanel({ user, version = 0, onChanged }) {
  const load = useCallback((options) => previewAccountClosure(user.userPublicId, options), [user.userPublicId]);
  const { preview, error: previewError, reload } = useClosurePreview(load, version);
  const loadSuccessors = useCallback((options) => listClosureSuccessors(user.userPublicId, options), [user.userPublicId]);
  // null until every group this account alone owns has a new owner.
  const [successors, setSuccessors] = useState(null);
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');

  const waiting = preview?.waitingRequest;
  const canAsk = preview && !waiting && closureBlockers(preview).length === 0;
  const ready = Boolean(successors && reason.trim() && password);

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      await requestAccountClosure(user.userPublicId, { reason: reason.trim(), stepUpPassword: password, communityOwnerSuccessors: successors });
      setReason('');
      setNotice(t('Đã gửi đề nghị đóng tài khoản. Tài khoản chỉ đóng khi một Quản trị viên nền tảng khác xác nhận.'));
      onChanged();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPassword('');
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3 rounded-xl border border-hairline bg-surface p-4">
      <div>
        <h3 className="text-base font-semibold">{t('Đề nghị đóng tài khoản')}</h3>
        <p className="mt-1 text-sm text-muted">{t('Đóng tài khoản không lấy lại được, nên cần hai người: bạn đề nghị, một Quản trị viên nền tảng khác xác nhận trong 7 ngày.')}</p>
      </div>
      <CanonicalErrorAlert error={previewError} onRetry={reload} />
      {!preview && !previewError && <p className="text-sm text-muted" role="status" data-loading>{t('Đang kiểm tra những gì sẽ thay đổi…')}</p>}
      <CanonicalErrorAlert error={error} />
      {notice && <Toast>{notice}</Toast>}
      {waiting && (
        <StatusNotice variant="info" title={t('Đang chờ xác nhận')}>
          {t('{name} đã đề nghị đóng tài khoản này. Hết hạn {date}. Xem ở mục "Quyền nền tảng" bên dưới.', { name: waiting.requesterName, date: new Date(waiting.expiresAt).toLocaleDateString(intlLocale()) })}
        </StatusNotice>
      )}
      {preview && <ClosureEffects preview={preview} />}
      {canAsk && (
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={handleSubmit} aria-busy={busy}>
          <GroupSuccessorPicker load={loadSuccessors} disabled={busy} onChange={setSuccessors} description={t('Tài khoản này là chủ duy nhất của các nhóm dưới đây. Mỗi nhóm cần một thành viên tiếp quản trước khi đóng tài khoản.')} />
          <label className="field"><span>{t('Lý do')}</span><Input required name="closure_request_reason" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} disabled={busy} /></label>
          <label className="field"><span>{t('Mật khẩu của bạn')}</span><Input required name="closure_request_password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} /></label>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
            <Button type="submit" variant="danger" disabled={busy || !ready}>{busy ? t('Đang gửi…') : t('Gửi đề nghị đóng tài khoản')}</Button>
            {!ready && !busy && <span className="text-sm text-muted">{successors ? t('Nhập lý do và mật khẩu để bấm được.') : t('Chọn chủ mới cho từng nhóm, rồi nhập lý do và mật khẩu.')}</span>}
          </div>
        </form>
      )}
    </div>
  );
}
