import Tabs from '../components/ui/tabs.jsx';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  Briefcase,
  Building2,
  Compass,
  HeartPulse,
  Play,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { useAuth } from '../auth/AuthProvider.jsx';
import { resolveDashboardArchetype, teaches } from './dashboard-model.js';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import Input from '../components/ui/input.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import { GLOSSARY_VI } from '../i18n/vi.js';
import { t } from '../i18n/locale.js';

const ROLE_TABS = Object.freeze([
  ['learner', t('Người học')],
  ['instructor_mentor', t('Giảng viên / Cố vấn')],
  ['org_admin', t('Quản trị viên tổ chức')],
  ['employer', t('Nhà tuyển dụng')],
  ['platform_admin', t('Quản trị viên nền tảng')],
  ['platform_moderator', t('Điều phối viên nền tảng')],
  ['group_moderator', t('Điều phối viên nhóm')],
]);

const GUIDES = Object.freeze([
  {
    id: 'goals',
    role: 'learner',
    icon: Compass,
    title: t('Thiết lập mục tiêu nghề nghiệp & phân tích khoảng trống'),
    description: t('Chọn một vai trò mục tiêu chuẩn để hệ thống so sánh trọng số kỹ năng và gợi ý phần cần ưu tiên bổ sung.'),
    to: '/growth/goals',
    cta: t('Mở Mục tiêu nghề nghiệp'),
  },
  {
    id: 'skills-evidence',
    role: 'learner',
    icon: ShieldCheck,
    title: t('Thêm kỹ năng, minh chứng và tự đánh giá kỹ năng'),
    description: t('Gắn liên kết GitHub, trang dự án hoặc bản demo công khai. Bạn có thể làm bài Tự đánh giá kỹ năng (chỉ mang tính tham khảo, không phải chứng chỉ) hoặc chia sẻ minh chứng để tổ chức duyệt.'),
    to: '/growth/skills',
    cta: t('Mở Kỹ năng & minh chứng'),
  },
  {
    id: 'roadmap-journal',
    role: 'learner',
    icon: BookOpen,
    title: t('Theo dõi lộ trình học & nhật ký riêng tư'),
    description: t('Chia nhỏ mục tiêu thành các mốc có hạn hoàn thành, sắp xếp thứ tự ưu tiên và ghi chép riêng tư mỗi ngày.'),
    to: '/growth/roadmap',
    cta: t('Mở Lộ trình học'),
  },
  {
    id: 'community-hub',
    role: 'learner',
    icon: Users,
    title: t('Tham gia nhóm học tập & chia sẻ kiến thức'),
    description: t('Khám phá nhóm học tập, đăng bài trao đổi ngắn gọn qua hộp thoại soạn thảo và tương tác với các thành viên khác.'),
    to: '/community',
    cta: t('Mở Cộng đồng học tập'),
  },
  {
    id: 'pulse-support',
    role: 'learner',
    icon: HeartPulse,
    title: t('Check-in học tập & gửi phản hồi an toàn'),
    description: t('Ghi nhận mức độ tự tin định kỳ hoặc gửi phản hồi ẩn danh để tổ chức hỗ trợ kịp thời.'),
    to: '/growth/pulses',
    cta: t('Mở Check-in học tập'),
  },
  {
    id: 'market-explore',
    role: 'learner',
    icon: Briefcase,
    title: t('Theo dõi thị trường việc làm & báo cáo kỹ năng'),
    description: t('Khám phá tin tuyển dụng IT đã kiểm duyệt nguồn, xem báo cáo xu hướng theo kỳ và lưu danh sách theo dõi riêng.'),
    to: '/market/jobs',
    cta: t('Mở Việc làm IT'),
  },
  {
    id: 'instructor-evidence',
    role: 'instructor_mentor',
    icon: ShieldCheck,
    title: t('Duyệt minh chứng kỹ năng được chia sẻ'),
    description: t('Rà soát liên kết minh chứng người học chia sẻ với tổ chức, phê duyệt hoặc yêu cầu chỉnh sửa kèm phản hồi rõ ràng.'),
    to: '/app',
    cta: t('Về Trang tổng quan'),
  },
  {
    id: 'instructor-cases',
    role: 'instructor_mentor',
    icon: HeartPulse,
    title: t('Xử lý hàng đợi phản hồi ẩn danh'),
    description: t('Phân loại, tiếp nhận và phản hồi hồ sơ học tập mà không lộ danh tính người gửi.'),
    to: '/app',
    cta: t('Về Trang tổng quan'),
  },
  {
    id: 'org-members',
    role: 'org_admin',
    icon: Building2,
    title: t('Quản lý thành viên & phân quyền vai trò'),
    description: t('Thêm thành viên đã xác minh bằng email chính xác và điều chỉnh vai trò trong phạm vi tổ chức đang hoạt động.'),
    to: '/app',
    cta: t('Về Trang tổng quan'),
  },
  {
    id: 'org-education',
    role: 'org_admin',
    icon: Sparkles,
    title: t('Xem phân tích tổng hợp bảo vệ quyền riêng tư'),
    description: t('Theo dõi báo cáo theo nhóm đạt ngưỡng người đóng góp tối thiểu và quản lý đề xuất cải tiến {yswd}.', { yswd: GLOSSARY_VI.yswd }),
    to: '/app',
    cta: t('Về Trang tổng quan'),
  },
  {
    id: 'employer-market',
    role: 'employer',
    icon: Briefcase,
    title: t('Báo cáo xu hướng thị trường & danh mục kỹ năng'),
    description: t('Nắm bắt kỹ năng cốt lõi theo vai trò IT và đối chiếu dữ liệu tổng hợp theo kỳ.'),
    to: '/market/reports',
    cta: t('Mở Báo cáo thị trường'),
  },
  {
    id: 'platform-ops',
    role: 'platform_admin',
    icon: ShieldCheck,
    title: t('Thẩm định nguồn dữ liệu & nhập CSV'),
    description: t('Quản lý tổ chức, người dùng, thẩm định 9 tiêu chí nguồn tuyển dụng và nhập dữ liệu CSV. Báo cáo cộng đồng do Điều phối viên nhóm hoặc Điều phối viên nền tảng xử lý.'),
    to: '/platform-admin/market/sources',
    cta: t('Mở Nguồn dữ liệu IT'),
  },
  {
    id: 'platform-mod',
    role: 'platform_moderator',
    icon: ShieldCheck,
    title: t('Hàng đợi kiểm duyệt cộng đồng toàn nền tảng'),
    description: t('Rà soát các báo cáo vi phạm được chuyển cấp, xử lý theo quy ước cộng đồng và bảo vệ danh tính người báo cáo.'),
    to: '/platform-admin/moderation',
    cta: t('Mở Kiểm duyệt cộng đồng'),
  },
  {
    id: 'group-mod',
    role: 'group_moderator',
    icon: Users,
    title: t('Điều phối trong phạm vi nhóm học tập'),
    description: t('Kiểm tra nội dung bị báo cáo trong nhóm bạn được giao phụ trách, ghi rõ lý do xử lý và chuyển cấp khi vượt phạm vi nhóm.'),
    to: '/community/groups',
    cta: t('Mở Nhóm học tập'),
  },
]);

