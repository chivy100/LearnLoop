import Drawer from '../components/ui/drawer.jsx';
import ListControls from '../components/ui/list-controls.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { apiClient } from '../api/client.js';
import { assignOrganizationMember, listGroupSuccessors, listOrganizationMembers, updateOrganizationMemberRoles, removeOrganizationMember, setOrganizationShare, ASSIGNABLE_ROLES, buildDirectAssignmentPayload } from '../api/org-members.js';
import ActionDialog from '../features/community/ActionDialog.jsx';
import GroupSuccessorPicker from '../features/community/GroupSuccessorPicker.jsx';
import OwnerlessGroups from '../features/community/OwnerlessGroups.jsx';
import { hasInternalOrgRole, nextRoleSelection } from '../features/roles-policy.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button from '../components/ui/button.jsx';
import Input from '../components/ui/input.jsx';
import { Card } from '../components/ui/card.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import { StatusDistributionBar } from '../components/ui/data-viz.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import { ORG_ROLE_LABELS_VI } from '../i18n/vi.js';
import { t } from '../i18n/locale.js';
import { formatWorkspaceName } from '../components/ui/display-hygiene.js';
import Toast from '../components/ui/toast.jsx';

const SHAREABLE_ITEMS = Object.freeze([
  ['ORG_COMPARABLE_COHORT_PULSE', t('Báo cáo so sánh tổng hợp các nhóm lớp')],
  ['ORG_PUBLISHED_OUTCOMES', t('Kết quả cải tiến đã công bố')],
]);

function readMemberQueryParams(searchParams) {
  const rawLimit = Number(searchParams.get('limit') || '20');
  const rawOffset = Number(searchParams.get('offset') || '0');
  const rawSortBy = searchParams.get('sortBy') || 'name';
  const rawSortOrder = searchParams.get('sortOrder') || 'asc';
  return {
    q: searchParams.get('q') || '',
    sortBy: ['name', 'email'].includes(rawSortBy) ? rawSortBy : 'name',
    sortOrder: rawSortOrder === 'desc' ? 'desc' : 'asc',
    limit: rawLimit === 100 ? 100 : 20,
    offset: Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0,
  };
}

function writeMemberQueryParams(next) {
  const params = new URLSearchParams();
  if (next.q) params.set('q', next.q);
  if (next.sortBy && next.sortBy !== 'name') params.set('sortBy', next.sortBy);
  if (next.sortOrder && next.sortOrder !== 'asc') params.set('sortOrder', next.sortOrder);
  if (next.limit && next.limit !== 20) params.set('limit', String(next.limit));
  if (next.offset && next.offset > 0) params.set('offset', String(next.offset));
  return params;
}

/** Confirms that someone leaves the organization's internal groups, and asks who takes over the groups they own. */
function LeavingDialog({ organizationPublicId, member, title, confirmLabel, description, reason, onClose, onConfirm }) {
  // null until every group this person alone owns has a new owner.
  const [successors, setSuccessors] = useState(null);
  const load = useCallback((options) => listGroupSuccessors(apiClient, organizationPublicId, member.membershipId, options), [organizationPublicId, member.membershipId]);
  return (
    <ActionDialog danger ready={Boolean(successors)} title={title} confirmLabel={confirmLabel} description={description} onClose={onClose} onConfirm={() => onConfirm(successors)}>
      <GroupSuccessorPicker load={load} onChange={setSuccessors} description={t('{name} là chủ duy nhất của các nhóm dưới đây. Hãy chọn người tiếp quản từng nhóm.', { name: member.displayName })} />
      <p className="text-sm">{t('Lý do: {reason}', { reason })}</p>
    </ActionDialog>
  );
}

