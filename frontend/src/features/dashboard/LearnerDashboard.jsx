import { reportTitle } from '../market/market-format.js';
import { pageCount } from './page-count.js';
import { learnerNextStep, summarizeSkillVerification } from '../../pages/dashboard-model.js';
import { formatDay, formatRange, t } from '../../i18n/locale.js';
import { ArrowRight, BarChart3, Compass, HeartPulse, Sprout, Target } from 'lucide-react';
import { cleanSyntheticTitle } from '../../components/ui/display-hygiene.js';
import { Link } from 'react-router-dom';
import { buttonStyles } from '../../components/ui/button.jsx';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import { SkeletonCardList } from '../../components/ui/skeleton.jsx';
import Hero from '../../components/ui/hero.jsx';
import CountUp from '../../components/ui/count-up.jsx';
import { VERIFICATION_LABELS } from '../growth/growth-shared.js';
import EmptyState from '../../components/ui/empty-state.jsx';
import ProvenanceBadge from '../../components/ui/provenance-badge.jsx';
import SharedWithEmployer from './SharedWithEmployer.jsx';

const LEVEL_WIDTH = Object.freeze({ beginner: 34, intermediate: 67, advanced: 100 });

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
  const roadmapItems = data.roadmapItems?.items || [];
  const completedItems = roadmapItems.filter((i) => i.status === 'completed').length;
  const loadedVerification = summarizeSkillVerification(skills);
  const verification = data.skillsTotal != null && data.skillsVerified != null && data.skillsAssessed != null
    ? { verified: data.skillsVerified, assessed: data.skillsAssessed, self_reported: data.skillsTotal - data.skillsVerified - data.skillsAssessed }
    : loadedVerification;
  const reports = Array.isArray(data.reports) ? data.reports : [];
  const latestReport = reports[0] || null;

  const percent = roadmapItems.length ? Math.round((completedItems / roadmapItems.length) * 100) : 0;
  const goalsKnown = Boolean(data.goals);
  const roadmaps = data.roadmapsPage?.items;
  const { step, item } = loading ? { step: 'loading' } : learnerNextStep({
    activeGoals: goalsKnown ? activeGoalsCount : null,
    roadmaps,
    items: data.roadmapItems?.items,
    hasMoreItems: Boolean(data.roadmapItems?.pagination?.hasNext),
  });
  const next = {
    loading: { title: t('Đang tải bước tiếp theo…'), action: t('Mở lộ trình'), to: '/growth/roadmap' },
    unknown: { title: headerTitle, action: t('Mở lộ trình'), to: '/growth/roadmap' },
    goal: { title: t('Bước đầu tiên: đặt mục tiêu nghề nghiệp'), action: t('Đặt mục tiêu'), to: '/growth/goals', at: 'goals' },
    roadmap: { title: t('Bước tiếp theo: lập lộ trình học'), action: t('Tạo lộ trình'), to: '/growth/roadmap', at: 'roadmap' },
    milestone: { title: t('Bước tiếp theo: thêm mốc đầu tiên'), action: t('Thêm mốc'), to: '/growth/roadmap', at: 'roadmap' },
    learning: { title: item && t('Bước tiếp theo: {title}', { title: cleanSyntheticTitle(item.title) }), action: t('Mở mốc đang học'), to: '/growth/roadmap', at: 'roadmap' },
    done: canAnalyseGap
      ? { title: t('Bạn đã hoàn thành lộ trình'), action: t('Xem khoảng trống'), to: '/growth/gap-analysis', at: 'gap' }
      : { title: t('Bạn đã hoàn thành lộ trình'), action: t('Mở lộ trình'), to: '/growth/roadmap', at: 'roadmap' },
  }[step];

  // Every station says something, so the tiles line up.
  const waiting = <><span className="ll-pending" aria-hidden="true" /><span className="sr-only">{t('Đang tải…')}</span></>;
  const missing = loading ? waiting : t('Chưa tải được');
  const roadmapNote = () => {
    if (!roadmaps) return missing;
    if (roadmaps.length === 0) return t('Chưa có lộ trình');
    if (!data.roadmapItems) return missing;
    return roadmapItems.length ? t('{completedCount}/{length} mốc · {percent}%', { completedCount: completedItems, length: roadmapItems.length, percent }) : t('Chưa có mốc nào');
  };
  const skillsNote = () => {
    if (!data.skillsPage) return missing;
    if ((data.skillsTotal ?? skills.length) === 0) return t('Chưa có kỹ năng');
    return t('{verified} đã xác thực', { verified: verification.verified });
  };
  // The five stations of the loop, each with what this person has there now.
  const stations = [
    { key: 'goals', to: '/growth/goals', icon: Target, title: t('Mục tiêu'), note: !goalsKnown ? missing : activeGoalsCount ? t('{count} đang theo đuổi', { count: activeGoalsCount }) : t('Chưa đặt mục tiêu') },
    canAnalyseGap && { key: 'gap', to: '/growth/gap-analysis', icon: BarChart3, title: t('Khoảng trống'), note: loading ? waiting : goalsKnown && !activeGoalsCount ? t('Cần mục tiêu trước') : t('Xem kỹ năng thiếu') },
    { key: 'roadmap', to: '/growth/roadmap', icon: Compass, title: t('Lộ trình'), note: roadmapNote() },
    { key: 'skills', to: '/growth/skills', icon: Sprout, title: t('Minh chứng'), note: skillsNote() },
    { key: 'pulses', to: '/growth/pulses', icon: HeartPulse, title: t('Check-in'), note: loading ? waiting : t('Ghi lại tuần này') },
  ].filter(Boolean);

  return (
    <div className="grid gap-6 ll-enter">
      <Hero
        eyebrow={step === 'unknown' ? null : headerTitle}
        greeting
        pending={loading}
        title={next.title}
        note={step === 'unknown' ? meta.subtitle : null}
        actions={(
          <>
            <Link className="ll-hero-primary" to={next.to}>{next.action}<ArrowRight size={16} aria-hidden="true" /></Link>
            <Link className="ll-hero-secondary" to="/growth/pulses"><HeartPulse size={16} aria-hidden="true" />{t('Check-in tuần này')}</Link>
          </>
        )}
      />
      {partialError && <CanonicalErrorAlert error={partialError} onRetry={() => setReloadTick((n) => n + 1)} />}

      <SharedWithEmployer />

      <section className="ll-dash-panel" aria-labelledby="learner-loop-title">
        <div className="ll-dash-panel-header">
          <h2 id="learner-loop-title" className="ll-dash-panel-title">{t('Vòng học của bạn')}</h2>
        </div>
        <nav className="ll-loop" aria-labelledby="learner-loop-title">
          {stations.map(({ key, to, icon: Icon, title, note }) => (
            <Link key={key} to={to} className={next.at === key ? 'is-current' : undefined}>
              <span className="ll-loop-icon"><Icon size={17} aria-hidden="true" /></span>
              <strong>{title}</strong>
              <span key={typeof note === 'string' ? note : 'waiting'} className="ll-loop-note ll-arrive">{note}</span>
              {next.at === key && <span className="ll-loop-next ll-arrive">{t('Tiếp theo')}</span>}
            </Link>
          ))}
        </nav>
      </section>

      <div className="ll-dash-grid">
        <section className="ll-dash-panel content-start" aria-labelledby="learner-skills-panel">
          <div className="ll-dash-panel-header">
            <h2 id="learner-skills-panel" className="ll-dash-panel-title">{t('Xác thực kỹ năng')}</h2>
            <Link to="/growth/skills" className="text-sm font-semibold">{t('Chi tiết →')}</Link>
          </div>
          {loading ? (
            <SkeletonCardList count={2} />
          ) : skills.length === 0 ? (
            <EmptyState compact icon={Sprout} title={t('Chưa có kỹ năng nào')} description={t('Thêm kỹ năng đầu tiên để bắt đầu theo dõi.')} action={<Link className={buttonStyles({ variant: 'primary' })} to="/growth/skills">{t('Cập nhật kỹ năng')}</Link>} />
          ) : (
            <ul className="ll-skill-bars">
              {skills.filter((skill) => !skill.archivedAt).slice(0, 5).map((skill, index) => {
                const status = skill.verificationStatus || 'self_reported';
                return (
                  <li key={skill.id}>
                    <div><strong>{skill.skillName}</strong><span className={`ll-pill is-${status}`}>{VERIFICATION_LABELS[status]}</span></div>
                    <div className="ll-skill-track" aria-hidden="true"><span className={`is-${status}`} style={{ width: `${LEVEL_WIDTH[skill.proficiencyLevel] ?? 25}%`, animationDelay: `${index * 90}ms` }} /></div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="ll-dash-panel content-start" aria-labelledby="learner-market-panel">
          <div className="ll-dash-panel-header">
            <h2 id="learner-market-panel" className="ll-dash-panel-title">{t('Thị trường IT')}</h2>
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
            <div className="grid gap-2 justify-items-start">
              <strong className="ll-big-number"><CountUp value={latestReport.sampleSize} /></strong>
              <p className="text-sm text-text-secondary">{t('tin tuyển dụng trong báo cáo mới nhất')}<span className="ll-gap" />{formatRange(latestReport.period?.start, latestReport.period?.end)}</p>
              <p className="font-semibold text-ink">{reportTitle(latestReport)}</p>
              <Link className="text-sm font-semibold" to="/market/reports">{t('Xem báo cáo & phân tích')} →</Link>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
