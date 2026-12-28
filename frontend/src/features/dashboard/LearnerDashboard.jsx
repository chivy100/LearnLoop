import { reportTitle } from '../market/market-format.js';
import { pageCount } from './page-count.js';
import { summarizeSkillVerification } from '../../pages/dashboard-model.js';
import { formatDay, t } from '../../i18n/locale.js';
import { BarChart3, Compass, HeartPulse, Inbox, Sprout, Target, UsersRound } from 'lucide-react';
import { cleanSyntheticTitle } from '../../components/ui/display-hygiene.js';
import PageHeader from '../../components/ui/page-header.jsx';
import { Link } from 'react-router-dom';
import { buttonStyles } from '../../components/ui/button.jsx';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import { SkeletonCardList, SkeletonKpiStrip } from '../../components/ui/skeleton.jsx';
import { HorizontalBarChart, KpiStrip, MilestoneTimeline, ProgressRing, StatusDistributionBar } from '../../components/ui/data-viz.jsx';
import EmptyState from '../../components/ui/empty-state.jsx';
import ProvenanceBadge from '../../components/ui/provenance-badge.jsx';
import { mayOpenGroup } from '../community/community-shared.js';
import ActionRow from './ActionRow.jsx';
import SharedWithEmployer from './SharedWithEmployer.jsx';

