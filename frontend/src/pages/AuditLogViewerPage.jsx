import ListControls from '../components/ui/list-controls.jsx';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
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
import { formatWorkspaceName } from '../components/ui/display-hygiene.js';

const ACTION_LABELS = Object.freeze({
  ORG_MEMBER_DIRECT_ASSIGNMENT: t('Phân công thành viên trực tiếp'),
  ORG_MEMBER_MEMBERSHIP_REVOKED: t('Thu hồi tư cách thành viên'),
  ORG_MEMBER_ROLES_UPDATED: t('Đổi vai trò thành viên'),
  ORG_MEMBER_LEFT: t('Thành viên tự rời tổ chức'),
  ORG_SHARE_GRANTED: t('Chia sẻ cho nhà tuyển dụng'),
  ORG_SHARE_REVOKED: t('Ngừng chia sẻ cho nhà tuyển dụng'),
  PLATFORM_ORG_ADMIN_ASSIGNED: t('Gán quản trị viên tổ chức'),
  PLATFORM_ORG_DRAFT_CREATED: t('Tạo tổ chức nháp'),
  PLATFORM_ORG_STATUS_CHANGED: t('Đổi trạng thái tổ chức'),
  SUPPORT_CASE_REASSIGNED: t('Phân công lại người xử lý phản hồi'),
  AUTH_EMAIL_VERIFICATION_RESEND: t('Gửi lại email xác minh'),
  AUTH_EMAIL_VERIFIED: t('Xác minh email'),
  AUTH_LOGIN_FAILED: t('Đăng nhập thất bại'),
  AUTH_LOGIN_SUCCESS: t('Đăng nhập'),
  AUTH_LOGOUT: t('Đăng xuất'),
  AUTH_LOGOUT_ALL: t('Đăng xuất mọi thiết bị'),
  AUTH_PASSWORD_RESET_CONFIRM: t('Đặt lại mật khẩu'),
  AUTH_PASSWORD_RESET_REQUEST: t('Yêu cầu đặt lại mật khẩu'),
  AUTH_REGISTER: t('Đăng ký tài khoản'),
  AUTH_SESSION_LAZY_REVOKED: t('Thu hồi phiên đăng nhập'),
  AUTH_TOKEN_REUSE_DETECTED: t('Phát hiện dùng lại phiên đăng nhập'),
  CLI_ADMIN_BOOTSTRAP: t('Khởi tạo quản trị viên'),
  CLI_PLATFORM_ROLE_OPERATOR_APPROVAL: t('Người vận hành phê duyệt quyền nền tảng'),
  PLATFORM_ORG_ADMIN_REVOKED: t('Gỡ quản trị viên tổ chức'),
  PLATFORM_MODERATOR_GRANTED: t('Cấp quyền điều phối viên nền tảng'),
  PLATFORM_MODERATOR_REVOKED: t('Thu hồi quyền điều phối viên nền tảng'),
  PLATFORM_ROLE_APPROVAL_RECORDED: t('Ghi nhận một phê duyệt quyền nền tảng'),
  PLATFORM_ROLE_APPROVER_RECUSED: t('Người duyệt quyền nền tảng xin không tham gia'),
  PLATFORM_ROLE_REQUESTED: t('Đề nghị cấp hoặc thu hồi quyền nền tảng'),
  PLATFORM_ROLE_REQUEST_CANCELLED: t('Hủy đề nghị quyền nền tảng'),
  PLATFORM_ROLE_REQUEST_REJECTED: t('Từ chối đề nghị quyền nền tảng'),
  ACCOUNT_SECURITY_INCIDENT_REVIEWED: t('Xem xét sự cố bảo mật tài khoản'),
  ACCOUNT_DISABLED_PSEUDONYMIZED: t('Đóng và ẩn danh hóa tài khoản'),
  ACCOUNT_OWNER_SELF_CLOSED: t('Chủ tài khoản tự đóng'),
  ACCOUNT_STATUS_CHANGED: t('Đổi trạng thái tài khoản'),
  SUPPORT_AUDIENCE_NARROWED: t('Thu hẹp phạm vi phản hồi'),
  SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS: t('Truy xuất danh tính ngoại lệ'),
  MARKET_IMPORT_BATCH_CANCELLED: t('Hủy lô nhập dữ liệu thị trường'),
  MARKET_IMPORT_BATCH_COMMITTED: t('Xác nhận lô nhập dữ liệu thị trường'),
  MARKET_SOURCE_CREATED: t('Tạo nguồn dữ liệu thị trường'),
  MARKET_SOURCE_STATUS_CHANGED: t('Đổi trạng thái nguồn dữ liệu thị trường'),
  MARKET_SOURCE_UPDATED: t('Cập nhật nguồn dữ liệu thị trường'),
  MARKET_SYNC_FETCH_STARTED: t('Bắt đầu lấy dữ liệu từ nguồn thị trường'),
  TAXONOMY_ALIAS_CREATED: t('Thêm tên gọi thay thế kỹ năng'),
  TAXONOMY_ALIAS_DELETED: t('Xóa tên gọi thay thế kỹ năng'),
  TAXONOMY_PROPOSAL_APPROVED: t('Duyệt đề xuất từ điển chuẩn'),
  TAXONOMY_PROPOSAL_CREATED: t('Tạo đề xuất từ điển chuẩn'),
  TAXONOMY_PROPOSAL_REJECTED: t('Từ chối đề xuất từ điển chuẩn'),
  TAXONOMY_REQUIREMENT_CREATED: t('Thêm yêu cầu kỹ năng theo vai trò'),
  TAXONOMY_REQUIREMENT_DELETED: t('Xóa yêu cầu kỹ năng theo vai trò'),
  TAXONOMY_ROLE_CREATED: t('Tạo vai trò chuẩn'),
  TAXONOMY_ROLE_DEPRECATED: t('Ngừng sử dụng vai trò chuẩn'),
  TAXONOMY_ROLE_UPDATED: t('Cập nhật vai trò chuẩn'),
  TAXONOMY_SKILL_CREATED: t('Tạo kỹ năng chuẩn'),
  TAXONOMY_SKILL_DEPRECATED: t('Ngừng sử dụng kỹ năng chuẩn'),
  TAXONOMY_SKILL_UPDATED: t('Cập nhật kỹ năng chuẩn'),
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
  data_source: t('Nguồn dữ liệu thị trường'),
  market_import_batch: t('Lô nhập dữ liệu thị trường'),
  canonical_role: t('Vai trò chuẩn'),
  canonical_skill: t('Kỹ năng chuẩn'),
  skill_alias: t('Tên gọi thay thế kỹ năng'),
  role_skill_requirement: t('Yêu cầu kỹ năng theo vai trò'),
  taxonomy_proposal: t('Đề xuất từ điển chuẩn'),
});

