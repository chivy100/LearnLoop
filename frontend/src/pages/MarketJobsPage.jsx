import { formatSalary } from '../features/market/market-format.js';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Briefcase, Clock, LayoutGrid, SlidersHorizontal, MapPin, Search, Table2, X } from 'lucide-react';
import { marketApi } from '../api/market.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import MarketDatasetToggle from '../components/market/MarketDatasetToggle.jsx';
import Button from '../components/ui/button.jsx';
import DataTable from '../components/ui/data-table.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import Input from '../components/ui/input.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import ProvenanceBadge from '../components/ui/provenance-badge.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import { cleanSyntheticTitle } from '../components/ui/display-hygiene.js';
import { GEOGRAPHY_LABELS_VI } from '../i18n/vi.js';
import { intlLocale, t } from '../i18n/locale.js';
import { useModalFocus } from '../components/ui/use-modal-focus.js';
import { useExitAnimation } from '../components/ui/use-exit-animation.js';
import { useMarketDatasetMode } from '../features/market/market-dataset-mode.js';
import { readIdParam } from '../features/market/watchlist-links.js';

const LEVEL_LABELS = {
  intern: t('Thực tập sinh'),
  fresher: 'Fresher',
  junior: 'Junior',
  mid: 'Middle',
  senior: 'Senior',
  lead_other: t('Lead / Khác'),
  unspecified: t('Chưa ghi rõ'),
};

function formatDate(value) {
  if (!value) return t('Chưa rõ');
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? t('Chưa rõ') : d.toLocaleDateString(intlLocale());
}

function jobProvenance(job) {
  if (job.sourceKind === 'synthetic') return 'SYNTHETIC_DEMO_DATABASE';
  return job.importedFromFile ? 'CSV_IMPORTED' : 'LIVE_BACKEND_DATABASE';
}