function MemberRoster({ organizationPublicId, refreshKey }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ limit: 20, offset: 0, total: 0 });
  const query = useMemo(() => readMemberQueryParams(searchParams), [searchParams]);
  const list = useMemo(() => ({
    q: query.q,
    sortBy: query.sortBy,
    sortOrder: query.sortOrder,
    offset: query.offset,
    filters: {},
    change(patch) {
      setSearchParams(writeMemberQueryParams({ ...query, ...patch, offset: patch.offset !== undefined ? patch.offset : 0 }));
    },
    filter() {},
  }), [query, setSearchParams]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [drafts, setDrafts] = useState({});
  // { member, reason } to remove someone, or with `roles` to make them an outside partner.
  const [leaving, setLeaving] = useState(null);
  const [retryKey, setRetryKey] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    void listOrganizationMembers(apiClient, organizationPublicId, { ...query, signal: controller.signal }).then((result) => { setItems(result.items); setPagination(result.pagination); }).catch((nextError) => { if (!controller.signal.aborted) setError(nextError); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [organizationPublicId, query, refreshKey, retryKey]);

  const updateRoles = (member, roles, reason, successors) => updateOrganizationMemberRoles(apiClient, organizationPublicId, member.membershipId, { roles, reason, ...(successors?.length ? { communityOwnerSuccessors: successors } : {}) });

  async function save(member) {
    const draft = drafts[member.membershipId] ?? { roles: member.roles.map((role) => role.toLowerCase()), reason: '' };
    // org_admin is never changed from this screen.
    const roles = draft.roles.filter((role) => ASSIGNABLE_ROLES.includes(role));
    const isOrgAdmin = member.roles.some((role) => role.toLowerCase() === 'org_admin');
    if (draft.reason.trim() && !isOrgAdmin && hasInternalOrgRole(member.roles) && !hasInternalOrgRole(roles)) {
      setError(null);
      setLeaving({ member, roles, reason: draft.reason.trim() });
      return;
    }
    setBusyId(member.membershipId);
    setError(null);
    setNotice('');
    try {
      await updateRoles(member, roles, draft.reason.trim());
      setNotice(t('Đã cập nhật vai trò cho {displayName}.', { displayName: member.displayName }));
      setDrafts({});
      const result = await listOrganizationMembers(apiClient, organizationPublicId, query);
      setItems(result.items);
      setPagination(result.pagination);
    } catch (nextError) { setError(nextError); }
    finally { setBusyId(null); }
  }

  async function confirmLeaving(successors) {
    const { member, roles, reason } = leaving;
    if (roles) await updateRoles(member, roles, reason, successors);
    else await removeOrganizationMember(apiClient, organizationPublicId, member.membershipId, { reason, successors });
    setLeaving(null);
    setNotice(roles ? t('Đã cập nhật vai trò cho {displayName}.', { displayName: member.displayName }) : t('Đã gỡ {displayName} khỏi tổ chức.', { displayName: member.displayName }));
    setDrafts({});
    setRetryKey((value) => value + 1);
  }

  async function share({ member, shareCode, shared, reason }) {
    setBusyId(member.membershipId);
    setError(null);
    setNotice('');
    try {
      await setOrganizationShare(apiClient, organizationPublicId, member.membershipId, { shareCode, shared, reason });
      setNotice(shared ? t('Đã chia sẻ cho {displayName}.', { displayName: member.displayName }) : t('Đã ngừng chia sẻ với {displayName}.', { displayName: member.displayName }));
      setRetryKey((value) => value + 1);
    } catch (nextError) { setError(nextError); }
    finally { setBusyId(null); }
  }

  const roleSegments = ASSIGNABLE_ROLES.map((role, idx) => ({
    key: role,
    label: ORG_ROLE_LABELS_VI[role],
    value: items.filter((member) => (member.roles || []).map((r) => r.toLowerCase()).includes(role)).length,
    tone: ['info', 'success', 'warning', 'neutral'][idx] || 'neutral',
  }));

  return <section className="mt-8" aria-labelledby="member-roster-title"><ListControls list={list} label={t('Tìm thành viên')} sorts={[['name', t('Tên')], ['email', t('Email')]]} />{items.length > 0 && <div className="mb-5 rounded-xl border border-hairline bg-subtle p-4"><StatusDistributionBar title={t('Phân bố vai trò trên trang hiện tại')} segments={roleSegments} /></div>}<div className="flex flex-wrap items-center justify-between gap-3"><h2 id="member-roster-title" className="text-xl font-semibold">{t('Danh sách thành viên tổ chức')}</h2></div><CanonicalErrorAlert error={error} onRetry={items.length === 0 ? () => setRetryKey((value) => value + 1) : null} />{notice && <p role="status" className="notice">{notice}</p>}{loading ? <div className="mt-3"><SkeletonCardList count={3} /></div> : error && items.length === 0 ? null : items.length === 0 ? <p className="muted-copy" role="status">{list.q ? t('Không tìm thấy thành viên phù hợp.') : t('Chưa có thành viên đang hoạt động.')}</p> : <div className="ll-table-wrap mt-3"><table className="ll-member-table ll-stack-table"><thead><tr><th scope="col">{t('Họ tên')}</th><th scope="col">{t('Vai trò')}</th><th scope="col"><span className="sr-only">{t('Thao tác')}</span></th></tr></thead><tbody>{items.map((member) => <tr key={member.membershipId}><td><strong className="block">{member.displayName}</strong><span className="text-sm text-muted break-all">{member.email}</span></td><td data-label={t('Vai trò')}><span className="inline-flex flex-wrap gap-1.5 align-middle">{member.roles.map((role) => <span key={role} className="status-pill">{ORG_ROLE_LABELS_VI[role.toLowerCase()] || role}</span>)}</span></td><td className="text-right"><Button variant="secondary" onClick={() => { setNotice(''); setError(null); setOpenId(member.membershipId); }}>{t('Sửa vai trò')}</Button></td></tr>)}</tbody></table></div>}{items.filter((member) => member.membershipId === openId).map((member) => {
    const draft = drafts[member.membershipId] ?? { roles: member.roles.map((role) => role.toLowerCase()), reason: '' };
    const update = (value) => setDrafts((current) => ({ ...current, [member.membershipId]: { ...draft, ...value } }));
    return <Drawer key={member.membershipId} title={member.displayName} description={member.email} onClose={() => setOpenId(null)}><CanonicalErrorAlert error={error} />{notice && <p role="status" className="notice">{notice}</p>}<fieldset className="grid gap-3" disabled={busyId === member.membershipId}><legend className="sr-only">{t('Vai trò của {displayName}', { displayName: member.displayName })}</legend>{ASSIGNABLE_ROLES.map((role) => <label key={role} className="inline-flex items-center gap-2"><input name={`org_member_role_${member.membershipId}_${role}`} type="checkbox" checked={draft.roles.includes(role)} disabled={!draft.roles.includes(role) && member.roles.some((held) => held.toLowerCase() === 'org_admin')} onChange={(event) => update({ roles: nextRoleSelection(draft.roles, role, event.target.checked) })} />{ORG_ROLE_LABELS_VI[role]}</label>)}</fieldset><label className="field mt-3"><span>{t('Lý do thay đổi vai trò')}</span><Input required name={`org_member_reason_${member.membershipId}`} value={draft.reason} maxLength={500} disabled={busyId === member.membershipId} onChange={(event) => update({ reason: event.target.value })} /></label><Button className="justify-self-start" variant="secondary" disabled={busyId === member.membershipId} onClick={() => save(member)}>{busyId === member.membershipId ? t('Đang lưu…') : t('Lưu thay đổi vai trò')}</Button>
      {member.roles.some((role) => role.toLowerCase() === 'org_admin')
        ? <p className="fine-print">{t('Người này là Quản trị tổ chức. Chỉ Quản trị nền tảng gỡ được quyền đó.')}</p>
        : <Button className="justify-self-start" variant="danger" disabled={busyId === member.membershipId || !draft.reason.trim()} title={draft.reason.trim() ? undefined : t('Nhập lý do để gỡ thành viên.')} onClick={() => { setNotice(''); setError(null); setLeaving({ member, reason: draft.reason.trim() }); }}>{t('Gỡ khỏi tổ chức')}</Button>}
      {member.shares && <fieldset className="grid gap-2 rounded-xl border border-hairline p-3" disabled={busyId === member.membershipId}><legend className="px-1 text-sm font-semibold">{t('Chia sẻ cho nhà tuyển dụng này')}</legend>{SHAREABLE_ITEMS.map(([shareCode, label]) => <label key={shareCode} className="inline-flex items-center gap-2"><input name={`org_member_share_${member.membershipId}_${shareCode}`} type="checkbox" checked={member.shares.includes(shareCode)} disabled={!draft.reason.trim()} onChange={(event) => share({ member, shareCode, shared: event.target.checked, reason: draft.reason.trim() })} />{label}</label>)}<p className="fine-print">{t('Chưa bật mục nào thì nhà tuyển dụng không xem được gì. Nhập lý do ở trên để bật hoặc tắt.')}</p></fieldset>}
      <div className="sr-only">{t('Mọi thay đổi vai trò được lưu vào nhật ký kiểm toán.')}</div>
    </Drawer>;
  })}<div className="mt-4 flex items-center justify-between gap-3"><p className="text-sm text-muted" aria-live="polite">{t('{total} thành viên', { total: pagination.total })}</p>{(pagination.offset > 0 || pagination.total > pagination.limit) && <div data-pager className="flex gap-2"><Button variant="secondary" disabled={loading || pagination.offset === 0} onClick={() => setSearchParams(writeMemberQueryParams({ ...query, offset: Math.max(0, pagination.offset - pagination.limit) }))}>{t('Trang trước')}</Button><Button variant="secondary" disabled={loading || pagination.offset + pagination.limit >= pagination.total} onClick={() => setSearchParams(writeMemberQueryParams({ ...query, offset: pagination.offset + pagination.limit }))}>{t('Trang sau')}</Button></div>}</div>{leaving && (
    <LeavingDialog
      key={`${leaving.member.membershipId}:${Boolean(leaving.roles)}`}
      organizationPublicId={organizationPublicId}
      member={leaving.member}
      reason={leaving.reason}
      title={leaving.roles ? t('Đổi vai trò') : t('Gỡ khỏi tổ chức')}
      confirmLabel={leaving.roles ? t('Xác nhận đổi vai trò') : t('Xác nhận gỡ')}
      description={leaving.roles
        ? t('{displayName} sẽ không còn vai trò nội bộ nên rời mọi nhóm học tập nội bộ của tổ chức.', { displayName: leaving.member.displayName })
        : t('{displayName} sẽ mất mọi vai trò trong tổ chức này và rời các nhóm học tập nội bộ; các chia sẻ và phân công liên quan bị thu hồi. Tài khoản cá nhân vẫn giữ nguyên.', { displayName: leaving.member.displayName })}
      onClose={() => setLeaving(null)}
      onConfirm={confirmLeaving}
    />
  )}</section>;
}

function clearError(current, field) {
  const next = { ...current };
  delete next[field];
  return next;
}

export default function OrgMemberAssignmentPage() {
  const { orgId } = useParams();
  const { orgContexts } = useAuth();
  const context = orgContexts.find((item) => item.organizationPublicId === orgId);
  const [email, setEmail] = useState('');
  const [roles, setRoles] = useState([]);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState({});
  const [requestError, setRequestError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const errorSummaryRef = useRef(null);
  const focusSummaryOnNextErrors = useRef(false);

  useEffect(() => {
    if (focusSummaryOnNextErrors.current && Object.keys(errors).length > 0) {
      focusSummaryOnNextErrors.current = false;
      errorSummaryRef.current?.focus();
    }
  }, [errors]);

  function toggleRole(role) {
    setRoles((current) => nextRoleSelection(current, role, !current.includes(role)));
    setErrors((current) => clearError(current, 'roles'));
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const built = buildDirectAssignmentPayload({ email, roles, reason });
    focusSummaryOnNextErrors.current = Object.keys(built.errors).length > 0;
    setErrors(built.errors);
    setNotice('');
    setRequestError(null);
    if (Object.keys(built.errors).length) return;
    setBusy(true);
    try {
      const result = await assignOrganizationMember(apiClient, orgId, built.payload);
      setNotice(t('Đã kích hoạt thành viên với vai trò: {assignedRoles}.', { assignedRoles: result.assignedRoles.map((role) => ORG_ROLE_LABELS_VI[role.toLowerCase()] || role).join(', ') }));
      setRefreshKey((current) => current + 1);
      setEmail('');
      setRoles([]);
      setReason('');
    } catch (error) {
      setRequestError(error?.response?.status === 404
        ? t('Không tìm thấy tài khoản đang hoạt động và đã xác minh với email này. Hãy kiểm tra lại địa chỉ, hoặc nhờ người đó đăng ký và xác minh email trước.')
        : error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 ll-enter">
      <PageHeader
        eyebrow={formatWorkspaceName(context.name)}
        title={t('Quản lý thành viên tổ chức')}
        description={t('Gán trực tiếp người dùng LearnLoop đang hoạt động và đã xác minh bằng địa chỉ email chính xác.')}
        titleId="members-title"
        helpTo="/help"
      />
      <Card className="content-card">
      <CanonicalErrorAlert error={requestError} />
      {notice && <Toast>{notice}</Toast>}
      <form className="org-member-form" onSubmit={submit} noValidate aria-busy={busy}>
        {Object.keys(errors).length > 0 && <div ref={errorSummaryRef} className="alert alert-error" role="alert" aria-labelledby="member-form-errors-title" tabIndex={-1}><strong id="member-form-errors-title">{t('Vui lòng kiểm tra lại các trường được đánh dấu.')}</strong><ul>{Object.entries(errors).filter(([, message]) => Boolean(message)).map(([field, message]) => <li key={field}>{message}</li>)}</ul></div>}
        <label className="field"><span>{t('Email chính xác')}</span><Input required name="org_member_assignment_f4" type="email" autoComplete="email" value={email} disabled={busy} onChange={(event) => { setEmail(event.target.value); setErrors((current) => clearError(current, 'email')); }} aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'member-email-error' : undefined} />{errors.email && <small className="field-error" id="member-email-error">{errors.email}</small>}</label>
        <fieldset className="role-choice" disabled={busy}><legend className="ll-required">{t('Vai trò trong tổ chức')}</legend>{ASSIGNABLE_ROLES.map((role) => <label key={role}><input name="org_member_assignment_f5" type="checkbox" checked={roles.includes(role)} onChange={() => toggleRole(role)} /> <span>{ORG_ROLE_LABELS_VI[role]}</span></label>)}<small className="text-muted">{t('Nhà tuyển dụng là đối tác bên ngoài: chỉ xem số liệu tổng hợp của các nhóm lớp tương đồng và kết quả cải tiến đã công bố, và chỉ những mục bạn bật chia sẻ. Trong một tổ chức, mỗi người giữ một vai trò; riêng Giảng viên và Cố vấn được giữ cùng lúc.')}</small>{errors.roles && <small className="field-error" role="alert">{errors.roles}</small>}</fieldset>
        <label className="field"><span>{t('Lý do phân công')}</span><textarea required name="org_member_assignment_f6" value={reason} maxLength={500} rows={4} disabled={busy} onChange={(event) => { setReason(event.target.value); setErrors((current) => clearError(current, 'reason')); }} aria-invalid={Boolean(errors.reason)} aria-describedby={errors.reason ? 'member-reason-error' : undefined} />{errors.reason && <small className="field-error" id="member-reason-error">{errors.reason}</small>}</label>
        <p className="fine-print">{t('Máy chủ kiểm tra tư cách thành viên, quyền cấp vai trò và trùng lặp, rồi ghi vào nhật ký kiểm toán. Danh sách chỉ hiển thị thành viên của tổ chức hiện tại.')}</p>
        <Button type="submit" disabled={busy}>{busy ? t('Đang phân công…') : t('Phân công thành viên')}</Button>
      </form>
      <OwnerlessGroups organizationPublicId={orgId} refreshKey={refreshKey} />
      <MemberRoster organizationPublicId={orgId} refreshKey={refreshKey} />
      </Card>
    </div>
  );
}
