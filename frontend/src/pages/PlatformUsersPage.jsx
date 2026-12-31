import OrderToggle from '../components/ui/order-toggle.jsx';
import { SkeletonTable } from '../components/ui/skeleton.jsx';
import { useCallback, useEffect, useState } from 'react';
import {
  changePlatformUserStatus,
  listPlatformUsers,
  updatePlatformModeratorRole,
} from '../api/platform-admin.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import Button from '../components/ui/button.jsx';
import RevealPanel from '../components/ui/reveal-panel.jsx';
import Input from '../components/ui/input.jsx';
import { Card } from '../components/ui/card.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import { PLATFORM_ROLE_LABELS_VI } from '../i18n/vi.js';
import { intlLocale, t } from '../i18n/locale.js';
import { ROLE_GRANT_LABELS } from '../components/ui/code-labels.js';
import PageHeader from '../components/ui/page-header.jsx';
import ClosureRequestPanel from '../features/platform/ClosureRequestPanel.jsx';
import PlatformGovernance from '../features/platform/PlatformGovernance.jsx';
import Toast from '../components/ui/toast.jsx';
import ActionDialog from '../features/community/ActionDialog.jsx';

const platformRoleList = (roles) => (roles.length ? roles.map((role) => PLATFORM_ROLE_LABELS_VI[role] || role).join(', ') : t('Không có'));
const initialQuery = Object.freeze({ search: '', status: '', emailVerified: '', platformRole: '', sort: 'displayName', direction: 'asc', limit: 20, offset: 0 });
// Locking and reopening are one-person acts. Closing goes through a request.
const NEXT_USER_STATUS = Object.freeze({ active: 'suspended', suspended: 'active' });

const USER_STATUS_VI = Object.freeze({
  pending_verification: t('Chờ xác minh'),
  active: t('Đang hoạt động'),
  suspended: t('Đang tạm khóa'),
  disabled_pseudonymized: t('Đã đóng (ẩn danh)'),
});

