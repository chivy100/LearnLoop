import ListControls from '../components/ui/list-controls.jsx';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { listOrganizationAuditLogs, listPlatformAuditLogs } from '../api/audit-logs.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import Button from '../components/ui/button.jsx';
import DataTable from '../components/ui/data-table.jsx';
import Input from '../components/ui/input.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import { SkeletonTable } from '../components/ui/skeleton.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import { intlLocale, t } from '../i18n/locale.js';
import { formatWorkspaceName } from '../components/ui/display-hygiene.js';

const ACTION_LABELS = Object.freeze({
  COMMUNITY_GROUP_ARCHIVED: t('Lưu trữ nhóm học tập'),
  COMMUNITY_GROUP_OWNERSHIP_TRANSFERRED: t('Đổi chủ nhóm học tập'),
  COMMUNITY_GROUP_OWNER_ASSIGNED: t('Chọn chủ cho nhóm không còn chủ'),
  ORG_MEMBER_DIRECT_ASSIGNMENT: t('Phân công thành viên trực tiếp'),
  ORG_MEMBER_MEMBERSHIP_REVOKED: t('Thu hồi tư cách thành viên'),
  ORG_MEMBER_ROLES_UPDATED: t('Đổi vai trò thành viên'),
  ORG_MEMBER_LEFT: t('Thành viên tự rời tổ chức'),
  ORG_SHARE_GRANTED: t('Chia sẻ cho nhà tuyển dụng'),
  ORG_SHARE_REVOKED: t('Ngừng chia sẻ cho nhà tuyển dụng'),
  PLATFORM_ORG_ADMIN_ASSIGNED: t('Gán quản trị viên tổ chức'),
  PLATFORM_ORG_DRAFT_CREATED: t('Tạo tổ chức nháp'),
  PLATFORM_ORG_APPROVED: t('Duyệt tổ chức'),
  PLATFORM_ORG_SUSPENDED: t('Tạm khóa tổ chức'),
  PLATFORM_ORG_REOPENED: t('Mở lại tổ chức'),
  PLATFORM_ORG_STATUS_CHANGED: t('Đổi trạng thái tổ chức'),
  SUPPORT_CASE_REASSIGNED: t('Phân công lại người xử lý phản hồi'),
  SUPPORT_CASE_TRANSITION: t('Đổi trạng thái phản hồi'),
  SUPPORT_CASE_RESPONDED: t('Trả lời một phản hồi'),
  EDU_UNIT_CREATED: t('Tạo đơn vị'),
  EDU_UNIT_UPDATED: t('Sửa đơn vị'),
  EDU_UNIT_ARCHIVED: t('Lưu trữ đơn vị'),
  EDU_UNIT_RESTORED: t('Khôi phục đơn vị'),
  EDU_PROGRAM_RESTORED: t('Khôi phục chương trình'),
  EDU_COHORT_RESTORED: t('Khôi phục khóa đào tạo'),
  EDU_PROGRAM_CREATED: t('Tạo chương trình'),
  EDU_PROGRAM_UPDATED: t('Sửa chương trình'),
  EDU_PROGRAM_ARCHIVED: t('Lưu trữ chương trình'),
  EDU_COHORT_CREATED: t('Tạo khóa đào tạo'),
  EDU_COHORT_UPDATED: t('Sửa khóa đào tạo'),
  EDU_COHORT_ARCHIVED: t('Lưu trữ khóa đào tạo'),
  EDU_COHORT_MEMBER_ADDED: t('Thêm người học vào khóa'),
  EDU_COHORT_MEMBER_REACTIVATED: t('Thêm lại người học vào khóa'),
  EDU_COHORT_MEMBER_REVOKED: t('Đưa người học ra khỏi khóa'),
  EDU_INSTRUCTOR_ASSIGNED: t('Phân công người phụ trách khóa'),
  EDU_INSTRUCTOR_REACTIVATED: t('Phân công lại người phụ trách khóa'),
  EDU_INSTRUCTOR_REVOKED: t('Gỡ người phụ trách khóa'),
  EDU_SNAPSHOT_PERSISTED: t('Lưu số liệu báo cáo'),
  EDU_PROPOSAL_CREATED: t('Tạo đề xuất cải tiến'),
  EDU_PROPOSAL_REVIEWED: t('Duyệt hoặc từ chối đề xuất cải tiến'),
  EDU_PROPOSAL_TRANSITIONED: t('Đổi trạng thái đề xuất cải tiến'),
  EDU_PROPOSAL_PROGRESS_RECORDED: t('Ghi tiến độ đề xuất cải tiến'),
  EDU_PROPOSAL_OWNER_CHANGED: t('Đổi người phụ trách đề xuất'),
  EDU_YSWD_CREATED: t('Đăng kết quả cải tiến'),
  EDU_YSWD_UPDATED: t('Sửa kết quả cải tiến đã đăng'),
  GROWTH_EVIDENCE_SHARED: t('Gửi minh chứng để duyệt'),
  GROWTH_EVIDENCE_SHARE_REVOKED: t('Ngừng chia sẻ minh chứng'),
  GROWTH_EVIDENCE_APPROVED: t('Duyệt minh chứng'),
  GROWTH_EVIDENCE_NEEDS_REVISION: t('Yêu cầu chỉnh sửa minh chứng'),
  GROWTH_EVIDENCE_REJECTED: t('Từ chối minh chứng'),
  GROWTH_JOURNAL_CONSENT_GRANTED: t('Chia sẻ nhật ký học tập'),
  GROWTH_JOURNAL_CONSENT_REVOKED: t('Ngừng chia sẻ nhật ký học tập'),
  AUTH_EMAIL_VERIFICATION_RESEND: t('Gửi lại email xác minh'),
  AUTH_EMAIL_VERIFIED: t('Xác minh email'),
  AUTH_LOGIN_FAILED: t('Đăng nhập thất bại'),
  AUTH_LOGIN_SUCCESS: t('Đăng nhập'),
  AUTH_LOGOUT: t('Đăng xuất'),
  AUTH_LOGOUT_ALL: t('Đăng xuất mọi thiết bị'),
  AUTH_PASSWORD_CHANGED: t('Đổi mật khẩu'),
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
  ACCOUNT_SUSPENDED: t('Tạm khóa tài khoản'),
  ACCOUNT_REOPENED: t('Mở lại tài khoản'),
  ACCOUNT_CLOSURE_REQUESTED: t('Đề nghị đóng tài khoản'),
  ACCOUNT_CLOSURE_REJECTED: t('Từ chối đề nghị đóng tài khoản'),
  ACCOUNT_CLOSURE_REQUEST_CANCELLED: t('Hủy đề nghị đóng tài khoản'),
  ACCOUNT_DISABLED_PSEUDONYMIZED: t('Đóng và ẩn danh hóa tài khoản'),
  ACCOUNT_OWNER_SELF_CLOSED: t('Chủ tài khoản tự đóng'),
  ACCOUNT_STATUS_CHANGED: t('Đổi trạng thái tài khoản'),
  SUPPORT_AUDIENCE_NARROWED: t('Thu hẹp phạm vi phản hồi'),
  SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS: t('Truy xuất danh tính ngoại lệ'),
  SUPPORT_IDENTITY_ACCESS_REQUESTED: t('Đề nghị truy xuất danh tính'),
  SUPPORT_IDENTITY_REQUEST_DECLINED: t('Từ chối đề nghị truy xuất danh tính'),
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
  TAXONOMY_PROPOSAL_WITHDRAWN: t('Rút đề xuất từ điển chuẩn'),
  TAXONOMY_REQUIREMENT_CREATED: t('Thêm yêu cầu kỹ năng theo vai trò'),
  TAXONOMY_REQUIREMENT_DELETED: t('Xóa yêu cầu kỹ năng theo vai trò'),
  TAXONOMY_ROLE_CREATED: t('Tạo vai trò chuẩn'),
  TAXONOMY_ROLE_DEPRECATED: t('Ngừng sử dụng vai trò chuẩn'),
  TAXONOMY_ROLE_RESTORED: t('Bật lại vai trò chuẩn'),
  TAXONOMY_ROLE_UPDATED: t('Cập nhật vai trò chuẩn'),
  TAXONOMY_SKILL_CREATED: t('Tạo kỹ năng chuẩn'),
  TAXONOMY_SKILL_DEPRECATED: t('Ngừng sử dụng kỹ năng chuẩn'),
  TAXONOMY_SKILL_RESTORED: t('Bật lại kỹ năng chuẩn'),
  TAXONOMY_SKILL_UPDATED: t('Cập nhật kỹ năng chuẩn'),
});

