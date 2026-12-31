import OrderToggle from '../components/ui/order-toggle.jsx';
import { useCallback, useEffect, useState } from 'react';
import {
  assignPlatformOrgAdmin,
  createPlatformOrganization,
  listPlatformOrganizations,
  listPlatformOrgAdmins,
  listClosureSuccessors,
  removePlatformOrgAdmin,
  setPlatformOrganizationStatus,
} from '../api/platform-admin.js';
import Button from '../components/ui/button.jsx';
import RevealPanel from '../components/ui/reveal-panel.jsx';
import Input from '../components/ui/input.jsx';
import { Card } from '../components/ui/card.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import { intlLocale, t } from '../i18n/locale.js';
import { ORG_ROLE_LABELS_VI } from '../i18n/vi.js';
import PageHeader from '../components/ui/page-header.jsx';
import OrgAdminRoster from '../features/platform/OrgAdminRoster.jsx';
import RecipientPicker from '../components/RecipientPicker.jsx';
import { useAccountSearch } from '../features/platform/useAccountSearch.js';
import Toast from '../components/ui/toast.jsx';
import LoadingState from '../components/ui/loading-state.jsx';

const initialQuery = Object.freeze({ search: '', status: '', sort: 'name', direction: 'asc', limit: 20, offset: 0 });
// Each state has one way on. Approving a new organization and reopening a locked one send the same status.
const STATUS_ACTIONS = Object.freeze({
  draft: { to: 'approved', variant: 'primary', label: t('Duyệt tổ chức'), effect: t('Thành viên vào được tổ chức ngay sau khi duyệt.'), done: (name) => t('Tổ chức "{name}" đã được duyệt.', { name }) },
  approved: { to: 'suspended', variant: 'danger', label: t('Tạm khóa tổ chức'), effect: t('Thành viên được báo và chưa vào được tổ chức cho tới khi mở lại. Dữ liệu và Không gian cá nhân của họ không bị ảnh hưởng.'), done: (name) => t('Tổ chức "{name}" đã bị tạm khóa.', { name }) },
  suspended: { to: 'approved', variant: 'primary', label: t('Mở lại tổ chức'), effect: t('Thành viên được báo và dùng tiếp như trước.'), done: (name) => t('Tổ chức "{name}" đã được mở lại.', { name }) },
});

const ORG_STATUS_VI = Object.freeze({ draft: t('Bản nháp'), approved: t('Đã duyệt'), suspended: t('Đang tạm khóa') });