export const ORG_AUDIT_ACTIONS = Object.freeze([
  'ORG_MEMBER_DIRECT_ASSIGNMENT',
  'ORG_MEMBER_LEFT',
  'ORG_MEMBER_MEMBERSHIP_REVOKED',
  'ORG_MEMBER_ROLES_UPDATED',
  'ORG_SHARE_GRANTED',
  'ORG_SHARE_REVOKED',
  'PLATFORM_ORG_ADMIN_ASSIGNED',
  'PLATFORM_ORG_DRAFT_CREATED',
  'PLATFORM_ORG_STATUS_CHANGED',
  'SUPPORT_CASE_REASSIGNED',
]);

export const PLATFORM_AUDIT_ACTIONS = Object.freeze([
  ...ORG_AUDIT_ACTIONS,
  'AUTH_EMAIL_VERIFICATION_RESEND',
  'AUTH_EMAIL_VERIFIED',
  'AUTH_LOGIN_FAILED',
  'AUTH_LOGIN_SUCCESS',
  'AUTH_LOGOUT',
  'AUTH_LOGOUT_ALL',
  'AUTH_PASSWORD_RESET_CONFIRM',
  'AUTH_PASSWORD_RESET_REQUEST',
  'AUTH_REGISTER',
  'AUTH_SESSION_LAZY_REVOKED',
  'AUTH_TOKEN_REUSE_DETECTED',
  'CLI_ADMIN_BOOTSTRAP',
  'CLI_PLATFORM_ROLE_OPERATOR_APPROVAL',
  'PLATFORM_ORG_ADMIN_REVOKED',
  'PLATFORM_MODERATOR_GRANTED',
  'PLATFORM_MODERATOR_REVOKED',
  'PLATFORM_ROLE_APPROVAL_RECORDED',
  'PLATFORM_ROLE_APPROVER_RECUSED',
  'PLATFORM_ROLE_REQUESTED',
  'PLATFORM_ROLE_REQUEST_CANCELLED',
  'PLATFORM_ROLE_REQUEST_REJECTED',
  'ACCOUNT_SECURITY_INCIDENT_REVIEWED',
  'ACCOUNT_DISABLED_PSEUDONYMIZED',
  'ACCOUNT_OWNER_SELF_CLOSED',
  'ACCOUNT_STATUS_CHANGED',
  'SUPPORT_AUDIENCE_NARROWED',
  'SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS',
  'MARKET_IMPORT_BATCH_CANCELLED',
  'MARKET_IMPORT_BATCH_COMMITTED',
  'MARKET_SOURCE_CREATED',
  'MARKET_SOURCE_STATUS_CHANGED',
  'MARKET_SOURCE_UPDATED',
  'MARKET_SYNC_FETCH_STARTED',
  'TAXONOMY_ALIAS_CREATED',
  'TAXONOMY_ALIAS_DELETED',
  'TAXONOMY_PROPOSAL_APPROVED',
  'TAXONOMY_PROPOSAL_CREATED',
  'TAXONOMY_PROPOSAL_REJECTED',
  'TAXONOMY_REQUIREMENT_CREATED',
  'TAXONOMY_REQUIREMENT_DELETED',
  'TAXONOMY_ROLE_CREATED',
  'TAXONOMY_ROLE_DEPRECATED',
  'TAXONOMY_ROLE_UPDATED',
  'TAXONOMY_SKILL_CREATED',
  'TAXONOMY_SKILL_DEPRECATED',
  'TAXONOMY_SKILL_UPDATED',
]);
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