const OUTCOME_LABELS = Object.freeze({
  success: t('Thành công'),
  denied: t('Bị từ chối'),
  failed: t('Thất bại'),
});

const sentenceCase = (text) => text.charAt(0).toLocaleUpperCase(intlLocale()) + text.slice(1);

const TARGET_TYPE_LABELS = Object.freeze({
  user: t('Tài khoản'),
  study_group: t('Nhóm học tập'),
  account_security_incident: t('Sự cố bảo mật tài khoản'),
  organization: t('Hồ sơ tổ chức'),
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
  education_unit: sentenceCase(t('đơn vị')),
  program: sentenceCase(t('chương trình')),
  cohort: sentenceCase(t('khóa đào tạo')),
  cohort_membership: t('Người học trong khóa'),
  instructor_assignment: t('Người phụ trách khóa'),
  aggregate_snapshot: t('Số liệu báo cáo'),
  improvement_proposal: t('Đề xuất'),
  you_said_we_did_item: t('Kết quả cải tiến'),
  skill_evidence: t('Minh chứng kỹ năng'),
  consent_record: t('Quyền xem nhật ký'),
});

export const ORG_AUDIT_ACTIONS = Object.freeze([
  'COMMUNITY_GROUP_ARCHIVED',
  'COMMUNITY_GROUP_OWNERSHIP_TRANSFERRED',
  'COMMUNITY_GROUP_OWNER_ASSIGNED',
  'ORG_MEMBER_DIRECT_ASSIGNMENT',
  'ORG_MEMBER_LEFT',
  'ORG_MEMBER_MEMBERSHIP_REVOKED',
  'ORG_MEMBER_ROLES_UPDATED',
  'ORG_SHARE_GRANTED',
  'ORG_SHARE_REVOKED',
  'PLATFORM_ORG_ADMIN_ASSIGNED',
  'PLATFORM_ORG_ADMIN_REVOKED',
  'PLATFORM_ORG_DRAFT_CREATED',
  'PLATFORM_ORG_APPROVED',
  'PLATFORM_ORG_SUSPENDED',
  'PLATFORM_ORG_REOPENED',
  'PLATFORM_ORG_STATUS_CHANGED',
  'EDU_UNIT_CREATED',
  'EDU_UNIT_UPDATED',
  'EDU_UNIT_ARCHIVED',
  'EDU_UNIT_RESTORED',
  'EDU_PROGRAM_RESTORED',
  'EDU_COHORT_RESTORED',
  'EDU_PROGRAM_CREATED',
  'EDU_PROGRAM_UPDATED',
  'EDU_PROGRAM_ARCHIVED',
  'EDU_COHORT_CREATED',
  'EDU_COHORT_UPDATED',
  'EDU_COHORT_ARCHIVED',
  'EDU_COHORT_MEMBER_ADDED',
  'EDU_COHORT_MEMBER_REACTIVATED',
  'EDU_COHORT_MEMBER_REVOKED',
  'EDU_INSTRUCTOR_ASSIGNED',
  'EDU_INSTRUCTOR_REACTIVATED',
  'EDU_INSTRUCTOR_REVOKED',
  'EDU_SNAPSHOT_PERSISTED',
  'EDU_PROPOSAL_CREATED',
  'EDU_PROPOSAL_REVIEWED',
  'EDU_PROPOSAL_TRANSITIONED',
  'EDU_PROPOSAL_PROGRESS_RECORDED',
  'EDU_PROPOSAL_OWNER_CHANGED',
  'EDU_YSWD_CREATED',
  'EDU_YSWD_UPDATED',
  'SUPPORT_CASE_REASSIGNED',
  'SUPPORT_CASE_TRANSITION',
  'SUPPORT_CASE_RESPONDED',
  'GROWTH_EVIDENCE_SHARED',
  'GROWTH_EVIDENCE_SHARE_REVOKED',
  'GROWTH_EVIDENCE_APPROVED',
  'GROWTH_EVIDENCE_NEEDS_REVISION',
  'GROWTH_EVIDENCE_REJECTED',
  'GROWTH_JOURNAL_CONSENT_GRANTED',
  'GROWTH_JOURNAL_CONSENT_REVOKED',
]);

