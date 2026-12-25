import Tabs from '../components/ui/tabs.jsx';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Tags } from 'lucide-react';
import { marketApi } from '../api/market.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import DataTable from '../components/ui/data-table.jsx';
import Input from '../components/ui/input.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import { KpiStrip } from '../components/ui/data-viz.jsx';
import { SkeletonTable } from '../components/ui/skeleton.jsx';
import { filterPublicTaxonomy } from './public-profile-model.js';
import { t } from '../i18n/locale.js';

const TRACK_LABELS = {
  software_engineering: t('Kỹ thuật phần mềm'),
  ai_data: t('AI & Dữ liệu'),
  cloud_infrastructure: t('Đám mây & Hạ tầng'),
  qa_conditional: t('Kiểm thử chất lượng'),
  cybersecurity_conditional: t('An ninh mạng'),
};

const ROLE_COLUMNS = [
  { key: 'name', label: t('Vai trò chuẩn'), rowHeader: true },
  { key: 'code', label: t('Mã'), cellClassName: 'font-mono text-xs text-text-secondary' },
  { key: 'domainTrack', label: t('Nhóm ngành IT'), render: (row) => TRACK_LABELS[row.domainTrack] || row.domainTrack },
];

const SKILL_COLUMNS = [
  { key: 'name', label: t('Kỹ năng chuẩn'), rowHeader: true },
  { key: 'code', label: t('Mã'), cellClassName: 'font-mono text-xs text-text-secondary' },
  { key: 'category', label: t('Phân loại'), render: (row) => row.category || t('CNTT tổng quát') },
];

export default function PublicTaxonomyPage() {
  const { platformRoles = [] } = useAuth();
  const isPlatformAdmin = platformRoles.includes('platform_admin');
  const [catalog, setCatalog] = useState(null);
  const [query, setQuery] = useState('');
  const [track, setTrack] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    marketApi.taxonomy({ includeDeprecated: false, signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setCatalog(data); })
      .catch((requestError) => {
        if (requestError?.code !== 'ERR_CANCELED' && !controller.signal.aborted) setError(requestError);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [reloadTick]);

  const filtered = useMemo(() => filterPublicTaxonomy(catalog, { query, track }), [catalog, query, track]);
  const skillNameById = useMemo(
    () => new Map((catalog?.skills || []).map((skill) => [String(skill.id), skill.name])),
    [catalog],
  );
  const aliasColumns = useMemo(() => [
    { key: 'alias', label: t('Tên gọi thay thế'), rowHeader: true },
    { key: 'canonicalSkillId', label: t('Ánh xạ tới kỹ năng chuẩn'), render: (row) => skillNameById.get(String(row.canonicalSkillId)) || t('Kỹ năng đang hoạt động') },
  ], [skillNameById]);

  return (
    <div className="market-source-page ll-enter">
      <PageHeader
        eyebrow={t('Từ điển kỹ năng IT')}
        title={t('Vai trò và kỹ năng chuẩn hóa')}
        description={t('Danh mục tham chiếu chuẩn cho các nhóm ngành IT, bao gồm vai trò, kỹ năng và các tên gọi thay thế đã phê duyệt.')}
        actions={
          <>
            <Link className="button button-secondary" to="/market/jobs">{t('Xem việc làm IT')}</Link>
            {isPlatformAdmin && <Link className="button button-primary" to="/platform-admin/market/taxonomy">{t('Quản trị danh mục')}</Link>}
          </>
        }
      />

      {!loading && catalog && (
        <KpiStrip
          items={[
            { key: 'roles', label: t('Vai trò chuẩn'), value: filtered.roles.length, icon: Tags },
            { key: 'skills', label: t('Kỹ năng chuẩn'), value: filtered.skills.length, icon: Tags, tone: 'success' },
            { key: 'aliases', label: t('Tên gọi thay thế'), value: filtered.aliases.length, icon: Tags },
          ]}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          label={t('Nhóm ngành IT')}
          value={track}
          onChange={setTrack}
          items={[['all', t('Tất cả')], ['software_engineering', t('Kỹ thuật phần mềm')], ['ai_data', t('AI & Dữ liệu')], ['cloud_infrastructure', t('Đám mây & Hạ tầng')]]}
        />
        <div className="relative min-w-[16rem] flex-1 max-w-sm">
          <Search size={15} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
          <Input
            id="public-taxonomy-search"
            name="taxonomyQuery"
            type="search"
            className="pl-9"
            placeholder={t('Tìm vai trò, kỹ năng hoặc tên gọi…')}
            aria-label={t('Tìm vai trò, kỹ năng hoặc tên gọi thay thế')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>

      {loading ? (
        <SkeletonTable rows={5} cols={3} />
      ) : error ? (
        <CanonicalErrorAlert error={error} onRetry={() => setReloadTick((n) => n + 1)} />
      ) : (
        <div className="grid gap-8">
          <section aria-labelledby="taxonomy-roles-title">
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h2 id="taxonomy-roles-title" className="text-lg font-semibold text-teal-900">{t('Vai trò chuẩn')}</h2>
              <span className="text-xs font-medium text-muted tabular-nums">{t('{length} mục', { length: filtered.roles.length })}</span>
            </div>
            <DataTable caption={t('Vai trò IT chuẩn')} columns={ROLE_COLUMNS} rows={filtered.roles} emptyMessage={t('Không có vai trò nào khớp bộ lọc hiện tại.')} />
          </section>

          <section aria-labelledby="taxonomy-skills-title">
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h2 id="taxonomy-skills-title" className="text-lg font-semibold text-teal-900">{t('Kỹ năng chuẩn')}</h2>
              <span className="text-xs font-medium text-muted tabular-nums">{t('{length} mục', { length: filtered.skills.length })}</span>
            </div>
            <DataTable caption={t('Kỹ năng IT chuẩn')} columns={SKILL_COLUMNS} rows={filtered.skills} emptyMessage={t('Không có kỹ năng nào khớp bộ lọc hiện tại.')} />
          </section>

          <section aria-labelledby="taxonomy-aliases-title">
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h2 id="taxonomy-aliases-title" className="text-lg font-semibold text-teal-900">{t('Tên gọi thay thế đã phê duyệt')}</h2>
              <span className="text-xs font-medium text-muted tabular-nums">{t('{length} mục', { length: filtered.aliases.length })}</span>
            </div>
            <DataTable caption={t('Danh sách bí danh kỹ năng đã phê duyệt')} columns={aliasColumns} rows={filtered.aliases} emptyMessage={t('Chưa có tên gọi thay thế nào khớp bộ lọc hiện tại.')} />
          </section>
        </div>
      )}
    </div>
  );
}
