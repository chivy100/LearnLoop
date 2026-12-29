import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider.jsx';
import { educationApi } from '../api/education.js';
import { getEducationCapabilities } from '../api/education-model.js';
import { GLOSSARY_VI } from '../i18n/vi.js';
import { getOrganizationRequestSignal } from '../api/context-scope.js';
import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import PageHeader from '../components/ui/page-header.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Disclosure from '../components/ui/disclosure.jsx';
import { t } from '../i18n/locale.js';
import YswdBoard, { YswdForm } from '../features/proposals/YswdBoard.jsx';
import { formatWorkspaceName } from '../components/ui/display-hygiene.js';
import Toast from '../components/ui/toast.jsx';
import LoadingState from '../components/ui/loading-state.jsx';

const cancelled = (error) => error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED';

/** "You said, we did": what the organization publishes back to learners and the employers it shares with. */
export default function OutcomesPage() {
  const { orgId } = useParams();
  const { orgContexts } = useAuth();
  const [search] = useSearchParams();
  const fromProposal = search.get('proposal') ?? '';

  const activeOrg = useMemo(() => (orgContexts || []).find((ctx) => ctx.organizationPublicId === orgId) || null, [orgContexts, orgId]);
  const capabilities = useMemo(() => getEducationCapabilities(activeOrg?.roles || []), [activeOrg]);
  const staff = capabilities.canMutateYswd;
  const isAdmin = capabilities.roles.includes('org_admin');
  const internal = capabilities.roles.some((role) => ['learner', 'mentor'].includes(role));

  const [items, setItems] = useState([]);
  const list = useListQuery('publishedAt', 'desc');
  const [cohorts, setCohorts] = useState([]);
  const [proposals, setProposals] = useState([]);
  const [createOpen, setCreateOpen] = useState(Boolean(fromProposal));
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!orgId || !capabilities.canViewYswd) return;
    setLoading(true);
    try {
      const next = await educationApi.listYswd(orgId, list.params, { signal: getOrganizationRequestSignal() });
      setItems(Array.isArray(next) ? next : []);
    } catch (requestError) {
      if (!cancelled(requestError)) setError(requestError);
    } finally {
      setLoading(false);
    }
  }, [orgId, capabilities.canViewYswd, list.params]);

  useEffect(() => { void load(); }, [load]);

  // Staff pick cohorts and proposals by name; a learner or mentor only needs to know of proposals given to them.
  useEffect(() => {
    if (!orgId || (!staff && !internal)) return;
    const signal = getOrganizationRequestSignal();
    Promise.all([staff ? educationApi.listReportCohorts(orgId, { signal }) : [], educationApi.listProposals(orgId, {}, { signal })])
      .then(([nextCohorts, nextProposals]) => { setCohorts(nextCohorts ?? []); setProposals(Array.isArray(nextProposals) ? nextProposals : []); })
      .catch((requestError) => { if (!cancelled(requestError)) setError(requestError); });
  }, [orgId, staff, internal]);

  async function run(call, message) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await call();
      setNotice(message);
      await load();
      return true;
    } catch (requestError) {
      setError(requestError);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleCreate(payload) {
    const body = Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== null));
    if (await run(() => educationApi.createYswd(orgId, body), t('Đã đăng “{title}” lên bảng {yswd}.', { yswd: GLOSSARY_VI.yswd, title: payload.summaryHeadline }))) setCreateOpen(false);
  }

  const handleUpdate = (itemId, payload) => run(() => educationApi.updateYswd(orgId, itemId, payload), t('Đã cập nhật “{title}” trên bảng {yswd}.', { yswd: GLOSSARY_VI.yswd, title: payload.summaryHeadline }));
  const canEdit = (item) => staff && (isAdmin || (item.cohortId !== null && cohorts.some((cohort) => cohort.id === item.cohortId)));
  const owned = staff ? 0 : proposals.length;
  const base = `/orgs/${encodeURIComponent(orgId || '')}/education`;

  return (
    <div className="space-y-6 ll-enter">
      <PageHeader
        eyebrow={t('Trí tuệ giáo dục')}
        title={GLOSSARY_VI.yswd}
        description={`${activeOrg ? `${formatWorkspaceName(activeOrg.name)} — ` : ''}${t('Những thay đổi từ góp ý của người học. Bảng không ghi tên người góp ý hay người đăng.')}`}
        titleId="edu-outcomes-title"
        helpTo="/help"
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            {staff && <Link className="ll-inline-action-link" to={`${base}/proposals`}>{t('Đề xuất cải tiến')}</Link>}
            {owned > 0 && <Link className="ll-inline-action-link" to={`${base}/proposals`}>{t('Đề xuất bạn phụ trách ({count})', { count: owned })}</Link>}
          </div>
        )}
      />

      <div className="grid gap-3">
        {notice && <Toast>{notice}</Toast>}
        <CanonicalErrorAlert error={error} onRetry={() => { setError(null); void load(); }} />
        {loading && <LoadingState>{t('Đang tải…')}</LoadingState>}
      </div>

      {staff && (
        <Disclosure label={t('Đăng mục {yswd}', { yswd: GLOSSARY_VI.yswd })} open={createOpen} onOpenChange={setCreateOpen}>
          {/* Keyed so that a proposal that arrives after the first paint still fills the form. */}
          <YswdForm key={proposals.length > 0 ? 'ready' : 'waiting'} cohorts={cohorts} proposals={proposals} needsCohort={!isAdmin} proposalId={fromProposal} busy={busy} onCancel={() => setCreateOpen(false)} onSave={handleCreate} />
        </Disclosure>
      )}

      {capabilities.canViewYswd && <ListControls list={list} label={t('Tìm trong bảng phản hồi và hành động')} sorts={[['publishedAt', t('Thời điểm công bố')], ['updatedAt', t('Lần cập nhật')], ['title', t('Tiêu đề')]]} pagination={items.pagination} />}
      {capabilities.canViewYswd && !error && !loading && (
        <YswdBoard items={items} canEdit={canEdit} busy={busy} cohorts={cohorts} proposals={proposals} needsCohort={!isAdmin} onUpdate={handleUpdate} />
      )}
    </div>
  );
}
