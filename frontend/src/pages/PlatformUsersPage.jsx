import { useCallback, useEffect, useState, useRef } from 'react';
import { Navigate } from 'react-router-dom';
import {
  changePlatformUserStatus,
  listPlatformUsers,
  updatePlatformModeratorRole,
} from '../api/platform-admin.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import Button from '../components/ui/button.jsx';
import Input from '../components/ui/input.jsx';
import { Card } from '../components/ui/card.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import { PLATFORM_ROLE_LABELS_VI } from '../i18n/vi.js';
import { intlLocale, t } from '../i18n/locale.js';
import { ROLE_GRANT_LABELS } from '../components/ui/code-labels.js';
import PageHeader from '../components/ui/page-header.jsx';
import ClosureSuccessors from '../features/platform/ClosureSuccessors.jsx';
import PlatformGovernance from '../features/platform/PlatformGovernance.jsx';

const platformRoleList = (roles) => (roles.length ? roles.map((role) => PLATFORM_ROLE_LABELS_VI[role] || role).join(', ') : t('Không có'));
const initialQuery = Object.freeze({ search: '', status: '', emailVerified: '', platformRole: '', sort: 'displayName', direction: 'asc', limit: 20, offset: 0 });
const NEXT_USER_STATUSES = Object.freeze({
  active: ['suspended', 'disabled_pseudonymized'],
  suspended: ['active', 'disabled_pseudonymized'],
});

const USER_STATUS_VI = Object.freeze({
  pending_verification: t('Chờ xác minh'),
  active: t('Đang hoạt động'),
  suspended: t('Đang tạm khóa'),
  disabled_pseudonymized: t('Đã đóng (ẩn danh)'),
});