export const PLATFORM_AUDIT_ACTIONS = Object.freeze([
  'ORG_MEMBER_DIRECT_ASSIGNMENT',
  'ORG_MEMBER_LEFT',
  'ORG_MEMBER_MEMBERSHIP_REVOKED',
  'ORG_MEMBER_ROLES_UPDATED',
  'ORG_SHARE_GRANTED',
  'ORG_SHARE_REVOKED',
  'PLATFORM_ORG_ADMIN_ASSIGNED',
  'PLATFORM_ORG_ADMIN_REVOKED',
  'PLATFORM_ORG_DRAFT_CREATED',
  'PLATFORM_ORG_APPROVED',
  'PLATFORM_ORG_SUSPENDED',
  'PLATFORM_ORG_REOPENED',
  'PLATFORM_ORG_STATUS_CHANGED',
  'SUPPORT_CASE_REASSIGNED',
  'AUTH_EMAIL_VERIFICATION_RESEND',
  'AUTH_EMAIL_VERIFIED',
  'AUTH_LOGIN_FAILED',
  'AUTH_LOGIN_SUCCESS',
  'AUTH_LOGOUT',
  'AUTH_LOGOUT_ALL',
  'AUTH_PASSWORD_CHANGED',
  'AUTH_PASSWORD_RESET_CONFIRM',
  'AUTH_PASSWORD_RESET_REQUEST',
  'AUTH_REGISTER',
  'AUTH_SESSION_LAZY_REVOKED',
  'AUTH_TOKEN_REUSE_DETECTED',
  'CLI_ADMIN_BOOTSTRAP',
  'CLI_PLATFORM_ROLE_OPERATOR_APPROVAL',
  'PLATFORM_MODERATOR_GRANTED',
  'PLATFORM_MODERATOR_REVOKED',
  'PLATFORM_ROLE_APPROVAL_RECORDED',
  'PLATFORM_ROLE_APPROVER_RECUSED',
  'PLATFORM_ROLE_REQUESTED',
  'PLATFORM_ROLE_REQUEST_CANCELLED',
  'PLATFORM_ROLE_REQUEST_REJECTED',
  'ACCOUNT_SECURITY_INCIDENT_REVIEWED',
  'ACCOUNT_SUSPENDED',
  'ACCOUNT_REOPENED',
  'ACCOUNT_CLOSURE_REQUESTED',
  'ACCOUNT_CLOSURE_REJECTED',
  'ACCOUNT_CLOSURE_REQUEST_CANCELLED',
  'ACCOUNT_DISABLED_PSEUDONYMIZED',
  'ACCOUNT_OWNER_SELF_CLOSED',
  'ACCOUNT_STATUS_CHANGED',
  'SUPPORT_AUDIENCE_NARROWED',
  'SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS',
  'SUPPORT_IDENTITY_ACCESS_REQUESTED',
  'SUPPORT_IDENTITY_REQUEST_DECLINED',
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
  'TAXONOMY_PROPOSAL_WITHDRAWN',
  'TAXONOMY_REQUIREMENT_CREATED',
  'TAXONOMY_REQUIREMENT_DELETED',
  'TAXONOMY_ROLE_CREATED',
  'TAXONOMY_ROLE_DEPRECATED',
  'TAXONOMY_ROLE_RESTORED',
  'TAXONOMY_ROLE_UPDATED',
  'TAXONOMY_SKILL_CREATED',
  'TAXONOMY_SKILL_DEPRECATED',
  'TAXONOMY_SKILL_RESTORED',
  'TAXONOMY_SKILL_UPDATED',
]);
const INITIAL_QUERY = Object.freeze({ dateFrom: '', dateTo: '', actionType: '', outcome: '', limit: 20, offset: 0 });

