import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { listOrganizationAuditLogs, listPlatformAuditLogs } from '../api/audit-logs.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import DataTable from '../components/ui/data-table.jsx';
import Input from '../components/ui/input.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import { SkeletonTable } from '../components/ui/skeleton.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import { intlLocale, t } from '../i18n/locale.js';

const ACTION_LABELS = Object.freeze({
  ORG_MEMBER_DIRECT_ASSIGNMENT: t('Phân công thành viên trực tiếp'),
  ORG_MEMBER_MEMBERSHIP_REVOKED: t('Thu hồi tư cách thành viên'),
  PLATFORM_ORG_ADMIN_ASSIGNED: t('Gán quản trị viên tổ chức'),
  PLATFORM_ORG_DRAFT_CREATED: t('Tạo tổ chức nháp'),
  PLATFORM_ORG_STATUS_CHANGED: t('Đổi trạng thái tổ chức'),
  CLI_PLATFORM_ROLE_OPERATOR_APPROVAL: t('Người vận hành phê duyệt quyền nền tảng'),
  PLATFORM_ROLE_APPROVAL_RECORDED: t('Ghi nhận một phê duyệt quyền nền tảng'),
  PLATFORM_ROLE_APPROVER_RECUSED: t('Người duyệt quyền nền tảng xin không tham gia'),
  PLATFORM_ROLE_REQUESTED: t('Đề nghị cấp hoặc thu hồi quyền nền tảng'),
  PLATFORM_ROLE_REQUEST_APPROVED: t('Duyệt đề nghị quyền nền tảng'),
  PLATFORM_ROLE_REQUEST_REJECTED: t('Từ chối đề nghị quyền nền tảng'),
  PLATFORM_ROLE_REQUEST_CANCELLED: t('Hủy đề nghị quyền nền tảng'),
  CLI_PLATFORM_ADMIN_PROVISIONED: t('Người vận hành cấp thêm Quản trị viên nền tảng'),
  PLATFORM_MODERATOR_GRANTED: t('Cấp quyền điều phối viên nền tảng'),
  PLATFORM_MODERATOR_REVOKED: t('Thu hồi quyền điều phối viên nền tảng'),
  ACCOUNT_STATUS_CHANGED: t('Đổi trạng thái tài khoản'),
  ACCOUNT_SECURITY_INCIDENT_REVIEWED: t('Xem xét sự cố bảo mật tài khoản'),
  ACCOUNT_DISABLED_PSEUDONYMIZED: t('Đóng và ẩn danh hóa tài khoản'),
  ACCOUNT_OWNER_SELF_CLOSED: t('Chủ tài khoản tự đóng'),
  CLI_ADMIN_BOOTSTRAP: t('Khởi tạo quản trị viên'),
  AUTH_REGISTER: t('Đăng ký tài khoản'),
  AUTH_EMAIL_VERIFIED: t('Xác minh email'),
  AUTH_EMAIL_VERIFICATION_RESEND: t('Gửi lại email xác minh'),
  AUTH_LOGIN_SUCCESS: t('Đăng nhập'),
  AUTH_LOGOUT: t('Đăng xuất'),
  AUTH_LOGOUT_ALL: t('Đăng xuất mọi thiết bị'),
  AUTH_PASSWORD_RESET_REQUEST: t('Yêu cầu đặt lại mật khẩu'),
  AUTH_PASSWORD_RESET_CONFIRM: t('Đặt lại mật khẩu'),
  AUTH_SESSION_LAZY_REVOKED: t('Thu hồi phiên đăng nhập'),
  AUTH_TOKEN_REUSE_DETECTED: t('Phát hiện dùng lại phiên đăng nhập'),
  ORG_MEMBER_ROLES_UPDATED: t('Đổi vai trò thành viên'),
  ORG_MEMBER_LEFT: t('Thành viên tự rời tổ chức'),
  ORG_SHARE_GRANTED: t('Chia sẻ cho nhà tuyển dụng'),
  ORG_SHARE_REVOKED: t('Ngừng chia sẻ cho nhà tuyển dụng'),
  PLATFORM_ORG_ADMIN_REVOKED: t('Gỡ quản trị viên tổ chức'),
  SUPPORT_AUDIENCE_NARROWED: t('Thu hẹp phạm vi phản hồi'),
  SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS: t('Truy xuất danh tính ngoại lệ'),
  SUPPORT_APPROVAL_ISSUED: t('Cấp phê duyệt truy xuất'),
  SUPPORT_APPROVAL_REVOKED: t('Thu hồi phê duyệt truy xuất'),
  SUPPORT_DISCLOSURE_NOTICE_RELEASED: t('Thông báo cho người gửi'),
});

