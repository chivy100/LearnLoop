import { reportTitle } from '../features/market/market-format.js';
import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, Clock, Database, Sparkles } from 'lucide-react';
import { marketApi } from '../api/market.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import MarketDatasetToggle from '../components/market/MarketDatasetToggle.jsx';
import AiModeBadge from '../components/ui/ai-mode-badge.jsx';
import Button from '../components/ui/button.jsx';
import DataTable from '../components/ui/data-table.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import ProvenanceBadge from '../components/ui/provenance-badge.jsx';
import { HorizontalBarChart, KpiStrip } from '../components/ui/data-viz.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import { cleanSyntheticTitle } from '../components/ui/display-hygiene.js';
import { GEOGRAPHY_LABELS_VI } from '../i18n/vi.js';
import { t, formatRange, formatDay } from '../i18n/locale.js';
import { useMarketDatasetMode } from '../features/market/market-dataset-mode.js';

const METRIC_COLUMNS = [
  { key: 'label', label: t('Chỉ số'), rowHeader: true },
  { key: 'count', label: t('Số tin'), numeric: true },
  {
    key: 'ratioPct',
    label: t('Tỷ trọng (%)'),
    numeric: true,
    render: (row) => `${String(row.ratioPct ?? '0.0').replace(/%$/u, '')}%`,
  },
];

const readableSentence = (text) => String(text)
  .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (day) => formatDay(day))
  .replace(' (synthetic/demo)', '');

