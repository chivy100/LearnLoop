import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { moderationApi } from '../api/moderation.js';
import { communityApi } from '../api/community.js';
import PageHeader from '../components/ui/page-header.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import AccessDenied from '../components/AccessDenied.jsx';
import Button from '../components/ui/button.jsx';
import StatusNotice from '../components/ui/status-notice.jsx';
import Tabs from '../components/ui/tabs.jsx';
import {
  clearModerationDraft,
  getModerationDraft,
  updateModerationDraft,
} from './moderation-drafts.js';
import { cleanSyntheticTitle } from '../components/ui/display-hygiene.js';
import { intlLocale, t } from '../i18n/locale.js';
import { CONTENT_STATUS_LABELS, MODERATION_DECISION_LABELS, REPORT_REASON_LABELS, VISIBILITY_META, visibilityLabel } from '../features/community/community-shared.js';
import Toast from '../components/ui/toast.jsx';

const ACTIONS = [
  ['hide', t('Ẩn nội dung')],
  ['remove', t('Gỡ bỏ')],
  ['restore', t('Khôi phục')],
  ['warn', t('Cảnh báo')],
  ['dismiss', t('Bỏ qua báo cáo')],
  ['escalate', t('Chuyển lên cấp nền tảng')],
];

const TARGETS = { post: t('Bài viết'), comment: t('Bình luận') };
const formatMoment = (value) => new Date(value).toLocaleString(intlLocale(), { dateStyle: 'short', timeStyle: 'short' });
const EMPTY_TITLES = Object.freeze({
  '': t('Không có báo cáo nào đang chờ xem xét'),
  hidden: t('Không có nội dung nào đang bị ẩn hoặc gỡ'),
  history: t('Chưa có quyết định nào'),
  deleted: t('Chưa có nội dung nào do tác giả tự xóa'),
});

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
  const view = list.filters.view ?? '';
  const hiddenView = view === 'hidden';
  // Decisions already made and content the author deleted are there to read, not to act on.
  const readOnlyView = view === 'history' || view === 'deleted';
  const [group, setGroup] = useState(null);
  useEffect(() => {
    if (platform) { setGroup(null); return undefined; }
    const controller = new AbortController();
    communityApi.getGroup(groupId, { signal: controller.signal }).then(setGroup).catch(() => { if (!controller.signal.aborted) setGroup(null); });
    return () => controller.abort();
  }, [groupId, platform]);
  const isBusy = busyReportId !== null;

  const latestLoad = useRef(0);
  const load = useCallback(async () => {
    // A slow answer for a tab that is no longer open must not fill the one that is.
    latestLoad.current += 1;
    const mine = latestLoad.current;
    setLoading(true);
    setError(null);
    try {
      const result = await moderationApi.listModerationQueue({ platform, groupId, limit: 20, offset, search: list.params });
      if (mine !== latestLoad.current) return;
      setReports(result.items);
      setPagination(result.pagination);
    } catch (requestError) {
      if (mine === latestLoad.current) setError(requestError);
    } finally {
      if (mine === latestLoad.current) setLoading(false);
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

  if (error?.response?.status === 403 && error.response.data?.error?.code === 'FORBIDDEN') {
    return <AccessDenied refusal={{ reason: platform ? 'role' : 'group_staff', roles: ['platform_moderator'] }} />;
  }

  return (
    <div className="community-page ll-enter" data-tour-anchor={platform ? 'platform.review_stage' : 'community.group_moderation'}>
      <PageHeader
        eyebrow={t('An toàn & kiểm duyệt cộng đồng')}
        title={platform ? t('Hàng đợi kiểm duyệt nền tảng') : t('Hàng đợi kiểm duyệt nhóm')}
        description={t('Hàng đợi không hiển thị danh tính người gửi báo cáo để bảo vệ quyền riêng tư.')}
        titleId="moderation-title"
        helpTo="/help"
      />
      {group && <p className="text-sm text-text-secondary"><strong className="text-ink">{cleanSyntheticTitle(group.name)}</strong><span className="ll-gap" />{visibilityLabel(group)}</p>}

      <div className="mt-4">
        <CanonicalErrorAlert error={error} onRetry={() => { void load(); }} />
        {notice && <Toast onDismiss={() => setNotice('')}>{notice}</Toast>}
      </div>

      <Tabs label={t('Chọn danh sách kiểm duyệt')} items={[['', t('Chờ xử lý')], ['hidden', t('Đã ẩn hoặc gỡ')], ['history', t('Lịch sử quyết định')], ...(platform ? [] : [['deleted', t('Tác giả đã xóa')]])]} value={view} onChange={(next) => { if (next === view) return; setReports([]); setLoading(true); list.change({ q: '', filters: { view: next }, ...({ history: { sortBy: 'decidedAt', sortOrder: 'desc' }, deleted: { sortBy: 'deletedAt', sortOrder: 'desc' } }[next] ?? { sortBy: 'priority', sortOrder: 'asc' }) }); }} />
      <ListControls list={list} label={t('Tìm trong báo cáo vi phạm')} filters={[['targetType', t('Loại nội dung'), TARGETS], ...(view === 'deleted' ? [] : [['reason', t('Lý do'), REPORT_REASON_LABELS]])]} sorts={view === 'deleted' ? [['deletedAt', t('Thời điểm xóa')], ['createdAt', t('Thời điểm tạo')]] : [...(view === 'history' ? [['decidedAt', t('Thời điểm quyết định')]] : [['priority', t('Mức ưu tiên')]]), ['createdAt', t('Thời điểm tạo')], ['reason', t('Lý do')]]} />
      {view === '' && pagination.overdueTotal > 0 && (
        <StatusNotice variant="warning">{t('Có {total} báo cáo quá hạn xử lý.', { total: pagination.overdueTotal })}</StatusNotice>
      )}
      {loading ? (
        <SkeletonCardList count={2} />
      ) : reports.length === 0 ? (
        <EmptyState
          className="mt-4"
          title={list.q ? t('Không tìm thấy kết quả phù hợp') : EMPTY_TITLES[view]}
          description={list.q ? t('Hãy thử từ khóa khác.') : readOnlyView ? undefined : t('Khi có nội dung bị báo cáo trong phạm vi phụ trách, bạn có thể xử lý ngay tại đây.')}
        />
      ) : (
        <div className="community-list mt-4">
          {reports.map((report) => {
            if (view === 'deleted') {
              return (
                <article className="community-item" key={report.contentKey}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-xl font-semibold text-teal-900">{report.contentTitle || TARGETS[report.targetType]}</h2>
                    <span className="status-pill">{CONTENT_STATUS_LABELS[report.visibilityStatus]}</span>
                  </div>
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{report.contentBody}</p>
                  <p className="fine-print mt-0">{t('Tác giả: {value}', { value: report.authorDisplayName || t('Tài khoản đã đóng') })}<span className="ll-gap" />{t('Xóa lúc {time}', { time: formatMoment(report.deletedAt) })}</p>
                </article>
              );
            }
            const draft = getModerationDraft(drafts, report.reportId);
            const cardError = Object.hasOwn(cardErrors, report.reportId) ? cardErrors[report.reportId] : null;
            const isSubmitting = busyReportId === report.reportId;
            // The sender of a report may only pass it on; the server refuses everything else.
            const ownReport = report.reportedByMe === true;
            const canPassOn = !readOnlyView && (!ownReport || (!platform && !hiddenView));
            const actions = ACTIONS.filter(([action]) => (hiddenView ? action === 'restore' : ownReport ? action === 'escalate' : action !== 'restore' && (!platform || action !== 'escalate')));
            const selectedAction = hiddenView ? 'restore' : ownReport ? 'escalate' : draft.action;
            const actionId = `mod-action-${report.reportId}`;
            const reasonId = `mod-reason-${report.reportId}`;
            return (
              <article className="community-item" key={report.reportId}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-xl font-semibold text-teal-900">{report.targetType === 'comment' ? t('Báo cáo về một bình luận') : t('Báo cáo về một bài viết')}</h2>
                  <span className="status-pill">{REPORT_STATUS_LABELS[report.status] || report.status}</span>
                </div>
                <p className="text-sm text-text-secondary">{t('Phân loại: {reasonCategory}. Trạng thái nội dung: {visibilityStatus}', { reasonCategory: REPORT_REASON_LABELS[report.reasonCategory] || report.reasonCategory, visibilityStatus: CONTENT_STATUS_LABELS[report.visibilityStatus] || report.visibilityStatus })}</p>
                {platform && <p className="text-sm text-text-secondary">{t('Nhóm: {name} ({visibility})', { name: cleanSyntheticTitle(report.groupName), visibility: (VISIBILITY_META[report.groupVisibility] ?? VISIBILITY_META.public).label })}</p>}
                {report.contentTitle && <h3 className="font-semibold text-ink">{report.contentTitle}</h3>}
                <p className="text-sm leading-relaxed text-ink">{report.contentBody}</p>
                <p className="fine-print mt-0">{t('Tác giả: {value}', { value: report.authorDisplayName || t('Tài khoản đã đóng') })}</p>
                {report.details && <p className="text-sm text-text-secondary">{report.details}</p>}
                {(hiddenView || view === 'history') && report.decision && (
                  <dl className="grid gap-1 rounded-xl border border-hairline bg-subtle p-3 text-sm">
                    <div><dt className="inline font-semibold">{t('Quyết định')}: </dt><dd className="inline">{MODERATION_DECISION_LABELS[report.decision] ?? report.decision}<span className="ll-gap" />{formatMoment(report.decidedAt)}</dd></div>
                    <div><dt className="inline font-semibold">{t('Người quyết định')}: </dt><dd className="inline">{report.decidedByName || (report.decidedByPlatform ? t('Kiểm duyệt viên nền tảng') : t('Tài khoản đã đóng'))}</dd></div>
                    <div><dt className="inline font-semibold">{t('Lý do kiểm duyệt')}: </dt><dd className="inline break-words">{report.decisionReason}</dd></div>
                  </dl>
                )}
                {ownReport && !readOnlyView && (
                  <StatusNotice variant="info">
                    {canPassOn
                      ? t('Bạn là người gửi báo cáo này nên không thể tự quyết định. Hãy chờ một điều phối viên khác của nhóm, hoặc chuyển lên cấp nền tảng.')
                      : t('Bạn là người gửi báo cáo này nên không thể tự quyết định. Báo cáo sẽ chờ một kiểm duyệt viên khác.')}
                  </StatusNotice>
                )}
                {view === '' && (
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
                      required
                      name={`action_${report.reportId}`}
                      value={selectedAction}
                      onChange={(event) => setDrafts((current) => updateModerationDraft(current, report.reportId, { action: event.target.value }))}
                    >
                      {actions.length > 1 && <option value="">{t('Chọn hành động')}</option>}
                      {actions.map(([action, label]) => (
                        <option key={action} value={action}>{label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field" htmlFor={reasonId}>
                    <span>{t('Lý do kiểm duyệt')}</span>
                    <textarea
                      id={reasonId}
                      name={`moderatorReason_${report.reportId}`}
                      required
                      maxLength={500}
                      value={draft.moderatorReason}
                      onChange={(event) => setDrafts((current) => updateModerationDraft(current, report.reportId, { moderatorReason: event.target.value }))}
                      rows="3"
                    />
                    <small className="text-muted">{t('Chủ nhóm và điều phối viên đọc được. Tác giả chỉ nhận loại vi phạm, không thấy nội dung này.')}</small>
                  </label>
                  <div>
                    <Button type="submit" disabled={isBusy || !selectedAction || !draft.moderatorReason.trim()}>
                      {isSubmitting ? t('Đang lưu…') : t('Áp dụng quyết định')}
                    </Button>
                  </div>
                </form>}
              </article>
            );
          })}
        </div>
      )}

      {!loading && (offset > 0 || pagination.hasMore) && (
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