const OUTCOME_LABELS = Object.freeze({
  success: t('Thành công'),
  denied: t('Bị từ chối'),
  failed: t('Thất bại'),
});

const TARGET_TYPE_LABELS = Object.freeze({
  user: t('Người dùng'),
  account_security_incident: t('Sự cố bảo mật tài khoản'),
  organization: t('Tổ chức'),
  platform_role_request: t('Đề nghị quyền nền tảng'),
  membership: t('Tư cách thành viên'),
  role: t('Vai trò'),
  feedback_case: t('Hồ sơ phản hồi'),
  auth_session: t('Phiên đăng nhập'),
  org_membership: t('Tư cách thành viên'),
  support_case: t('Hồ sơ phản hồi'),
});

const ACTIONS = Object.keys(ACTION_LABELS);
const INITIAL_QUERY = Object.freeze({ dateFrom: '', dateTo: '', actionType: '', outcome: '', limit: 20, offset: 0 });

const COLUMNS = [
  {
    key: 'createdAt',
    label: t('Thời gian'),
    cellClassName: 'whitespace-nowrap tabular-nums text-text-secondary',
    render: (item) => new Date(item.createdAt).toLocaleString(intlLocale()),
  },
  {
    key: 'actionType',
    label: t('Hành động'),
    rowHeader: true,
    render: (item) => ACTION_LABELS[item.actionType] || item.actionType.replaceAll('_', ' ').toLowerCase(),
  },
  {
    key: 'targetType',
    label: t('Loại đối tượng'),
    render: (item) => TARGET_TYPE_LABELS[item.targetType] || item.targetType,
  },
  {
    key: 'outcome',
    label: t('Kết quả'),
    render: (item) => (
      <span className={`status-pill ${item.outcome === 'success' ? 'status-verified_active' : item.outcome === 'denied' ? 'status-cancelled' : 'status-rejected'}`}>
        {OUTCOME_LABELS[item.outcome] || item.outcome}
      </span>
    ),
  },
];

