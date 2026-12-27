import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useCallback, useEffect, useState } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider.jsx';
import { moderationApi } from '../api/moderation.js';
import PageHeader from '../components/ui/page-header.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button from '../components/ui/button.jsx';
import StatusNotice from '../components/ui/status-notice.jsx';
import Tabs from '../components/ui/tabs.jsx';
import {
  clearModerationDraft,
  getModerationDraft,
  updateModerationDraft,
} from './moderation-drafts.js';
import { t } from '../i18n/locale.js';
import { CONTENT_STATUS_LABELS, REPORT_REASON_LABELS } from '../features/community/community-shared.js';

const ACTIONS = [
  ['hide', t('Ẩn nội dung')],
  ['remove', t('Gỡ bỏ')],
  ['restore', t('Khôi phục')],
  ['warn', t('Cảnh báo')],
  ['dismiss', t('Bỏ qua báo cáo')],
  ['escalate', t('Chuyển lên cấp nền tảng')],
];

const REPORT_STATUS_LABELS = Object.freeze({
  open: t('Mới'),
  under_review: t('Đang xem xét'),
  escalated: t('Đã chuyển cấp trên'),
  resolved: t('Đã xử lý'),
  dismissed: t('Đã bỏ qua'),
});

export default function ModerationQueuePage() {
  const { groupId } = useParams();
  const platform = useLocation().pathname === '/platform-admin/moderation';
  const { platformRoles } = useAuth();
  const [reports, setReports] = useState([]);
  const list = useListQuery('priority');
  const [pagination, setPagination] = useState({ limit: 20, offset: 0, hasMore: false });
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyReportId, setBusyReportId] = useState(null);
  const [error, setError] = useState(null);
  const [cardErrors, setCardErrors] = useState({});
  const [notice, setNotice] = useState('');
  const [drafts, setDrafts] = useState({});
  const hiddenView = list.filters.view === 'hidden';
  const isBusy = busyReportId !== null;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await moderationApi.listModerationQueue({ platform, groupId, limit: 20, offset, search: list.params });
      setReports(result.items);
      setPagination(result.pagination);
    } catch (requestError) {
      setError(requestError);
    } finally {
      setLoading(false);
    }
  }, [groupId, offset, platform, list.params]);

  useEffect(() => {
    setOffset(0);
    setDrafts({});
    setCardErrors({});
    setNotice('');
  }, [groupId, platform, list.q, list.sortBy, list.sortOrder, list.filters]);

  useEffect(() => { void load(); }, [load]);

  async function act(event, report) {
    event.preventDefault();
    if (busyReportId !== null) return;
    const reportId = report.reportId;
    const draft = { ...getModerationDraft(drafts, reportId), ...(hiddenView ? { action: 'restore' } : report.reportedByMe ? { action: 'escalate' } : {}) };
    setBusyReportId(reportId);
    setCardErrors((current) => clearModerationDraft(current, reportId));
    setNotice('');
    try {
      await moderationApi.submitModerationAction({ platform, groupId, reportId, payload: draft });
      setNotice(t('Đã ghi nhận quyết định kiểm duyệt.'));
      setDrafts((current) => clearModerationDraft(current, reportId));
      await load();
    } catch (requestError) {
      setCardErrors((current) => ({ ...current, [reportId]: requestError }));
    } finally {
      setBusyReportId(null);
    }
  }

  async function claim(report, severity, takeOver = false) {
    if (busyReportId !== null) return;
    setBusyReportId(report.reportId);
    setCardErrors((current) => clearModerationDraft(current, report.reportId));
    try {
      await moderationApi.claimReport({ platform, groupId, reportId: report.reportId, payload: { ...(severity ? { severity } : {}), ...(takeOver ? { takeOver: true } : {}) } });
      await load();
    } catch (requestError) {
      if (requestError?.response?.data?.error?.code === 'REPORT_ALREADY_CLAIMED') await load();
      setCardErrors((current) => ({ ...current, [report.reportId]: requestError }));
    } finally {
      setBusyReportId(null);
    }
  }

  // Platform Admins do not moderate; only a Platform Moderator opens the platform queue.
  if (platform && !platformRoles?.includes('platform_moderator')) return <Navigate to="/app" replace />;

  return (
    <div className="community-page ll-enter" data-tour-anchor={platform ? 'platform.review_stage' : 'community.group_moderation'}>
      <PageHeader
        eyebrow={t('An toàn & kiểm duyệt cộng đồng')}
        title={platform ? t('Hàng đợi kiểm duyệt nền tảng') : t('Hàng đợi kiểm duyệt nhóm')}
        description={t('Hàng đợi không hiển thị danh tính người gửi báo cáo để bảo vệ quyền riêng tư.')}
        titleId="moderation-title"
        helpTo="/help"
      />

      <div className="mt-4">
        <CanonicalErrorAlert error={error} onRetry={() => { void load(); }} />
        {notice && <StatusNotice variant="success" onDismiss={() => setNotice('')}>{notice}</StatusNotice>}
      </div>

      <Tabs label={t('Chọn danh sách kiểm duyệt')} items={[['', t('Chờ xử lý')], ['hidden', t('Đã ẩn hoặc gỡ')]]} value={list.filters.view ?? ''} onChange={(view) => list.filter('view', view)} />
      <ListControls list={list} label={t('Tìm trong báo cáo vi phạm')} filters={[['targetType', t('Loại nội dung'), { post: t('Bài viết'), comment: t('Bình luận') }], ['reason', t('Lý do'), REPORT_REASON_LABELS]]} sorts={[['priority', t('Mức ưu tiên')], ['createdAt', t('Thời điểm tạo')], ['reason', t('Lý do')]]} />
      {!hiddenView && pagination.overdueTotal > 0 && (
        <StatusNotice variant="warning">{t('Có {total} báo cáo quá hạn xử lý.', { total: pagination.overdueTotal })}</StatusNotice>
      )}
      {loading ? (
        <SkeletonCardList count={2} />
      ) : reports.length === 0 ? (
        <EmptyState
          className="mt-4"
          title={list.q ? t('Không tìm thấy kết quả phù hợp') : hiddenView ? t('Không có nội dung nào đang bị ẩn hoặc gỡ') : t('Không có báo cáo nào đang chờ xem xét')}
          description={list.q ? t('Hãy thử từ khóa khác.') : t('Khi có nội dung bị báo cáo trong phạm vi phụ trách, bạn có thể xử lý ngay tại đây.')}
        />
      ) : (
        <div className="community-list mt-4">
          {reports.map((report) => {
            const draft = getModerationDraft(drafts, report.reportId);
            const cardError = Object.hasOwn(cardErrors, report.reportId) ? cardErrors[report.reportId] : null;
            const isSubmitting = busyReportId === report.reportId;
            // The sender of a report may only pass it on; the server refuses everything else.
            const ownReport = report.reportedByMe === true;
            const canPassOn = !ownReport || (!platform && !hiddenView);
            const actions = ACTIONS.filter(([action]) => (hiddenView ? action === 'restore' : ownReport ? action === 'escalate' : action !== 'restore' && (!platform || action !== 'escalate')));
            const selectedAction = hiddenView ? 'restore' : ownReport ? 'escalate' : draft.action;
            const actionId = `mod-action-${report.reportId}`;
            const reasonId = `mod-reason-${report.reportId}`;
            return (
              <article className="community-item" key={report.reportId}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-lg font-semibold text-teal-900">{t('Báo cáo #{reportId} · {targetType}', { reportId: report.reportId, targetType: report.targetType === 'comment' ? t('Bình luận') : t('Bài viết') })}</h2>
                  <span className="status-pill">{REPORT_STATUS_LABELS[report.status] || report.status}</span>
                </div>
                <p className="text-sm text-text-secondary">{t('Phân loại: {reasonCategory} · Trạng thái nội dung: {visibilityStatus}', { reasonCategory: REPORT_REASON_LABELS[report.reasonCategory] || report.reasonCategory, visibilityStatus: CONTENT_STATUS_LABELS[report.visibilityStatus] || report.visibilityStatus })}</p>
                {report.contentTitle && <h3 className="font-semibold text-ink">{report.contentTitle}</h3>}
                <p className="text-sm leading-relaxed text-ink">{report.contentBody}</p>
                <p className="fine-print mt-0">{t('Tác giả: {value}', { value: report.authorDisplayName || t('[Người dùng đã xóa]') })}</p>
                {report.details && <p className="text-sm text-text-secondary">{report.details}</p>}
                {ownReport && (
                  <StatusNotice variant="info">
                    {canPassOn
                      ? t('Bạn là người gửi báo cáo này nên không thể tự quyết định. Hãy chờ một điều phối viên khác của nhóm, hoặc chuyển lên cấp nền tảng.')
                      : t('Bạn là người gửi báo cáo này nên không thể tự quyết định. Báo cáo sẽ chờ một kiểm duyệt viên khác.')}
                  </StatusNotice>
                )}
                {!hiddenView && (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    {report.severity === 'high' && <span className="status-pill">{t('Nghiêm trọng')}</span>}
                    {report.overdue && <span className="status-pill">{t('Quá hạn')}</span>}
                    <span className="text-text-secondary">{report.assigneeName ? t('Người nhận xử lý: {name}', { name: report.assigneeName }) : t('Chưa có người nhận xử lý')}</span>
                    {!ownReport && !report.assignedToMe && <Button type="button" variant="secondary" disabled={isBusy} onClick={() => claim(report, undefined, Boolean(report.assigneeName))}>{report.assigneeName ? t('Nhận thay') : t('Nhận xử lý')}</Button>}
                    {!ownReport && <Button type="button" variant="quiet" disabled={isBusy || Boolean(report.assigneeName && !report.assignedToMe)} onClick={() => claim(report, report.severity === 'high' ? 'normal' : 'high')}>{report.severity === 'high' ? t('Đánh dấu là thường') : t('Đánh dấu nghiêm trọng')}</Button>}
                  </div>
                )}
                <CanonicalErrorAlert error={cardError} />
                {canPassOn && <form className="community-form mt-2" onSubmit={(event) => act(event, report)}>
                  <label className="field" htmlFor={actionId}>
                    <span>{t('Hành động xử lý')}</span>
                    <select
                      id={actionId}
                      name={`action_${report.reportId}`}
                      value={selectedAction}
                      onChange={(event) => setDrafts((current) => updateModerationDraft(current, report.reportId, { action: event.target.value }))}
                    >
                      {actions.map(([action, label]) => (
                        <option key={action} value={action}>{label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field" htmlFor={reasonId}>
                    <span>{t('Lý do kiểm duyệt *')}</span>
                    <textarea
                      id={reasonId}
                      name={`moderatorReason_${report.reportId}`}
                      required
                      maxLength={500}
                      value={draft.moderatorReason}
                      onChange={(event) => setDrafts((current) => updateModerationDraft(current, report.reportId, { moderatorReason: event.target.value }))}
                      rows="3"
                    />
                  </label>
                  <div>
                    <Button type="submit" disabled={isBusy || !draft.moderatorReason.trim()}>
                      {isSubmitting ? t('Đang lưu…') : t('Áp dụng quyết định')}
                    </Button>
                  </div>
                </form>}
              </article>
            );
          })}
        </div>
      )}

      {!loading && (
        <nav className="community-pagination" aria-label={t('Phân trang hàng đợi kiểm duyệt')}>
          <Button type="button" variant="secondary" disabled={offset === 0 || isBusy} onClick={() => setOffset(Math.max(0, offset - pagination.limit))}>
            {t('Trang trước')}
          </Button>
          <span className="text-sm text-muted tabular-nums" aria-live="polite">
            {t('Trang')}{' '}{Math.floor(offset / pagination.limit) + 1}
          </span>
          <Button type="button" variant="secondary" disabled={!pagination.hasMore || isBusy} onClick={() => setOffset(offset + pagination.limit)}>
            {t('Trang sau')}
          </Button>
        </nav>
      )}
    </div>
  );
}
