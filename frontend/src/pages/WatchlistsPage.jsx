import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useEffect, useRef, useState } from 'react';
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
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import { cleanSyntheticTitle } from '../components/ui/display-hygiene.js';
import { watchlistEntryPath } from '../features/market/watchlist-links.js';
import { t } from '../i18n/locale.js';
import Toast from '../components/ui/toast.jsx';

export default function WatchlistsPage() {
  const [items, setItems] = useState([]);
  const list = useListQuery('createdAt', 'desc');
  const [pagination, setPagination] = useState(null);
  const [catalog, setCatalog] = useState({ roles: [], skills: [] });
  const [resolvedJobs, setResolvedJobs] = useState({});
  // Job search is per list: typed text, and the results of the last submitted search.
  const [queries, setQueries] = useState({});
  const [searches, setSearches] = useState({});
  const [searchingByListId, setSearchingByListId] = useState({});
  // A reply that arrives after the box was cleared or searched again is dropped.
  const searchTokens = useRef({});
  const [name, setName] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [error, setError] = useState(null);

  const [createError, setCreateError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [targets, setTargets] = useState({});
  const [draftNames, setDraftNames] = useState({});

  function mergeUniqueJobs(existing, incoming) {
    const byId = new Map(existing.map((job) => [String(job.id), job]));
    for (const job of incoming) byId.set(String(job.id), job);
    return [...byId.values()];
  }

  const defaultTarget = catalog.roles.length > 0
    ? `role:${catalog.roles[0].id}`
    : catalog.skills.length > 0 ? `skill:${catalog.skills[0].id}` : '';

  function jobOptionLabel(job) {
    const clean = cleanSyntheticTitle(job.title);
    return job.sourceKind === 'synthetic' ? `${clean} (${t('Minh họa')})` : clean;
  }

  /** Saved postings are read one by one so their titles show; a removed one stays unnamed. */
  async function resolveSavedJobs(detailedLists) {
    const ids = [...new Set(detailedLists.flatMap((wl) => wl.items || []).map((entry) => entry.jobPostingId).filter(Boolean).map(String))];
    const entries = await Promise.all(ids.map(async (id) => {
      try {
        return [id, await marketApi.getJob(id)];
      } catch {
        return [id, null];
      }
    }));
    setResolvedJobs(Object.fromEntries(entries.filter(([, job]) => job)));
  }

  async function load() {
    setError(null);
    try {
      const [lists, taxonomy] = await Promise.all([
        marketApi.watchlists({ params: list.params }),
        marketApi.taxonomy(),
      ]);
      setCatalog({ roles: taxonomy.roles, skills: taxonomy.skills });
      setPagination(lists.pagination ?? null);
      const detailedLists = await Promise.all(lists.map(async (item) => ({ ...item, ...(await marketApi.getWatchlist(item.id)) })));
      await resolveSavedJobs(detailedLists);
      setItems(detailedLists);
    } catch (next) {
      setError(next);
    } finally {
      setLoading(false);
    }
  }

  function clearSearch(listId) {
    searchTokens.current[listId] = (searchTokens.current[listId] ?? 0) + 1;
    setSearches((current) => {
      const next = { ...current };
      delete next[listId];
      return next;
    });
  }

  function changeQuery(listId, value) {
    setQueries((current) => ({ ...current, [listId]: value }));
    if (!value.trim()) clearSearch(listId);
  }

  async function runSearch(listId, query, previous = null) {
    const token = (searchTokens.current[listId] ?? 0) + 1;
    searchTokens.current[listId] = token;
    setSearchingByListId((current) => ({ ...current, [listId]: true }));
    setError(null);
    try {
      const result = await marketApi.searchJobs({ q: query, datasetType: 'all', limit: 20, cursor: previous?.cursor });
      if (searchTokens.current[listId] !== token) return;
      setSearches((current) => ({
        ...current,
        [listId]: { query, results: mergeUniqueJobs(previous?.results ?? [], result.items), cursor: result.nextCursor ?? null },
      }));
    } catch (next) {
      if (searchTokens.current[listId] !== token) return;
      setError(next);
    } finally {
      if (searchTokens.current[listId] === token) {
        setSearchingByListId((current) => {
          const next = { ...current };
          delete next[listId];
          return next;
        });
      }
    }
  }

  function submitSearch(event, listId) {
    event.preventDefault();
    if (searchingByListId[listId]) return;
    const query = (queries[listId] ?? '').trim();
    if (!query) { clearSearch(listId); return; }
    void runSearch(listId, query);
  }

  useEffect(() => { void load(); }, [list.params]);

  async function create(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(null); setCreateError(null);
    try {
      await marketApi.createWatchlist({ name: name.trim() });
      setName('');
      setCreateOpen(false);
      setNotice(t('Đã tạo danh sách theo dõi.'));
      await load();
    } catch (next) { setCreateError(next); } finally { setBusy(false); }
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

  async function addItem(id, picked) {
    if (busy || !picked || !picked.includes(':')) return;
    const [kind, targetId] = picked.split(':');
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
    setBusy(true); setError(null); setNotice('');
    try {
      await marketApi.removeWatchlistItem(id, itemId);
      setNotice(t('Đã gỡ mục khỏi danh sách theo dõi.'));
      await load();
    } catch (next) { setError(next); } finally { setBusy(false); }
  }

  return (
    <div className="market-source-page ll-enter">
      <PageHeader
        eyebrow={t('Theo dõi cá nhân')}
        title={t('Danh sách theo dõi của tôi')}
        description={t('Lưu các vai trò, kỹ năng và tin tuyển dụng bạn quan tâm trong không gian riêng. Tìm việc làm ra cả tin thực tế và tin minh họa (luôn gắn nhãn "Minh họa").')}
        actions={
          <Button type="button" variant="primary" onClick={() => setCreateOpen(true)}>
            <Plus size={15} aria-hidden="true" />
            <span>{t('Tạo danh sách')}</span>
          </Button>
        }
      />

      <CanonicalErrorAlert error={error} onRetry={load} />
      {notice && <Toast onDismiss={() => setNotice('')}>{notice}</Toast>}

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

                <div className="grid gap-3 content-start">
                  <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => submitSearch(event, item.id)}>
                    <label className="field flex-1 min-w-[12rem]" htmlFor={`watchlist-job-search-${item.id}`}>
                      <span>{t('Tìm việc làm để thêm')}</span>
                      <Input
                        id={`watchlist-job-search-${item.id}`}
                        name={`watchlistJobSearch_${item.id}`}
                        type="search"
                        value={queries[item.id] ?? ''}
                        onChange={(e) => changeQuery(item.id, e.target.value)}
                        placeholder={t('Gõ từ khóa, ví dụ: Node, Data…')}
                      />
                    </label>
                    <Button type="submit" variant="secondary" disabled={Boolean(searchingByListId[item.id]) || !(queries[item.id] ?? '').trim()}>
                      {searchingByListId[item.id] ? t('Đang tải…') : t('Tìm tin')}
                    </Button>
                  </form>
                  {searches[item.id] && (
                    <div className="grid gap-2 rounded-lg border border-hairline p-3" role="status">
                      <p className="text-xs text-muted">
                        {searches[item.id].results.length
                          ? t('Đang hiện {count} tin khớp. Bấm Thêm để lưu vào danh sách này.', { count: searches[item.id].results.length })
                          : t('Không có tin nào khớp từ khóa.')}
                      </p>
                      {searches[item.id].results.length > 0 && (
                        <ul className="grid gap-1 list-none p-0 m-0 max-h-64 overflow-y-auto">
                          {searches[item.id].results.map((job) => {
                            const saved = (item.items ?? []).some((entry) => String(entry.jobPostingId) === String(job.id));
                            return (
                              <li key={job.id} className="flex items-center justify-between gap-2 text-sm">
                                <span>{jobOptionLabel(job)}{job.companyName ? ` — ${job.companyName}` : ''}</span>
                                <Button type="button" variant="quiet" disabled={busy || saved} onClick={() => addItem(item.id, `job:${job.id}`)}>{saved ? t('Đã lưu') : t('Thêm')}</Button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      {searches[item.id].cursor && (
                        <Button type="button" variant="quiet" disabled={Boolean(searchingByListId[item.id])} onClick={() => { void runSearch(item.id, searches[item.id].query, searches[item.id]); }}>
                          {t('Xem thêm kết quả')}
                        </Button>
                      )}
                    </div>
                  )}
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="field flex-1 min-w-[12rem]" htmlFor={`watchlist-target-${item.id}`}>
                      <span>{t('Thêm vai trò hoặc kỹ năng')}</span>
                      <select id={`watchlist-target-${item.id}`} name={`watchlistTarget_${item.id}`} value={targets[item.id] ?? defaultTarget} onChange={(e) => setTargets((current) => ({ ...current, [item.id]: e.target.value }))}>
                        {!defaultTarget && <option value="">{t('— Chọn mục —')}</option>}
                        {catalog.roles.map((role) => <option key={`role-${role.id}`} value={`role:${role.id}`}>{t('Vai trò: {name}', { name: role.name })}</option>)}
                        {catalog.skills.map((skill) => <option key={`skill-${skill.id}`} value={`skill:${skill.id}`}>{t('Kỹ năng: {name}', { name: skill.name })}</option>)}
                      </select>
                    </label>
                    <Button type="button" variant="secondary" disabled={busy || !(targets[item.id] ?? defaultTarget)} onClick={() => addItem(item.id, targets[item.id] ?? defaultTarget)}>{t('Thêm')}</Button>
                  </div>
                </div>
              </div>

              {item.items?.length ? (
                <ul className="grid gap-2 list-none p-0 m-0 border-t border-hairline pt-3">
                  {item.items.map((entry) => {
                    const savedJob = entry.jobPostingId
                      ? resolvedJobs[String(entry.jobPostingId)]
                      : null;
                    const label = entry.canonicalRoleId
                      ? catalog.roles.find((role) => String(role.id) === String(entry.canonicalRoleId))?.name
                      : entry.canonicalSkillId
                        ? catalog.skills.find((skill) => String(skill.id) === String(entry.canonicalSkillId))?.name
                        : (savedJob ? jobOptionLabel(savedJob) : t('Việc làm đã lưu'));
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

      <Dialog open={createOpen} title={t('Tạo danh sách theo dõi')} onClose={() => { setCreateOpen(false); setCreateError(null); }}>
        <form className="grid gap-4" onSubmit={create}>
          <CanonicalErrorAlert error={createError} />
          <label className="field" htmlFor="watchlist-new-name">
            <span>{t('Tên danh sách')}</span>
            <Input id="watchlist-new-name" name="watchlistNewName" required maxLength={120} placeholder={t('Ví dụ: Mục tiêu Backend 2027')} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="button-row justify-end">
            <Button type="button" variant="secondary" onClick={() => { setCreateOpen(false); setCreateError(null); }}>{t('Hủy')}</Button>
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
