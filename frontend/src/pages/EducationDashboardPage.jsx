import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { BarChart3, Lock, MessageSquare } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider.jsx';
import { educationApi } from '../api/education.js';
import {
  MIN_DISTINCT_CONTRIBUTORS,
  REPORT_CATALOGUE,
  REPORT_CODES,
  formatSuppressedValue,
  getEducationCapabilities,
  getRecentFinalizedPeriodBuckets,
  getSuppressionBadge,
  isCellSuppressed,
  periodLabel,
  validatePeriodBucket,
} from '../api/education-model.js';
import { GLOSSARY_VI } from '../i18n/vi.js';
import { getOrganizationRequestSignal } from '../api/context-scope.js';
import EducationDashboardTable from '../features/education/EducationDashboardTable.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import { HorizontalBarChart } from '../components/ui/data-viz.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import { SkeletonTable } from '../components/ui/skeleton.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Alert from '../components/ui/alert.jsx';
import Button from '../components/ui/button.jsx';
import { Card, CardContent, CardHeader } from '../components/ui/card.jsx';
import Disclosure from '../components/ui/disclosure.jsx';
import SnapshotFigures from '../features/education/SnapshotFigures.jsx';
import { snapshotName } from '../features/proposals/ProposalBoard.jsx';
import { intlLocale, t } from '../i18n/locale.js';
import { formatWorkspaceName } from '../components/ui/display-hygiene.js';

const REPORT_SOURCES = Object.freeze({
  learning_pulses: t('check-in học tập của lớp'),
  feedback_submissions: t('phản hồi an toàn đã gửi'),
});

function reportNote(report) {
  const base = t('Dữ liệu tổng hợp ẩn danh theo kỳ đã chốt của tổ chức.');
  const source = REPORT_SOURCES[report?.meta?.dataSource];
  if (!source || !report.computedAt) return base;
  return `${base} ${t('Nguồn: {source}. Tính lúc {time}.', { source, time: new Date(report.computedAt).toLocaleString(intlLocale()) })}`;
}

const SELECT = 'min-h-11 w-full rounded-xl border border-hairline bg-surface pl-3.5 pr-9 py-2.5 text-ink';
const cancelled = (error) => error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED';

