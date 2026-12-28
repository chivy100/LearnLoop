import { BarChart3, ClipboardList } from 'lucide-react';
import { offersOrgPage } from '../../auth/page-access.js';
import { useAuth } from '../../auth/AuthProvider.jsx';
import { formatWorkspaceName } from '../../components/ui/display-hygiene.js';
import { t } from '../../i18n/locale.js';
import { employerContexts } from '../../pages/dashboard-model.js';
import ActionRow from './ActionRow.jsx';

/** In the personal workspace, takes an employer straight to what each organization shares with them. */
export default function SharedWithEmployer() {
  const { orgContexts, activeOrganizationPublicId } = useAuth();
  const contexts = activeOrganizationPublicId ? [] : employerContexts(orgContexts)
    .filter((context) => offersOrgPage('analytics', context) || offersOrgPage('improvements', context));
  if (contexts.length === 0) return null;
  return (
    <section className="ll-dash-panel" aria-labelledby="employer-shared-panel">
      <h2 id="employer-shared-panel" className="ll-dash-panel-title">{t('Được tổ chức chia sẻ với bạn')}</h2>
      <p className="mb-3 mt-1 text-sm text-muted">{t('Bạn chỉ mở được mục mà Quản trị tổ chức đã bật chia sẻ cho bạn.')}</p>
      <div className="grid gap-4">
        {contexts.map((context) => {
          const base = `/orgs/${encodeURIComponent(context.organizationPublicId)}/education`;
          return (
            <div key={context.organizationPublicId} className="grid gap-2.5 sm:grid-cols-2">
              <h3 className="text-sm font-semibold sm:col-span-2">{formatWorkspaceName(context.name)}</h3>
              {offersOrgPage('analytics', context) && <ActionRow to={`${base}/analytics`} title={t('Phân tích giáo dục tổng hợp')} description={t('Báo cáo so sánh đã gộp, không nêu tên người học.')} icon={BarChart3} />}
              {offersOrgPage('improvements', context) && <ActionRow to={`${base}/you-said-we-did`} title={t('Theo dõi kết quả cải tiến')} description={t('Xem những gì tổ chức đã công bố là đã làm hoặc không làm, và lý do.')} icon={ClipboardList} />}
            </div>
          );
        })}
      </div>
    </section>
  );
}