export default function MarketJobsPage() {
  const { jobId } = useParams();
  const [query, setQuery] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const [roleId, setRoleId] = useState(() => readIdParam(searchParams, 'roleId'));
  // Set only by a link (a saved skill); it has no control of its own in the form.
  const [skillId, setSkillId] = useState(() => readIdParam(searchParams, 'skillId'));
  useEffect(() => {
    setRoleId(readIdParam(searchParams, 'roleId'));
    setSkillId(readIdParam(searchParams, 'skillId'));
  }, [searchParams]);
  const [skills, setSkills] = useState([]);
  const [careerLevel, setCareerLevel] = useState('');
  const [geography, setGeography] = useState('');
  const [itDomain, setItDomain] = useState('');
  const [datasetType, setDatasetType] = useMarketDatasetMode();
  const [freshness, setFreshness] = useState('');
  const [sortBy, setSortBy] = useState('collectedAt');
  const [viewMode, setViewMode] = useState('cards');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [roles, setRoles] = useState([]);
  const [items, setItems] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [selectedJob, setSelectedJob] = useState(null);
  const drawerCloseRef = useRef(null);

  const drawerRef = useRef(null);
  const drawerBackdropRef = useRef(null);
  const navigate = useNavigate();
  // Closing a posting opened by address also leaves that address, so a reload does not open it again.
  const closeJob = () => {
    setSelectedJob(null);
    if (jobId) navigate({ pathname: '/market/jobs', search: searchParams.toString() }, { replace: true });
  };
  useModalFocus(Boolean(selectedJob), drawerRef, closeJob, { initialFocusRef: drawerCloseRef });
  useExitAnimation(Boolean(selectedJob), drawerBackdropRef, drawerRef);

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    marketApi.taxonomy({ signal: controller.signal })
      .then((data) => { setRoles(data.roles); setSkills(data.skills ?? []); })
      .catch((next) => { if (next.code !== 'ERR_CANCELED') setError(next); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    marketApi.searchJobs({
      q: query || undefined,
      roleId: roleId || undefined,
      skillId: skillId || undefined,
      careerLevel: careerLevel || undefined,
      geography: geography || undefined,
      itDomain: itDomain || undefined,
      datasetType: datasetType || undefined,
      freshness: freshness || undefined,
      sortBy,
      limit: 20,
      signal: controller.signal,
    })
      .then((result) => {
        setItems(result.items);
        setNextCursor(result.nextCursor);
      })
      .catch((next) => { if (next.code !== 'ERR_CANCELED') setError(next); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query, roleId, skillId, careerLevel, geography, itDomain, datasetType, freshness, sortBy, reloadTick]);

  // A posting opened by address need not be on the current result page.
  useEffect(() => {
    if (!jobId) return undefined;
    const controller = new AbortController();
    marketApi.getJob(jobId, { signal: controller.signal })
      .then(setSelectedJob)
      .catch((next) => { if (next.code !== 'ERR_CANCELED') setError(next); });
    return () => controller.abort();
  }, [jobId, reloadTick]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const result = await marketApi.searchJobs({
        q: query || undefined,
        roleId: roleId || undefined,
        skillId: skillId || undefined,
        careerLevel: careerLevel || undefined,
        geography: geography || undefined,
        itDomain: itDomain || undefined,
        datasetType: datasetType || undefined,
        freshness: freshness || undefined,
        sortBy,
        cursor: nextCursor,
        limit: 20,
      });
      setItems((current) => [...current, ...result.items]);
      setNextCursor(result.nextCursor);
    } catch (next) {
      setError(next);
    } finally {
      setLoadingMore(false);
    }
  }

  function clearSkillFilter() {
    setSkillId('');
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete('skillId');
      return next;
    }, { replace: true });
  }

  const columns = [
    {
      key: 'title',
      label: t('Vị trí tuyển dụng'),
      rowHeader: true,
      render: (item) => (
        <button type="button" className="text-button text-left font-semibold text-teal-900 no-underline hover:underline" onClick={() => setSelectedJob(item)}>
          {cleanSyntheticTitle(item.title)}
        </button>
      ),
    },
    { key: 'companyName', label: t('Doanh nghiệp'), render: (item) => item.companyName || t('Chưa công bố') },
    { key: 'careerLevel', label: t('Cấp bậc'), render: (item) => LEVEL_LABELS[item.careerLevel] || t('Chưa ghi rõ') },
    { key: 'location', label: t('Địa điểm'), render: (item) => item.locationLabel || GEOGRAPHY_LABELS_VI[item.geography] || item.geography },
    {
      key: 'freshness',
      label: t('Ngày đăng'),
      render: (item) => (
        <span className={`status-pill ${item.freshnessStatus === 'known' ? 'status-freshness-known' : 'status-freshness-unknown'}`}>
          {item.freshnessStatus === 'known' ? t('Có ngày đăng') : t('Không rõ ngày đăng')}
        </span>
      ),
    },
    {
      key: 'source',
      label: t('Nguồn'),
      render: (item) => (
        <ProvenanceBadge
          classification={jobProvenance(item)}
          sourceName={cleanSyntheticTitle(item.sourceName)}
          updatedAt={formatDate(item.collectedAt)}
        />
      ),
    },
  ];

  const activeFilterCount = [roleId, skillId, itDomain, careerLevel, geography, datasetType !== 'real' ? datasetType : ''].filter(Boolean).length;

  return (
    <div className="market-source-page ll-enter">
      <PageHeader
        eyebrow={t('Khám phá thị trường việc làm IT')}
        title={t('Tìm kiếm tin tuyển dụng')}
        description={t('Tin tuyển dụng được tổng hợp từ nguồn đã kiểm duyệt. Một tin đăng không phải bằng chứng về lượt tuyển hoàn tất.')}
        actions={
          <>
            <Link className="button button-secondary" to={`/market/reports?datasetType=${encodeURIComponent(datasetType)}`}>{t('Báo cáo thị trường')}</Link>
            <Link className="button button-quiet" to="/market/watchlists">{t('Danh sách theo dõi')}</Link>
          </>
        }
      />

      <section className="rounded-2xl border border-hairline bg-surface p-4 sm:p-5 shadow-card grid gap-4" aria-label={t('Bộ lọc tin tuyển dụng')}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-3">
          <MarketDatasetToggle value={datasetType} onChange={setDatasetType} />
          <p className="text-xs text-muted">
            {datasetType === 'real'
              ? t('Đang hiển thị chỉ dữ liệu thực tế từ nguồn đã xác minh.')
              : datasetType === 'synthetic'
                ? t('Đang hiển thị chỉ dữ liệu minh họa.')
                : t('Đang hiển thị cả dữ liệu thực tế và minh họa — mỗi bản ghi đều gắn nhãn nguồn riêng.')}
          </p>
        </div>
        {skillId && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-subtle/60 px-3 py-2 text-sm">
            <span>{t('Đang lọc theo kỹ năng:')}{' '}<strong>{skills.find((skill) => String(skill.id) === skillId)?.name ?? t('Kỹ năng đã chọn')}</strong></span>
            <Button type="button" variant="quiet" onClick={clearSkillFilter}>{t('Bỏ lọc kỹ năng')}</Button>
          </div>
        )}
        <div id="market-job-filters" className={`ll-filter-form grid gap-3 sm:grid-cols-2 lg:grid-cols-4 ${filtersOpen ? 'is-open' : ''}`}>
          <label className="field sm:col-span-2 lg:col-span-3" htmlFor="market-job-query">
            <span>{t('Từ khóa')}</span>
            <div className="relative">
              <Search size={15} aria-hidden="true" className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
              <Input id="market-job-query" name="q" className="pl-10" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Vị trí, doanh nghiệp hoặc từ khóa kỹ năng…')} />
            </div>
          </label>
          <button type="button" className="button button-secondary ll-filter-toggle min-h-11 items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold" aria-expanded={filtersOpen} aria-controls="market-job-filters" onClick={() => setFiltersOpen((value) => !value)}>
            <SlidersHorizontal size={16} aria-hidden="true" />
            {filtersOpen ? t('Ẩn bộ lọc') : activeFilterCount ? t('Bộ lọc ({activeFilterCount})', { activeFilterCount }) : t('Lọc thêm')}
          </button>
          <label className="field" htmlFor="market-job-role">
            <span>{t('Vai trò chuẩn')}</span>
            <select id="market-job-role" name="roleId" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
              <option value="">{t('Tất cả vai trò')}</option>
              {roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
            </select>
          </label>
          <label className="field" htmlFor="market-job-domain">
            <span>{t('Nhóm ngành IT')}</span>
            <select id="market-job-domain" name="itDomain" value={itDomain} onChange={(e) => setItDomain(e.target.value)}>
              <option value="">{t('Tất cả nhóm ngành')}</option>
              <option value="SE">{t('Kỹ thuật phần mềm')}</option>
              <option value="AI_DATA">{t('AI & Dữ liệu')}</option>
              <option value="CLOUD">{t('Đám mây & Hạ tầng')}</option>
            </select>
          </label>
          <label className="field" htmlFor="market-job-level">
            <span>{t('Cấp bậc')}</span>
            <select id="market-job-level" name="careerLevel" value={careerLevel} onChange={(e) => setCareerLevel(e.target.value)}>
              <option value="">{t('Tất cả cấp bậc')}</option>
              {Object.entries(LEVEL_LABELS).map(([level, label]) => <option key={level} value={level}>{label}</option>)}
            </select>
          </label>
          <label className="field" htmlFor="market-job-geo">
            <span>{t('Khu vực')}</span>
            <select id="market-job-geo" name="geography" value={geography} onChange={(e) => setGeography(e.target.value)}>
              <option value="">{t('Tất cả khu vực')}</option>
              <option value="vn_onsite_hybrid">{t('Việt Nam (tại chỗ / hybrid)')}</option>
              <option value="vn_eligible_remote">{t('Làm việc từ xa (chấp nhận Việt Nam)')}</option>
              <option value="international_labeled">{t('Quốc tế')}</option>
            </select>
          </label>
          <label className="field" htmlFor="market-job-sort">
            <span>{t('Sắp xếp')}</span>
            <select id="market-job-sort" name="sortBy" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
              <option value="collectedAt">{t('Thu thập gần nhất')}</option>
              <option value="title">{t('Tên vị trí')}</option>
            </select>
          </label>
        </div>

        <div className={`flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3 flex`}>
          <div className={`flex-wrap items-center gap-2 ${filtersOpen ? 'flex' : 'hidden'}`}>
            <span className="text-xs font-medium text-muted">{t('Độ mới:')}</span>
            {[['', t('Tất cả')], ['known', t('Có ngày đăng')], ['unknown', t('Không rõ ngày đăng')]].map(([val, label]) => (
              <button
                key={val || 'all'}
                type="button"
                className={`ll-pill-tab ${freshness === val ? 'is-active' : ''}`}
                onClick={() => setFreshness(val)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-1.5" role="group" aria-label={t('Chế độ hiển thị')}>
            <button type="button" className={`ll-pill-tab ${viewMode === 'cards' ? 'is-active' : ''}`} onClick={() => setViewMode('cards')}>
              <LayoutGrid size={14} aria-hidden="true" /><span>{t('Thẻ')}</span>
            </button>
            <button type="button" className={`ll-pill-tab ${viewMode === 'table' ? 'is-active' : ''}`} onClick={() => setViewMode('table')}>
              <Table2 size={14} aria-hidden="true" /><span>{t('Bảng')}</span>
            </button>
          </div>
        </div>
      </section>

      {loading ? (
        <SkeletonCardList count={3} />
      ) : error ? (
        <CanonicalErrorAlert error={error} onRetry={() => setReloadTick((n) => n + 1)} busy={loading} compact={false} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={Briefcase}
          title={datasetType === 'real' ? t('Chưa có tin tuyển dụng thực tế khớp bộ lọc') : t('Không có tin tuyển dụng khớp bộ lọc')}
          description={datasetType === 'real'
            ? t('Chưa có tin thực tế phù hợp. Bạn có thể chuyển sang "Minh họa" để xem dữ liệu minh họa hoặc mở rộng bộ lọc.')
            : t('Thử mở rộng từ khóa, khu vực hoặc đặt lại bộ lọc để xem thêm kết quả.')}
          action={
            <Button type="button" variant="secondary" onClick={() => { setQuery(''); setRoleId(''); setSkillId(''); setCareerLevel(''); setGeography(''); setItDomain(''); setDatasetType('real'); setFreshness(''); setSearchParams({}); }}>
              {t('Xóa bộ lọc')}
            </Button>
          }
        />
      ) : viewMode === 'cards' ? (
        <div className="grid gap-3 ll-stagger">
          {items.map((item) => (
            <article key={item.id} className="ll-group-card ll-job-card">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <span className="ll-job-mark" aria-hidden="true">{(item.companyName || '?').trim().charAt(0).toUpperCase()}</span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-lg font-semibold text-teal-900">
                    <button
                      type="button"
                      className="ll-card-link text-button text-left text-lg font-semibold text-teal-900 no-underline hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700/40 rounded"
                      aria-label={t('Xem chi tiết tin tuyển dụng: {title}', { title: cleanSyntheticTitle(item.title) })}
                      onClick={() => setSelectedJob(item)}
                    >
                      {cleanSyntheticTitle(item.title)}
                    </button>
                  </h2>
                  <p className="text-sm text-text-secondary mt-0.5">{item.companyName || t('Chưa công bố doanh nghiệp')}</p>
                </div>
                <ProvenanceBadge
                  classification={jobProvenance(item)}
                  sourceName={cleanSyntheticTitle(item.sourceName)}
                  updatedAt={formatDate(item.collectedAt)}
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted">
                <span className="inline-flex items-center gap-1"><MapPin size={13} aria-hidden="true" />{item.locationLabel || GEOGRAPHY_LABELS_VI[item.geography] || item.geography}</span>
                <span className="inline-flex items-center gap-1"><Briefcase size={13} aria-hidden="true" />{LEVEL_LABELS[item.careerLevel] || t('Chưa ghi rõ')}</span>
                <span className="ll-salary">{t('Lương: {value}', { value: formatSalary(item) })}</span>
                {item.sourcePublishedAt && <span>{t('Đăng: {value}', { value: formatDate(item.sourcePublishedAt) })}</span>}
                {item.sourceUpdatedAt && <span>{t('Cập nhật: {value}', { value: formatDate(item.sourceUpdatedAt) })}</span>}
                <span className="inline-flex items-center gap-1"><Clock size={13} aria-hidden="true" />{t('Thu thập: {value}', { value: formatDate(item.collectedAt) })}</span>
                {item.freshnessStatus !== 'known' && <span className="status-pill status-freshness-unknown">{t('Không rõ ngày đăng')}</span>}
              </div>
              {item.descriptionSummary && <p className="text-sm text-text-secondary line-clamp-1">{cleanSyntheticTitle(item.descriptionSummary)}</p>}
              <div className="flex justify-end">
                <Button type="button" variant="quiet" onClick={() => setSelectedJob(item)}>
                  {t('Xem chi tiết')}
                </Button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <DataTable caption={t('Danh sách tin tuyển dụng IT đã thẩm định')} columns={columns} rows={items} minWidthClass="min-w-[44rem]" />
      )}

      {nextCursor && (
        <div>
          <Button variant="secondary" type="button" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? t('Đang tải…') : t('Tải thêm tin tuyển dụng')}
          </Button>
        </div>
      )}

      {selectedJob && (() => {
        const drawer = (
          <>
            <div ref={drawerBackdropRef} className="ll-drawer-backdrop" onClick={closeJob} aria-hidden="true" />
            <div ref={drawerRef} tabIndex={-1} className="ll-drawer-panel" role="dialog" aria-modal="true" aria-label={t('Chi tiết tin tuyển dụng')}>
              <div className="flex items-start justify-between gap-3 border-b border-hairline pb-4">
                <div>
                  <p className="eyebrow">{t('Chi tiết tin tuyển dụng')}</p>
                  <h2 className="font-editorial text-xl text-teal-900">{cleanSyntheticTitle(selectedJob.title)}</h2>
                  <p className="text-sm text-text-secondary mt-1">{selectedJob.companyName || t('Chưa công bố doanh nghiệp')}</p>
                </div>
                <button
                  ref={drawerCloseRef}
                  type="button"
                  className="dialog-close"
                  aria-label={t('Đóng chi tiết')}
                  onClick={closeJob}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              <div className="py-5 grid gap-4 flex-1 content-start">
                <div className="flex flex-wrap gap-2">
                  <ProvenanceBadge
                    classification={jobProvenance(selectedJob)}
                    sourceName={cleanSyntheticTitle(selectedJob.sourceName)}
                    updatedAt={formatDate(selectedJob.collectedAt)}
                  />
                  <span className="status-pill">{LEVEL_LABELS[selectedJob.careerLevel] || t('Chưa ghi rõ')}</span>
                  <span className={`status-pill ${selectedJob.freshnessStatus === 'known' ? 'status-freshness-known' : 'status-freshness-unknown'}`}>
                    {selectedJob.freshnessStatus === 'known' ? t('Có ngày đăng') : t('Không rõ ngày đăng')}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-3 rounded-xl bg-subtle p-4 text-xs">
                  <div><dt className="text-muted">{t('Địa điểm')}</dt><dd className="mt-1 font-semibold text-ink">{selectedJob.locationLabel || GEOGRAPHY_LABELS_VI[selectedJob.geography] || selectedJob.geography}</dd></div>
                  <div><dt className="text-muted">{t('Lương')}</dt><dd className="mt-1 font-semibold text-ink tabular-nums">{formatSalary(selectedJob)}</dd></div>
                  <div><dt className="text-muted">{t('Ngày đăng')}</dt><dd className="mt-1 font-semibold text-ink tabular-nums">{formatDate(selectedJob.sourcePublishedAt)}</dd></div>
                  <div><dt className="text-muted">{t('Ngày cập nhật')}</dt><dd className="mt-1 font-semibold text-ink tabular-nums">{formatDate(selectedJob.sourceUpdatedAt)}</dd></div>
                  <div><dt className="text-muted">{t('Ngày thu thập')}</dt><dd className="mt-1 font-semibold text-ink tabular-nums">{formatDate(selectedJob.collectedAt)}</dd></div>
                  <div><dt className="text-muted">{t('Nguồn')}</dt><dd className="mt-1 font-semibold text-ink">{cleanSyntheticTitle(selectedJob.sourceName)}{selectedJob.sourceUrl && <a className="mt-1 block text-sm font-bold text-teal-700 underline" href={selectedJob.sourceUrl} target="_blank" rel="noopener noreferrer">{t('Xem tin gốc tại nguồn')}</a>}</dd></div>
                  <div><dt className="text-muted">{t('Vai trò chuẩn')}</dt><dd className="mt-1 font-semibold text-ink">{selectedJob.canonicalRole?.name || t('Chưa gán')}</dd></div>
                </dl>
                {selectedJob.descriptionSummary && (
                  <div>
                    <h3 className="text-sm font-semibold text-teal-900 mb-1.5">{t('Tóm tắt vị trí')}</h3>
                    <p className="text-sm leading-relaxed text-ink whitespace-pre-wrap">{cleanSyntheticTitle(selectedJob.descriptionSummary)}</p>
                  </div>
                )}
              </div>
              <div className="pt-4 border-t border-hairline flex flex-wrap gap-2 mt-auto">
                <Link className="button button-primary" to="/market/watchlists">{t('Quản lý danh sách theo dõi')}</Link>
                <Button type="button" variant="secondary" onClick={closeJob}>{t('Đóng')}</Button>
              </div>
            </div>
          </>
        );
        return typeof document !== 'undefined' ? createPortal(drawer, document.body) : drawer;
      })()}
    </div>
  );
}