export default function PlatformUsersPage() {
  const { platformRoles, user: currentUser } = useAuth();
  const [draft, setDraft] = useState({ search: '', status: '', emailVerified: '', platformRole: '', sort: 'displayName', direction: 'asc' });
  const [query, setQuery] = useState(initialQuery);
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ limit: 20, offset: 0, total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [selectedUserId, setSelectedUserId] = useState(null);
  const manageHeadingRef = useRef(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // The management panel sits below the list; bring it into view when a user is picked.
  useEffect(() => {
    if (selectedUserId) manageHeadingRef.current?.focus();
  }, [selectedUserId]);
  const [nextStatus, setNextStatus] = useState('suspended');
  const [statusReason, setStatusReason] = useState('');
  const [incidentRef, setIncidentRef] = useState('');
  const [statusPassword, setStatusPassword] = useState('');
  const [closureConfirmed, setClosureConfirmed] = useState(false);
  // null until every group this account alone owns has a new owner.
  const [successors, setSuccessors] = useState(null);

  const [modReason, setModReason] = useState('');
  const [modPassword, setModPassword] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [actionNotice, setActionNotice] = useState('');

  const reload = useCallback(async (signal) => {
    setLoading(true);
    setError(null);
    try {
      const result = await listPlatformUsers({ ...query, emailVerified: query.emailVerified || null }, { signal });
      setItems(result.items);
      setPagination(result.pagination);
    } catch (nextError) {
      if (!signal?.aborted) setError(nextError);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [reload]);

  if (!platformRoles?.includes('platform_admin')) return <Navigate to="/app" replace />;

  const selectedUser = items.find((item) => item.userPublicId === selectedUserId) ?? null;
  const allowedNextStatuses = selectedUser ? (NEXT_USER_STATUSES[selectedUser.status] ?? []) : [];
  const isSelf = Boolean(selectedUser && currentUser?.publicId && currentUser.publicId === selectedUser.userPublicId);
  const hasModeratorRole = Boolean(selectedUser?.platformRoles?.includes('platform_moderator'));
  const isPlatformAdminTarget = Boolean(selectedUser?.platformRoles?.includes('platform_admin'));
  // Locking a Platform Admin is for a security incident; closing one needs the role removed first.
  const needsIncident = isPlatformAdminTarget && nextStatus === 'suspended';
  const moderatorDisabledReason = !selectedUser
    ? ''
    : isSelf
      ? t('Quản trị viên nền tảng không thể tự cấp hoặc thu hồi vai trò Kiểm duyệt viên nền tảng trên tài khoản của chính mình.')
      : !hasModeratorRole
        ? t('Cấp quyền kiểm duyệt cần hai phê duyệt: gửi đề nghị ở mục "Quyền nền tảng".')
        : selectedUser.status !== 'active'
          ? t('Chỉ có thể cập nhật vai trò Kiểm duyệt viên nền tảng cho tài khoản đang hoạt động.')
          : '';

  function selectUser(target) {
    setSelectedUserId(target.userPublicId);
    const transitions = NEXT_USER_STATUSES[target.status] ?? [];
    setNextStatus(transitions[0] ?? 'suspended');
    setStatusReason('');
    setIncidentRef('');
    setStatusPassword('');
    setClosureConfirmed(false);
    setSuccessors(null);
    setModReason('');
    setModPassword('');
    setActionError(null);
    setActionNotice('');
  }

  async function handleStatusSubmit(event) {
    event.preventDefault();
    if (actionBusy || !selectedUser || !allowedNextStatuses.includes(nextStatus) || !statusReason.trim() || !statusPassword) return;
    if (nextStatus === 'disabled_pseudonymized' && (!closureConfirmed || (!isPlatformAdminTarget && !successors))) return;
    setActionBusy(true);
    setActionError(null);
    setActionNotice('');
    try {
      const updated = await changePlatformUserStatus(selectedUser.userPublicId, {
        status: nextStatus,
        reason: statusReason.trim(),
        stepUpPassword: statusPassword,
        ...(needsIncident && { incidentRef: incidentRef.trim() }),
        ...(nextStatus === 'disabled_pseudonymized' && successors?.length > 0 && { communityOwnerSuccessors: successors }),
      });
      setStatusReason('');
      setClosureConfirmed(false);
      setSuccessors(null);
      setActionNotice(t('Đã cập nhật trạng thái tài khoản sang {status}.', { status: USER_STATUS_VI[updated.status] || updated.status }));
      const transitions = NEXT_USER_STATUSES[updated.status] ?? [];
      setNextStatus(transitions[0] ?? 'suspended');
      await reload();
    } catch (requestError) {
      setActionError(requestError);
    } finally {
      setStatusPassword('');
      setActionBusy(false);
    }
  }

  async function handleModeratorSubmit(event) {
    event.preventDefault();
    if (actionBusy || !selectedUser || moderatorDisabledReason || !modReason.trim() || !modPassword) return;
    setActionBusy(true);
    setActionError(null);
    setActionNotice('');
    try {
      const updated = await updatePlatformModeratorRole(selectedUser.userPublicId, {
        action: 'revoke',
        reason: modReason.trim(),
        stepUpPassword: modPassword,
      });
      setModReason('');
      setActionNotice(t('Quyền Kiểm duyệt viên nền tảng hiện ở trạng thái: {status}.', { status: ROLE_GRANT_LABELS[updated.status] || updated.status }));
      await reload();
    } catch (requestError) {
      setActionError(requestError);
    } finally {
      setModPassword('');
      setActionBusy(false);
    }
  }

  const submit = (event) => { event.preventDefault(); setQuery({ ...draft, limit: 20, offset: 0 }); };
  const move = (offset) => setQuery((current) => ({ ...current, offset }));

  return (
    <div className="grid gap-4">
    <PageHeader eyebrow={t('Quản trị nền tảng')} title={t('Người dùng')} titleId="platform-users-title" description={t('Quản lý trạng thái tài khoản và quyền Kiểm duyệt viên nền tảng. Mọi thay đổi đều yêu cầu lý do, mật khẩu xác nhận và kiểm tra quyền phía máy chủ.')} />
    <Card className="content-card" aria-labelledby="platform-users-title">

      <CanonicalErrorAlert error={actionError} />
      {actionNotice && <p className="notice my-3" role="status">{actionNotice}</p>}

      <form className={`ll-filter-form my-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 ${filtersOpen ? 'is-open' : ''}`} onSubmit={submit}>
        <label className="field">{t('Tìm theo UUID, Email hoặc tên hiển thị')}<Input name="platform_users_f1" value={draft.search} onChange={(event) => setDraft({ ...draft, search: event.target.value })} /></label>
        <Button className="ll-filter-toggle" variant="secondary" type="button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((value) => !value)}>
          {filtersOpen ? t('Ẩn bộ lọc') : t('Bộ lọc và sắp xếp')}
        </Button>
        <label className="field">{t('Trạng thái tài khoản')}<select name="platform_users_f2" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })}><option value="">{t('Tất cả trạng thái')}</option><option value="pending_verification">{t('Chờ xác minh')}</option><option value="active">{t('Đang hoạt động')}</option><option value="suspended">{t('Đang tạm khóa')}</option><option value="disabled_pseudonymized">{t('Đã đóng')}</option></select></label>
        <label className="field">{t('Xác minh Email')}<select name="platform_users_f3" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={draft.emailVerified} onChange={(event) => setDraft({ ...draft, emailVerified: event.target.value })}><option value="">{t('Tất cả')}</option><option value="true">{t('Đã xác minh')}</option><option value="false">{t('Chưa xác minh')}</option></select></label>
        <label className="field">{t('Vai trò nền tảng')}<select name="platform_users_f4" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={draft.platformRole} onChange={(event) => setDraft({ ...draft, platformRole: event.target.value })}><option value="">{t('Tất cả vai trò')}</option>{Object.entries(PLATFORM_ROLE_LABELS_VI).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="field">{t('Sắp xếp theo')}<select name="platform_users_f5" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={draft.sort} onChange={(event) => setDraft({ ...draft, sort: event.target.value })}><option value="displayName">{t('Tên hiển thị')}</option><option value="createdAt">{t('Ngày tạo')}</option></select></label>
        <label className="field">{t('Thứ tự')}<select name="platform_users_f6" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={draft.direction} onChange={(event) => setDraft({ ...draft, direction: event.target.value })}><option value="asc">{t('Tăng dần')}</option><option value="desc">{t('Giảm dần')}</option></select></label>
        <div className="flex items-end"><Button type="submit" wide>{t('Áp dụng bộ lọc')}</Button></div>
      </form>
      <CanonicalErrorAlert error={error} />
      {loading ? <p role="status" aria-live="polite">{t('Đang tải danh sách người dùng…')}</p> : error ? <div className="mt-4"><Button variant="secondary" onClick={() => { const controller = new AbortController(); void reload(controller.signal); }}>{t('Thử lại')}</Button></div> : items.length === 0 ? <p className="muted-copy" role="status">{t('Không tìm thấy người dùng phù hợp.')}</p> : (
        <div className="rounded-xl border border-hairline">
          <table className="ll-stack-table w-full text-left text-sm">
            <caption className="sr-only">{t('Danh sách người dùng được phép hiển thị cho Quản trị viên nền tảng')}</caption>
            <thead className="bg-canvas text-teal-900">
              <tr>
                <th className="p-3" scope="col">{t('Người dùng')}</th>
                <th className="p-3" scope="col">{t('Trạng thái')}</th>
                <th className="p-3" scope="col">{t('Vai trò nền tảng')}</th>
                <th className="p-3" scope="col">{t('Ngày tạo')}</th>
                <th className="p-3" scope="col"><span className="sr-only">{t('Thao tác')}</span></th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr className={`border-t border-hairline ${selectedUserId === item.userPublicId ? 'bg-teal-100/40' : ''}`} key={item.userPublicId}>
                  <th className="p-3 font-semibold [overflow-wrap:anywhere]" scope="row">
                    {item.displayName}
                    <span className="block text-sm font-normal text-text-secondary">{item.email}</span>
                    <span className="block select-all break-all text-xs font-normal text-muted">{t('Mã {userPublicId}', { userPublicId: item.userPublicId })}</span>
                  </th>
                  <td className="p-3" data-label={t('Trạng thái')}>
                    <span className={`ll-user-status is-${item.status}`}>{USER_STATUS_VI[item.status] || t('Không xác định')}</span>
                    {!item.emailVerified && item.status !== 'pending_verification' && <span className="block text-xs text-muted">{t('Email chưa xác minh')}</span>}
                  </td>
                  <td className="p-3" data-label={t('Vai trò')}>{platformRoleList(item.platformRoles)}</td>
                  <td className="p-3 tabular-nums" data-label={t('Ngày tạo')}>{new Date(item.createdAt).toLocaleDateString(intlLocale())}</td>
                  <td className="p-3 text-right">
                    <Button className="whitespace-nowrap" variant={selectedUserId === item.userPublicId ? 'primary' : 'secondary'} type="button" aria-label={t('Quản lý {displayName}', { displayName: item.displayName })} onClick={() => selectUser(item)}>{t('Quản lý')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted" aria-live="polite">{t('{total} người dùng', { total: pagination.total })}</p><div className="flex gap-2"><Button variant="secondary" disabled={loading || pagination.offset === 0} onClick={() => move(Math.max(0, pagination.offset - pagination.limit))}>{t('Trang trước')}</Button><Button variant="secondary" disabled={loading || pagination.offset + pagination.limit >= pagination.total} onClick={() => move(pagination.offset + pagination.limit)}>{t('Trang sau')}</Button></div></div>

      {selectedUser && (
        <section className="mt-6 grid gap-5 rounded-xl border border-hairline bg-canvas/30 p-5" aria-labelledby="manage-user-title">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="manage-user-title" ref={manageHeadingRef} tabIndex={-1} className="text-xl font-semibold">{t('Quản lý {displayName}', { displayName: selectedUser.displayName })}</h2>
              <p className="text-sm text-muted break-all">{t('{userPublicId} · Trạng thái:', { userPublicId: selectedUser.userPublicId })}{' '}<strong>{USER_STATUS_VI[selectedUser.status] || selectedUser.status.replaceAll('_', ' ')}</strong>{' '}{t('· Vai trò:')}{' '}<strong>{platformRoleList(selectedUser.platformRoles)}</strong></p>
            </div>
            <Button variant="quiet" type="button" onClick={() => setSelectedUserId(null)}>{t('Đóng')}</Button>
          </div>

          <div className="rounded-xl border border-hairline bg-surface p-4">
            <h3 className="text-base font-semibold">{t('Trạng thái vòng đời tài khoản')}</h3>
            {allowedNextStatuses.length === 0 ? (
              <p className="mt-2 text-sm text-muted">{t('Không có chuyển đổi trạng thái khả dụng cho tài khoản đang ở trạng thái')}{' '}<strong>{USER_STATUS_VI[selectedUser.status] || selectedUser.status.replaceAll('_', ' ')}</strong>.</p>
            ) : (
              <form className="mt-3 grid gap-3 sm:grid-cols-3" onSubmit={handleStatusSubmit} aria-busy={actionBusy}>
                <label className="field">{t('Trạng thái đích *')}<select name="platform_users_f7" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={nextStatus} onChange={(event) => { setNextStatus(event.target.value); setClosureConfirmed(false); }} disabled={actionBusy}>{allowedNextStatuses.map((option) => <option key={option} value={option}>{option === 'active' ? t('Đang hoạt động') : option === 'suspended' ? t('Đang tạm khóa') : t('Đóng và ẩn danh hóa tài khoản')}</option>)}</select></label>
                <label className="field">{t('Lý do *')}<Input name="platform_users_f8" value={statusReason} maxLength={500} onChange={(event) => setStatusReason(event.target.value)} required disabled={actionBusy} /></label>
                <label className="field">{t('Mật khẩu xác nhận *')}<Input name="platform_users_f9" type="password" autoComplete="current-password" value={statusPassword} onChange={(event) => setStatusPassword(event.target.value)} required disabled={actionBusy} /></label>
                {needsIncident && (
                  <label className="field sm:col-span-3">{t('Mã sự cố bảo mật *')}<Input name="platform_users_incident" value={incidentRef} maxLength={100} onChange={(event) => setIncidentRef(event.target.value)} required disabled={actionBusy} /><span className="text-sm text-muted">{t('Chỉ khóa tài khoản Quản trị viên nền tảng khi có sự cố bảo mật thật. Muốn lấy lại quyền thì dùng đề nghị ở mục "Quyền nền tảng". Người khác sẽ hậu kiểm.')}</span></label>
                )}
                {nextStatus === 'disabled_pseudonymized' && !isPlatformAdminTarget && (
                  <ClosureSuccessors key={selectedUser.userPublicId} userPublicId={selectedUser.userPublicId} disabled={actionBusy} onChange={setSuccessors} />
                )}
                {nextStatus === 'disabled_pseudonymized' && (
                  <label className="sm:col-span-3 flex items-start gap-3 text-sm text-ink">
                    <input name="platform_users_f10" className="mt-1 size-4 accent-teal-700" type="checkbox" checked={closureConfirmed} onChange={(event) => setClosureConfirmed(event.target.checked)} disabled={actionBusy} />
                    <span>{t('Tôi hiểu thao tác này sẽ đóng vĩnh viễn và ẩn danh hóa tài khoản này.')}</span>
                  </label>
                )}
                <div className="sm:col-span-3">
                  <Button type="submit" variant={nextStatus === 'disabled_pseudonymized' ? 'danger' : 'secondary'} disabled={actionBusy || !statusReason.trim() || !statusPassword || (needsIncident && incidentRef.trim().length < 3) || (nextStatus === 'disabled_pseudonymized' && (!closureConfirmed || (!isPlatformAdminTarget && !successors)))}>{actionBusy ? t('Đang lưu…') : nextStatus === 'disabled_pseudonymized' ? t('Đóng tài khoản') : t('Cập nhật trạng thái')}</Button>
                </div>
              </form>
            )}
          </div>

          <div className="rounded-xl border border-hairline bg-surface p-4">
            <h3 className="text-base font-semibold">{t('Thu hồi quyền Kiểm duyệt viên nền tảng')}</h3>
            {moderatorDisabledReason ? (
              <p className="mt-2 text-sm text-muted">{moderatorDisabledReason}</p>
            ) : (
              <form className="mt-3 grid gap-3 sm:grid-cols-3" onSubmit={handleModeratorSubmit} aria-busy={actionBusy}>
                <label className="field">{t('Lý do *')}<Input name="platform_users_f11" value={modReason} maxLength={500} onChange={(event) => setModReason(event.target.value)} required disabled={actionBusy} /></label>
                <label className="field">{t('Mật khẩu xác nhận *')}<Input name="platform_users_f12" type="password" autoComplete="current-password" value={modPassword} onChange={(event) => setModPassword(event.target.value)} required disabled={actionBusy} /></label>
                <div className="flex items-end">
                  <Button type="submit" variant="danger" wide disabled={actionBusy || !modReason.trim() || !modPassword}>
                    {actionBusy ? t('Đang lưu…') : t('Thu hồi quyền kiểm duyệt')}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </section>
      )}
    </Card>
    <PlatformGovernance selectedUser={selectedUser} isSelf={isSelf} onChanged={() => reload()} />
    </div>
  );
}
