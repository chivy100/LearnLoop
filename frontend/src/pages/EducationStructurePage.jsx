import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { apiClient } from '../api/client.js';
import { educationApi } from '../api/education.js';
import { listOrganizationMembers } from '../api/org-members.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Alert from '../components/ui/alert.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import Dialog from '../components/ui/dialog.jsx';
import Input from '../components/ui/input.jsx';
import ListControls from '../components/ui/list-controls.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import Tabs from '../components/ui/tabs.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { t } from '../i18n/locale.js';

const STATUS_LABELS = { planned: () => t('Sắp mở'), active: () => t('Đang hoạt động'), completed: () => t('Đã kết thúc'), archived: () => t('Đã lưu trữ'), revoked: () => t('Đã gỡ') };
const statusLabel = (status) => STATUS_LABELS[status]?.() ?? status;

const KINDS = {
  units: { tab: () => t('Đơn vị'), one: () => t('đơn vị'), fields: ['code', 'name'] },
  programs: { tab: () => t('Chương trình'), one: () => t('chương trình'), fields: ['educationUnitId', 'code', 'name'], parent: { key: 'educationUnitId', kind: 'units', label: () => t('Thuộc đơn vị') } },
  cohorts: { tab: () => t('Khóa đào tạo'), one: () => t('khóa đào tạo'), fields: ['programId', 'code', 'name', 'termLabel', 'startDate', 'endDate', 'similarityPoolKey'], parent: { key: 'programId', kind: 'programs', label: () => t('Thuộc chương trình') } },
};

const FIELDS = {
  code: { label: () => t('Mã (không dấu, không khoảng trắng)'), required: true, maxLength: 80 },
  name: { label: () => t('Tên'), required: true, maxLength: 160 },
  termLabel: { label: () => t('Học kỳ'), required: true, maxLength: 80 },
  startDate: { label: () => t('Ngày bắt đầu'), type: 'date' },
  endDate: { label: () => t('Ngày kết thúc'), type: 'date' },
  similarityPoolKey: { label: () => t('Mã nhóm so sánh'), maxLength: 80 },
};

const SELECT_CLASS = 'min-h-11 w-full rounded-xl border border-border bg-white px-3 text-ink';