const actionLabel = (code) => ACTION_LABELS[code] || code.replaceAll('_', ' ').toLowerCase();

function actorLabel(item) {
  if (item.actorKind === 'person') return item.actorName;
  if (item.actorKind === 'platform') return t('Quản trị nền tảng');
  if (item.actorKind === 'withheld') return <span className="text-muted">{t('Người học (không nêu tên)')}</span>;
  return <span className="text-muted">{t('Không xác định')}</span>;
}

function columnsFor(scope) {
  return [
    {
      key: 'createdAt',
      label: t('Thời gian'),
      cellClassName: 'whitespace-nowrap tabular-nums text-text-secondary',
      render: (item) => new Date(item.createdAt).toLocaleString(intlLocale()),
    },
    { key: 'actor', label: t('Người thực hiện'), cellClassName: 'break-words', render: actorLabel },
    { key: 'actionType', label: t('Hành động'), rowHeader: true, cellClassName: 'sm:whitespace-nowrap', render: (item) => actionLabel(item.actionType) },
    {
      key: 'target',
      label: t('Đối tượng'),
      cellClassName: 'break-words',
      render: (item) => (
        <>
          {item.targetName && <span className="block">{item.targetName}</span>}
          <span className={item.targetName ? 'block text-xs text-muted' : undefined}>{TARGET_TYPE_LABELS[item.targetType] || item.targetType}</span>
        </>
      ),
    },
    ...(scope === 'platform' ? [{ key: 'organization', label: t('Thuộc tổ chức'), cellClassName: 'break-words', render: (item) => (item.organizationName ? formatWorkspaceName(item.organizationName) : '–') }] : []),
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
}
const COLUMNS = Object.freeze({ platform: columnsFor('platform'), organization: columnsFor('organization') });

/** The server knows codes, the reader knows labels: send the codes whose label holds the search text. */
function withMatchingLabels(query, scopedActions) {
  const text = query.q.trim().toLocaleLowerCase(intlLocale());
  if (!text) return query;
  const holds = (label) => label.toLocaleLowerCase(intlLocale()).includes(text);
  return {
    ...query,
    qActions: scopedActions.filter((code) => holds(actionLabel(code))).join(','),
    qTargetTypes: Object.keys(TARGET_TYPE_LABELS).filter((type) => holds(TARGET_TYPE_LABELS[type])).join(','),
  };
}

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
  const { orgContexts } = useAuth();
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const reload = useCallback(async (signal) => {
    setLoading(true);
    setError(null);
    try {
      const list = scope === 'platform' ? listPlatformAuditLogs : (filters, options) => listOrganizationAuditLogs(orgId, filters, options);
      const result = await list(withMatchingLabels(query, scopedActions), { signal });
      setItems(result.items);
      setPagination(result.pagination);
    } catch (nextError) {
      if (!signal?.aborted) setError(nextError);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [orgId, query, scope, scopedActions]);

  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [reload]);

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
        eyebrow={scope === 'platform' ? t('Quản trị nền tảng') : formatWorkspaceName(orgContexts.find((context) => context.organizationPublicId === orgId)?.name)}
        title={title}
        description={scope === 'platform'
          ? t('Ai đã làm gì, với đối tượng nào và khi nào. Không hiện nội dung riêng tư hay lý do đã nhập.')
          : t('Ai đã làm gì, với đối tượng nào và khi nào. Việc liên quan tới phản hồi, minh chứng và nhật ký riêng chỉ hiện loại việc, không cho biết là của ai.')}
        titleId="audit-title"
        helpTo="/help"
      />

      <form className="grid gap-3 border-b border-hairline pb-5 grid-cols-[repeat(auto-fit,minmax(min(100%,11.5rem),1fr))]" onSubmit={applyFilters}>
        <label className="field" htmlFor="audit-from-date">
          <span>{t('Từ ngày')}</span>
          <Input id="audit-from-date" name="dateFrom" type="date" value={draft.dateFrom} onChange={(event) => setDraft({ ...draft, dateFrom: event.target.value })} />
        </label>
        <label className="field" htmlFor="audit-to-date">
          <span>{t('Đến ngày')}</span>
          <Input id="audit-to-date" name="dateTo" type="date" min={draft.dateFrom || undefined} value={draft.dateTo} onChange={(event) => setDraft({ ...draft, dateTo: event.target.value })} />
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
        <div className="flex flex-wrap items-end gap-2 sm:col-span-full">
          <Button type="submit" className="whitespace-nowrap">{t('Áp dụng bộ lọc')}</Button>
          <Button type="button" variant="secondary" className="shrink-0 whitespace-nowrap" disabled={!Object.values(draft).some(Boolean)} onClick={resetFilters}>{t('Đặt lại')}</Button>
        </div>
      </form>

      <ListControls list={list} label={scope === 'platform' ? t('Tìm theo tên người, tên đối tượng, tổ chức hoặc hành động') : t('Tìm theo tên người, tên đối tượng hoặc hành động')} sorts={[['createdAt', t('Thời điểm tạo')], ['actionType', t('Loại hành động')]]} />
      <CanonicalErrorAlert error={error} onRetry={() => { void reload(); }} />
      {loading ? (
        <SkeletonTable rows={6} cols={COLUMNS[scope].length} />
      ) : error ? null : (
        <DataTable
          caption={title}
          columns={COLUMNS[scope]}
          rows={items}
          getRowKey={(item) => item.auditId}
          emptyMessage={t('Không có sự kiện kiểm toán nào khớp bộ lọc.')}
          minWidthClass="min-w-[52rem]"
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted tabular-nums" aria-live="polite">{t('{total} sự kiện', { total: pagination.total })}</p>
        {(pagination.offset > 0 || pagination.total > 20) && <div data-pager className="flex items-center gap-2">
          <div className="ll-choices" role="group" aria-label={t('Số sự kiện mỗi trang')}>
            {[20, 100].map((size) => (
              <button key={size} type="button" aria-pressed={query.limit === size} onClick={() => setSearchParams(writeAuditQueryParams({ ...query, limit: size, offset: 0 }))}>{size === 20 ? t('20 / trang') : t('100 / trang')}</button>
            ))}
          </div>
          <Button variant="secondary" disabled={loading || pagination.offset === 0} onClick={() => setSearchParams(writeAuditQueryParams({ ...query, offset: Math.max(0, pagination.offset - pagination.limit) }))}>{t('Trước')}</Button>
          <Button variant="secondary" disabled={loading || pagination.offset + pagination.limit >= pagination.total} onClick={() => setSearchParams(writeAuditQueryParams({ ...query, offset: pagination.offset + pagination.limit }))}>{t('Sau')}</Button>
        </div>}
      </div>
    </div>
  );
}
