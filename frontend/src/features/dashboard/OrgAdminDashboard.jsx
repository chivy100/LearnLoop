import { pageCount } from './page-count.js';
import { countMemberRoles } from '../../pages/dashboard-model.js';
import PageHeader from '../../components/ui/page-header.jsx';
import { Link } from 'react-router-dom';
import { buttonStyles } from '../../components/ui/button.jsx';
import { t } from '../../i18n/locale.js';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import { SkeletonKpiStrip } from '../../components/ui/skeleton.jsx';
import { HorizontalBarChart, KpiStrip } from '../../components/ui/data-viz.jsx';
import { BarChart3, ClipboardList, Inbox, UsersRound } from 'lucide-react';
import ActionRow from './ActionRow.jsx';

export default function OrgAdminDashboard({
  data,
  encodedOrgId,
  headerTitle,
  loading,
  meta,
  partialError,
  setReloadTick,
}) {
  const members = data.membersPage?.items || [];
  const totalMembers = data.membersPage?.pagination?.total ?? null;
  const serverRoleCounts = data.membersPage?.roleCounts ?? null;
  const isSampled = !serverRoleCounts && totalMembers !== null && totalMembers > members.length;
  const roleBars = countMemberRoles(members, serverRoleCounts);
  const proposals = Array.isArray(data.proposals) ? data.proposals : [];
  const cases = data.casesPage?.items || [];

  return (
    <div className="grid gap-6 ll-enter">
      <PageHeader
        eyebrow={meta.eyebrow}
        title={headerTitle}
        description={meta.subtitle}
        helpTo="/help"
        actions={
          <Link className={buttonStyles({ variant: 'primary' })} to={`/orgs/${encodedOrgId}/admin/members`}>
            {t('Quản lý thành viên')}
          </Link>
        }
      />
      {partialError && <CanonicalErrorAlert error={partialError} onRetry={() => setReloadTick((n) => n + 1)} />}

      {loading ? (
        <SkeletonKpiStrip count={3} />
      ) : (
        <KpiStrip
          items={[
            { key: 'members', label: t('Thành viên tổ chức'), value: totalMembers, hint: t('Tài khoản đang hoạt động'), icon: UsersRound, to: `/orgs/${encodedOrgId}/admin/members` },
            { key: 'proposals', label: t('Đề xuất cải tiến'), value: data.proposals ? proposals.length : null, hint: t('Sáng kiến cấp tổ chức'), icon: ClipboardList, to: `/orgs/${encodedOrgId}/education/proposals` },
            { key: 'cases', label: t('Yêu cầu hỗ trợ hiển thị'), value: data.casesPage ? data.casesTotal ?? pageCount(cases.length, data.casesPage.pagination?.hasMore) : null, hint: t('Trang đầu tiên của hàng đợi'), icon: Inbox, to: `/orgs/${encodedOrgId}/support/cases` },
          ]}
        />
      )}

      <div className="ll-dash-grid">
        <HorizontalBarChart
          title={t('Phân bố vai trò thành viên')}
          description={isSampled ? t('Tính trên {length}/{totalMembers} thành viên đầu tiên.', { length: members.length, totalMembers }) : t('Tính trên toàn bộ danh sách thành viên hiện tại của tổ chức.')}
          unit={t('người')}
          items={roleBars}
          emptyMessage={t('Chưa có dữ liệu vai trò thành viên.')}
          sourceNote={t('Mỗi người giữ một vai trò trong tổ chức; riêng Giảng viên và Cố vấn được giữ cùng lúc.')}
        />

        <section className="ll-dash-panel">
          <h2 className="ll-dash-panel-title mb-3">{t('Tác vụ quản trị chính')}</h2>
          <div className="grid gap-2.5">
            <ActionRow to={`/orgs/${encodedOrgId}/admin/members`} title={t('Phân quyền & thành viên')} description={t('Thêm thành viên và điều chỉnh vai trò nội bộ.')} icon={UsersRound} />
            <ActionRow to={`/orgs/${encodedOrgId}/admin/audit-logs`} title={t('Nhật ký kiểm toán tổ chức')} description={t('Theo dõi các thay đổi quản trị quan trọng.')} icon={ClipboardList} />
            <ActionRow to={`/orgs/${encodedOrgId}/education/analytics`} title={t('Phân tích giáo dục')} description={t('Xem chỉ số tổng hợp bảo vệ quyền riêng tư.')} icon={BarChart3} />
            <ActionRow to={`/orgs/${encodedOrgId}/support/cases`} title={t('Hàng đợi hỗ trợ')} description={t('Điều phối các phản hồi ẩn danh từ người học.')} icon={Inbox} />
          </div>
        </section>
      </div>
    </div>
  );
}
