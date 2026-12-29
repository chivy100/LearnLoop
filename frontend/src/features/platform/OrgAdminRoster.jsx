import { useCallback, useEffect, useState } from 'react';
import Button from '../../components/ui/button.jsx';
import Input from '../../components/ui/input.jsx';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import { t } from '../../i18n/locale.js';
import GroupSuccessorPicker from '../community/GroupSuccessorPicker.jsx';
import Toast from '../../components/ui/toast.jsx';

/** Current Organization Admins of one organization, and their removal by a Platform Admin. */
export default function OrgAdminRoster({ organization, listAdmins, removeAdmin, listSuccessors, onChanged }) {
  const id = organization.organizationPublicId;
  const [admins, setAdmins] = useState([]);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState('');
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [version, setVersion] = useState(0);
  // null until every internal group this person alone owns has a new owner.
  const [successors, setSuccessors] = useState(null);
  const loadSuccessors = useCallback((options) => listSuccessors(selected, { organizationId: id, ...options }), [listSuccessors, selected, id]);

  useEffect(() => {
    const controller = new AbortController();
    void listAdmins(id, { signal: controller.signal }).then(setAdmins).catch((nextError) => { if (!controller.signal.aborted) setError(nextError); });
    return () => controller.abort();
  }, [id, listAdmins, organization.activeOrgAdminCount, version]);

  async function submit(event) {
    event.preventDefault();
    if (busy || !selected || !successors || !reason.trim() || !password) return;
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      await removeAdmin(id, { userId: selected, reason: reason.trim(), stepUpPassword: password, communityOwnerSuccessors: successors });
      setSelected('');
      setReason('');
      setNotice(t('Đã gỡ quyền Quản trị tổ chức.'));
      setVersion((value) => value + 1);
      await onChanged();
    } catch (nextError) { setError(nextError); }
    finally {
      setPassword('');
      setBusy(false);
    }
  }

  return (
    <form className="grid gap-3 rounded-xl border border-hairline bg-surface p-4 sm:grid-cols-3" onSubmit={submit} aria-busy={busy}>
      <h3 className="text-base font-semibold sm:col-span-3">{t('Quản trị tổ chức hiện tại')}</h3>
      <div className="sm:col-span-3 grid gap-2">
        <CanonicalErrorAlert error={error} />
        {notice && <Toast>{notice}</Toast>}
        {admins.length === 0 ? <p className="muted-copy" role="status">{t('Tổ chức này chưa có Quản trị tổ chức.')}</p> : admins.map((admin) => (
          <label key={admin.userId} className="inline-flex items-center gap-2">
            <input type="radio" name="platform_org_admin_remove" value={admin.userId} checked={selected === admin.userId} onChange={() => { setSuccessors(null); setSelected(admin.userId); }} disabled={busy} />
            <span>{admin.displayName} ({admin.email})</span>
          </label>
        ))}
      </div>
      {admins.length > 0 && <>
        {selected && <GroupSuccessorPicker key={`${selected}:${version}`} load={loadSuccessors} disabled={busy} onChange={setSuccessors} description={t('Người này là chủ duy nhất của các nhóm nội bộ dưới đây. Mỗi nhóm cần một thành viên tiếp quản trước khi gỡ quyền.')} />}
        <label className="field"><span>{t('Lý do')}</span><Input required name="platform_org_admin_remove_reason" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} disabled={busy} /></label>
        <label className="field"><span>{t('Mật khẩu xác nhận')}</span><Input required name="platform_org_admin_remove_password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} /></label>
        <div className="flex items-end"><Button type="submit" variant="danger" wide disabled={busy || !selected || !successors || !reason.trim() || !password}>{t('Gỡ quyền quản trị')}</Button></div>
        <p className="fine-print sm:col-span-3">{t('Tổ chức đã duyệt luôn phải còn ít nhất một quản trị viên. Muốn thay người duy nhất, hãy phân công người mới trước.')}</p>
      </>}
    </form>
  );
}