export default function PlatformUsersPage() {
  const { user: currentUser } = useAuth();
  const [draft, setDraft] = useState({ search: '', status: '', emailVerified: '', platformRole: '', sort: 'displayName', direction: 'asc' });
  const [query, setQuery] = useState(initialQuery);
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ limit: 20, offset: 0, total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [selectedUserId, setSelectedUserId] = useState(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [statusReason, setStatusReason] = useState('');
  const [externalRef, setExternalRef] = useState('');
  const [statusPassword, setStatusPassword] = useState('');
  // Tells the panels about requests on this page to read them again.
  const [requestsVersion, setRequestsVersion] = useState(0);
  const requestsChanged = () => setRequestsVersion((value) => value + 1);

  const [modReason, setModReason] = useState('');
  const [modPassword, setModPassword] = useState('');
  const [confirmingRevoke, setConfirmingRevoke] = useState(null);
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

  const selectedUser = items.find((item) => item.userPublicId === selectedUserId) ?? null;
  const nextStatus = NEXT_USER_STATUS[selectedUser?.status] ?? '';
  const isSelf = Boolean(selectedUser && currentUser?.publicId && currentUser.publicId === selectedUser.userPublicId);
  const hasModeratorRole = Boolean(selectedUser?.platformRoles?.includes('platform_moderator'));
  const isPlatformAdminTarget = Boolean(selectedUser?.platformRoles?.includes('platform_admin'));
  // Locking a Platform Admin is for a security incident, which the server numbers and someone else reviews.
  const opensIncident = isPlatformAdminTarget && nextStatus === 'suspended';
  const moderatorDisabledReason = !selectedUser
    ? ''
    : isSelf
      ? t('Quản trị viên nền tảng không thể tự cấp hoặc thu hồi vai trò Kiểm duyệt viên nền tảng trên tài khoản của chính mình.')
      : selectedUser.status !== 'active'
        ? t('Chỉ có thể cập nhật vai trò Kiểm duyệt viên nền tảng cho tài khoản đang hoạt động.')
        : '';

  function selectUser(target) {
    setSelectedUserId(target.userPublicId);
    setStatusReason('');
    setExternalRef('');
    setStatusPassword('');
    setModReason('');
    setModPassword('');
    setActionError(null);
    setActionNotice('');
  }

  async function handleStatusSubmit(event) {
    event.preventDefault();
    if (actionBusy || !selectedUser || !nextStatus || !statusReason.trim() || !statusPassword) return;
    setActionBusy(true);
    setActionError(null);
    setActionNotice('');
    try {
      const updated = await changePlatformUserStatus(selectedUser.userPublicId, {
        status: nextStatus,
        reason: statusReason.trim(),
        stepUpPassword: statusPassword,
        ...(opensIncident && { externalRef: externalRef.trim() }),
      });
      setStatusReason('');
      setExternalRef('');
      if (updated.incidentCode) setActionNotice(t('Đã khóa tài khoản. Mã sự cố: {code}. Một Quản trị viên nền tảng khác cần hậu kiểm ở mục "Quyền nền tảng".', { code: updated.incidentCode }));
      else setActionNotice(updated.status === 'active' ? t('Đã mở lại tài khoản {name}.', { name: selectedUser.displayName }) : t('Đã tạm khóa tài khoản {name}.', { name: selectedUser.displayName }));
      requestsChanged();
      await reload();
    } catch (requestError) {
      setActionError(requestError);
    } finally {
      setStatusPassword('');
      setActionBusy(false);
    }
  }

  function handleModeratorSubmit(event) {
    event.preventDefault();
    if (actionBusy || !selectedUser || moderatorDisabledReason || !modReason.trim() || !modPassword) return;
    setConfirmingRevoke(selectedUser);
  }

  async function revokeModerator() {
    if (actionBusy || !selectedUser) return;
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

  // What an action did is told where the person is looking: in the open panel, otherwise above the list.
  const feedback = (
    <>
      <CanonicalErrorAlert error={actionError} />
      {actionNotice && <Toast>{actionNotice}</Toast>}
    </>
  );

  return (
    <div className="grid gap-4">
    <PageHeader eyebrow={t('Quản trị nền tảng')} title={t('Người dùng')} titleId="platform-users-title" description={t('Quản lý trạng thái tài khoản và quyền Kiểm duyệt viên nền tảng. Mọi thay đổi đều cần lý do và mật khẩu xác nhận.')} />
    <Card className="content-card" aria-labelledby="platform-users-title">

      {!selectedUser && feedback}

      <form className={`ll-filter-form my-5 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3 ${filtersOpen ? 'is-open' : ''}`} onSubmit={submit}>
        <label className="field"><span>{t('Tìm theo tên, email hoặc mã người dùng')}</span><Input name="platform_users_f1" value={draft.search} onChange={(event) => setDraft({ ...draft, search: event.target.value })} /></label>
        <Button className="ll-filter-toggle" variant="secondary" type="button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((value) => !value)}>
          {filtersOpen ? t('Ẩn bộ lọc') : t('Bộ lọc và sắp xếp')}
        </Button>
        <label className="field"><span>{t('Trạng thái tài khoản')}</span><select name="platform_users_f2" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })}><option value="">{t('Tất cả trạng thái')}</option><option value="pending_verification">{t('Chờ xác minh')}</option><option value="active">{t('Đang hoạt động')}</option><option value="suspended">{t('Đang tạm khóa')}</option><option value="disabled_pseudonymized">{t('Đã đóng')}</option></select></label>
        <label className="field"><span>{t('Xác minh Email')}</span><select name="platform_users_f3" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={draft.emailVerified} onChange={(event) => setDraft({ ...draft, emailVerified: event.target.value })}><option value="">{t('Tất cả')}</option><option value="true">{t('Đã xác minh')}</option><option value="false">{t('Chưa xác minh')}</option></select></label>
        <label className="field"><span>{t('Vai trò nền tảng')}</span><select name="platform_users_f4" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={draft.platformRole} onChange={(event) => setDraft({ ...draft, platformRole: event.target.value })}><option value="">{t('Tất cả vai trò')}</option>{Object.entries(PLATFORM_ROLE_LABELS_VI).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="field"><span>{t('Sắp xếp theo')}</span><select name="platform_users_f5" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={draft.sort} onChange={(event) => setDraft({ ...draft, sort: event.target.value })}><option value="displayName">{t('Tên hiển thị')}</option><option value="createdAt">{t('Ngày tạo')}</option></select></label>
        <OrderToggle value={draft.direction} onChange={(direction) => { setDraft({ ...draft, direction }); setQuery((current) => ({ ...current, direction, offset: 0 })); }} />
        <div className="flex items-end"><Button type="submit" wide>{t('Áp dụng bộ lọc')}</Button></div>
      </form>
      <CanonicalErrorAlert error={error} onRetry={() => { void reload(); }} />
      {loading ? <div><span className="sr-only">{t('Đang tải danh sách người dùng…')}</span><SkeletonTable rows={20} cols={4} /></div> : error ? null : items.length === 0 ? <p className="muted-copy" role="status">{t('Không tìm thấy người dùng phù hợp.')}</p> : (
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
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted" aria-live="polite">{t('{total} người dùng', { total: pagination.total })}</p>{(pagination.offset > 0 || pagination.total > pagination.limit) && <div data-pager className="flex gap-2"><Button variant="secondary" disabled={loading || pagination.offset === 0} onClick={() => move(Math.max(0, pagination.offset - pagination.limit))}>{t('Trang trước')}</Button><Button variant="secondary" disabled={loading || pagination.offset + pagination.limit >= pagination.total} onClick={() => move(pagination.offset + pagination.limit)}>{t('Trang sau')}</Button></div>}</div>

      {selectedUser && (
        <RevealPanel key={selectedUser.userPublicId}>
        <section className="mt-6 grid gap-5 rounded-xl border border-hairline bg-canvas/30 p-5" aria-labelledby="manage-user-title">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="manage-user-title" tabIndex={-1} className="text-xl font-semibold">{t('Quản lý {displayName}', { displayName: selectedUser.displayName })}</h2>
              <p className="text-sm text-muted [overflow-wrap:anywhere]">{t('{userPublicId}, trạng thái:', { userPublicId: selectedUser.userPublicId })}{' '}<strong>{USER_STATUS_VI[selectedUser.status] || selectedUser.status.replaceAll('_', ' ')}</strong><span className="ll-gap" />{t('Vai trò:')}{' '}<strong>{platformRoleList(selectedUser.platformRoles)}</strong></p>
            </div>
            <Button variant="quiet" type="button" onClick={() => setSelectedUserId(null)}>{t('Đóng')}</Button>
          </div>
          {feedback}

          {nextStatus && !isSelf && (
            <form className="grid gap-3 rounded-xl border border-hairline bg-surface p-4 sm:grid-cols-2" onSubmit={handleStatusSubmit} aria-busy={actionBusy}>
              <div className="sm:col-span-2">
                <h3 className="text-base font-semibold">{nextStatus === 'active' ? t('Mở lại tài khoản') : t('Tạm khóa tài khoản')}</h3>
                <p className="mt-1 text-sm text-muted">{nextStatus === 'active' ? t('Người dùng đăng nhập lại được với mật khẩu cũ.') : t('Người dùng bị đăng xuất ngay và không đăng nhập được cho tới khi mở lại. Dữ liệu được giữ nguyên.')}</p>
              </div>
              <label className="field"><span>{t('Lý do')}</span><Input name="platform_users_f8" value={statusReason} maxLength={500} onChange={(event) => setStatusReason(event.target.value)} required disabled={actionBusy} /></label>
              <label className="field"><span>{t('Mật khẩu của bạn')}</span><Input name="platform_users_f9" type="password" autoComplete="current-password" value={statusPassword} onChange={(event) => setStatusPassword(event.target.value)} required disabled={actionBusy} /></label>
              {opensIncident && (
                <label className="field sm:col-span-2"><span>{t('Số phiếu bên ngoài (nếu có)')}</span><Input name="platform_users_external_ref" value={externalRef} maxLength={100} onChange={(event) => setExternalRef(event.target.value)} disabled={actionBusy} /><span className="text-sm text-muted">{t('Chỉ khóa Quản trị viên nền tảng khi có sự cố bảo mật thật. Hệ thống tự tạo mã sự cố; ô này dành cho số phiếu ở công cụ khác của bạn. Người khác sẽ hậu kiểm. Muốn lấy lại quyền thì dùng đề nghị ở mục "Quyền nền tảng".')}</span></label>
              )}
              <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                <Button type="submit" variant={nextStatus === 'active' ? 'primary' : 'danger'} disabled={actionBusy || !statusReason.trim() || !statusPassword}>{actionBusy ? t('Đang lưu…') : nextStatus === 'active' ? t('Mở lại tài khoản') : t('Tạm khóa tài khoản')}</Button>
                {!actionBusy && (!statusReason.trim() || !statusPassword) && <span className="text-sm text-muted">{t('Nhập lý do và mật khẩu để bấm được.')}</span>}
              </div>
            </form>
          )}

          {isSelf ? (
            <p className="text-sm text-muted">{t('Đây là tài khoản của bạn. Đổi mật khẩu hoặc đóng tài khoản ở trang "Tài khoản của bạn". Xin từ nhiệm ở mục "Quyền nền tảng" bên dưới.')}</p>
          ) : nextStatus ? (
            <ClosureRequestPanel user={selectedUser} version={requestsVersion} onChanged={requestsChanged} />
          ) : (
            <p className="text-sm text-muted">{selectedUser.status === 'pending_verification' ? t('Tài khoản chưa xác minh email nên chưa khóa hay đóng được.') : t('Tài khoản đã đóng nên không còn thao tác nào.')}</p>
          )}

          {hasModeratorRole && (
          <div className="rounded-xl border border-hairline bg-surface p-4">
            <h3 className="text-base font-semibold">{t('Thu hồi quyền Kiểm duyệt viên nền tảng')}</h3>
            {moderatorDisabledReason ? (
              <p className="mt-2 text-sm text-muted">{moderatorDisabledReason}</p>
            ) : (
              <form className="mt-3 grid gap-3 sm:grid-cols-3" onSubmit={handleModeratorSubmit} aria-busy={actionBusy}>
                <label className="field"><span>{t('Lý do')}</span><Input name="platform_users_f11" value={modReason} maxLength={500} onChange={(event) => setModReason(event.target.value)} required disabled={actionBusy} /></label>
                <label className="field"><span>{t('Mật khẩu của bạn')}</span><Input name="platform_users_f12" type="password" autoComplete="current-password" value={modPassword} onChange={(event) => setModPassword(event.target.value)} required disabled={actionBusy} /></label>
                <div className="flex items-end">
                  <Button type="submit" variant="danger" wide disabled={actionBusy || !modReason.trim() || !modPassword}>
                    {actionBusy ? t('Đang lưu…') : t('Thu hồi quyền kiểm duyệt')}
                  </Button>
                </div>
              </form>
            )}
          </div>
          )}
        </section>
        </RevealPanel>
      )}
    </Card>
    {confirmingRevoke && confirmingRevoke.userPublicId === selectedUser?.userPublicId && (
      <ActionDialog
        danger
        title={t('Thu hồi quyền kiểm duyệt?')}
        description={t('{name} sẽ không còn kiểm duyệt nội dung trên toàn nền tảng.', { name: confirmingRevoke.displayName || confirmingRevoke.email })}
        confirmLabel={t('Thu hồi quyền')}
        onConfirm={async () => { await revokeModerator(); setConfirmingRevoke(null); }}
        onClose={() => setConfirmingRevoke(null)}
      />
    )}
    <PlatformGovernance selectedUser={selectedUser} isSelf={isSelf} version={requestsVersion} onChanged={() => { requestsChanged(); return reload(); }} />
    </div>
  );
}
