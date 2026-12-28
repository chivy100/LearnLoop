import { pageCount } from './page-count.js';
import PageHeader from '../../components/ui/page-header.jsx';
import { Link } from 'react-router-dom';
import { buttonStyles } from '../../components/ui/button.jsx';
import { t } from '../../i18n/locale.js';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import { SkeletonKpiStrip } from '../../components/ui/skeleton.jsx';
import { KpiStrip } from '../../components/ui/data-viz.jsx';
import { BarChart3, ClipboardCheck, ClipboardList, HeartPulse, Inbox, UsersRound } from 'lucide-react';
import { canUseOrganizationPulses } from '../../api/learning-pulse-access.js';
import ActionRow from './ActionRow.jsx';

export default function InstructorDashboard({
  activeContext,
  canTeach,
  data,
  encodedOrgId,
  headerTitle,
  loading,
  meta,
  partialError,
  setReloadTick,
}) {
  const reviews = Array.isArray(data.evidenceReviews) ? data.evidenceReviews : [];
  const cases = data.casesPage?.items || [];
  const proposals = Array.isArray(data.proposals) ? data.proposals : [];

  return (
    <div className="grid gap-6 ll-enter">
      <PageHeader
        eyebrow={meta.eyebrow}
        title={headerTitle}
        description={meta.subtitle}
        helpTo="/help"
        actions={
          <Link className={buttonStyles({ variant: 'primary' })} to={`/orgs/${encodedOrgId}/${canTeach ? 'reviews/evidence' : 'support/cases'}`}>
            {canTeach ? t('Duyệt minh chứng') : t('Xử lý yêu cầu hỗ trợ')}
          </Link>
        }
      />
      {partialError && <CanonicalErrorAlert error={partialError} onRetry={() => setReloadTick((n) => n + 1)} />}

      {loading ? (
        <SkeletonKpiStrip count={3} />
      ) : (
        <KpiStrip
          items={[
            canTeach && { key: 'reviews', label: t('Minh chứng chờ duyệt'), value: data.evidenceReviews ? data.reviewsTotal ?? reviews.length : null, hint: t('Cần nhận xét và phản hồi'), icon: ClipboardCheck, tone: 'warning', to: `/orgs/${encodedOrgId}/reviews/evidence` },
            { key: 'cases', label: t('Phản hồi cần hỗ trợ'), value: data.casesPage ? data.casesTotal ?? pageCount(cases.length, data.casesPage.pagination?.hasMore) : null, hint: t('Danh sách theo quyền phụ trách'), icon: Inbox, to: `/orgs/${encodedOrgId}/support/cases` },
            canTeach && { key: 'proposals', label: t('Đề xuất cải tiến'), value: data.proposals ? proposals.length : null, hint: t('Cải tiến chất lượng giảng dạy'), icon: ClipboardList, to: `/orgs/${encodedOrgId}/education/proposals` },
          ].filter(Boolean)}
        />
      )}

      <div className="ll-dash-grid">
        <section className="ll-dash-panel">
          <h2 className="ll-dash-panel-title mb-3">{t('Hàng đợi ưu tiên')}</h2>
          <div className="grid gap-2.5">
            {canTeach && <ActionRow to={`/orgs/${encodedOrgId}/reviews/evidence`} title={t('Duyệt minh chứng kỹ năng')} description={t('Kiểm tra liên kết dự án và đưa ra góp ý chuyên môn.')} icon={ClipboardCheck} />}
            <ActionRow to={`/orgs/${encodedOrgId}/support/cases`} title={t('Xử lý yêu cầu hỗ trợ')} description={t('Phản hồi an toàn cho người học trong tổ chức.')} icon={Inbox} />
            {canTeach && <ActionRow to={`/orgs/${encodedOrgId}/education/analytics`} title={t('Theo dõi phân tích lớp học')} description={t('Quan sát tín hiệu tổng hợp theo kỳ đã chốt.')} icon={BarChart3} />}
          </div>
        </section>
        <section className="ll-dash-panel">
          <h2 className="ll-dash-panel-title mb-3">{t('Hoạt động học tập')}</h2>
          <div className="grid gap-2.5">
            {canUseOrganizationPulses(activeContext?.roles) && (
              <ActionRow to="/growth/pulses" title={t('Check-in học tập')} description={t('Cập nhật tình hình học tập của bạn.')} icon={HeartPulse} />
            )}
            <ActionRow to="/community" title={t('Cộng đồng học tập')} description={t('Tham gia trao đổi cùng học viên trong nhóm.')} icon={UsersRound} />
          </div>
        </section>
      </div>
    </div>
  );
}
