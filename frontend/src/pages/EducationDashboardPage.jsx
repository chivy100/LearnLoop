import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BarChart3, Camera, Lock, MessageSquare, RefreshCw, ShieldAlert } from 'lucide-react';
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
  summarizeSuppression,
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
import Input from '../components/ui/input.jsx';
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

export default function EducationDashboardPage() {
  const { orgId } = useParams();
  const { orgContexts } = useAuth();

  const activeOrg = useMemo(
    () => (orgContexts || []).find((ctx) => ctx.organizationPublicId === orgId) || null,
    [orgContexts, orgId],
  );
  const capabilities = useMemo(
    () => getEducationCapabilities(activeOrg?.roles || []),
    [activeOrg],
  );
  const periodPresets = useMemo(() => getRecentFinalizedPeriodBuckets({ count: 6 }), []);

  const defaultReportCode = capabilities.allowedReportCodes[0] || REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE;
  const defaultPeriod = periodPresets[0]?.key || '';

  const [reportCode, setReportCode] = useState(defaultReportCode);
  const [periodBucket, setPeriodBucket] = useState(defaultPeriod);
  const [cohortId, setCohortId] = useState('');
  const [correctionVersion, setCorrectionVersion] = useState('1');

  const [reportData, setReportData] = useState(null);
  const [topicsData, setTopicsData] = useState(null);
  const [topicsLoading, setTopicsLoading] = useState(false);
  const [topicsError, setTopicsError] = useState(null);
  const [snapshotResult, setSnapshotResult] = useState(null);
  const [validationMessage, setValidationMessage] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [persisting, setPersisting] = useState(false);

  function parseStrictCorrectionVersion(raw) {
    const trimmed = String(raw ?? '').trim();
    if (!/^[1-9]\d*$/.test(trimmed)) return null;
    const numeric = Number(trimmed);
    return Number.isSafeInteger(numeric) && numeric >= 1 ? numeric : null;
  }

  useEffect(() => {
    if (
      capabilities.allowedReportCodes.length > 0
      && !capabilities.allowedReportCodes.includes(reportCode)
    ) {
      setReportCode(capabilities.allowedReportCodes[0]);
    }
  }, [capabilities.allowedReportCodes, reportCode]);

  const loadAnalytics = useCallback(async () => {
    if (!orgId || !capabilities.canViewAnalytics) return;

    const periodCheck = validatePeriodBucket(periodBucket, { requireFinalized: true });
    if (!periodCheck.valid) {
      setValidationMessage(periodCheck.message);
      setError(null);
      return;
    }

    const trimmedCohort = cohortId.trim();
    if (trimmedCohort && !/^[1-9]\d*$/.test(trimmedCohort)) {
      setValidationMessage(t('Mã nhóm so sánh phải là số nguyên dương.'));
      return;
    }

    const parsedVersion = parseStrictCorrectionVersion(correctionVersion);
    if (parsedVersion === null) {
      setValidationMessage(t('Phiên bản hiệu chỉnh phải là số nguyên ≥ 1.'));
      return;
    }

    setValidationMessage(null);
    setError(null);
    setLoading(true);
    setTopicsError(null);

    const signal = getOrganizationRequestSignal();
    const queryParams = {
      reportCode,
      periodBucket: periodCheck.key,
      cohortId: trimmedCohort || undefined,
      correctionVersion: String(parsedVersion),
    };

    try {
      const nextReport = await educationApi.getEducationReport(orgId, queryParams, { signal });
      setReportData(nextReport);

      if (capabilities.canViewTopics) {
        setTopicsLoading(true);
        try {
          const nextTopics = await educationApi.getEducationTopics(
            orgId,
            {
              periodBucket: periodCheck.key,
              cohortId: trimmedCohort || undefined,
              correctionVersion: String(parsedVersion),
            },
            { signal },
          );
          setTopicsData(nextTopics);
          setTopicsError(null);
        } catch (nextTopicsError) {
          if (nextTopicsError?.name !== 'CanceledError' && nextTopicsError?.code !== 'ERR_CANCELED') {
            setTopicsData(null);
            setTopicsError(nextTopicsError);
          }
        } finally {
          setTopicsLoading(false);
        }
      } else {
        setTopicsData(null);
        setTopicsError(null);
        setTopicsLoading(false);
      }
    } catch (requestError) {
      if (requestError?.name !== 'CanceledError' && requestError?.code !== 'ERR_CANCELED') {
        setError(requestError);
      }
    } finally {
      setLoading(false);
    }
  }, [orgId, capabilities.canViewAnalytics, capabilities.canViewTopics, periodBucket, cohortId, correctionVersion, reportCode]);

  useEffect(() => {
    if (capabilities.canViewAnalytics && periodBucket) {
      void loadAnalytics();
    }
  }, [capabilities.canViewAnalytics, loadAnalytics, periodBucket]);

  async function handlePersistSnapshot() {
    if (!capabilities.canPersistSnapshots || persisting) return;
    const periodCheck = validatePeriodBucket(periodBucket, { requireFinalized: true });
    if (!periodCheck.valid) {
      setValidationMessage(periodCheck.message);
      return;
    }
    const trimmedCohort = cohortId.trim();
    if (trimmedCohort && !/^[1-9]\d*$/.test(trimmedCohort)) {
      setValidationMessage(t('Mã nhóm so sánh phải là số nguyên dương.'));
      return;
    }

    const parsedVersion = parseStrictCorrectionVersion(correctionVersion);
    if (parsedVersion === null) {
      setValidationMessage(t('Phiên bản hiệu chỉnh phải là số nguyên ≥ 1.'));
      return;
    }

    setPersisting(true);
    setValidationMessage(null);
    setError(null);
    setSnapshotResult(null);

    try {
      const payload = {
        reportCode,
        periodBucket: periodCheck.key,
        correctionVersion: parsedVersion,
      };
      if (trimmedCohort) payload.cohortId = Number(trimmedCohort);
      const saved = await educationApi.persistEducationSnapshot(orgId, payload, {
        signal: getOrganizationRequestSignal(),
      });
      setSnapshotResult(saved);
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPersisting(false);
    }
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    void loadAnalytics();
  }

  const reportMeta = REPORT_CATALOGUE[reportCode] || REPORT_CATALOGUE[REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE];
  const reportSummary = useMemo(() => summarizeSuppression(reportData?.cells || []), [reportData]);
  const topicsSummary = useMemo(() => summarizeSuppression(topicsData?.cells || []), [topicsData]);
  const chartItems = useMemo(() => (reportData?.cells || []).map((cell) => {
    const isSuppressed = isCellSuppressed(cell);
    if (isSuppressed) {
      const badge = getSuppressionBadge(cell);
      return {
        key: cell.id || cell.label,
        label: cell.label || t('Nhóm dữ liệu'),
        suppressed: true,
        suppressedLabel: badge.label,
        suppressedDescription: badge.description,
      };
    }
    const rawNumeric = Number(cell.value ?? cell.metricValue ?? cell.rate ?? cell.score ?? 0);
    return {
      key: cell.id || cell.label,
      label: cell.label || t('Nhóm dữ liệu'),
      value: Number.isFinite(rawNumeric) ? rawNumeric : 0,
      displayValue: formatSuppressedValue(cell, { reportCode }),
      tone: 'info',
    };
  }), [reportData, reportCode]);
  const encodedOrgId = encodeURIComponent(orgId || '');

  if (!capabilities.canViewAnalytics) {
    return (
      <Card className="content-card" aria-labelledby="edu-analytics-denied">
        <CardHeader>
          <p className="eyebrow">{t('Trí tuệ giáo dục')}</p>
          <h1 id="edu-analytics-denied">{t('Chưa có quyền xem báo cáo tổng hợp')}</h1>
        </CardHeader>
        <CardContent className="mt-4 space-y-4">
          <Alert variant="warning" role="status">
            {t('Vai trò hiện tại của bạn trong tổ chức này không có quyền truy cập báo cáo phân tích theo nhóm (cohort).')}
          </Alert>
          {capabilities.canViewYswd && (
            <Link className="text-sm font-bold text-teal-700 underline" to={`/orgs/${encodedOrgId}/education/proposals`}>
              {t('Mở bảng {yswd}', { yswd: GLOSSARY_VI.yswd })}
            </Link>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6 ll-enter">
      <PageHeader
        eyebrow={t('Trí tuệ giáo dục')}
        title={t('Phân tích tổng hợp')}
        description={t('{value}Chỉ hỗ trợ các kỳ dữ liệu đã chốt và không chồng lấp. Mọi nhóm có ít hơn {MIN_DISTINCT_CONTRIBUTORS} người đóng góp khác nhau đều được ẩn để bảo vệ quyền riêng tư.', { value: activeOrg ? `${formatWorkspaceName(activeOrg.name)} — ` : '', MIN_DISTINCT_CONTRIBUTORS })}
        titleId="edu-analytics-title"
        helpTo="/help"
        actions={(
          <Link className="ll-inline-action-link" to={`/orgs/${encodedOrgId}/education/proposals`}>
            {capabilities.canViewProposals ? t('Đề xuất cải tiến & {yswd}', { yswd: GLOSSARY_VI.yswd }) : GLOSSARY_VI.yswd}
          </Link>
        )}
      />

      <Card className="content-card" aria-labelledby="edu-analytics-filters">
        <CardHeader>
          <h2 id="edu-analytics-filters" className="text-base font-semibold text-ink flex items-center gap-2">
            <BarChart3 size={16} aria-hidden="true" />
            {t('Bộ lọc báo cáo tổng hợp')}
          </h2>
        </CardHeader>

        <CardContent className="mt-4 space-y-5">
          {capabilities.isEmployerReadOnly && (
            <Alert variant="info" role="status" className="flex items-start gap-2">
              <Lock size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                <strong>{t('Chế độ chỉ đọc (Nhà tuyển dụng):')}</strong>{' '}{t('Chỉ báo cáo đã duyệt về')}{' '}
                <em>{t('Check-in tổ chức theo nhóm so sánh tương đương')}</em>{' '}{t('mới khả dụng. Chủ đề phản hồi và lưu ảnh chụp số liệu (bản chốt) bị tắt.')}
              </span>
            </Alert>
          )}

          <form className="grid gap-4 md:grid-cols-2 lg:grid-cols-12" onSubmit={handleFormSubmit} noValidate>
            <label className="field md:col-span-2 lg:col-span-5" htmlFor="edu-report-code">
              <span>{t('Loại báo cáo')}</span>
              <select
                id="edu-report-code"
                name="education_dashboard_f1"
                value={reportCode}
                onChange={(event) => setReportCode(event.target.value)}
                aria-label={t('Danh mục báo cáo')}
                className="min-h-11 w-full rounded-xl border border-hairline bg-surface pl-3.5 pr-9 py-2.5 text-ink outline-none focus-visible:border-teal-700 focus-visible:ring-2 focus-visible:ring-teal-700/20"
              >
                {capabilities.allowedReportCodes.map((code) => (
                  <option key={code} value={code}>{REPORT_CATALOGUE[code].label}</option>
                ))}
              </select>
              <small>{reportMeta.description}</small>
            </label>

            <label className="field lg:col-span-3" htmlFor="edu-period-bucket">
              <span>{t('Kỳ thống kê không chồng lấp')}</span>
              <Input
                id="edu-period-bucket"
                name="education_dashboard_f2"
                type="text"
                list="edu-period-presets"
                value={periodBucket}
                onChange={(event) => setPeriodBucket(event.target.value)}
                placeholder={t('YYYY-MM, YYYY-Q1 hoặc YYYY-W01')}
                aria-label={t('Kỳ thống kê không chồng lấp')}
              />
              <datalist id="edu-period-presets">
                {periodPresets.map((preset) => (
                  <option key={preset.key} value={preset.key}>{preset.label}</option>
                ))}
              </datalist>
              <small>{t('Không cho phép chọn khoảng ngày tùy ý nhằm tránh suy diễn dữ liệu cá nhân.')}</small>
            </label>

            {!capabilities.isEmployerReadOnly && <label className="field lg:col-span-2" htmlFor="edu-cohort-id">
              <span>{t('Mã nhóm so sánh (tùy chọn)')}</span>
              <Input
                id="edu-cohort-id"
                name="education_dashboard_f3"
                type="text"
                inputMode="numeric"
                value={cohortId}
                onChange={(event) => setCohortId(event.target.value)}
                placeholder={t('Ví dụ: 50')}
                aria-label={t('Lọc theo mã nhóm so sánh')}
              />
              <small>{t('Để trống để xem toàn bộ các nhóm bạn được cấp quyền.')}</small>
            </label>}

            <label className="field lg:col-span-2" htmlFor="edu-correction-version">
              <span>{t('Phiên bản hiệu chỉnh')}</span>
              <Input
                id="edu-correction-version"
                name="education_dashboard_f4"
                type="text"
                inputMode="numeric"
                value={correctionVersion}
                onChange={(event) => setCorrectionVersion(event.target.value)}
                placeholder="1"
                aria-label={t('Phiên bản hiệu chỉnh')}
              />
              <small>{t('Số nguyên dương (mặc định 1).')}</small>
            </label>

            <div className="button-row md:col-span-2 lg:col-span-12">
              <Button type="submit" disabled={loading}>
                <RefreshCw size={16} aria-hidden="true" />
                {loading ? t('Đang tải báo cáo…') : t('Làm mới báo cáo')}
              </Button>
              {capabilities.canPersistSnapshots && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handlePersistSnapshot}
                  disabled={persisting || loading}
                >
                  <Camera size={16} aria-hidden="true" />
                  {persisting ? t('Đang lưu bản chốt…') : t('Lưu bản chốt số liệu')}
                </Button>
              )}
            </div>
          </form>

          {validationMessage && <Alert variant="warning" role="alert">{validationMessage}</Alert>}
          <CanonicalErrorAlert error={error} onRetry={() => { void loadAnalytics(); }} />

          {snapshotResult && (
            <Alert
              variant={snapshotResult.suppressionState === 'visible' ? 'success' : 'warning'}
              role="status"
            >
              <strong>{t('Đã lưu bản chốt số liệu #{id}', { id: snapshotResult.id })}</strong>{' '}{t('({periodBucketKey} · {reportCatalogueCode}). Trạng thái:', { periodBucketKey: snapshotResult.periodBucketKey, reportCatalogueCode: snapshotResult.reportCatalogueCode })}{' '}
              {snapshotResult.suppressionState === 'visible'
                ? t('Hiển thị ({distinctContributorsCount} người đóng góp khác nhau) — đủ điều kiện liên kết với Đề xuất cải tiến.', { distinctContributorsCount: snapshotResult.distinctContributorsCount })
                : t('{suppressionLabel} — không thể liên kết với Đề xuất cải tiến.', { suppressionLabel: getSuppressionBadge(snapshotResult).label })}
            </Alert>
          )}
        </CardContent>
      </Card>

      {reportSummary.hasSuppressed && (
        <Alert variant="warning" role="status" className="flex items-start gap-2">
          <ShieldAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            <strong>{t('Đang áp dụng bảo vệ quyền riêng tư:')}</strong>{' '}{t('{suppressedCells} / {totalCells} nhóm dữ liệu được ẩn vì có ít hơn {MIN_DISTINCT_CONTRIBUTORS} người đóng góp khác nhau', { suppressedCells: reportSummary.suppressedCells, totalCells: reportSummary.totalCells, MIN_DISTINCT_CONTRIBUTORS })}
            {reportSummary.complementarySuppressed > 0
              ? t(' hoặc cần ẩn bổ sung ({complementarySuppressed} nhóm ẩn bổ sung).', { complementarySuppressed: reportSummary.complementarySuppressed })
              : '.'}
          </span>
        </Alert>
      )}

      {loading && !reportData?.cells?.length ? (
        <SkeletonTable rows={4} cols={3} />
      ) : chartItems.length > 0 ? (
        <HorizontalBarChart
          title={t('Biểu đồ {label}{value}', { label: reportMeta.label, value: reportData?.periodBucket ? ` · ${reportData.periodBucket}` : '' })}
          description={t('Các ô có dưới {MIN_DISTINCT_CONTRIBUTORS} người đóng góp khác nhau hoặc thuộc nhóm ẩn bổ sung hiển thị dạng sọc khóa bảo mật, tuyệt đối không tiết lộ số liệu gốc.', { MIN_DISTINCT_CONTRIBUTORS })}
          items={chartItems}
          sourceNote={reportNote(reportData)}
        />
      ) : null}

      <EducationDashboardTable
        title={`${reportMeta.label}${reportData?.periodBucket ? ` · ${reportData.periodBucket}` : ''}`}
        cells={reportData?.cells || []}
        preSuppressed
        formatValue={(row) => (row.suppressed
          ? '—'
          : formatSuppressedValue({ ...row, status: 'AVAILABLE', suppressionState: 'visible' }, { reportCode }))}
        emptyMessage={loading ? t('Đang tải báo cáo tổng hợp…') : t('Chưa có dữ liệu tổng hợp đã chốt cho kỳ này.')}
      />

      {capabilities.canViewTopics && (
        <Card className="p-5 sm:p-6" aria-labelledby="edu-topics-title">
          <CardHeader>
            <h2 id="edu-topics-title" className="flex items-center gap-2 text-xl font-semibold text-ink">
              <MessageSquare size={18} aria-hidden="true" />
              {t('Phân tích chủ đề phản hồi')}
            </h2>
            <p className="text-sm text-muted">
              {t('Chỉ hiển thị tỷ trọng chủ đề tổng hợp (không lộ nội dung phản hồi gốc hay danh tính người gửi). Ẩn đối với vai trò Nhà tuyển dụng.')}
            </p>
          </CardHeader>
          <CardContent className="mt-4 space-y-4">
            {topicsSummary.hasSuppressed && (
              <Alert variant="warning" role="status">
                {t('{suppressedCells} nhóm chủ đề bị ẩn theo ngưỡng riêng tư N ≥ {MIN_DISTINCT_CONTRIBUTORS} người đóng góp khác nhau.', { suppressedCells: topicsSummary.suppressedCells, MIN_DISTINCT_CONTRIBUTORS })}
              </Alert>
            )}
            {topicsLoading ? (
              <SkeletonTable rows={2} cols={3} />
            ) : topicsError ? (
              <CanonicalErrorAlert error={topicsError} onRetry={() => { void loadAnalytics(); }} />
            ) : (!topicsData?.cells || topicsData.cells.length === 0) ? (
              <EmptyState
                compact
                icon={MessageSquare}
                title={t('Chưa có dữ liệu chủ đề phản hồi đã chốt')}
                description={t('Chọn kỳ thống kê đã chốt khác hoặc thử làm mới báo cáo.')}
              />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {topicsData.cells.map((topic) => {
                  const badge = getSuppressionBadge(topic);
                  return (
                    <div key={topic.id} className="rounded-xl border border-hairline bg-canvas p-4">
                      <p className="font-bold text-ink">{topic.label}</p>
                      <p className="mt-1 text-2xl font-bold text-teal-900 tabular-nums">
                        {formatSuppressedValue(topic, { reportCode: REPORT_CODES.COHORT_FEEDBACK_TOPICS })}
                      </p>
                      <p className="mt-1 text-xs text-muted" title={badge.description}>{badge.label}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
