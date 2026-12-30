import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import Button from '../../components/ui/button.jsx';
import { soleChoice } from '../../components/ui/sole-choice.js';
import Input from '../../components/ui/input.jsx';
import { Card } from '../../components/ui/card.jsx';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import Disclosure from '../../components/ui/disclosure.jsx';
import StatusNotice from '../../components/ui/status-notice.jsx';
import { decideAccountClosure, decidePlatformRoleRequest, getPlatformGovernance, previewAccountClosure, requestPlatformRole, reviewSecurityIncident } from '../../api/platform-admin.js';
import { PLATFORM_ROLE_LABELS_VI } from '../../i18n/vi.js';
import { intlLocale, t } from '../../i18n/locale.js';
import ClosureEffects from '../account/ClosureEffects.jsx';
import { useClosurePreview } from '../account/useClosurePreview.js';
import DecisionForm from './DecisionForm.jsx';
import Toast from '../../components/ui/toast.jsx';

const ACTION_LABELS = Object.freeze({
  grant: t('Cấp quyền'),
  revoke: t('Thu hồi quyền'),
  // No longer offered; requests made before still carry it.
  suspend: t('Tạm ngưng quyền'),
  resign: t('Từ nhiệm'),
});

const requestTitle = (item) => t('{action}: {role} của {name}', { action: ACTION_LABELS[item.action], role: PLATFORM_ROLE_LABELS_VI[item.roleCode], name: item.targetName });
const date = (value) => new Date(value).toLocaleDateString(intlLocale());

/** What the selected account can be asked for, given what it holds and whether it is the viewer. */
function actionsFor({ role, holds, isSelf }) {
  if (isSelf) return holds && role === 'platform_admin' ? ['resign'] : [];
  if (!holds) return ['grant'];
  // The moderator role is taken back directly in the account panel, by one person.
  return role === 'platform_admin' ? ['revoke'] : [];
}

/** Why the form for a role request has nothing to offer. */
function nothingToAsk({ isSelf, holds }) {
  if (isSelf) return t('Với tài khoản của chính mình, bạn chỉ có thể xin từ nhiệm vai trò Quản trị viên nền tảng đang giữ.');
  if (holds) return t('Người này đang có quyền kiểm duyệt. Muốn thu hồi, dùng khung "Thu hồi quyền Kiểm duyệt viên nền tảng" ở phần quản lý tài khoản phía trên.');
  return t('Chỉ đề nghị cấp quyền cho tài khoản đang hoạt động.');
}

/** What the person who confirms has to know before the account is gone. */
function RequestedClosureEffects({ userPublicId }) {
  const load = useCallback((options) => previewAccountClosure(userPublicId, options), [userPublicId]);
  const { preview, error, reload } = useClosurePreview(load);
  if (error) return <CanonicalErrorAlert error={error} onRetry={reload} />;
  if (!preview) return <p className="text-sm text-muted" role="status" data-loading>{t('Đang kiểm tra những gì sẽ thay đổi…')}</p>;
  return <ClosureEffects preview={preview} />;
}

function ClosureRequest({ item, busy, decide }) {
  const [open, setOpen] = useState(false);
  const actions = item.mine
    ? [{ key: 'cancel', label: t('Hủy đề nghị'), variant: 'secondary' }]
    : [
      ...(item.requesterLeft ? [] : [{ key: 'approve', label: t('Xác nhận đóng tài khoản'), variant: 'danger' }]),
      { key: 'reject', label: t('Từ chối'), variant: 'secondary' },
    ];
  return (
    <li className="rounded-xl border border-hairline p-3">
      <p className="font-semibold">{t('Đóng tài khoản của {name}', { name: item.targetName })}</p>
      <p className="text-sm text-muted [overflow-wrap:anywhere]">{item.targetEmail}<span className="ll-gap" />{t('Người đề nghị: {name}', { name: item.requesterName })}<span className="ll-gap" />{t('Hết hạn {date}', { date: date(item.expiresAt) })}</p>
      <p className="mb-2 text-sm [overflow-wrap:anywhere]">{item.reason}</p>
      <Disclosure label={t('Xem điều gì sẽ thay đổi')} closeLabel={t('Ẩn bớt')} variant="secondary" open={open} onOpenChange={setOpen}>
        {open && <RequestedClosureEffects userPublicId={item.targetUserId} />}
      </Disclosure>
      {item.requesterLeft && !item.mine && <p className="mt-2 text-sm">{t('Người đề nghị không còn là Quản trị viên nền tảng nên không xác nhận được nữa. Hãy từ chối rồi gửi đề nghị mới.')}</p>}
      {item.mine || item.canDecide
        ? <DecisionForm name={`closure_${item.requestId}`} busy={busy} actions={actions.map((action) => ({ ...action, run: (password) => decide(item, action.key, password) }))} />
        : <p className="mt-2 text-sm text-muted">{t('Bạn không quyết định được đề nghị này vì nó nói về bạn.')}</p>}
    </li>
  );
}

