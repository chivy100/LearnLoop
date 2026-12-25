import { useCallback, useEffect, useState } from 'react';
import Button from '../../components/ui/button.jsx';
import Input from '../../components/ui/input.jsx';
import { Card } from '../../components/ui/card.jsx';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import StatusNotice from '../../components/ui/status-notice.jsx';
import { decidePlatformRoleRequest, getPlatformGovernance, requestPlatformRole, reviewSecurityIncident } from '../../api/platform-admin.js';
import { PLATFORM_ROLE_LABELS_VI } from '../../i18n/vi.js';
import { intlLocale, t } from '../../i18n/locale.js';

const ACTION_LABELS = Object.freeze({
  grant: t('Cấp quyền'),
  revoke: t('Thu hồi quyền'),
  suspend: t('Tạm ngưng quyền'),
  resign: t('Từ nhiệm'),
});

const requestTitle = (item) => t('{action}: {role} của {name}', { action: ACTION_LABELS[item.action], role: PLATFORM_ROLE_LABELS_VI[item.roleCode], name: item.targetName });
const date = (value) => new Date(value).toLocaleDateString(intlLocale());

/** What the selected account can be asked for, given what it holds and whether it is the viewer. */
function actionsFor({ role, holds, isSelf }) {
  if (isSelf) return holds && role === 'platform_admin' ? ['resign'] : [];
  if (!holds) return ['grant'];
  return role === 'platform_admin' ? ['revoke', 'suspend'] : ['suspend'];
}