export default function EducationDashboardPage() {
  const { orgId } = useParams();
  const navigate = useNavigate();
  const { orgContexts } = useAuth();

  const activeOrg = useMemo(
    () => (orgContexts || []).find((ctx) => ctx.organizationPublicId === orgId) || null,
    [orgContexts, orgId],
  );
  const capabilities = useMemo(
    () => getEducationCapabilities(activeOrg?.roles || []),
    [activeOrg],
  );
  const isAdmin = capabilities.roles.includes('org_admin');
  const periodPresets = useMemo(() => getRecentFinalizedPeriodBuckets({ count: 6 }), []);

  const defaultReportCode = capabilities.allowedReportCodes[0] || REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE;

  const [reportCode, setReportCode] = useState(defaultReportCode);
  const [periodBucket, setPeriodBucket] = useState(periodPresets[0]?.key || '');
  const [cohortId, setCohortId] = useState('');
  const [cohorts, setCohorts] = useState([]);
  const [snapshots, setSnapshots] = useState([]);
  const [openSnapshotId, setOpenSnapshotId] = useState('');

  const [reportData, setReportData] = useState(null);
  const [topicsData, setTopicsData] = useState(null);
  const [topicsError, setTopicsError] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [persisting, setPersisting] = useState(false);

  useEffect(() => {
    if (capabilities.allowedReportCodes.length > 0 && !capabilities.allowedReportCodes.includes(reportCode)) {
      setReportCode(capabilities.allowedReportCodes[0]);
    }
  }, [capabilities.allowedReportCodes, reportCode]);

  useEffect(() => {
    if (!orgId || !capabilities.canPersistSnapshots) return;
    const signal = getOrganizationRequestSignal();
    Promise.all([educationApi.listReportCohorts(orgId, { signal }), educationApi.listSnapshots(orgId, { signal })])
      .then(([nextCohorts, nextSnapshots]) => { setCohorts(nextCohorts ?? []); setSnapshots(nextSnapshots ?? []); })
      .catch((requestError) => { if (!cancelled(requestError)) setError(requestError); });
  }, [orgId, capabilities.canPersistSnapshots]);

  const loadAnalytics = useCallback(async () => {
    if (!orgId || !capabilities.canViewAnalytics || !validatePeriodBucket(periodBucket, { requireFinalized: true }).valid) return;
    setError(null);
    setTopicsError(null);
    setLoading(true);
    const signal = getOrganizationRequestSignal();
    const params = { periodBucket, cohortId: cohortId || undefined };
    try {
      setReportData(await educationApi.getEducationReport(orgId, { reportCode, ...params }, { signal }));
      if (capabilities.canViewTopics) {
        try {
          setTopicsData(await educationApi.getEducationTopics(orgId, params, { signal }));
        } catch (nextTopicsError) {
          if (!cancelled(nextTopicsError)) {
            setTopicsData(null);
            setTopicsError(nextTopicsError);
          }
        }
      }
    } catch (requestError) {
      if (!cancelled(requestError)) {
        setReportData(null);
        setTopicsData(null);
        setError(requestError);
      }
    } finally {
      setLoading(false);
    }
  }, [orgId, capabilities.canViewAnalytics, capabilities.canViewTopics, periodBucket, cohortId, reportCode]);

  // Changing a filter reloads the report; there is nothing to press.
  useEffect(() => { void loadAnalytics(); }, [loadAnalytics]);

  const encodedOrgId = encodeURIComponent(orgId || '');

  async function handleCreateFromFigures() {
    if (!capabilities.canPersistSnapshots || persisting) return;
    setPersisting(true);
    setError(null);
    try {
      const payload = { reportCode, periodBucket };
      if (cohortId) payload.cohortId = Number(cohortId);
      const saved = await educationApi.persistEducationSnapshot(orgId, payload, { signal: getOrganizationRequestSignal() });
      if (saved.suppressionState === 'visible') navigate(`/orgs/${encodedOrgId}/education/proposals?from=${encodeURIComponent(saved.id)}`);
      else setError({ code: 'SUPPRESSED_COHORT_CANNOT_LINK' });
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPersisting(false);
    }
  }

  const reportMeta = REPORT_CATALOGUE[reportCode] || REPORT_CATALOGUE[REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE];
  const isTopicReport = reportCode === REPORT_CODES.COHORT_FEEDBACK_TOPICS;
  // Pools of classes are numbered for an outside partner; hidden topics have no name at all.
  const reportCells = useMemo(() => (reportData?.cells || []).map((cell, index) => ({
    ...cell,
    label: cell.label
      ?? (reportData.reportCode === REPORT_CODES.COHORT_FEEDBACK_TOPICS ? t('Chủ đề chưa đủ dữ liệu') : t('Nhóm khóa tương đương {n}', { n: index + 1 })),
  })), [reportData]);
  const tableCells = isTopicReport ? reportCells.filter((cell) => !isCellSuppressed(cell)) : reportCells;
  const hasFigures = reportCells.some((cell) => !isCellSuppressed(cell));
  const topics = (topicsData?.cells || []).filter((topic) => !isCellSuppressed(topic));
  const hiddenTopics = (topicsData?.cells || []).length - topics.length;

  const chartItems = tableCells.map((cell) => {
    if (isCellSuppressed(cell)) {
      const badge = getSuppressionBadge(cell);
      return { key: cell.id, label: cell.label, suppressed: true, suppressedLabel: badge.label, suppressedDescription: badge.description };
    }
    const value = Number(cell.value ?? 0);
    return { key: cell.id, label: cell.label, value: Number.isFinite(value) ? value : 0, displayValue: formatSuppressedValue(cell, { reportCode }), tone: 'info' };
  });
  // Saved figures name one cohort or the whole organization, so an instructor picks a cohort first.
  const needsCohort = !isAdmin && !cohortId;
  const title = `${reportMeta.label}${reportData?.periodBucket ? ` · ${periodLabel(reportData.periodBucket)}` : ''}`;
  const openSnapshot = snapshots.find((item) => item.id === openSnapshotId) ?? null;

  return (
    <div className="space-y-6 ll-enter">
      <PageHeader
        eyebrow={t('Trí tuệ giáo dục')}
        title={t('Phân tích giáo dục')}
        description={t('{value}Số liệu của các kỳ đã kết thúc. Nhóm có ít hơn {MIN_DISTINCT_CONTRIBUTORS} người góp dữ liệu được ẩn để bảo vệ quyền riêng tư.', { value: activeOrg ? `${formatWorkspaceName(activeOrg.name)} — ` : '', MIN_DISTINCT_CONTRIBUTORS })}
        titleId="edu-analytics-title"
        helpTo="/help"
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            {capabilities.canViewProposals && <Link className="ll-inline-action-link" to={`/orgs/${encodedOrgId}/education/proposals`}>{t('Đề xuất cải tiến')}</Link>}
            <Link className="ll-inline-action-link" to={`/orgs/${encodedOrgId}/education/you-said-we-did`}>{GLOSSARY_VI.yswd}</Link>
          </div>
        )}
      />

      <Card className="content-card" aria-labelledby="edu-analytics-filters">
        <CardHeader>
          <h2 id="edu-analytics-filters" className="text-base font-semibold text-ink flex items-center gap-2">
            <BarChart3 size={16} aria-hidden="true" />
            {t('Chọn báo cáo')}
          </h2>
        </CardHeader>

        <CardContent className="mt-4 space-y-5">
          {capabilities.isEmployerReadOnly && (
            <Alert variant="info" role="status" className="flex items-start gap-2">
              <Lock size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{t('Bạn xem được báo cáo so sánh mà tổ chức đã chia sẻ, theo nhóm khóa tương đương.')}</span>
            </Alert>
          )}

          <div className="grid gap-4 md:grid-cols-3">
            <label className="field" htmlFor="edu-report-code">
              <span>{t('Loại báo cáo')}</span>
              <select id="edu-report-code" name="education_report" value={reportCode} onChange={(event) => setReportCode(event.target.value)} className={SELECT}>
                {capabilities.allowedReportCodes.map((code) => <option key={code} value={code}>{REPORT_CATALOGUE[code].label}</option>)}
              </select>
              <small>{reportMeta.description}</small>
            </label>

            <label className="field" htmlFor="edu-period-bucket">
              <span>{t('Kỳ thống kê')}</span>
              <select id="edu-period-bucket" name="education_period" value={periodBucket} onChange={(event) => setPeriodBucket(event.target.value)} className={SELECT}>
                {periodPresets.map((preset) => <option key={preset.key} value={preset.key}>{preset.label}</option>)}
              </select>
            </label>

            {!capabilities.isEmployerReadOnly && (
              <label className="field" htmlFor="edu-cohort-id">
                <span>{t('Khóa')}</span>
                <select id="edu-cohort-id" name="education_cohort" value={cohortId} onChange={(event) => setCohortId(event.target.value)} className={SELECT}>
                  <option value="">{isAdmin ? t('Tất cả các khóa') : t('Tất cả khóa của tôi')}</option>
                  {cohorts.map((cohort) => <option key={cohort.id} value={cohort.id}>{cohort.name}</option>)}
                </select>
              </label>
            )}
          </div>

          <CanonicalErrorAlert error={error} onRetry={() => { void loadAnalytics(); }} />

          {capabilities.canPersistSnapshots && (
            <div className="button-row">
              <Button type="button" onClick={handleCreateFromFigures} disabled={persisting || loading || needsCohort || !hasFigures}>
                {persisting ? t('Đang lưu số liệu…') : t('Tạo đề xuất từ số liệu này')}
              </Button>
              {needsCohort && <p className="text-sm text-muted">{t('Chọn một khóa để tạo đề xuất.')}</p>}
            </div>
          )}
        </CardContent>
      </Card>

      {loading && !reportData?.cells?.length ? (
        <SkeletonTable rows={4} cols={3} />
      ) : chartItems.length > 0 ? (
        <HorizontalBarChart
          title={t('Biểu đồ {label}{value}', { label: reportMeta.label, value: reportData?.periodBucket ? ` · ${periodLabel(reportData.periodBucket)}` : '' })}
          items={chartItems}
          sourceNote={reportNote(reportData)}
        />
      ) : null}

      <EducationDashboardTable
        title={title}
        cells={tableCells}
        preSuppressed
        formatValue={(row) => (row.suppressed
          ? '—'
          : formatSuppressedValue({ ...row, status: 'AVAILABLE', suppressionState: 'visible' }, { reportCode }))}
        emptyMessage={loading ? t('Đang tải báo cáo tổng hợp…') : t('Chưa có dữ liệu tổng hợp đã chốt cho kỳ này.')}
      />

      <Disclosure label={t('Cách tính và quyền riêng tư')} variant="quiet">
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
          <li>{t('Mỗi người được tính một lần: lấy trung bình của từng người trước, rồi trung bình cả nhóm.')}</li>
          <li>{t('Nhóm có ít hơn {MIN_DISTINCT_CONTRIBUTORS} người góp dữ liệu không hiện số; đôi khi phải ẩn thêm một nhóm khác để không suy ra được.', { MIN_DISTINCT_CONTRIBUTORS })}</li>
          <li>{t('Tỷ trọng chủ đề tính trên các chủ đề đang hiện.')}</li>
          <li>{t('Chỉ xem được kỳ đã kết thúc.')}</li>
        </ul>
      </Disclosure>

      {capabilities.canViewTopics && !isTopicReport && (
        <Card className="p-5 sm:p-6" aria-labelledby="edu-topics-title">
          <CardHeader>
            <h2 id="edu-topics-title" className="flex items-center gap-2 text-xl font-semibold text-ink">
              <MessageSquare size={18} aria-hidden="true" />
              {t('Chủ đề phản hồi')}
            </h2>
            <p className="text-sm text-muted">{t('Chỉ hiện tỷ trọng chủ đề, không hiện nội dung phản hồi hay người gửi.')}</p>
          </CardHeader>
          <CardContent className="mt-4 space-y-4">
            {hiddenTopics > 0 && (
              <p role="status" className="text-sm text-muted">{t('Có chủ đề chưa đủ {MIN_DISTINCT_CONTRIBUTORS} người góp nên không hiện.', { MIN_DISTINCT_CONTRIBUTORS })}</p>
            )}
            {topicsError ? (
              <CanonicalErrorAlert error={topicsError} onRetry={() => { void loadAnalytics(); }} />
            ) : topics.length === 0 ? (
              <EmptyState compact icon={MessageSquare} title={t('Chưa có chủ đề nào đủ dữ liệu để hiện')} description={t('Chọn kỳ thống kê hoặc khóa khác.')} />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {topics.map((topic) => (
                  <div key={topic.id} className="rounded-xl border border-hairline bg-canvas p-4">
                    <p className="font-bold text-ink">{topic.label}</p>
                    {topic.scopeNames?.length > 0 && <p className="text-xs text-muted">{topic.scopeNames.join(', ')}</p>}
                    <p className="mt-1 text-2xl font-bold text-teal-900 tabular-nums">{formatSuppressedValue(topic, { reportCode: REPORT_CODES.COHORT_FEEDBACK_TOPICS })}</p>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {capabilities.canPersistSnapshots && (
        <Card className="p-5 sm:p-6" aria-labelledby="edu-snapshots-title">
          <CardHeader>
            <h2 id="edu-snapshots-title" className="text-xl font-semibold text-ink">{t('Số liệu đã lưu')}</h2>
          </CardHeader>
          <CardContent className="mt-4 space-y-3">
            {snapshots.length === 0 ? (
              <p role="status" data-empty className="text-sm text-muted">{t('Chưa có số liệu nào được lưu. Số liệu được lưu khi bạn tạo đề xuất từ một báo cáo.')}</p>
            ) : (
              <label className="field">
                <span>{t('Chọn để xem lại')}</span>
                <select name="education_snapshot" value={openSnapshotId} onChange={(event) => setOpenSnapshotId(event.target.value)} className={SELECT}>
                  <option value="">{t('Chọn số liệu')}</option>
                  {snapshots.map((item) => <option key={item.id} value={item.id}>{snapshotName(item)}</option>)}
                </select>
              </label>
            )}
            {openSnapshot && (
              <>
                <SnapshotFigures snapshot={openSnapshot} cohortName={openSnapshot.cohortName} />
                <Link className="ll-inline-action-link" to={`/orgs/${encodedOrgId}/education/proposals?from=${encodeURIComponent(openSnapshot.id)}`}>{t('Tạo đề xuất từ số liệu này')}</Link>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