function readAuditQueryParams(searchParams, scopedActions) {
  const rawAction = searchParams.get('actionType') || '';
  const rawOutcome = searchParams.get('outcome') || '';
  const rawLimit = Number(searchParams.get('limit') || '20');
  const rawOffset = Number(searchParams.get('offset') || '0');
  const rawSortBy = searchParams.get('sortBy') || 'createdAt';
  const rawSortOrder = searchParams.get('sortOrder') || 'desc';
  return {
    dateFrom: searchParams.get('dateFrom') || '',
    dateTo: searchParams.get('dateTo') || '',
    actionType: scopedActions.includes(rawAction) ? rawAction : '',
    outcome: ['success', 'denied', 'failed'].includes(rawOutcome) ? rawOutcome : '',
    q: searchParams.get('q') || '',
    sortBy: ['createdAt', 'actionType'].includes(rawSortBy) ? rawSortBy : 'createdAt',
    sortOrder: rawSortOrder === 'asc' ? 'asc' : 'desc',
    limit: rawLimit === 100 ? 100 : 20,
    offset: Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0,
  };
}

function writeAuditQueryParams(next) {
  const params = new URLSearchParams();
  if (next.dateFrom) params.set('dateFrom', next.dateFrom);
  if (next.dateTo) params.set('dateTo', next.dateTo);
  if (next.actionType) params.set('actionType', next.actionType);
  if (next.outcome) params.set('outcome', next.outcome);
  if (next.q) params.set('q', next.q);
  if (next.sortBy && next.sortBy !== 'createdAt') params.set('sortBy', next.sortBy);
  if (next.sortOrder && next.sortOrder !== 'desc') params.set('sortOrder', next.sortOrder);
  if (next.limit && next.limit !== 20) params.set('limit', String(next.limit));
  if (next.offset && next.offset > 0) params.set('offset', String(next.offset));
  return params;
}