/** Who holds platform power, what is waiting for approvals or review, and the form to ask for a change. */
export default function PlatformGovernance({ selectedUser, isSelf, version = 0, onChanged }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ roleCode: '', action: '', reason: '', evidenceRef: '', stepUpPassword: '' });

  const reload = useCallback(async () => {
    try { setView(await getPlatformGovernance()); } catch (nextError) { setError(nextError); }
  }, []);
  useEffect(() => { void reload(); }, [reload, version]);

  // A notification about a waiting request leads here, below the list of accounts.
  const { hash } = useLocation();
  const titleRef = useRef(null);
  const loaded = view !== null;
  useEffect(() => {
    if (!loaded || hash !== '#platform-governance-title') return;
    titleRef.current.scrollIntoView({ block: 'start' });
    titleRef.current.focus({ preventScroll: true });
  }, [loaded, hash]);

  async function run(work, message) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      await work();
      setNotice(message);
      setForm((current) => ({ ...current, reason: '', evidenceRef: '' }));
      await reload();
      await onChanged?.();
    } catch (nextError) { setError(nextError); }
    finally {
      setForm((current) => ({ ...current, stepUpPassword: '' }));
      setBusy(false);
    }
  }

  const decide = (item, decision, password) => run(
    () => decidePlatformRoleRequest(item.requestId, { decision, stepUpPassword: password }),
    t('Đã ghi nhận quyết định.'),
  );

  const decideClosure = (item, decision, password) => run(
    () => decideAccountClosure(item.requestId, { decision, stepUpPassword: password }),
    decision === 'approve' ? t('Đã xác nhận. Tài khoản đã đóng.') : decision === 'cancel' ? t('Đã hủy đề nghị đóng tài khoản.') : t('Đã từ chối đề nghị đóng tài khoản.'),
  );

  const roleActions = (item) => [
    item.canDecide && !item.blocked && !item.needsOperator && { key: 'approve', label: t('Duyệt') },
    item.canDecide && { key: 'reject', label: t('Từ chối'), variant: 'secondary' },
    item.canDecide && { key: 'recuse', label: t('Tôi có xung đột lợi ích'), variant: 'quiet' },
    item.mine && { key: 'cancel', label: t('Hủy đề nghị'), variant: 'secondary' },
  ].filter(Boolean).map((action) => ({ ...action, run: (password) => decide(item, action.key, password) }));

  const role = form.roleCode.toLowerCase();
  const holds = Boolean(selectedUser?.platformRoles?.includes(role));
  const actions = selectedUser && role ? actionsFor({ role, holds, isSelf }) : [];
  const action = actions.includes(form.action) ? form.action : soleChoice(actions);
  const canAsk = Boolean(selectedUser && action && (action !== 'grant' || selectedUser.status === 'active'));

  return (
    <Card className="content-card grid gap-4" aria-labelledby="platform-governance-title">
      <div>
        <h2 id="platform-governance-title" ref={titleRef} tabIndex={-1} className="scroll-mt-24 text-xl font-semibold">{t('Quyền nền tảng')}</h2>
        <p className="text-sm text-muted">{t('Cấp quyền cần hai phê duyệt từ hai người khác nhau, không tính người đề nghị và người được cấp. Thu hồi, từ nhiệm và đóng tài khoản cần một người khác xác nhận. Không ai tự quyết định đề nghị của mình.')}</p>
      </div>
      <CanonicalErrorAlert error={error} />
      {notice && <Toast>{notice}</Toast>}
      {view && (
        <>
          <p className="text-sm">{t('{admins} Quản trị viên nền tảng và {moderators} Kiểm duyệt viên nền tảng đang hoạt động', { admins: view.activeAdmins, moderators: view.activeModerators })}</p>
          {view.escalatedReportsWaiting > 0 && (
            <StatusNotice variant="warning">{t('Báo cáo chuyển cấp đang chờ: {total}. Nghiêm trọng: {high}. Chưa có người nhận: {unclaimed}. Quá hạn: {overdue}. Quản trị viên nền tảng chỉ thấy số lượng, không xử lý nội dung.', { total: view.escalatedReportsWaiting, high: view.escalatedReportsHigh, unclaimed: view.escalatedReportsUnclaimed, overdue: view.escalatedReportsOverdue })}</StatusNotice>
          )}
          {view.activeModerators === 0 && <StatusNotice variant="warning">{t('Chưa có Kiểm duyệt viên nền tảng nào, nên báo cáo chuyển cấp không có người xử lý. Hãy đề nghị cấp quyền kiểm duyệt cho một người.')}</StatusNotice>}
          {view.activeAdmins === 2 && <StatusNotice variant="warning">{t('Khi chỉ có hai Quản trị viên nền tảng, không thể thu hồi quyền của nhau, cũng không thể cấp quyền kiểm duyệt. Có thể đề nghị Quản trị viên thứ ba, rồi người vận hành máy chủ duyệt bằng lệnh vận hành. Một người vẫn có thể từ nhiệm nếu người kia duyệt.')}</StatusNotice>}
          {view.activeAdmins === 1 && <StatusNotice variant="warning">{t('Chỉ còn một Quản trị viên nền tảng nên không thể cấp quyền trong ứng dụng. Việc duy nhất làm được: đề nghị một Quản trị viên nền tảng thứ hai, rồi người vận hành máy chủ (không phải bạn, không phải người được cấp) duyệt bằng lệnh vận hành.')}</StatusNotice>}

          {view.requests.length === 0 ? <p className="muted-copy">{t('Không có đề nghị nào đang chờ.')}</p> : (
            <ul className="grid gap-3">
              {view.requests.map((item) => (
                <li key={item.requestId} className="rounded-xl border border-hairline p-3">
                  <p className="font-semibold">{requestTitle(item)}</p>
                  <p className="text-sm text-muted [overflow-wrap:anywhere]">{item.targetEmail}<span className="ll-gap" />{t('Người đề nghị: {name}', { name: item.requesterName })}<span className="ll-gap" />{t('Hết hạn {date}', { date: date(item.expiresAt) })}</p>
                  <p className="text-sm [overflow-wrap:anywhere]">{item.reason}{item.evidenceRef && `. ${t('Số phiếu bên ngoài: {ref}', { ref: item.evidenceRef })}`}</p>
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
                  {item.needsOperator && (
                    <div className="grid gap-1 text-sm">
                      <p>{t('Đang có ít hơn ba Quản trị viên nền tảng: đề nghị này phải do người vận hành máy chủ duyệt.')}</p>
                      <p className="[overflow-wrap:anywhere]">{t('Số đề nghị: {number}', { number: item.requestId })}</p>
                      <p>{t('Người vận hành chạy hai lệnh này ở máy chủ rồi nhập số đề nghị ở trên:')}</p>
                      <code className="block overflow-x-auto rounded-lg border border-hairline bg-surface p-2 text-xs whitespace-pre">{'cd backend\nnode --env-file=../.env src/cli/platform-operator.js'}</code>
                    </div>
                  )}
                  {item.blocked && <p className="text-sm">{item.action === 'suspend' ? t('Việc tạm ngưng quyền không còn dùng. Hãy từ chối hoặc hủy, rồi gửi đề nghị thu hồi quyền nếu cần.') : t('Đề nghị này bị khóa vì không còn đủ người duyệt độc lập.')}</p>}
                  {item.canDecide || item.mine
                    ? <DecisionForm name={`role_${item.requestId}`} busy={busy} actions={roleActions(item)} />
                    : <p className="mt-2 text-sm text-muted">{t('Bạn không quyết định được đề nghị này: nó nói về bạn, bạn đã quyết định, hoặc bạn có xung đột lợi ích.')}</p>}
                </li>
              ))}
            </ul>
          )}

          {view.closureRequests.length > 0 && (
            <div className="grid gap-3">
              <h3 className="text-base font-semibold">{t('Đề nghị đóng tài khoản đang chờ')}</h3>
              <ul className="grid gap-3">
                {view.closureRequests.map((item) => <ClosureRequest key={item.requestId} item={item} busy={busy} decide={decideClosure} />)}
              </ul>
            </div>
          )}

          {view.incidents.length > 0 && (
            <div className="grid gap-3">
              <h3 className="text-base font-semibold">{t('Sự cố bảo mật chờ hậu kiểm')}</h3>
              <ul className="grid gap-3">
                {view.incidents.map((incident) => (
                  <li key={incident.incidentId} className="rounded-xl border border-hairline p-3 text-sm">
                    <p className="font-semibold">{incident.accountName}<span className="ll-gap" />{incident.incidentRef}</p>
                    <p className="[overflow-wrap:anywhere]">{incident.reason}</p>
                    <p className="text-muted">{t('Người khóa: {name}, ngày {date}', { name: incident.openedByName, date: date(incident.openedAt) })}{incident.externalRef && `. ${t('Số phiếu bên ngoài: {ref}', { ref: incident.externalRef })}`}</p>
                    {incident.canReview
                      ? <DecisionForm name={`incident_${incident.incidentId}`} busy={busy} noteLabel={t('Ghi chú hậu kiểm')} actions={[{ key: 'review', label: t('Xác nhận đã hậu kiểm'), variant: 'secondary', run: (password, note) => run(() => reviewSecurityIncident(incident.incidentId, { note, stepUpPassword: password }), t('Đã ghi nhận hậu kiểm.')) }]} />
                      : <p className="text-muted">{t('Người khác phải hậu kiểm sự cố này.')}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {!selectedUser ? <p className="text-sm text-muted">{t('Bấm "Quản lý" ở một người dùng để gửi đề nghị về quyền nền tảng của họ.')}</p> : (
        <form className="grid gap-3 rounded-xl border border-hairline bg-canvas/30 p-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); if (canAsk) void run(() => requestPlatformRole({ ...form, userId: selectedUser.userPublicId, action }), t('Đã gửi đề nghị. Đề nghị chỉ có hiệu lực sau khi đủ phê duyệt.')); }}>
          <h3 className="text-base font-semibold sm:col-span-2">{t('Đề nghị cho {name}', { name: selectedUser.displayName })}</h3>
          <label className="field"><span>{t('Vai trò nền tảng')}</span><select required name="platform_governance_role" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={form.roleCode} onChange={(event) => setForm({ ...form, roleCode: event.target.value, action: '' })}><option value="">{t('Chọn vai trò')}</option><option value="PLATFORM_ADMIN">{PLATFORM_ROLE_LABELS_VI.platform_admin}</option><option value="PLATFORM_MODERATOR">{PLATFORM_ROLE_LABELS_VI.platform_moderator}</option></select></label>
          <label className="field"><span>{t('Việc cần làm')}</span><select required name="platform_governance_action" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={action} disabled={actions.length === 0} onChange={(event) => setForm({ ...form, action: event.target.value })}>{actions.length !== 1 && <option value="">{t('Chọn việc cần làm')}</option>}{actions.map((value) => <option key={value} value={value}>{ACTION_LABELS[value]}</option>)}</select></label>
          <label className="field"><span>{t('Số phiếu bên ngoài (nếu có)')}</span><Input name="platform_governance_evidence" value={form.evidenceRef} maxLength={200} onChange={(event) => setForm({ ...form, evidenceRef: event.target.value })} disabled={busy} /></label>
          <label className="field"><span>{t('Lý do')}</span><Input required name="platform_governance_reason" value={form.reason} maxLength={500} onChange={(event) => setForm({ ...form, reason: event.target.value })} disabled={busy} /></label>
          <label className="field"><span>{t('Mật khẩu của bạn')}</span><Input required name="platform_governance_password" type="password" autoComplete="current-password" value={form.stepUpPassword} onChange={(event) => setForm({ ...form, stepUpPassword: event.target.value })} disabled={busy} /></label>
          <div className="flex items-end">
            <Button type="submit" variant={action && action !== 'grant' ? 'danger' : 'secondary'} disabled={busy || !canAsk || !form.reason.trim() || !form.stepUpPassword}>{t('Gửi đề nghị')}</Button>
          </div>
          {role && !canAsk && (actions.length === 0 || action) && <p className="text-sm text-muted sm:col-span-2">{nothingToAsk({ isSelf, holds })}</p>}
        </form>
      )}
    </Card>
  );
}