/** Who holds platform power, what is waiting for approvals or review, and the form to ask for a change. */
export default function PlatformGovernance({ selectedUser, isSelf, onChanged }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [decisionPassword, setDecisionPassword] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [form, setForm] = useState({ roleCode: 'PLATFORM_ADMIN', action: '', reason: '', evidenceRef: '', stepUpPassword: '' });

  const reload = useCallback(async () => {
    try { setView(await getPlatformGovernance()); } catch (nextError) { setError(nextError); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  async function run(work, message) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      await work();
      setNotice(message);
      setForm((current) => ({ ...current, reason: '', evidenceRef: '' }));
      setReviewNote('');
      await reload();
      await onChanged?.();
    } catch (nextError) { setError(nextError); }
    finally {
      setDecisionPassword('');
      setForm((current) => ({ ...current, stepUpPassword: '' }));
      setBusy(false);
    }
  }

  const decide = (item, decision) => run(
    () => decidePlatformRoleRequest(item.requestId, { decision, stepUpPassword: decisionPassword }),
    t('Đã ghi nhận quyết định.'),
  );

  const role = form.roleCode.toLowerCase();
  const holds = Boolean(selectedUser?.platformRoles?.includes(role));
  const actions = selectedUser ? actionsFor({ role, holds, isSelf }) : [];
  const action = actions.includes(form.action) ? form.action : actions[0];
  const canAsk = Boolean(selectedUser && action && (action !== 'grant' || selectedUser.status === 'active'));
  const needsPassword = view && (view.requests.length > 0 || view.incidents.length > 0);

  return (
    <Card className="content-card grid gap-4" aria-labelledby="platform-governance-title">
      <div>
        <h2 id="platform-governance-title" className="text-xl font-semibold">{t('Quyền nền tảng')}</h2>
        <p className="text-sm text-muted">{t('Cấp quyền cần hai phê duyệt từ hai người khác nhau, không tính người đề nghị và người được cấp. Thu hồi, tạm ngưng và từ nhiệm cần một người khác xác nhận. Không ai tự quyết định đề nghị của mình.')}</p>
      </div>
      <CanonicalErrorAlert error={error} />
      {notice && <p className="notice" role="status">{notice}</p>}
      {view && (
        <>
          <p className="text-sm">{t('{admins} Quản trị viên nền tảng · {moderators} Kiểm duyệt viên nền tảng đang hoạt động', { admins: view.activeAdmins, moderators: view.activeModerators })}</p>
          {view.escalatedReportsWaiting > 0 && (
            <StatusNotice variant="warning">{t('Báo cáo chuyển cấp đang chờ: {total}. Nghiêm trọng: {high}. Chưa có người nhận: {unclaimed}. Quá hạn: {overdue}. Quản trị viên nền tảng chỉ thấy số lượng, không xử lý nội dung.', { total: view.escalatedReportsWaiting, high: view.escalatedReportsHigh, unclaimed: view.escalatedReportsUnclaimed, overdue: view.escalatedReportsOverdue })}</StatusNotice>
          )}
          {view.activeModerators === 0 && <StatusNotice variant="warning">{t('Chưa có Kiểm duyệt viên nền tảng nào, nên báo cáo chuyển cấp không có người xử lý. Hãy đề nghị cấp quyền kiểm duyệt cho một người.')}</StatusNotice>}
          {view.activeAdmins === 2 && <StatusNotice variant="warning">{t('Khi chỉ có hai Quản trị viên nền tảng, không thể thu hồi hay tạm ngưng quyền của nhau, cũng không thể cấp quyền kiểm duyệt. Có thể đề nghị Quản trị viên thứ ba, rồi người vận hành máy chủ duyệt bằng lệnh vận hành. Một người vẫn có thể từ nhiệm nếu người kia duyệt.')}</StatusNotice>}
          {view.activeAdmins === 1 && <StatusNotice variant="warning">{t('Chỉ còn một Quản trị viên nền tảng nên không thể cấp quyền trong ứng dụng. Việc duy nhất làm được: đề nghị một Quản trị viên nền tảng thứ hai, rồi người vận hành máy chủ (không phải bạn, không phải người được cấp) duyệt bằng lệnh vận hành.')}</StatusNotice>}

          {view.requests.length === 0 ? <p className="muted-copy">{t('Không có đề nghị nào đang chờ.')}</p> : (
            <ul className="grid gap-3">
              {view.requests.map((item) => (
                <li key={item.requestId} className="rounded-xl border border-hairline p-3">
                  <p className="font-semibold">{requestTitle(item)}</p>
                  <p className="text-sm text-muted [overflow-wrap:anywhere]">{item.targetEmail} · {t('Người đề nghị: {name}', { name: item.requesterName })} · {t('Hết hạn {date}', { date: date(item.expiresAt) })}</p>
                  <p className="text-sm [overflow-wrap:anywhere]">{item.reason} ({item.evidenceRef})</p>
                  <p className="text-sm">{t('Đã có {received}/{required} phê duyệt.', { received: item.approvalsReceived, required: item.approvalsRequired })}</p>
                  {item.approvals.length > 0 && (
                    <ul className="text-sm text-muted">
                      {item.approvals.map((approval) => (
                        <li key={`${approval.approverName}-${approval.decidedAt}`}>
                          {approval.byOperator ? t('Người vận hành máy chủ') : approval.approverName}: {approval.decision === 'approve' ? t('đã duyệt') : approval.decision === 'reject' ? t('đã từ chối') : t('xin không tham gia')} ({date(approval.decidedAt)})
                        </li>
                      ))}
                    </ul>
                  )}
                  {item.needsOperator && <p className="text-sm">{t('Đang có ít hơn ba Quản trị viên nền tảng: đề nghị này phải do người vận hành máy chủ duyệt.')}</p>}
                  {item.blocked && <p className="text-sm">{t('Đề nghị này bị khóa vì không còn đủ người duyệt độc lập.')}</p>}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {item.canDecide && !item.blocked && !item.needsOperator && <Button type="button" disabled={busy || !decisionPassword} onClick={() => decide(item, 'approve')}>{t('Duyệt')}</Button>}
                    {item.canDecide && <Button type="button" variant="secondary" disabled={busy || !decisionPassword} onClick={() => decide(item, 'reject')}>{t('Từ chối')}</Button>}
                    {item.canDecide && <Button type="button" variant="ghost" disabled={busy || !decisionPassword} onClick={() => decide(item, 'recuse')}>{t('Tôi có xung đột lợi ích')}</Button>}
                    {item.mine && <Button type="button" variant="secondary" disabled={busy || !decisionPassword} onClick={() => decide(item, 'cancel')}>{t('Hủy đề nghị')}</Button>}
                    {!item.canDecide && !item.mine && <p className="text-sm text-muted">{t('Bạn không quyết định được đề nghị này: nó nói về bạn, bạn đã quyết định, hoặc bạn có xung đột lợi ích.')}</p>}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {view.incidents.length > 0 && (
            <div className="grid gap-3">
              <h3 className="text-base font-semibold">{t('Sự cố bảo mật chờ hậu kiểm')}</h3>
              <ul className="grid gap-3">
                {view.incidents.map((incident) => (
                  <li key={incident.incidentId} className="rounded-xl border border-hairline p-3 text-sm">
                    <p className="font-semibold">{incident.accountName} · {incident.incidentRef}</p>
                    <p className="[overflow-wrap:anywhere]">{incident.reason}</p>
                    <p className="text-muted">{t('Người khóa: {name} · {date}', { name: incident.openedByName, date: date(incident.openedAt) })}</p>
                    {incident.canReview
                      ? <Button type="button" variant="secondary" disabled={busy || !decisionPassword || !reviewNote.trim()} onClick={() => run(() => reviewSecurityIncident(incident.incidentId, { note: reviewNote, stepUpPassword: decisionPassword }), t('Đã ghi nhận hậu kiểm.'))}>{t('Xác nhận đã hậu kiểm')}</Button>
                      : <p className="text-muted">{t('Người khác phải hậu kiểm sự cố này.')}</p>}
                  </li>
                ))}
              </ul>
              {view.incidents.some((incident) => incident.canReview) && <label className="field">{t('Ghi chú hậu kiểm *')}<Input name="platform_governance_review" value={reviewNote} maxLength={500} onChange={(event) => setReviewNote(event.target.value)} disabled={busy} /></label>}
            </div>
          )}
          {needsPassword && <label className="field">{t('Mật khẩu xác nhận *')}<Input name="platform_governance_decision" type="password" autoComplete="current-password" value={decisionPassword} onChange={(event) => setDecisionPassword(event.target.value)} disabled={busy} /></label>}
        </>
      )}
      {!selectedUser ? <p className="text-sm text-muted">{t('Bấm "Quản lý" ở một người dùng để gửi đề nghị về quyền nền tảng của họ.')}</p> : (
        <form className="grid gap-3 rounded-xl border border-hairline bg-canvas/30 p-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); if (canAsk) void run(() => requestPlatformRole({ ...form, userId: selectedUser.userPublicId, action }), t('Đã gửi đề nghị. Đề nghị chỉ có hiệu lực sau khi đủ phê duyệt.')); }}>
          <h3 className="text-base font-semibold sm:col-span-2">{t('Đề nghị cho {name}', { name: selectedUser.displayName })}</h3>
          <label className="field">{t('Vai trò nền tảng')}<select name="platform_governance_role" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={form.roleCode} onChange={(event) => setForm({ ...form, roleCode: event.target.value, action: '' })}><option value="PLATFORM_ADMIN">{PLATFORM_ROLE_LABELS_VI.platform_admin}</option><option value="PLATFORM_MODERATOR">{PLATFORM_ROLE_LABELS_VI.platform_moderator}</option></select></label>
          <label className="field">{t('Việc cần làm')}<select name="platform_governance_action" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={action ?? ''} disabled={actions.length === 0} onChange={(event) => setForm({ ...form, action: event.target.value })}>{actions.map((value) => <option key={value} value={value}>{ACTION_LABELS[value]}</option>)}</select></label>
          <label className="field">{t('Mã phiếu xác minh danh tính *')}<Input name="platform_governance_evidence" value={form.evidenceRef} maxLength={200} onChange={(event) => setForm({ ...form, evidenceRef: event.target.value })} disabled={busy} /></label>
          <label className="field">{t('Lý do *')}<Input name="platform_governance_reason" value={form.reason} maxLength={500} onChange={(event) => setForm({ ...form, reason: event.target.value })} disabled={busy} /></label>
          <label className="field">{t('Mật khẩu xác nhận *')}<Input name="platform_governance_password" type="password" autoComplete="current-password" value={form.stepUpPassword} onChange={(event) => setForm({ ...form, stepUpPassword: event.target.value })} disabled={busy} /></label>
          <div className="flex items-end">
            <Button type="submit" variant={action && action !== 'grant' ? 'danger' : 'secondary'} disabled={busy || !canAsk || !form.reason.trim() || form.evidenceRef.trim().length < 3 || !form.stepUpPassword}>{t('Gửi đề nghị')}</Button>
          </div>
          {!canAsk && <p className="text-sm text-muted sm:col-span-2">{isSelf ? t('Với tài khoản của chính mình, bạn chỉ có thể xin từ nhiệm vai trò Quản trị viên nền tảng đang giữ.') : t('Chỉ đề nghị cấp quyền cho tài khoản đang hoạt động.')}</p>}
        </form>
      )}
    </Card>
  );
}