export default function MarketReportsPage() {
  const [reports, setReports] = useState([]);
  const [datasetType, setDatasetType] = useMarketDatasetMode();
  const list = useListQuery('generatedAt', 'desc');
  const [interpretations, setInterpretations] = useState({});
  const [interpretingId, setInterpretingId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  function loadReports(signal) {
    setLoading(true);
    setError(null);
    return marketApi.reports({ signal, params: { ...list.params, datasetType } })
      .then(setReports)
      .catch((next) => { if (next.code !== 'ERR_CANCELED') setError(next); })
      .finally(() => { if (!signal?.aborted) setLoading(false); });
  }

  useEffect(() => {
    const controller = new AbortController();
    void loadReports(controller.signal);
    return () => controller.abort();
  }, [list.params, datasetType]);

  async function interpret(report) {
    if (interpretingId) return;
    setInterpretingId(report.publicId);
    try {
      const result = await marketApi.interpretReport(report.publicId);
      const aiMeta = result?.aiMeta ?? (result?.interpretation?.mode ? { mode: result.interpretation.mode } : null);
      setInterpretations((current) => ({
        ...current,
        [report.publicId]: {
          ...result.interpretation,
          aiMeta,
        },
      }));
    } catch (requestError) {
      const serverAiMeta = requestError?.response?.data?.meta?.ai ?? null;
      setInterpretations((current) => ({
        ...current,
        [report.publicId]: {
          status: serverAiMeta?.mode || 'unavailable',
          message: t('Phần diễn giải hiện tạm thời không khả dụng; các số liệu thống kê và thông tin nguồn vẫn được giữ nguyên.'),
          aiMeta: serverAiMeta,
        },
      }));
    } finally {
      setInterpretingId(null);
    }
  }

  return (
    <div className="market-source-page ll-enter">
      <PageHeader
        eyebrow={t('Phân tích thị trường')}
        title={t('Báo cáo thị trường IT')}
        description={t('Số lượng tin tuyển dụng không đồng nghĩa với số lượt tuyển thực tế hay tổng nhu cầu toàn thị trường. Hãy luôn kiểm tra cỡ mẫu và nguồn dữ liệu.')}
        actions={<Link className="button button-secondary" to={`/market/jobs?datasetType=${encodeURIComponent(datasetType)}`}>{t('Tìm việc làm IT')}</Link>}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hairline bg-surface px-4 py-3 shadow-card">
        <MarketDatasetToggle value={datasetType} onChange={setDatasetType} />
        <p className="text-xs text-muted">
          {datasetType === 'real'
            ? t('Mặc định chỉ hiển thị báo cáo từ dữ liệu thực tế (không lẫn dữ liệu minh họa).')
            : datasetType === 'synthetic'
              ? t('Đang hiển thị báo cáo từ dữ liệu minh họa.')
              : t('Đang hiển thị cả báo cáo thực tế và minh họa — số lượng bản ghi thực tế và minh họa luôn tách riêng.')}
        </p>
      </div>
      <ListControls list={list} label={t('Tìm báo cáo')} sorts={[['generatedAt', t('Thời điểm tạo')], ['role', t('Vai trò')], ['sampleSize', t('Cỡ mẫu')]]} pagination={reports.pagination} />
      {loading ? (
        <SkeletonCardList count={2} />
      ) : error ? (
        <CanonicalErrorAlert error={error} onRetry={() => void loadReports()} busy={loading} compact={false} />
      ) : reports.length === 0 ? (
        <EmptyState
          icon={BarChart3}
          title={list.q ? t('Không tìm thấy kết quả phù hợp') : datasetType === 'real' ? t('Chưa có báo cáo từ dữ liệu thực tế') : t('Chưa có báo cáo thị trường nào')}
          description={datasetType === 'real' && !list.q ? t('Chưa có báo cáo từ dữ liệu thực tế. Chuyển sang "Minh họa" để xem báo cáo minh họa.') : list.q ? t('Hãy thử từ khóa khác.') : t('Khi có báo cáo được phát hành, các phân bố và giới hạn mẫu sẽ hiển thị tại đây.')}
          action={<Link className="button button-primary" to={`/market/jobs?datasetType=${encodeURIComponent(datasetType)}`}>{t('Khám phá việc làm IT')}</Link>}
        />
      ) : (
        <div className="grid gap-10">
          {reports.map((report) => {
            const interpretation = interpretations[report.publicId];
            const topMetrics = Array.isArray(report.metrics?.topMetrics) ? report.metrics.topMetrics : [];
            const topSkill = typeof report.metrics?.topSkill === 'string' && report.metrics.topSkill.trim()
              ? report.metrics.topSkill.trim()
              : null;
            const hasSynthetic = (report.provenance?.syntheticCount ?? 0) > 0;
            const hasCsvImported = Boolean(
              report.provenance?.importedFromFile
              || (report.provenance?.csvImportedCount ?? 0) > 0
              || report.metrics?.dataOrigin === 'csv_import',
            );
            const reportProvenance = hasSynthetic
              ? 'SYNTHETIC_DEMO_DATABASE'
              : hasCsvImported
                ? 'CSV_IMPORTED'
                : 'LIVE_BACKEND_DATABASE';
            const sourceNamesText = (report.provenance?.sourceNames || []).map(cleanSyntheticTitle).filter(Boolean).join(', ') || t('Chưa ghi nhận');

            return (
              <article
                key={report.publicId}
                className="grid gap-6 border-b border-hairline pb-10 last:border-b-0 lg:grid-cols-[minmax(0,1fr)_19rem]"
              >
                <div className="min-w-0 grid gap-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="font-editorial text-xl text-teal-900">{reportTitle(report)}</h2>
                      <p className="mt-1 text-sm text-text-secondary tabular-nums">
                        {formatRange(report.period.start, report.period.end)}<span className="ll-gap" />{GEOGRAPHY_LABELS_VI[report.geography] || report.geography}
                      </p>
                    </div>
                    <ProvenanceBadge
                      classification={reportProvenance}
                      sourceName={sourceNamesText}
                      limitation={hasSynthetic ? t('Mẫu dữ liệu này có bao gồm dữ liệu minh họa, không phản ánh toàn bộ thị trường tuyển dụng.') : null}
                    />
                  </div>
                  {report.sampleSize <= 10 && (
                    <p className="notice" role="note">
                      {t('Lưu ý cỡ mẫu nhỏ ({count} tin tuyển dụng): chỉ nên dùng để tham khảo xu hướng ban đầu, không đại diện toàn bộ thị trường.', { count: report.sampleSize })}
                    </p>
                  )}

                  <KpiStrip
                    items={[
                      { key: 'sample', label: t('Cỡ mẫu quan sát'), value: report.sampleSize, hint: t('Tổng số tin trong kỳ'), icon: BarChart3 },
                      { key: 'real', label: t('Bản ghi thực tế'), value: report.provenance?.realCount ?? 0, hint: t('Từ nguồn đã xác minh'), icon: Database, tone: 'success' },
                      ...(hasSynthetic || datasetType !== 'real'
                        ? [{ key: 'synthetic', label: t('Bản ghi minh họa'), value: report.provenance?.syntheticCount ?? 0, hint: t('Dữ liệu minh họa tách riêng'), icon: Database, tone: 'warning' }]
                        : []),
                      { key: 'fresh', label: t('Không rõ ngày đăng'), value: report.freshnessUnknownCount ?? 0, hint: t('Nguồn không ghi ngày đăng'), icon: Clock, tone: (report.freshnessUnknownCount ?? 0) > 0 ? 'warning' : 'success' },
                    ]}
                  />

                  {topSkill && (
                    <div className="rounded-xl border border-hairline bg-info-soft/45 px-4 py-3 text-sm text-text-secondary">
                      {t('Kỹ năng nổi bật ghi nhận từ số liệu của báo cáo:')}{' '}
                      <strong className="text-teal-900">{topSkill}</strong>{' '}{t('(không quy đổi thành chỉ số tỷ trọng tổng hợp).')}
                    </div>
                  )}

                  {topMetrics.length > 0 ? (
                    <HorizontalBarChart
                      title={t('Phân bố chỉ số hàng đầu')}
                      description={t('Số lượng và tỷ trọng quan sát trực tiếp trong mẫu dữ liệu của kỳ báo cáo này.')}
                      unit="tin"
                      items={topMetrics.map((m, idx) => ({
                        key: `${m.label}-${idx}`,
                        label: m.label,
                        value: Number(m.count ?? 0),
                        ratioPct: m.ratioPct,
                      }))}
                      sourceNote={t('Nguồn: {sourceNamesText}. Cỡ mẫu: {sampleSize} tin', { sourceNamesText, sampleSize: report.sampleSize })}
                    />
                  ) : (
                    <EmptyState
                      compact
                      icon={BarChart3}
                      title={t('Chưa đủ dữ liệu biểu đồ')}
                      description={t('Kỳ báo cáo này chưa đủ số liệu tổng hợp để vẽ biểu đồ tỷ trọng.')}
                    />
                  )}

                  <DataTable
                    caption={t('Số liệu thống kê cho {value}', { value: reportTitle(report) })}
                    columns={METRIC_COLUMNS}
                    rows={topMetrics}
                    getRowKey={(row, idx) => `${row.label}-${idx}`}
                    emptyMessage={t('Kỳ báo cáo này chưa đủ số liệu tổng hợp để lập bảng thống kê.')}
                    minWidthClass="min-w-[26rem]"
                  />

                  <div className="rounded-2xl border border-hairline bg-surface p-5 shadow-card">
                    {interpretation?.status === 'available' ? (
                      <section aria-label={t('Diễn giải báo cáo')}>
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-base font-semibold text-teal-900 flex items-center gap-2">
                            <Sparkles size={16} aria-hidden="true" className="text-teal-700" />
                            <span>{t('Diễn giải báo cáo')}</span>
                          </h3>
                          <AiModeBadge aiMeta={interpretation.aiMeta} showDetail />
                        </div>
                        {(interpretation.summaryParagraphs || []).map((line) => (
                          <p key={line} className="mt-2 text-sm leading-relaxed text-ink">{readableSentence(line)}</p>
                        ))}
                        {interpretation.keyHighlights?.length > 0 && (
                          <ul className="mt-2.5 list-disc pl-5 text-sm text-ink space-y-1">
                            {interpretation.keyHighlights.map((line) => <li key={line}>{readableSentence(line)}</li>)}
                          </ul>
                        )}
                        {(interpretation.provenanceReminders || []).map((line) => (
                          <p key={line} className="fine-print">{readableSentence(line)}</p>
                        ))}
                      </section>
                    ) : interpretation ? (
                      <section aria-label={interpretation.aiMeta?.mode === 'disabled' ? t('Diễn giải tự động đang tắt') : t('Diễn giải tạm thời không khả dụng')}>
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-base font-semibold text-teal-900">
                            {interpretation.aiMeta?.mode === 'disabled' ? t('Diễn giải tự động đang tắt')
                              : interpretation.status === 'fallback_deterministic' ? t('Phân tích dự phòng theo quy tắc') : t('Không thể diễn giải lúc này')}
                          </h3>
                          {interpretation.aiMeta?.mode !== 'disabled' && <AiModeBadge aiMeta={interpretation.aiMeta} showDetail />}
                        </div>
                        <p className="muted-copy text-sm">{interpretation.aiMeta?.mode === 'disabled' ? t('Các số liệu thống kê và thông tin nguồn của báo cáo vẫn đầy đủ.') : interpretation.message}</p>
                        {interpretation.fallbackSummary?.summaryParagraphs?.map((line) => (
                          <p key={line} className="mt-2 text-sm">{readableSentence(line)}</p>
                        ))}
                        {interpretation.aiMeta?.mode !== 'disabled' && (
                          <div className="mt-3">
                            <Button type="button" variant="secondary" disabled={interpretingId !== null} onClick={() => interpret(report)}>
                              {interpretingId === report.publicId ? t('Đang thử lại…') : t('Thử lại')}
                            </Button>
                          </div>
                        )}
                      </section>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-sm text-text-secondary">
                          {t('Xem bản tóm tắt tự động kèm lưu ý cỡ mẫu và giới hạn nguồn dữ liệu.')}
                        </p>
                        <Button type="button" variant="secondary" disabled={interpretingId !== null} onClick={() => interpret(report)}>
                          {interpretingId === report.publicId ? t('Đang diễn giải…') : t('Diễn giải báo cáo')}
                        </Button>
                      </div>
                    )}
                  </div>
                </div>

                <aside className="rounded-2xl bg-subtle p-5 h-fit border border-hairline" aria-label={t('Thông tin nguồn gốc dữ liệu')}>
                  <p className="eyebrow">{t('Nguồn gốc & giới hạn mẫu')}</p>
                  <p className="text-sm leading-relaxed text-ink">
                    {report.metrics?.dataOrigin === 'csv_import'
                      ? t('Tổng hợp từ các tin được thêm trong một lượt nhập tệp CSV của nguồn ghi bên dưới.')
                      : report.metrics?.dataMode === 'real'
                      ? t('Tổng hợp từ tin tuyển dụng của các nguồn ghi bên dưới. Không trộn dữ liệu minh họa.')
                      : cleanSyntheticTitle(report.provenanceSummary) || t('Hãy đối chiếu nguồn thu thập và cỡ mẫu trước khi rút ra nhận định.')}
                  </p>
                  <dl className="mt-4 grid gap-2.5 border-t border-hairline pt-3 text-xs">
                    <div>
                      <dt className="text-muted">{t('Nguồn ghi nhận')}</dt>
                      <dd className="mt-0.5 font-medium text-ink">{sourceNamesText}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted">{t('Bản ghi thực / minh họa')}</dt>
                      <dd className="font-semibold text-ink tabular-nums">{report.provenance?.realCount ?? 0} / {report.provenance?.syntheticCount ?? 0}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted">{t('Không rõ ngày đăng')}</dt>
                      <dd className="font-semibold text-ink tabular-nums">{report.freshnessUnknownCount ?? 0}</dd>
                    </div>
                  </dl>
                  {hasSynthetic && (
                    <p className="status-pill status-freshness-unknown mt-3">{t('Có bao gồm dữ liệu minh họa')}</p>
                  )}
                </aside>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