export default function AuditLogViewerPage({ scope }) {
  const { orgId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { platformRoles, orgContexts } = useAuth();
  const orgContext = scope === 'organization' ? orgContexts.find((context) => context.organizationPublicId === orgId) : null;
  const orgRoles = (orgContext?.roles ?? []).map((role) => String(role).toLowerCase());
  const allowed = scope === 'platform' ? platformRoles?.includes('platform_admin') : Boolean(orgContext && orgRoles.includes('org_admin'));
  const scopedActions = scope === 'platform' ? PLATFORM_AUDIT_ACTIONS : ORG_AUDIT_ACTIONS;
  const query = useMemo(() => readAuditQueryParams(searchParams, scopedActions), [searchParams, scopedActions]);
  const [draft, setDraft] = useState({ dateFrom: query.dateFrom, dateTo: query.dateTo, actionType: query.actionType, outcome: query.outcome });
  useEffect(() => {
    setDraft({ dateFrom: query.dateFrom, dateTo: query.dateTo, actionType: query.actionType, outcome: query.outcome });
  }, [query.dateFrom, query.dateTo, query.actionType, query.outcome]);
  useEffect(() => {
    const rawAction = searchParams.get('actionType') || '';
    if (rawAction && !scopedActions.includes(rawAction)) {
      setSearchParams(writeAuditQueryParams({ ...query, actionType: '', offset: 0 }), { replace: true });
    }
  }, [query, scopedActions, searchParams, setSearchParams]);
  const list = useMemo(() => ({
    q: query.q,
    sortBy: query.sortBy,
    sortOrder: query.sortOrder,
    offset: query.offset,
    filters: {},
    change(patch) {
      setSearchParams(writeAuditQueryParams({ ...query, ...patch, offset: patch.offset !== undefined ? patch.offset : 0 }));
    },
    filter() {},
  }), [query, setSearchParams]);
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
    const safeActionType = draft.actionType && scopedActions.includes(draft.actionType) ? draft.actionType : '';
    setSearchParams(writeAuditQueryParams({ ...query, ...draft, actionType: safeActionType, limit: query.limit, offset: 0 }));
  }

  function resetFilters() {
    setDraft({ dateFrom: '', dateTo: '', actionType: '', outcome: '' });
    setSearchParams(writeAuditQueryParams({ ...INITIAL_QUERY, q: query.q, sortBy: query.sortBy, sortOrder: query.sortOrder, limit: query.limit, offset: 0 }));
  }

  return (
    <div className="market-source-page ll-enter">
      <PageHeader
        eyebrow={scope === 'platform' ? t('Quản trị nền tảng') : formatWorkspaceName(orgContext.name)}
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
            {scopedActions.map((action) => <option key={action} value={action}>{ACTION_LABELS[action]}</option>)}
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
        <div className="flex items-end gap-2">
          <Button type="submit" wide>{t('Áp dụng bộ lọc')}</Button>
          <Button type="button" variant="secondary" className="shrink-0 whitespace-nowrap" onClick={resetFilters}>{t('Đặt lại')}</Button>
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
          <select id="audit-page-size" name="pageSize" className="min-h-10 rounded-xl border border-border bg-surface px-2.5 text-sm" value={query.limit} onChange={(event) => setSearchParams(writeAuditQueryParams({ ...query, limit: Number(event.target.value), offset: 0 }))}>
            <option value="20">{t('20 / trang')}</option>
            <option value="100">{t('100 / trang')}</option>
          </select>
          <Button variant="secondary" disabled={loading || pagination.offset === 0} onClick={() => setSearchParams(writeAuditQueryParams({ ...query, offset: Math.max(0, pagination.offset - pagination.limit) }))}>{t('Trước')}</Button>
          <Button variant="secondary" disabled={loading || pagination.offset + pagination.limit >= pagination.total} onClick={() => setSearchParams(writeAuditQueryParams({ ...query, offset: pagination.offset + pagination.limit }))}>{t('Sau')}</Button>
        </div>
      </div>
    </div>
  );
}