export default function HelpReplayPage() {
  const { platformRoles, activeOrganizationPublicId, orgContexts } = useAuth();
  const activeContext = (orgContexts || []).find((ctx) => ctx.organizationPublicId === activeOrganizationPublicId) || null;
  const initialRole = resolveDashboardArchetype({ platformRoles, activeContext });
  const normalizedInitial = initialRole;
  const [selectedRole, setSelectedRole] = useState(
    ROLE_TABS.some(([key]) => key === normalizedInitial) ? normalizedInitial : 'learner',
  );
  const [search, setSearch] = useState('');

  function replay() {
    window.dispatchEvent(new CustomEvent('learnloop:onboarding-replay'));
  }

  const mentorOnly = (activeContext?.roles || []).some((role) => String(role).toLowerCase() === 'mentor') && !teaches(activeContext.roles);

  const visibleGuides = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return GUIDES.filter((guide) => {
      // Evidence is reviewed by instructors only.
      if (guide.id === 'instructor-evidence' && mentorOnly) return false;
      const roleMatch = keyword ? true : guide.role === selectedRole;
      if (!roleMatch) return false;
      if (!keyword) return true;
      return `${guide.title} ${guide.description}`.toLowerCase().includes(keyword);
    });
  }, [search, selectedRole, mentorOnly]);

  return (
    <div className="grid gap-6 ll-enter">
      <PageHeader
        eyebrow={t('Trung tâm hướng dẫn')}
        title={t('Bắt đầu nhanh với LearnLoop')}
        description={t('Xem hướng dẫn theo vai trò, tra cứu nhanh tính năng hoặc mở lượt giới thiệu tương tác bất kỳ lúc nào.')}
        titleId="help-title"
        actions={(
          <Button onClick={replay}>
            <Play size={15} aria-hidden="true" />
            <span>{t('Mở hướng dẫn tương tác')}</span>
          </Button>
        )}
      />

      <section className="grid gap-4 md:grid-cols-3" aria-label={t('Quy trình 3 bước')}>
        <Card className="p-5">
          <span className="status-pill status-validated tabular-nums">{t('Bước 1')}</span>
          <h2 className="mt-3 text-base font-semibold text-ink">{t('Chọn đúng không gian làm việc')}</h2>
          <p className="mt-1.5 text-sm text-text-secondary leading-relaxed">
            {t('Dùng ô chọn không gian làm việc trên thanh bên để phân biệt giữa không gian cá nhân và tổ chức học tập của bạn.')}
          </p>
        </Card>
        <Card className="p-5">
          <span className="status-pill status-validated tabular-nums">{t('Bước 2')}</span>
          <h2 className="mt-3 text-base font-semibold text-ink">{t('Xây dựng minh chứng thật')}</h2>
          <p className="mt-1.5 text-sm text-text-secondary leading-relaxed">
            {t('Đặt mục tiêu nghề nghiệp, theo dõi kỹ năng, thêm liên kết dự án và làm bài Tự đánh giá kỹ năng định kỳ.')}
          </p>
        </Card>
        <Card className="p-5">
          <span className="status-pill status-validated tabular-nums">{t('Bước 3')}</span>
          <h2 className="mt-3 text-base font-semibold text-ink">{t('Cải thiện dựa trên dữ liệu')}</h2>
          <p className="mt-1.5 text-sm text-text-secondary leading-relaxed">
            {t('Kết hợp báo cáo thị trường IT, check-in học tập và phản hồi từ giảng viên để điều chỉnh lộ trình kịp thời.')}
          </p>
        </Card>
      </section>

      <Card className="content-card">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Tabs
            label={t('Hướng dẫn theo vai trò')}
            value={search.trim() ? null : selectedRole}
            onChange={(key) => { setSelectedRole(key); setSearch(''); }}
            items={ROLE_TABS}
          />
          <label className="relative flex min-w-[240px] items-center">
            <Search size={15} className="pointer-events-none absolute left-3 text-muted" aria-hidden="true" />
            <span className="sr-only">{t('Tìm kiếm hướng dẫn')}</span>
            <Input
              id="help-search"
              name="helpSearch"
              type="search"
              placeholder={t('Tìm chủ đề hướng dẫn…')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="pl-9"
            />
          </label>
        </div>

        {visibleGuides.length === 0 ? (
          <EmptyState
            className="mt-6"
            icon={Search}
            title={t('Không tìm thấy bài hướng dẫn phù hợp')}
            description={t('Thử từ khóa khác hoặc chuyển sang tab vai trò tương ứng.')}
          />
        ) : (
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            {visibleGuides.map((guide) => {
              const Icon = guide.icon;
              return (
                <article key={guide.id} className="help-topic-card flex flex-col justify-between rounded-xl border border-hairline bg-subtle p-5">
                  <div>
                    <div className="inline-flex size-9 items-center justify-center rounded-xl bg-surface border border-hairline text-teal-800">
                      <Icon size={18} aria-hidden="true" />
                    </div>
                    <h3 className="mt-3 text-base font-semibold text-ink">{guide.title}</h3>
                    <p className="mt-1.5 text-sm text-text-secondary leading-relaxed">{guide.description}</p>
                  </div>
                  <div className="mt-4">
                    <Link className="ll-inline-action-link" to={guide.to}>
                      <span>{guide.cta}</span>
                      <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