export default function PlatformOrganizationsPage() {
  const [draft, setDraft] = useState({ search: '', status: '', sort: 'name', direction: 'asc' });
  const [query, setQuery] = useState(initialQuery);
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ limit: 20, offset: 0, total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [newOrgName, setNewOrgName] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [sameName, setSameName] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [actionNotice, setActionNotice] = useState('');

  const [selectedOrgId, setSelectedOrgId] = useState(null);
  const [orgAdminUserId, setOrgAdminUserId] = useState('');
  const accounts = useAccountSearch();
  const [orgAdminPassword, setOrgAdminPassword] = useState('');
  const [replacement, setReplacement] = useState(null);
  const [replacementReason, setReplacementReason] = useState('');
  const [statusReason, setStatusReason] = useState('');
  const [statusPassword, setStatusPassword] = useState('');

  const reload = useCallback(async (signal) => {
    setLoading(true);
    setError(null);
    try {
      const result = await listPlatformOrganizations(query, { signal });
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

  const selectedOrg = items.find((item) => item.organizationPublicId === selectedOrgId) ?? null;
  const statusAction = STATUS_ACTIONS[selectedOrg?.status] ?? null;

  function selectOrg(org) {
    setSelectedOrgId(org.organizationPublicId);
    setStatusReason('');
    setStatusPassword('');
    setOrgAdminUserId('');
    setOrgAdminPassword('');
    setReplacement(null);
    setReplacementReason('');
    setActionError(null);
    setActionNotice('');
  }

  async function handleCreateOrg(event) {
    event.preventDefault();
    if (actionBusy || !newOrgName.trim() || !createPassword) return;
    setActionBusy(true);
    setActionError(null);
    setActionNotice('');
    try {
      const created = await createPlatformOrganization({ name: newOrgName.trim(), stepUpPassword: createPassword, allowDuplicateName: sameName === newOrgName.trim() });
      setSameName('');
      setNewOrgName('');
      setActionNotice(t('Đã tạo tổ chức nháp "{name}".', { name: created.name }));
      await reload();
      setSelectedOrgId(created.organizationId);
    } catch (requestError) {
      if (requestError?.response?.data?.error?.code === 'ORG_NAME_IN_USE') setSameName(newOrgName.trim());
      setActionError(requestError);
    } finally {
      setCreatePassword('');
      setActionBusy(false);
    }
  }

  async function handleAssignOrgAdmin(event) {
    event.preventDefault();
    if (actionBusy || !selectedOrg || !orgAdminUserId.trim() || !orgAdminPassword) return;
    setActionBusy(true);
    setActionError(null);
    setActionNotice('');
    try {
      await assignPlatformOrgAdmin(selectedOrg.organizationPublicId, {
        userId: orgAdminUserId.trim(),
        stepUpPassword: orgAdminPassword,
        ...(replacement?.userId === orgAdminUserId.trim() && { replaceRoles: true, reason: replacementReason.trim() }),
      });
      setReplacement(null);
      setReplacementReason('');
      setOrgAdminUserId('');
      setActionNotice(t('Đã phân công Quản trị tổ chức cho "{name}".', { name: selectedOrg.name }));
      await reload();
    } catch (requestError) {
      const failure = requestError?.response?.data?.error;
      if (failure?.code === 'ROLE_REPLACEMENT_REQUIRED') setReplacement({ userId: orgAdminUserId.trim(), roles: (failure.details ?? []).map((item) => item.issue) });
      else setActionError(requestError);
    } finally {
      setOrgAdminPassword('');
      setActionBusy(false);
    }
  }

  async function handleStatusChange(event) {
    event.preventDefault();
    if (actionBusy || !statusAction || !statusReason.trim() || !statusPassword) return;
    setActionBusy(true);
    setActionError(null);
    setActionNotice('');
    try {
      await setPlatformOrganizationStatus(selectedOrg.organizationPublicId, {
        status: statusAction.to,
        reason: statusReason.trim(),
        stepUpPassword: statusPassword,
      });
      setStatusReason('');
      setActionNotice(statusAction.done(selectedOrg.name));
      await reload();
    } catch (requestError) {
      setActionError(requestError);
    } finally {
      setStatusPassword('');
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
    <PageHeader eyebrow={t('Quản trị nền tảng')} title={t('Tổ chức')} titleId="platform-orgs-title" description={t('Tổ chức khởi tạo ở trạng thái Bản nháp và cần ít nhất một quản trị viên tổ chức đang hoạt động, đã xác minh trước khi được duyệt.')} />
    <Card className="content-card" aria-labelledby="platform-orgs-title">

      <section className="my-5 rounded-xl border border-hairline bg-canvas/40 p-4" aria-labelledby="create-org-title">
        <h2 id="create-org-title" className="text-xl font-semibold">{t('Tạo tổ chức nháp')}</h2>
        <form className="mt-3 grid gap-3 sm:grid-cols-3" onSubmit={handleCreateOrg} aria-busy={actionBusy}>
          <label className="field"><span>{t('Tên tổ chức')}</span><Input name="platform_organizations_f1" autoComplete="off" value={newOrgName} maxLength={200} onChange={(event) => setNewOrgName(event.target.value)} required disabled={actionBusy} /></label>
          <label className="field"><span>{t('Mật khẩu xác nhận')}</span><Input name="platform_organizations_f2" type="password" autoComplete="current-password" value={createPassword} onChange={(event) => setCreatePassword(event.target.value)} required disabled={actionBusy} /></label>
          <div className="flex items-end"><Button type="submit" wide disabled={actionBusy || !newOrgName.trim() || !createPassword}>{actionBusy ? t('Đang lưu…') : sameName && sameName === newOrgName.trim() ? t('Vẫn tạo bản nháp trùng tên') : t('Tạo bản nháp')}</Button></div>
        </form>
      </section>

      {!selectedOrg && feedback}

      <form className="my-5 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-5" onSubmit={submit}>
        <label className="field"><span>{t('Tìm theo tên hoặc mã tổ chức')}</span><Input name="platform_organizations_f3" value={draft.search} onChange={(event) => setDraft({ ...draft, search: event.target.value })} /></label>
        <label className="field"><span>{t('Trạng thái')}</span><select name="platform_organizations_f4" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })}><option value="">{t('Tất cả trạng thái')}</option><option value="draft">{t('Bản nháp')}</option><option value="approved">{t('Đã duyệt')}</option><option value="suspended">{t('Đang tạm khóa')}</option></select></label>
        <label className="field"><span>{t('Sắp xếp theo')}</span><select name="platform_organizations_f5" className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={draft.sort} onChange={(event) => setDraft({ ...draft, sort: event.target.value })}><option value="name">{t('Tên')}</option><option value="status">{t('Trạng thái')}</option><option value="createdAt">{t('Ngày tạo')}</option></select></label>
        <OrderToggle value={draft.direction} onChange={(direction) => { setDraft({ ...draft, direction }); setQuery((current) => ({ ...current, direction, offset: 0 })); }} />
        <div className="flex items-end"><Button type="submit" wide>{t('Áp dụng bộ lọc')}</Button></div>
      </form>
      <CanonicalErrorAlert error={error} onRetry={() => { void reload(); }} />
      {loading ? <LoadingState>{t('Đang tải danh sách tổ chức…')}</LoadingState> : error ? null : items.length === 0 ? <p className="muted-copy" role="status">{t('Không tìm thấy tổ chức phù hợp.')}</p> : (
        <div className="overflow-x-auto rounded-xl border border-hairline"><table className="w-full min-w-[44rem] text-left text-sm"><caption className="sr-only">{t('Danh sách tổ chức trên nền tảng và số lượng Quản trị tổ chức hợp lệ')}</caption><thead className="bg-canvas text-teal-900"><tr><th className="p-3" scope="col">{t('Tổ chức')}</th><th className="p-3" scope="col">{t('Trạng thái')}</th><th className="p-3" scope="col">{t('Quản trị tổ chức hoạt động')}</th><th className="p-3" scope="col">{t('Ngày tạo')}</th><th className="p-3" scope="col">{t('Thao tác')}</th></tr></thead><tbody>{items.map((item) => <tr className="border-t border-hairline" key={item.organizationPublicId}><th className="p-3 font-semibold" scope="row">{item.name}<span className="block break-all text-xs font-normal text-muted">{item.organizationPublicId}</span></th><td className="p-3">{ORG_STATUS_VI[item.status] || item.status}</td><td className="p-3">{item.activeOrgAdminCount}</td><td className="p-3">{new Date(item.createdAt).toLocaleDateString(intlLocale())}</td><td className="p-3"><Button variant={selectedOrgId === item.organizationPublicId ? 'primary' : 'secondary'} type="button" onClick={() => selectOrg(item)}>{t('Quản lý')}</Button></td></tr>)}</tbody></table></div>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted" aria-live="polite">{t('{total} tổ chức', { total: pagination.total })}</p>{(pagination.offset > 0 || pagination.total > pagination.limit) && <div data-pager className="flex gap-2"><Button variant="secondary" disabled={loading || pagination.offset === 0} onClick={() => move(Math.max(0, pagination.offset - pagination.limit))}>{t('Trang trước')}</Button><Button variant="secondary" disabled={loading || pagination.offset + pagination.limit >= pagination.total} onClick={() => move(pagination.offset + pagination.limit)}>{t('Trang sau')}</Button></div>}</div>

      {selectedOrg && (
        <RevealPanel key={selectedOrg.organizationPublicId}>
        <section className="mt-6 grid gap-5 rounded-xl border border-hairline bg-canvas/30 p-5" aria-labelledby="manage-org-title">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="manage-org-title" tabIndex={-1} className="text-xl font-semibold">{t('Quản lý {name}', { name: selectedOrg.name })}</h2>
              <p className="text-sm text-muted">{t('Trạng thái:')}{' '}<strong>{ORG_STATUS_VI[selectedOrg.status] || selectedOrg.status}</strong><span className="ll-gap" />{t('Số Quản trị tổ chức hoạt động:')}{' '}<strong>{selectedOrg.activeOrgAdminCount}</strong></p>
            </div>
            <Button variant="quiet" type="button" onClick={() => setSelectedOrgId(null)}>{t('Đóng')}</Button>
          </div>
          {feedback}

          <form className="grid gap-3 rounded-xl border border-hairline bg-surface p-4 sm:grid-cols-3" onSubmit={handleAssignOrgAdmin} aria-busy={actionBusy}>
            <h3 className="text-base font-semibold sm:col-span-3">{t('Phân công Quản trị tổ chức')}</h3>
            <div className="sm:col-span-3">
              <RecipientPicker
                id="platform_org_admin_user"
                recipients={accounts}
                value={orgAdminUserId}
                valueKey="userId"
                onChange={setOrgAdminUserId}
                searchLabel={t('Tìm tài khoản theo email hoặc tên')}
                label={t('Tài khoản được phân công')}
                placeholder={t('Chọn tài khoản')}
                emptyText={accounts.term ? t('Không có tài khoản đang hoạt động và đã xác minh email khớp với từ khóa này.') : t('Nhập email hoặc tên rồi bấm Tìm.')}
              />
            </div>
            {replacement?.userId === orgAdminUserId && (
              <div className="notice grid gap-2 sm:col-span-3" role="alert">
                <p>{t('Người này đang giữ vai trò {roles} trong tổ chức. Bổ nhiệm sẽ thay các vai trò đó bằng Quản trị tổ chức; vai trò ở tổ chức khác giữ nguyên. Nhập lý do và mật khẩu rồi bấm lại để xác nhận.', { roles: replacement.roles.map((role) => ORG_ROLE_LABELS_VI[role] ?? role).join(', ') })}</p>
                <label className="field"><span>{t('Lý do')}</span><Input required name="platform_organizations_replace_reason" value={replacementReason} maxLength={500} onChange={(event) => setReplacementReason(event.target.value)} disabled={actionBusy} /></label>
              </div>
            )}
            <label className="field"><span>{t('Mật khẩu xác nhận')}</span><Input name="platform_organizations_f8" type="password" autoComplete="current-password" value={orgAdminPassword} onChange={(event) => setOrgAdminPassword(event.target.value)} required disabled={actionBusy} /></label>
            <div className="flex items-end"><Button type="submit" variant="secondary" wide disabled={actionBusy || !orgAdminUserId.trim() || !orgAdminPassword || (replacement?.userId === orgAdminUserId && !replacementReason.trim())}>{t('Phân công Quản trị tổ chức')}</Button></div>
          </form>

          <OrgAdminRoster key={selectedOrg.organizationPublicId} organization={selectedOrg} listAdmins={listPlatformOrgAdmins} removeAdmin={removePlatformOrgAdmin} listSuccessors={listClosureSuccessors} onChanged={() => reload()} />

          {statusAction && (
            <form className="grid gap-3 rounded-xl border border-hairline bg-surface p-4 sm:grid-cols-2" onSubmit={handleStatusChange} aria-busy={actionBusy}>
              <div className="sm:col-span-2">
                <h3 className="text-base font-semibold">{statusAction.label}</h3>
                <p className="mt-1 text-sm text-muted">{statusAction.effect}{statusAction.to === 'approved' && ` ${t('Cần có ít nhất một Quản trị tổ chức đang hoạt động và đã xác minh email.')}`}</p>
              </div>
              <label className="field"><span>{t('Lý do')}</span><Input name="platform_organizations_f10" value={statusReason} maxLength={500} onChange={(event) => setStatusReason(event.target.value)} required disabled={actionBusy} /><small className="text-muted">{t('Lý do chỉ lưu trong nhật ký kiểm toán, không hiện cho người trong tổ chức.')}</small></label>
              <label className="field"><span>{t('Mật khẩu của bạn')}</span><Input name="platform_organizations_f11" type="password" autoComplete="current-password" value={statusPassword} onChange={(event) => setStatusPassword(event.target.value)} required disabled={actionBusy} /></label>
              <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                <Button type="submit" variant={statusAction.variant} disabled={actionBusy || !statusReason.trim() || !statusPassword}>{actionBusy ? t('Đang cập nhật…') : statusAction.label}</Button>
                {!actionBusy && (!statusReason.trim() || !statusPassword) && <span className="text-sm text-muted">{t('Nhập lý do và mật khẩu để bấm được.')}</span>}
              </div>
            </form>
          )}
        </section>
        </RevealPanel>
      )}
    </Card>
    </div>
  );
}
