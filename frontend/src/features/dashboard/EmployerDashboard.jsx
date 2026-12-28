import PageHeader from '../../components/ui/page-header.jsx';
import { Link } from 'react-router-dom';
import { buttonStyles } from '../../components/ui/button.jsx';
import { t } from '../../i18n/locale.js';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import { SkeletonKpiStrip } from '../../components/ui/skeleton.jsx';
import { KpiStrip } from '../../components/ui/data-viz.jsx';
import { BarChart3, ClipboardList, Tags } from 'lucide-react';
import ActionRow from './ActionRow.jsx';

export default function EmployerDashboard({
  data,
  encodedOrgId,
  headerTitle,
  loading,
  meta,
  partialError,
  setReloadTick,
  showAnalytics,
  showOutcomes,
}) {
  const published = Array.isArray(data.yswd) ? data.yswd : [];
  const reports = Array.isArray(data.reports) ? data.reports : [];

  return (
    <div className="grid gap-6 ll-enter">
      <PageHeader
        eyebrow={meta.eyebrow}
        title={headerTitle}
        description={meta.subtitle}
        helpTo="/help"
        actions={showAnalytics && (
          <Link className={buttonStyles({ variant: 'primary' })} to={`/orgs/${encodedOrgId}/education/analytics`}>
            {t('Xem phân tích giáo dục')}
          </Link>
        )}
      />
      {partialError && <CanonicalErrorAlert error={partialError} onRetry={() => setReloadTick((n) => n + 1)} />}

      {loading ? (
        <SkeletonKpiStrip count={showOutcomes ? 2 : 1} />
      ) : (
        <KpiStrip
          items={[
            ...(showOutcomes ? [{ key: 'yswd', label: t('Kết quả cải tiến đã công bố'), value: data.yswd ? published.length : null, hint: t('Chế độ chỉ đọc theo quyền đối tác'), icon: ClipboardList, to: `/orgs/${encodedOrgId}/education/you-said-we-did` }] : []),
            { key: 'reports', label: t('Báo cáo thị trường IT'), value: data.reports ? data.reportsTotal ?? reports.length : null, hint: t('Tổng hợp minh bạch nguồn dữ liệu'), icon: BarChart3, to: '/market/reports' },
          ]}
        />
      )}

      <div className="ll-dash-grid">
        <section className="ll-dash-panel">
          <h2 className="ll-dash-panel-title mb-3">{t('Truy cập nhanh')}</h2>
          <div className="grid gap-2.5">
            {!showAnalytics && !showOutcomes && <p className="text-sm text-muted">{t('Tổ chức chưa chia sẻ nội dung nào với bạn. Hãy liên hệ Quản trị viên tổ chức.')}</p>}
            {showAnalytics && <ActionRow to={`/orgs/${encodedOrgId}/education/analytics`} title={t('Phân tích giáo dục tổng hợp')} description={t('Chỉ hiển thị chỉ số khi đủ ngưỡng bảo vệ quyền riêng tư (tối thiểu 10 người đóng góp).')} icon={BarChart3} />}
            {showOutcomes && <ActionRow to={`/orgs/${encodedOrgId}/education/you-said-we-did`} title={t('Theo dõi kết quả cải tiến')} description={t('Xem những gì tổ chức đã công bố là đã làm hoặc không làm, và lý do.')} icon={ClipboardList} />}
          </div>
        </section>
        <section className="ll-dash-panel">
          <h2 className="ll-dash-panel-title mb-3">{t('Thị trường & kỹ năng')}</h2>
          <div className="grid gap-2.5">
            <ActionRow to="/market/reports" title={t('Báo cáo thị trường IT')} description={t('Xem phân tích theo vai trò và giới hạn mẫu.')} icon={BarChart3} />
            <ActionRow to="/market/taxonomy" title={t('Từ điển kỹ năng chuẩn')} description={t('Đối chiếu khung vai trò và kỹ năng CNTT.')} icon={Tags} />
          </div>
        </section>
      </div>
    </div>
  );
}