/** One request at a time: a second submit while the first is on its way is ignored. */
function useSingleFlight() {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function run(action) {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (requestError) {
      setError(requestError);
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function ConfirmDialog({ target, busy, error, onConfirm, onClose }) {
  return (
    <Dialog
      open={Boolean(target)}
      title={target?.title ?? ''}
      description={target?.description ?? ''}
      onClose={() => { if (!busy) onClose(); }}
      footer={(
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>{t('Hủy')}</Button>
          <Button variant="danger" disabled={busy} onClick={onConfirm}>{busy ? t('Đang xử lý…') : t('Xác nhận')}</Button>
        </>
      )}
    >
      <CanonicalErrorAlert error={error} />
    </Dialog>
  );
}

function Roster({ orgId, cohort, kind, members, membersPagination, memberQuery, setMemberQuery, onSearchMembers, onLoadMoreMembers, loadingMembers }) {
  const isInstructors = kind === 'instructors';
  const [items, setItems] = useState([]);
  const [version, setVersion] = useState(0);
  const [loadError, setLoadError] = useState(null);
  const [personId, setPersonId] = useState('');
  const [roleScope, setRoleScope] = useState('instructor');
  const [removing, setRemoving] = useState(null);
  const { busy, error, run } = useSingleFlight();

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    educationApi.listRoster(orgId, cohort.id, kind, { signal: controller.signal })
      .then((rows) => setItems(rows))
      .catch((requestError) => { if (!controller.signal.aborted) setLoadError(requestError); });
    return () => controller.abort();
  }, [orgId, cohort.id, kind, version]);

  const role = isInstructors ? roleScope : 'learner';
  const present = new Set(items.filter((item) => item.status !== 'revoked' && (!isInstructors || item.roleScope === role)).map((item) => String(item.orgMembershipId)));
  const candidates = members.filter((member) => member.roles.some((value) => value.toLowerCase() === role) && !present.has(String(member.membershipId)));

  async function add(event) {
    event.preventDefault();
    const done = await run(() => educationApi.addToRoster(orgId, cohort.id, kind, { orgMembershipId: personId, ...(isInstructors ? { roleScope } : {}) }));
    if (done) { setPersonId(''); setVersion((value) => value + 1); }
  }

  async function remove() {
    const done = await run(() => educationApi.revokeFromRoster(orgId, cohort.id, kind, removing.id));
    if (done) { setRemoving(null); setVersion((value) => value + 1); }
  }

  return (
    <section className="grid gap-2" aria-label={isInstructors ? t('Giảng viên và cố vấn') : t('Người học')}>
      <h4 className="font-semibold">{isInstructors ? t('Giảng viên và cố vấn') : t('Người học')}</h4>
      <CanonicalErrorAlert error={loadError ?? (removing ? null : error)} />
      {items.length === 0 ? <p className="text-sm text-muted">{t('Chưa có ai.')}</p> : (
        <ul className="grid gap-1">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <span className="font-semibold">{item.displayName}</span>{' '}
                <span className="text-sm text-muted">
                  {isInstructors ? `· ${item.roleScope === 'mentor' ? t('Cố vấn') : t('Giảng viên')} ` : ''}· {statusLabel(item.status)}
                </span>
              </span>
              {item.status === 'active' && cohort.status !== 'archived' && (
                <Button variant="secondary" disabled={busy} onClick={() => setRemoving(item)}>{t('Gỡ')}</Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {cohort.status !== 'archived' && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={add}>
          {isInstructors && (
            <label className="grid gap-1 text-sm font-semibold">
              {t('Vai trò')}
              <select className={SELECT_CLASS} value={roleScope} onChange={(event) => { setRoleScope(event.target.value); setPersonId(''); }}>
                <option value="instructor">{t('Giảng viên')}</option>
                <option value="mentor">{t('Cố vấn')}</option>
              </select>
            </label>
          )}
          <label className="grid min-w-56 flex-1 gap-1 text-sm font-semibold">
            {t('Chọn thành viên tổ chức')}
            <div className="flex flex-wrap gap-2">
              <Input
                type="search"
                value={memberQuery}
                onChange={(event) => setMemberQuery(event.target.value)}
                placeholder={t('Tìm theo tên hoặc email thành viên…')}
                className="min-w-40 flex-1"
              />
              <Button type="button" variant="secondary" disabled={loadingMembers} onClick={() => { void onSearchMembers(memberQuery); }}>
                {loadingMembers ? t('Đang tải…') : t('Tìm thành viên')}
              </Button>
            </div>
            <select className={SELECT_CLASS} value={personId} required onChange={(event) => setPersonId(event.target.value)}>
              <option value="">{t('— Chọn —')}</option>
              {candidates.map((member) => <option key={member.membershipId} value={member.membershipId}>{member.displayName} ({member.email})</option>)}
            </select>
            {membersPagination && members.length < membersPagination.total && (
              <div className="flex items-center justify-between gap-2 text-xs text-muted">
                <span>{t('Đang hiển thị {shown} / {total} thành viên.', { shown: members.length, total: membersPagination.total })}</span>
                <Button type="button" variant="quiet" disabled={loadingMembers} onClick={() => { void onLoadMoreMembers(); }}>
                  {loadingMembers ? t('Đang tải…') : t('Tải thêm thành viên')}
                </Button>
              </div>
            )}
          </label>
          <Button type="submit" disabled={busy || !personId}>{t('Thêm')}</Button>
        </form>
      )}
      <ConfirmDialog
        target={removing ? { title: t('Gỡ khỏi khóa đào tạo'), description: t('{name} sẽ không còn trong khóa này. Bạn có thể thêm lại sau; lịch sử tham gia vẫn được giữ.', { name: removing.displayName }) } : null}
        busy={busy}
        error={error}
        onConfirm={remove}
        onClose={() => setRemoving(null)}
      />
    </section>
  );
}

function StructureSection({ orgId, kind, members, membersPagination, memberQuery, setMemberQuery, onSearchMembers, onLoadMoreMembers, loadingMembers }) {
  const config = KINDS[kind];
  const list = useListQuery('createdAt', 'desc');
  const [items, setItems] = useState([]);
  const [parents, setParents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(null); // null, or { id?, values }
  const [archiving, setArchiving] = useState(null);
  const [openRoster, setOpenRoster] = useState(null);
  const [notice, setNotice] = useState('');
  const { busy, error, run } = useSingleFlight();

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    educationApi.listStructure(orgId, kind, list.params, { signal: controller.signal })
      .then((rows) => setItems(rows))
      .catch((requestError) => { if (!controller.signal.aborted) setLoadError(requestError); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [orgId, kind, list.params, version]);

  useEffect(() => {
    if (!config.parent) return undefined;
    const controller = new AbortController();
    educationApi.listStructure(orgId, config.parent.kind, { limit: 100, sortBy: 'name', sortOrder: 'asc' }, { signal: controller.signal })
      .then((rows) => setParents(rows))
      .catch((requestError) => { if (!controller.signal.aborted) setLoadError(requestError); });
    return () => controller.abort();
  }, [orgId, config.parent, version]);

  const startCreate = () => { setNotice(''); setEditing({ values: {} }); };
  const startEdit = (item) => {
    setNotice('');
    setEditing({ id: item.id, values: Object.fromEntries([...config.fields, ...(kind === 'cohorts' ? ['status'] : [])].map((key) => [key, item[key] ?? ''])) });
  };
  const setValue = (key, value) => setEditing((current) => ({ ...current, values: { ...current.values, [key]: value } }));

  async function save(event) {
    event.preventDefault();
    const payload = Object.fromEntries(config.fields.map((key) => [key, String(editing.values[key] ?? '').trim() || null]));
    if (editing.id && kind === 'cohorts') payload.status = editing.values.status;
    const done = await run(() => (editing.id
      ? educationApi.updateStructure(orgId, kind, editing.id, payload)
      : educationApi.createStructure(orgId, kind, Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== null)))));
    if (done) { setEditing(null); setNotice(t('Đã lưu.')); setVersion((value) => value + 1); }
  }

  async function archive() {
    const done = await run(() => educationApi.archiveStructure(orgId, kind, archiving.id));
    if (done) { setArchiving(null); setNotice(t('Đã lưu trữ.')); setVersion((value) => value + 1); }
  }

  const parentName = (item) => (config.parent ? parents.find((parent) => parent.id === item[config.parent.key])?.name : null);

  return (
    <div className="grid gap-3">
      <div><Button onClick={startCreate}>{t('Tạo {thing}', { thing: config.one() })}</Button></div>
      {notice && <Alert variant="success">{notice}</Alert>}
      <CanonicalErrorAlert error={loadError} />
      {editing && (
        <Card className="p-4">
          <form className="grid gap-3 md:grid-cols-2" onSubmit={save}>
            <h3 className="font-semibold md:col-span-2">{editing.id ? t('Sửa {thing}', { thing: config.one() }) : t('Tạo {thing}', { thing: config.one() })}</h3>
            {config.fields.map((key) => (key === config.parent?.key ? (
              <label key={key} className="grid gap-1 text-sm font-semibold">
                {config.parent.label()}
                <select className={SELECT_CLASS} value={editing.values[key] ?? ''} onChange={(event) => setValue(key, event.target.value)}>
                  <option value="">{t('— Không thuộc —')}</option>
                  {parents.filter((parent) => parent.status === 'active' || parent.id === editing.values[key]).map((parent) => <option key={parent.id} value={parent.id}>{parent.name}</option>)}
                </select>
              </label>
            ) : (
              <label key={key} className="grid gap-1 text-sm font-semibold">
                {FIELDS[key].label()}
                <Input type={FIELDS[key].type ?? 'text'} required={FIELDS[key].required} maxLength={FIELDS[key].maxLength} value={editing.values[key] ?? ''} onChange={(event) => setValue(key, event.target.value)} />
              </label>
            )))}
            {editing.id && kind === 'cohorts' && (
              <label className="grid gap-1 text-sm font-semibold">
                {t('Trạng thái')}
                <select className={SELECT_CLASS} value={editing.values.status} onChange={(event) => setValue('status', event.target.value)}>
                  {['planned', 'active', 'completed'].map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}
                </select>
              </label>
            )}
            <div className="md:col-span-2"><CanonicalErrorAlert error={archiving ? null : error} /></div>
            <div className="flex gap-2 md:col-span-2">
              <Button type="submit" disabled={busy}>{busy ? t('Đang lưu…') : t('Lưu')}</Button>
              <Button variant="secondary" disabled={busy} onClick={() => setEditing(null)}>{t('Hủy')}</Button>
            </div>
          </form>
        </Card>
      )}
      <ListControls list={list} label={t('Tìm theo mã hoặc tên')} sorts={[['createdAt', t('Thời điểm tạo')], ['name', t('Tên')], ['code', t('Mã')]]} pagination={items.pagination} />
      {loading ? <p className="text-muted" role="status">{t('Đang tải…')}</p> : items.length === 0 ? <p className="text-muted">{list.q ? t('Không tìm thấy kết quả phù hợp') : t('Chưa có mục nào.')}</p> : items.map((item) => (
        <Card key={item.id} className="grid gap-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-semibold">{item.name}</h3>
              <p className="text-sm text-muted">
                {[item.code, parentName(item), item.termLabel, item.startDate && item.endDate ? `${item.startDate} – ${item.endDate}` : null, statusLabel(item.status)].filter(Boolean).join(' · ')}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {kind === 'cohorts' && (
                <Button variant="secondary" aria-expanded={openRoster === item.id} onClick={() => setOpenRoster(openRoster === item.id ? null : item.id)}>{t('Thành viên')}</Button>
              )}
              {item.status !== 'archived' && <Button variant="secondary" onClick={() => startEdit(item)}>{t('Sửa')}</Button>}
              {item.status !== 'archived' && <Button variant="secondary" onClick={() => setArchiving(item)}>{t('Lưu trữ')}</Button>}
            </div>
          </div>
          {kind === 'cohorts' && openRoster === item.id && (
            <div className="grid gap-4 border-t border-hairline pt-3 md:grid-cols-2">
              <Roster orgId={orgId} cohort={item} kind="members" members={members} membersPagination={membersPagination} memberQuery={memberQuery} setMemberQuery={setMemberQuery} onSearchMembers={onSearchMembers} onLoadMoreMembers={onLoadMoreMembers} loadingMembers={loadingMembers} />
              <Roster orgId={orgId} cohort={item} kind="instructors" members={members} membersPagination={membersPagination} memberQuery={memberQuery} setMemberQuery={setMemberQuery} onSearchMembers={onSearchMembers} onLoadMoreMembers={onLoadMoreMembers} loadingMembers={loadingMembers} />
            </div>
          )}
        </Card>
      ))}
      <ConfirmDialog
        target={archiving ? { title: t('Lưu trữ {thing}', { thing: config.one() }), description: t('“{name}” sẽ không sửa được nữa. Dữ liệu cũ vẫn được giữ.', { name: archiving.name }) } : null}
        busy={busy}
        error={error}
        onConfirm={archive}
        onClose={() => setArchiving(null)}
      />
    </div>
  );
}

export default function EducationStructurePage() {
  const { orgId } = useParams();
  const [kind, setKind] = useState('units');
  const [members, setMembers] = useState([]);
  const [membersPagination, setMembersPagination] = useState(null);
  const [memberQuery, setMemberQuery] = useState('');
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [membersError, setMembersError] = useState(null);

  function mergeUniqueMembers(existing, incoming) {
    const byId = new Map(existing.map((item) => [String(item.membershipId), item]));
    for (const item of incoming) byId.set(String(item.membershipId), item);
    return [...byId.values()];
  }

  async function searchMembers(nextQuery = memberQuery) {
    setLoadingMembers(true);
    setMembersError(null);
    try {
      const trimmed = nextQuery.trim();
      const result = await listOrganizationMembers(apiClient, orgId, {
        limit: 100,
        offset: 0,
        ...(trimmed ? { q: trimmed } : {}),
      });
      setMembers(result.items);
      setMembersPagination(result.pagination ?? null);
    } catch (requestError) {
      setMembersError(requestError);
    } finally {
      setLoadingMembers(false);
    }
  }

  async function loadMoreMembers() {
    if (loadingMembers || !membersPagination) return;
    if (members.length >= membersPagination.total) return;
    setLoadingMembers(true);
    setMembersError(null);
    try {
      const trimmed = memberQuery.trim();
      const result = await listOrganizationMembers(apiClient, orgId, {
        limit: 100,
        offset: members.length,
        ...(trimmed ? { q: trimmed } : {}),
      });
      setMembers((current) => mergeUniqueMembers(current, result.items));
      setMembersPagination(result.pagination ?? null);
    } catch (requestError) {
      setMembersError(requestError);
    } finally {
      setLoadingMembers(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    setLoadingMembers(true);
    listOrganizationMembers(apiClient, orgId, { limit: 100, offset: 0, signal: controller.signal })
      .then((result) => {
        setMembers(result.items);
        setMembersPagination(result.pagination ?? null);
      })
      .catch((requestError) => { if (!controller.signal.aborted) setMembersError(requestError); })
      .finally(() => { if (!controller.signal.aborted) setLoadingMembers(false); });
    return () => controller.abort();
  }, [orgId]);

  return (
    <div className="grid gap-4">
      <PageHeader
        eyebrow={t('Quản trị tổ chức')}
        title={t('Cơ cấu đào tạo')}
        description={t('Quản lý đơn vị, chương trình, khóa đào tạo và người tham gia từng khóa.')}
      />
      <CanonicalErrorAlert error={membersError} />
      <Tabs label={t('Loại mục')} items={Object.entries(KINDS).map(([id, config]) => [id, config.tab()])} value={kind} onChange={setKind} />
      <StructureSection
        key={`${orgId}-${kind}`}
        orgId={orgId}
        kind={kind}
        members={members}
        membersPagination={membersPagination}
        memberQuery={memberQuery}
        setMemberQuery={setMemberQuery}
        onSearchMembers={searchMembers}
        onLoadMoreMembers={loadMoreMembers}
        loadingMembers={loadingMembers}
      />
    </div>
  );
}