export default function LearnerDashboard({
  canAnalyseGap,
  data,
  headerTitle,
  loading,
  meta,
  partialError,
  setReloadTick,
}) {
  const skills = data.skillsPage?.items || [];
  const skillsHasMore = Boolean(data.skillsPage?.pagination?.hasNext);
  const goals = Array.isArray(data.goals) ? data.goals : [];
  const activeGoalsCount = data.goalsActive ?? goals.filter((g) => g.status === 'active').length;
  const roadmaps = data.roadmapsPage?.items || [];
  const roadmapItems = data.roadmapItems?.items || [];
  const completedItems = roadmapItems.filter((i) => i.status === 'completed').length;
  const loadedVerification = summarizeSkillVerification(skills);
  const verification = data.skillsTotal != null && data.skillsVerified != null && data.skillsAssessed != null
    ? { verified: data.skillsVerified, assessed: data.skillsAssessed, self_reported: data.skillsTotal - data.skillsVerified - data.skillsAssessed }
    : loadedVerification;
  const gapItems = Array.isArray(data.gap?.missingSkills) ? data.gap.missingSkills : [];
  const reports = Array.isArray(data.reports) ? data.reports : [];
  const latestReport = reports[0] || null;
  const groups = Array.isArray(data.groups) ? data.groups : [];
  const cases = Array.isArray(data.senderCases) ? data.senderCases : [];

  const kpis = [
    {
      key: 'skills',
      label: t('Kỹ năng đã ghi nhận'),
      value: data.skillsPage ? data.skillsTotal ?? pageCount(skills.length, skillsHasMore) : null,
      hint: data.skillsPage ? t('{verified} đã xác thực minh chứng', { verified: verification.verified }) : t('Không tải được dữ liệu'),
      icon: Sprout,
      to: '/growth/skills',
    },
    {
      key: 'goals',
      label: t('Mục tiêu đang theo đuổi'),
      value: data.goals ? activeGoalsCount : null,
      hint: data.goals ? t('{length} mục tiêu đã tạo', { length: data.goalsTotal ?? goals.length }) : t('Không tải được dữ liệu'),
      icon: Target,
      tone: 'success',
      to: '/growth/goals',
    },
    {
      key: 'roadmap',
      label: t('Mốc lộ trình hoàn thành'),
      value: data.roadmapItems ? `${completedItems}/${roadmapItems.length}` : data.roadmapsPage ? data.roadmapsTotal ?? roadmaps.length : null,
      hint: roadmaps[0] ? cleanSyntheticTitle(roadmaps[0].title) : t('Chưa tạo lộ trình học tập'),
      icon: Compass,
      to: '/growth/roadmap',
    },
    {
      key: 'cases',
      label: t('Phản hồi đã gửi'),
      value: data.senderCases ? cases.length : null,
      hint: t('Phản hồi được bảo vệ danh tính'),
      icon: Inbox,
      to: '/me/feedback-cases',
    },
  ];

  return (
    <div className="grid gap-6 ll-enter">
      <PageHeader
        eyebrow={meta.eyebrow}
        title={headerTitle}
        description={meta.subtitle}
        helpTo="/help"
        actions={
          <>
            <Link className={buttonStyles({ variant: 'secondary' })} to="/market/reports">
              {t('Xem thị trường')}
            </Link>
            <Link className={buttonStyles({ variant: 'primary' })} to="/growth/skills">
              {t('Cập nhật kỹ năng')}
            </Link>
          </>
        }
      />
      {partialError && <CanonicalErrorAlert error={partialError} onRetry={() => setReloadTick((n) => n + 1)} />}

      <SharedWithEmployer />

      {loading ? <SkeletonKpiStrip count={4} /> : <KpiStrip items={kpis} />}

      <div className="ll-dash-grid">
        <div className="grid content-start gap-5">
          <section className="ll-dash-panel" aria-labelledby="learner-skills-panel">
            <div className="ll-dash-panel-header">
              <h2 id="learner-skills-panel" className="ll-dash-panel-title">{t('Phân bố xác thực kỹ năng')}</h2>
              <Link to="/growth/skills" className="text-xs font-semibold">{t('Chi tiết →')}</Link>
            </div>
            {loading ? (
              <SkeletonCardList count={1} />
            ) : (
              <StatusDistributionBar
                segments={[
                  { key: 'verified', label: t('Đã duyệt minh chứng'), value: verification.verified, tone: 'success' },
                  { key: 'assessed', label: t('Đã tự đánh giá'), value: verification.assessed, tone: 'info' },
                  { key: 'self', label: t('Tự khai báo'), value: verification.self_reported, tone: 'warning' },
                ]}
              />
            )}
          </section>

          <section className="ll-dash-panel" aria-labelledby="learner-roadmap-panel">
            <div className="ll-dash-panel-header">
              <h2 id="learner-roadmap-panel" className="ll-dash-panel-title">{t('Lộ trình học tập hiện tại')}</h2>
              <Link to="/growth/roadmap" className="text-xs font-semibold">{t('Mở lộ trình →')}</Link>
            </div>
            {loading ? (
              <SkeletonCardList count={2} />
            ) : roadmaps.length === 0 ? (
              <EmptyState
                compact
                icon={Compass}
                title={t('Chưa có lộ trình học tập')}
                description={t('Tạo mục tiêu nghề nghiệp để xây dựng các mốc học tập theo đúng định hướng của bạn.')}
                action={<Link className={buttonStyles({ variant: 'primary' })} to="/growth/roadmap">{t('Tạo lộ trình')}</Link>}
              />
            ) : (
              <div className="grid gap-4">
                <ProgressRing
                  value={completedItems}
                  total={roadmapItems.length}
                  label={cleanSyntheticTitle(roadmaps[0].title)}
                />
                <MilestoneTimeline
                  items={roadmapItems.slice(0, 4).map((item) => ({
                    key: item.id,
                    title: cleanSyntheticTitle(item.title),
                    status: item.status,
                    meta: item.targetDate ? t('Mục tiêu: {targetDate}', { targetDate: item.targetDate }) : null,
                  }))}
                />
              </div>
            )}
          </section>

          {gapItems.length > 0 && (
            <HorizontalBarChart
              title={t('Kỹ năng ưu tiên cần bổ sung')}
              description={t('Trọng số các kỹ năng cốt lõi theo phân tích khoảng trống hiện tại của bạn.')}
              unit="%"
              items={gapItems.slice(0, 5).map((item, idx) => ({
                key: item.skillId || idx,
                label: item.skillName || item.name || t('Kỹ năng'),
                value: Number(item.weightPct ?? 20),
                displayValue: item.importanceTier === 'core_required' ? t('Cốt lõi') : t('Khuyến nghị'),
                tone: item.importanceTier === 'core_required' ? 'warning' : 'default',
              }))}
              sourceNote={t('Nguồn: Phân tích từ hồ sơ kỹ năng và mục tiêu nghề nghiệp của bạn.')}
            />
          )}
        </div>

        <div className="grid gap-5 content-start">
          <section className="ll-dash-panel" aria-labelledby="learner-market-panel">
            <div className="ll-dash-panel-header">
              <h2 id="learner-market-panel" className="ll-dash-panel-title">{t('Báo cáo thị trường mới nhất')}</h2>
              {latestReport && (
                <ProvenanceBadge
                  classification={latestReport.provenance?.syntheticCount > 0 ? 'SYNTHETIC_DEMO_DATABASE' : 'LIVE_BACKEND_DATABASE'}
                  sourceName={(latestReport.provenance?.sourceNames || []).join(', ') || null}
                  limitation={latestReport.provenance?.syntheticCount > 0 ? t('Mẫu báo cáo có dữ liệu minh họa, không phản ánh toàn bộ thị trường tuyển dụng.') : null}
                />
              )}
            </div>
            {loading ? (
              <SkeletonCardList count={1} />
            ) : !latestReport ? (
              <EmptyState compact title={t('Chưa có báo cáo thị trường')} description={t('Hãy quay lại khi có báo cáo mới được phát hành.')} />
            ) : (
              <div className="grid gap-3">
                <div>
                  <p className="font-semibold text-ink">{reportTitle(latestReport)}</p>
                  <p className="text-xs text-muted mt-0.5 tabular-nums">
                    {t('Kỳ')}{' '}{formatDay(latestReport.period?.start)} – {formatDay(latestReport.period?.end)}{' '}{t('· Cỡ mẫu: {sampleSize} tin', { sampleSize: latestReport.sampleSize })}
                  </p>
                  {latestReport.metrics?.topSkill && (
                    <p className="mt-2 text-sm text-text-secondary">
                      {t('Kỹ năng nổi bật:')}{' '}<strong className="text-teal-900">{latestReport.metrics.topSkill}</strong>
                    </p>
                  )}
                </div>
                <Link className={buttonStyles({ variant: 'secondary' })} to="/market/reports">
                  {t('Xem báo cáo & phân tích')}
                </Link>
              </div>
            )}
          </section>

          <section className="ll-dash-panel" aria-labelledby="learner-next-panel">
            <h2 id="learner-next-panel" className="ll-dash-panel-title mb-3">{t('Bước tiếp theo đề xuất')}</h2>
            <div className="grid gap-2.5">
              {canAnalyseGap && <ActionRow to="/growth/gap-analysis" title={t('Phân tích khoảng trống kỹ năng')} description={t('So sánh hồ sơ hiện tại với yêu cầu vai trò mục tiêu.')} icon={BarChart3} />}
              <ActionRow to="/market/jobs" title={t('Khám phá việc làm IT')} description={t('Tìm vị trí phù hợp và lưu vào danh sách theo dõi.')} icon={Compass} />
              <ActionRow to="/growth/pulses" title={t('Check-in học tập')} description={t('Ghi nhận cảm nhận và tiến độ tuần này của bạn.')} icon={HeartPulse} />
            </div>
          </section>

          <section className="ll-dash-panel" aria-labelledby="learner-community-panel">
            <div className="ll-dash-panel-header">
              <h2 id="learner-community-panel" className="ll-dash-panel-title">{t('Cộng đồng học tập')}</h2>
              <Link to="/community" className="shrink-0 whitespace-nowrap text-xs font-semibold">{t('Khám phá →')}</Link>
            </div>
            {loading ? (
              <SkeletonCardList count={1} />
            ) : groups.length === 0 ? (
              <p data-empty className="text-sm text-muted">{t('Chưa có nhóm học tập công khai.')}</p>
            ) : (
              <div className="grid gap-2.5">
                {[...groups].sort((a, b) => Number(mayOpenGroup(b)) - Number(mayOpenGroup(a))).slice(0, 2).map((grp) => (
                  <ActionRow
                    key={grp.publicId}
                    to={mayOpenGroup(grp) ? `/community/groups/${encodeURIComponent(grp.publicId)}` : '/community/groups'}
                    title={cleanSyntheticTitle(grp.name)}
                    description={mayOpenGroup(grp) ? grp.topic || t('Nhóm học tập cộng đồng') : t('Bạn chưa tham gia. Mở danh sách nhóm để xin vào.')}
                    icon={UsersRound}
                  />
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