export default function AuditLogViewerPage({ scope }) {
  const { orgId } = useParams();
  const { platformRoles, orgContexts } = useAuth();
  const orgContext = scope === 'organization' ? orgContexts.find((context) => context.organizationPublicId === orgId) : null;
  const orgRoles = (orgContext?.roles ?? []).map((role) => String(role).toLowerCase());
  const allowed = scope === 'platform' ? platformRoles?.includes('platform_admin') : Boolean(orgContext && orgRoles.includes('org_admin'));
  const [draft, setDraft] = useState({ dateFrom: '', dateTo: '', actionType: '', outcome: '' });
  const [query, setQuery] = useState(INITIAL_QUERY);
  const list = useListQuery('createdAt', 'desc');
  useEffect(() => { setQuery((current) => ({ ...current, q: list.q, sortBy: list.sortBy, sortOrder: list.sortOrder, offset: 0 })); }, [list.q, list.sortBy, list.sortOrder]);
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ limit: 20, offset: 0, total: 0 });
  const [loading, setLoading] = useState(allowed);
  const [error, setError] = useState(null);

  const reload = useCallback(async (signal) => {
    if (!allowed) return;
    setLoading(true);
    setError(null);
    try {
      const list = scope === 'platform' ? listPlatformAuditLogs : (filters, options) => listOrganizationAuditLogs(orgId, filters, options);
      const result = await list(query, { signal });
      setItems(result.items);
      setPagination(result.pagination);
    } catch (nextError) {
      if (!signal.aborted) setError(nextError);
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [allowed, orgId, query, scope]);

  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [reload]);

  if (!allowed) {
    return (
      <Card className="content-card" role="status">
        <h1>{t('Không có quyền xem nhật ký kiểm toán')}</h1>
        <p className="muted-copy">{t('Vai trò và ngữ cảnh tổ chức hiện tại không cho phép truy cập nhật ký này.')}</p>
      </Card>
    );
  }

  const title = scope === 'platform' ? t('Nhật ký kiểm toán nền tảng') : t('Nhật ký kiểm toán tổ chức');

  function applyFilters(event) {
    event.preventDefault();
    setQuery({ ...draft, limit: query.limit, offset: 0 });
  }

  return (
    <div className="market-source-page ll-enter">
      <PageHeader
        eyebrow={scope === 'platform' ? t('Quản trị nền tảng') : orgContext.name}
        title={title}
        description={t('Chỉ hiển thị siêu dữ liệu sự kiện đã được phê duyệt. Không lộ danh tính cá nhân nhạy cảm hay nội dung thô.')}
        titleId="audit-title"
        helpTo="/help"
      />

      <form className="grid gap-3 border-b border-hairline pb-5 sm:grid-cols-2 lg:grid-cols-5" onSubmit={applyFilters}>
        <label className="field" htmlFor="audit-from-date">
          <span>{t('Từ ngày')}</span>
          <Input id="audit-from-date" name="dateFrom" type="date" value={draft.dateFrom} onChange={(event) => setDraft({ ...draft, dateFrom: event.target.value })} />
        </label>
        <label className="field" htmlFor="audit-to-date">
          <span>{t('Đến ngày')}</span>
          <Input id="audit-to-date" name="dateTo" type="date" value={draft.dateTo} onChange={(event) => setDraft({ ...draft, dateTo: event.target.value })} />
        </label>
        <label className="field" htmlFor="audit-action-type">
          <span>{t('Hành động')}</span>
          <select id="audit-action-type" name="actionType" value={draft.actionType} onChange={(event) => setDraft({ ...draft, actionType: event.target.value })}>
            <option value="">{t('Tất cả hành động')}</option>
            {ACTIONS.map((action) => <option key={action} value={action}>{ACTION_LABELS[action]}</option>)}
          </select>
        </label>
        <label className="field" htmlFor="audit-outcome">
          <span>{t('Kết quả')}</span>
          <select id="audit-outcome" name="outcome" value={draft.outcome} onChange={(event) => setDraft({ ...draft, outcome: event.target.value })}>
            <option value="">{t('Tất cả kết quả')}</option>
            <option value="success">{t('Thành công')}</option>
            <option value="denied">{t('Bị từ chối')}</option>
            <option value="failed">{t('Thất bại')}</option>
          </select>
        </label>
        <div className="flex items-end">
          <Button type="submit" wide>{t('Áp dụng bộ lọc')}</Button>
        </div>
      </form>

      <ListControls list={list} label={t('Tìm theo hành động hoặc đối tượng')} sorts={[['createdAt', t('Thời điểm tạo')], ['actionType', t('Loại hành động')]]} />
      <CanonicalErrorAlert error={error} />
      {loading ? (
        <SkeletonTable rows={6} cols={4} />
      ) : error ? (
        <div><Button variant="secondary" onClick={() => { const controller = new AbortController(); void reload(controller.signal); }}>{t('Thử lại')}</Button></div>
      ) : (
        <DataTable
          caption={title}
          columns={COLUMNS}
          rows={items}
          getRowKey={(item) => item.auditId}
          emptyMessage={t('Không có sự kiện kiểm toán nào khớp bộ lọc.')}
          minWidthClass="min-w-[40rem]"
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted tabular-nums" aria-live="polite">{t('{total} sự kiện', { total: pagination.total })}</p>
        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="audit-page-size">{t('Số sự kiện mỗi trang')}</label>
          <select id="audit-page-size" name="pageSize" className="min-h-10 rounded-xl border border-border bg-surface px-2.5 text-sm" value={query.limit} onChange={(event) => setQuery((current) => ({ ...current, limit: Number(event.target.value), offset: 0 }))}>
            <option value="20">{t('20 / trang')}</option>
            <option value="100">{t('100 / trang')}</option>
          </select>
          <Button variant="secondary" disabled={loading || pagination.offset === 0} onClick={() => setQuery((current) => ({ ...current, offset: Math.max(0, current.offset - current.limit) }))}>{t('Trước')}</Button>
          <Button variant="secondary" disabled={loading || pagination.offset + pagination.limit >= pagination.total} onClick={() => setQuery((current) => ({ ...current, offset: current.offset + current.limit }))}>{t('Sau')}</Button>
        </div>
      </div>
    </div>
  );
}
