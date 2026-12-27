import { pageCount } from './page-count.js';
import PageHeader from '../../components/ui/page-header.jsx';
import { Link } from 'react-router-dom';
import { buttonStyles } from '../../components/ui/button.jsx';
import { t } from '../../i18n/locale.js';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import { SkeletonKpiStrip } from '../../components/ui/skeleton.jsx';
import { KpiStrip } from '../../components/ui/data-viz.jsx';
import { Building2, ClipboardList, ListChecks, ShieldCheck, Tags, Upload, UserRound, UsersRound } from 'lucide-react';
import ActionRow from './ActionRow.jsx';

export default function PlatformDashboard({
  archetype,
  data,
  headerTitle,
  loading,
  meta,
  partialError,
  setReloadTick,
}) {
  const isAdmin = archetype === 'platform_admin';
  const totalOrgs = data.orgsPage?.pagination?.total ?? null;
  const totalUsers = data.usersPage?.pagination?.total ?? null;
  const modItems = Array.isArray(data.modQueue) ? data.modQueue : (data.modQueue?.items || []);
  const sources = data.sourcesPage?.items || [];

  return (
    <div className="grid gap-6 ll-enter">
      <PageHeader
        eyebrow={meta.eyebrow}
        title={headerTitle}
        description={meta.subtitle}
        helpTo="/help"
        actions={
          <Link className={buttonStyles({ variant: 'primary' })} to={isAdmin ? '/platform-admin/orgs' : '/platform-admin/moderation'}>
            {isAdmin ? t('Quản trị tổ chức') : t('Mở hàng đợi kiểm duyệt')}
          </Link>
        }
      />
      {partialError && <CanonicalErrorAlert error={partialError} onRetry={() => setReloadTick((n) => n + 1)} />}

      {loading ? (
        <SkeletonKpiStrip count={isAdmin ? 4 : 2} />
      ) : (
        <KpiStrip
          items={
            isAdmin
              ? [
                  { key: 'orgs', label: t('Tổ chức trên nền tảng'), value: totalOrgs, icon: Building2, to: '/platform-admin/orgs' },
                  { key: 'users', label: t('Tài khoản người dùng'), value: totalUsers, icon: UserRound, to: '/platform-admin/users' },
                  { key: 'mod', label: t('Báo cáo chờ Kiểm duyệt viên'), value: data.governance?.escalatedReportsWaiting ?? null, hint: t('Do Kiểm duyệt viên nền tảng xử lý. Bạn chỉ xem được số lượng.'), icon: ShieldCheck, tone: 'warning' },
                  { key: 'sources', label: t('Nguồn dữ liệu thị trường'), value: data.sourcesPage ? data.sourcesTotal ?? pageCount(sources.length, data.sourcesPage.nextAfter) : null, icon: ListChecks, to: '/platform-admin/market/sources' },
                ]
              : [
                  { key: 'mod', label: t('Báo cáo cần kiểm duyệt'), value: data.modQueue ? data.modTotal ?? pageCount(modItems.length, data.modQueue.pagination?.hasMore) : null, icon: ShieldCheck, tone: 'warning', to: '/platform-admin/moderation' },
                  { key: 'overdue', label: t('Báo cáo quá hạn'), value: data.modQueue?.pagination?.overdueTotal ?? null, icon: ShieldCheck, tone: 'warning', to: '/platform-admin/moderation' },
                  { key: 'groups', label: t('Nhóm học tập công khai'), value: data.groups ? data.groupsTotal ?? data.groups.length : null, icon: UsersRound, to: '/community' },
                ]
          }
        />
      )}

      {isAdmin && data.governance?.activeModerators === 0 && (
        <p className="notice" role="alert">{t('Chưa có Kiểm duyệt viên nền tảng nào, nên báo cáo chuyển cấp đang không có người xử lý.')}{' '}<Link className="underline" to="/platform-admin/users">{t('Cấp quyền kiểm duyệt')}</Link></p>
      )}

      <div className="ll-dash-grid">
        <section className="ll-dash-panel">
          <h2 className="ll-dash-panel-title mb-3">{t('Điều hành & an toàn')}</h2>
          <div className="grid gap-2.5">
            {!isAdmin && <ActionRow to="/platform-admin/moderation" title={t('Kiểm duyệt cộng đồng')} description={t('Xử lý các báo cáo vi phạm được chuyển cấp.')} icon={ShieldCheck} />}
            {isAdmin && (
              <>
                <ActionRow to="/platform-admin/orgs" title={t('Quản lý tổ chức')} description={t('Duyệt, tạm khóa, mở lại và gán quản trị viên tổ chức.')} icon={Building2} />
                <ActionRow to="/platform-admin/users" title={t('Quản lý người dùng')} description={t('Quản lý trạng thái tài khoản và quyền nền tảng.')} icon={UserRound} />
                <ActionRow to="/platform-admin/audit-logs" title={t('Nhật ký kiểm toán nền tảng')} description={t('Theo dõi các sự kiện thay đổi cấp hệ thống.')} icon={ClipboardList} />
              </>
            )}
          </div>
        </section>

        {isAdmin && (
          <section className="ll-dash-panel">
            <h2 className="ll-dash-panel-title mb-3">{t('Quản trị dữ liệu thị trường')}</h2>
            <div className="grid gap-2.5">
              <ActionRow to="/platform-admin/market/sources" title={t('Nguồn dữ liệu IT')} description={t('Kiểm duyệt nguồn dữ liệu và trạng thái hiệu lực.')} icon={ListChecks} />
              <ActionRow to="/platform-admin/market/imports" title={t('Nhập dữ liệu CSV')} description={t('Tải lên, kiểm tra và xác nhận lô tin tuyển dụng.')} icon={Upload} />
              <ActionRow to="/platform-admin/market/taxonomy" title={t('Quản trị kỹ năng & vai trò')} description={t('Cập nhật danh mục chuẩn và duyệt đề xuất thuật ngữ.')} icon={Tags} />
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
