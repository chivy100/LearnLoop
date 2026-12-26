import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ListChecks, Plus, Trash2 } from 'lucide-react';
import { marketApi } from '../api/market.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button from '../components/ui/button.jsx';
import Dialog from '../components/ui/dialog.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import Input from '../components/ui/input.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import { Card } from '../components/ui/card.jsx';
import StatusNotice from '../components/ui/status-notice.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import { cleanSyntheticTitle } from '../components/ui/display-hygiene.js';
import { watchlistEntryPath } from '../features/market/watchlist-links.js';
import { t } from '../i18n/locale.js';

export default function WatchlistsPage() {
  const [items, setItems] = useState([]);
  const list = useListQuery('createdAt', 'desc');
  const [pagination, setPagination] = useState(null);
  const [catalog, setCatalog] = useState({ roles: [], skills: [], jobs: [] });
  const [resolvedJobs, setResolvedJobs] = useState({});
  const [jobQuery, setJobQuery] = useState('');
  const [jobCursor, setJobCursor] = useState(null);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [name, setName] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [target, setTarget] = useState('');
  const [draftNames, setDraftNames] = useState({});

  function mergeUniqueJobs(existing, incoming) {
    const byId = new Map(existing.map((job) => [String(job.id), job]));
    for (const job of incoming) byId.set(String(job.id), job);
    return [...byId.values()];
  }

  function defaultTargetFrom(nextCatalog) {
    if (nextCatalog.roles.length > 0) return `role:${nextCatalog.roles[0].id}`;
    if (nextCatalog.skills.length > 0) return `skill:${nextCatalog.skills[0].id}`;
    if (nextCatalog.jobs.length > 0) return `job:${nextCatalog.jobs[0].id}`;
    return '';
  }

  function hasTargetInCatalog(value, nextCatalog) {
    if (!value || !value.includes(':')) return false;
    const [kind, id] = value.split(':');
    if (kind === 'role') return nextCatalog.roles.some((r) => String(r.id) === String(id));
    if (kind === 'skill') return nextCatalog.skills.some((s) => String(s.id) === String(id));
    if (kind === 'job') return nextCatalog.jobs.some((j) => String(j.id) === String(id));
    return false;
  }

  function jobOptionLabel(job) {
    const clean = cleanSyntheticTitle(job.title);
    return job.sourceKind === 'synthetic' ? `${clean} (${t('Minh họa')})` : clean;
  }

  async function resolveMissingSavedJobs(detailedLists, loadedJobs) {
    const knownIds = new Set(loadedJobs.map((j) => String(j.id)));
    const missingIds = [...new Set(
      detailedLists
        .flatMap((wl) => wl.items || [])
        .map((entry) => entry.jobPostingId)
        .filter((id) => id && !knownIds.has(String(id)) && !resolvedJobs[String(id)]),
    )];
    if (missingIds.length === 0) return;
    const entries = await Promise.all(
      missingIds.map(async (id) => {
        try {
          const job = await marketApi.getJob(id);
          return [String(id), job];
        } catch {
          return [String(id), null];
        }
      }),
    );
    setResolvedJobs((current) => {
      const next = { ...current };
      for (const [id, job] of entries) {
        if (job) next[id] = job;
      }
      return next;
    });
  }

  async function load() {
    setError(null);
    try {
      const [lists, nextCatalog, jobs] = await Promise.all([
        marketApi.watchlists({ params: list.params }),
        marketApi.taxonomy(),
        marketApi.searchJobs({ q: jobQuery.trim() || undefined, datasetType: 'all', limit: 20 }),
      ]);
      const mergedCatalog = { ...nextCatalog, jobs: mergeUniqueJobs([], jobs.items) };
      setCatalog(mergedCatalog);
      setJobCursor(jobs.nextCursor ?? null);
      setTarget((current) => (hasTargetInCatalog(current, mergedCatalog) ? current : defaultTargetFrom(mergedCatalog)));
      setPagination(lists.pagination ?? null);
      const detailedLists = await Promise.all(lists.map(async (item) => ({ ...item, ...(await marketApi.getWatchlist(item.id)) })));
      setItems(detailedLists);
      void resolveMissingSavedJobs(detailedLists, mergedCatalog.jobs);
    } catch (next) {
      setError(next);
    } finally {
      setLoading(false);
    }
  }

  async function searchJobsForSelect(event) {
    event.preventDefault();
    if (loadingJobs) return;
    setLoadingJobs(true);
    setError(null);
    try {
      const result = await marketApi.searchJobs({ q: jobQuery.trim() || undefined, datasetType: 'all', limit: 20 });
      setCatalog((current) => {
        const next = { ...current, jobs: mergeUniqueJobs([], result.items) };
        setTarget((curTarget) => (hasTargetInCatalog(curTarget, next) ? curTarget : defaultTargetFrom(next)));
        return next;
      });
      setJobCursor(result.nextCursor ?? null);
    } catch (next) {
      setError(next);
    } finally {
      setLoadingJobs(false);
    }
  }

  async function loadMoreJobs() {
    if (!jobCursor || loadingJobs) return;
    setLoadingJobs(true);
    setError(null);
    try {
      const result = await marketApi.searchJobs({ q: jobQuery.trim() || undefined, datasetType: 'all', cursor: jobCursor, limit: 20 });
      setCatalog((current) => ({ ...current, jobs: mergeUniqueJobs(current.jobs, result.items) }));
      setJobCursor(result.nextCursor ?? null);
    } catch (next) {
      setError(next);
    } finally {
      setLoadingJobs(false);
    }
  }

  useEffect(() => { void load(); }, [list.params]);

  async function create(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      await marketApi.createWatchlist({ name: name.trim() });
      setName('');
      setCreateOpen(false);
      setNotice(t('Đã tạo danh sách theo dõi.'));
      await load();
    } catch (next) { setError(next); } finally { setBusy(false); }
  }

  async function confirmDelete() {
    if (!deleteTarget || busy) return;
    const id = deleteTarget.id;
    setDeleteTarget(null);
    setBusy(true); setError(null);
    try {
      await marketApi.deleteWatchlist(id);
      setItems((current) => current.filter((item) => item.id !== id));
      setNotice(t('Đã xóa danh sách theo dõi.'));
    } catch (next) { setError(next); } finally { setBusy(false); }
  }

  async function rename(id, currentName) {
    const nextName = String(draftNames[id] ?? currentName).trim();
    if (!nextName || busy) return;
    setBusy(true); setError(null);
    try {
      await marketApi.updateWatchlist(id, { name: nextName });
      setNotice(t('Đã cập nhật tên danh sách theo dõi.'));
      await load();
    } catch (next) { setError(next); } finally { setBusy(false); }
  }

  async function addItem(id) {
    if (busy || !target || !target.includes(':')) return;
    const [kind, targetId] = target.split(':');
    if (!targetId) return;
    setBusy(true); setError(null); setNotice('');
    try {
      await marketApi.addWatchlistItem(
        id,
        kind === 'role'
          ? { canonicalRoleId: targetId }
          : kind === 'skill'
            ? { canonicalSkillId: targetId }
            : { jobPostingId: targetId },
      );
      setNotice(t('Đã thêm mục vào danh sách theo dõi.'));
      await load();
    } catch (next) { setError(next); } finally { setBusy(false); }
  }

  async function removeItem(id, itemId) {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      await marketApi.removeWatchlistItem(id, itemId);
      await load();
    } catch (next) { setError(next); } finally { setBusy(false); }
  }

  return (
    <div className="market-source-page ll-enter">
      <PageHeader
        eyebrow={t('Theo dõi cá nhân')}
        title={t('Danh sách theo dõi của tôi')}
        description={t('Lưu các vai trò, kỹ năng và tin tuyển dụng bạn quan tâm trong không gian riêng. Ô chọn việc làm hiển thị cả tin thực tế và tin mô phỏng (luôn gắn nhãn "Minh họa").')}
        actions={
          <Button type="button" variant="primary" onClick={() => setCreateOpen(true)}>
            <Plus size={15} aria-hidden="true" />
            <span>{t('Tạo danh sách')}</span>
          </Button>
        }
      />

      <CanonicalErrorAlert error={error} onRetry={load} />
      {notice && <StatusNotice variant="success" onDismiss={() => setNotice('')}>{notice}</StatusNotice>}

      <ListControls list={list} label={t('Tìm trong danh sách theo dõi')} sorts={[['createdAt', t('Thời điểm tạo')], ['name', t('Tên')]]} pagination={pagination} />
      {loading ? (
        <SkeletonCardList count={2} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title={list.q ? t('Không tìm thấy kết quả phù hợp') : t('Chưa có danh sách theo dõi')}
          description={list.q ? t('Hãy thử từ khóa khác.') : t('Tạo danh sách đầu tiên để lưu trữ vai trò, kỹ năng và việc làm IT đáng chú ý.')}
          action={<Button type="button" variant="primary" onClick={() => setCreateOpen(true)}>{t('Tạo danh sách')}</Button>}
        />
      ) : (
        <div className="grid gap-5">
          {items.map((item) => (
            <Card key={item.id} className="market-source-list grid gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="m-0">{item.name}</h2>
                  <p className="text-xs text-muted mt-0.5 tabular-nums">{item.items?.length || 0}{' '}{t('mục đang theo dõi')}</p>
                </div>
                <Button variant="quiet" type="button" disabled={busy} onClick={() => setDeleteTarget(item)}>
                  <Trash2 size={15} aria-hidden="true" className="text-danger" />
                  <span className="text-danger">{t('Xóa danh sách')}</span>
                </Button>
              </div>

              <div className="grid gap-4 md:grid-cols-2 border-t border-hairline pt-4">
                <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void rename(item.id, item.name); }}>
                  <label className="field flex-1 min-w-[12rem]" htmlFor={`watchlist-rename-${item.id}`}>
                    <span>{t('Đổi tên')}</span>
                    <Input id={`watchlist-rename-${item.id}`} name={`watchlistRename_${item.id}`} value={draftNames[item.id] ?? item.name} onChange={(e) => setDraftNames({ ...draftNames, [item.id]: e.target.value })} maxLength={120} />
                  </label>
                  <Button variant="secondary" type="submit" disabled={busy}>{t('Lưu tên')}</Button>
                </form>

                <div className="grid gap-2">
                  <form className="flex flex-wrap items-end gap-2" onSubmit={searchJobsForSelect}>
                    <label className="field flex-1 min-w-[12rem]" htmlFor={`watchlist-job-search-${item.id}`}>
                      <span>{t('Tìm thêm việc làm IT')}</span>
                      <Input
                        id={`watchlist-job-search-${item.id}`}
                        name={`watchlistJobSearch_${item.id}`}
                        type="search"
                        value={jobQuery}
                        onChange={(e) => setJobQuery(e.target.value)}
                        placeholder={t('Nhập từ khóa để lọc việc làm…')}
                      />
                    </label>
                    <Button type="submit" variant="secondary" disabled={loadingJobs}>{loadingJobs ? t('Đang tải…') : t('Lọc việc làm')}</Button>
                    {jobCursor && (
                      <Button type="button" variant="quiet" disabled={loadingJobs} onClick={() => { void loadMoreJobs(); }}>
                        {t('Tải thêm việc làm')}
                      </Button>
                    )}
                  </form>
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="field flex-1 min-w-[12rem]" htmlFor={`watchlist-target-${item.id}`}>
                      <span>{t('Thêm mục theo dõi')}</span>
                      <select id={`watchlist-target-${item.id}`} name={`watchlistTarget_${item.id}`} value={target} onChange={(e) => setTarget(e.target.value)}>
                        {!target && <option value="">{t('— Chọn mục —')}</option>}
                        {catalog.roles.map((role) => <option key={`role-${role.id}`} value={`role:${role.id}`}>{t('Vai trò: {name}', { name: role.name })}</option>)}
                        {catalog.skills.map((skill) => <option key={`skill-${skill.id}`} value={`skill:${skill.id}`}>{t('Kỹ năng: {name}', { name: skill.name })}</option>)}
                        {catalog.jobs.map((job) => <option key={`job-${job.id}`} value={`job:${job.id}`}>{t('Việc làm: {value}', { value: jobOptionLabel(job) })}</option>)}
                      </select>
                    </label>
                    <Button type="button" variant="secondary" disabled={busy || !target} onClick={() => addItem(item.id)}>{t('Thêm')}</Button>
                  </div>
                </div>
              </div>

              {item.items?.length ? (
                <ul className="grid gap-2 list-none p-0 m-0 border-t border-hairline pt-3">
                  {item.items.map((entry) => {
                    const savedJob = entry.jobPostingId
                      ? (catalog.jobs.find((job) => String(job.id) === String(entry.jobPostingId)) || resolvedJobs[String(entry.jobPostingId)])
                      : null;
                    const label = entry.canonicalRoleId
                      ? catalog.roles.find((role) => String(role.id) === String(entry.canonicalRoleId))?.name
                      : entry.canonicalSkillId
                        ? catalog.skills.find((skill) => String(skill.id) === String(entry.canonicalSkillId))?.name
                        : (savedJob ? jobOptionLabel(savedJob) : t('Việc làm #{jobPostingId}', { jobPostingId: entry.jobPostingId }));
                    return (
                      <li key={entry.id} className="flex items-center justify-between gap-2 rounded-lg bg-subtle/60 px-3 py-2 text-sm">
                        {label && watchlistEntryPath(entry, savedJob)
                          ? <Link className="font-semibold text-teal-900 underline underline-offset-2" to={watchlistEntryPath(entry, savedJob)}>{label}</Link>
                          : <span>{label || t('Mục không còn khả dụng')}</span>}
                        <Button variant="quiet" type="button" disabled={busy} onClick={() => removeItem(item.id, entry.id)}>{t('Gỡ')}</Button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-sm text-muted border-t border-hairline pt-3">{t('Danh sách này chưa có mục nào.')}</p>
              )}
            </Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} title={t('Tạo danh sách theo dõi')} onClose={() => setCreateOpen(false)}>
        <form className="grid gap-4" onSubmit={create}>
          <label className="field" htmlFor="watchlist-new-name">
            <span>{t('Tên danh sách')}</span>
            <Input id="watchlist-new-name" name="watchlistNewName" required maxLength={120} placeholder={t('Ví dụ: Mục tiêu Backend 2027')} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="button-row justify-end">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>{t('Hủy')}</Button>
            <Button type="submit" disabled={busy}>{t('Tạo danh sách')}</Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        title={t('Xác nhận xóa danh sách')}
        description={deleteTarget ? t('Bạn có chắc muốn xóa "{name}"?', { name: deleteTarget.name }) : ''}
        onClose={() => setDeleteTarget(null)}
        footer={
          <div className="button-row">
            <Button type="button" variant="secondary" onClick={() => setDeleteTarget(null)}>{t('Hủy')}</Button>
            <Button type="button" variant="danger" disabled={busy} onClick={() => { void confirmDelete(); }}>{t('Xóa')}</Button>
          </div>
        }
      >
        <p className="text-sm text-text-secondary">{t('Thao tác này sẽ gỡ toàn bộ mục lưu trong danh sách.')}</p>
      </Dialog>
    </div>
  );
}
