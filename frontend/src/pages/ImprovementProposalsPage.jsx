import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider.jsx';
import { educationApi } from '../api/education.js';
import { MIN_DISTINCT_CONTRIBUTORS, PROPOSAL_STATE_LABELS, getEducationCapabilities } from '../api/education-model.js';
import { GLOSSARY_VI } from '../i18n/vi.js';
import { getOrganizationRequestSignal } from '../api/context-scope.js';
import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import PageHeader from '../components/ui/page-header.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import { t } from '../i18n/locale.js';
import ProposalBoard from '../features/proposals/ProposalBoard.jsx';
import { formatWorkspaceName } from '../components/ui/display-hygiene.js';
import Toast from '../components/ui/toast.jsx';
import LoadingState from '../components/ui/loading-state.jsx';

const cancelled = (error) => error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED';

export default function ImprovementProposalsPage() {
  const { orgId } = useParams();
  const { orgContexts } = useAuth();
  const [search] = useSearchParams();
  const fromSnapshot = search.get('from');

  const activeOrg = useMemo(() => (orgContexts || []).find((ctx) => ctx.organizationPublicId === orgId) || null, [orgContexts, orgId]);
  const capabilities = useMemo(() => getEducationCapabilities(activeOrg?.roles || []), [activeOrg]);
  const roles = capabilities.roles;
  // Learners and mentors open this page for the proposals they were put in charge of.
  const mayOpen = roles.some((role) => ['learner', 'mentor', 'instructor', 'org_admin'].includes(role));
  const needsCohort = !roles.includes('org_admin');

  const [filter, setFilter] = useState('');
  const [proposals, setProposals] = useState([]);
  const list = useListQuery('createdAt', 'desc');
  const [cohorts, setCohorts] = useState([]);
  const [snapshots, setSnapshots] = useState([]);
  const [createOpen, setCreateOpen] = useState(Boolean(fromSnapshot));
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!orgId || !mayOpen) return;
    setLoading(true);
    const signal = getOrganizationRequestSignal();
    try {
      const next = await educationApi.listProposals(orgId, { status: filter || undefined, ...list.params }, { signal });
      setProposals(Array.isArray(next) ? next : []);
    } catch (requestError) {
      if (!cancelled(requestError)) setError(requestError);
    } finally {
      setLoading(false);
    }
  }, [orgId, mayOpen, filter, list.params]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!orgId || !capabilities.canMutateProposals) return;
    const signal = getOrganizationRequestSignal();
    Promise.all([educationApi.listReportCohorts(orgId, { signal }), educationApi.listSnapshots(orgId, { signal })])
      .then(([nextCohorts, nextSnapshots]) => { setCohorts(nextCohorts ?? []); setSnapshots(nextSnapshots ?? []); })
      .catch((requestError) => { if (!cancelled(requestError)) setError(requestError); });
  }, [orgId, capabilities.canMutateProposals]);

  async function run(call, message) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await call();
      setNotice(message(result));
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
    const done = await run(() => educationApi.createProposal(orgId, payload), () => t('Đã tạo đề xuất nháp “{title}”.', { title: payload.title }));
    if (done) setCreateOpen(false);
  }

  function handleAction(proposal, action, { text, ownerUserId }) {
    const { title, id } = proposal;
    if (action === 'progress') return run(() => educationApi.addProposalProgress(orgId, id, { noteText: text }), () => t('Đã ghi tiến độ cho “{title}”.', { title }));
    if (action === 'change_owner') return run(() => educationApi.changeProposalOwner(orgId, id, { ownerUserId: Number(ownerUserId) }), () => t('Đã đổi người phụ trách của “{title}”.', { title }));
    const payload = {
      submit: { status: 'under_review' },
      resubmit: { status: 'under_review' },
      approve: { status: 'approved', ownerUserId: Number(ownerUserId) },
      reject: { status: 'rejected', decisionReason: text },
      defer: { status: 'deferred', decisionReason: text },
      start: { status: 'in_progress' },
      complete: { status: 'implemented', implementationNote: text },
      review_outcome: { status: 'outcome_reviewed', outcomeSummary: text },
    }[action];
    return run(() => educationApi.transitionProposal(orgId, id, payload), () => t('Đề xuất “{title}” đã chuyển sang trạng thái {value}.', { title, value: PROPOSAL_STATE_LABELS[payload.status] }));
  }

  const handleReview = (proposalId, payload) => run(() => educationApi.reviewProposal(orgId, proposalId, payload), () => t('Đã ghi nhận quyết định.'));
  const base = `/orgs/${encodeURIComponent(orgId || '')}/education`;

  return (
    <div className="space-y-6 ll-enter">
      <PageHeader
        eyebrow={t('Trí tuệ giáo dục')}
        title={t('Đề xuất cải tiến')}
        description={`${activeOrg ? `${formatWorkspaceName(activeOrg.name)} — ` : ''}${capabilities.canMutateProposals
          ? t('Đi từ số liệu đến việc làm: gửi duyệt, giao người phụ trách, làm, đánh giá rồi công bố. Số liệu chỉ lưu được khi có từ {MIN_DISTINCT_CONTRIBUTORS} người góp dữ liệu.', { MIN_DISTINCT_CONTRIBUTORS })
          : t('Những đề xuất bạn được giao phụ trách.')}`}
        titleId="edu-proposals-title"
        helpTo="/help"
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            {capabilities.canMutateProposals && <Link className="ll-inline-action-link" to={`${base}/analytics`}>{t('Phân tích giáo dục')}</Link>}
            <Link className="ll-inline-action-link" to={`${base}/you-said-we-did`}>{GLOSSARY_VI.yswd}</Link>
          </div>
        )}
      />

      <div className="grid gap-3">
        {notice && <Toast>{notice}</Toast>}
        <CanonicalErrorAlert error={error} onRetry={() => { setError(null); void load(); }} />
        {loading && <LoadingState>{t('Đang tải…')}</LoadingState>}
      </div>

      {mayOpen && <ListControls list={list} label={t('Tìm trong đề xuất')} sorts={[['createdAt', t('Thời điểm tạo')], ['updatedAt', t('Lần cập nhật')], ['title', t('Tiêu đề')], ['status', t('Trạng thái')]]} pagination={proposals.pagination} />}
      {mayOpen && (
        <ProposalBoard
          organizationId={orgId}
          busy={busy}
          capabilities={capabilities}
          needsCohort={needsCohort}
          cohorts={cohorts}
          snapshots={snapshots}
          initialSnapshot={snapshots.find((item) => item.id === fromSnapshot) ?? null}
          createOpen={createOpen}
          setCreateOpen={setCreateOpen}
          onCreate={handleCreate}
          onAction={handleAction}
          onReview={handleReview}
          proposals={proposals}
          filter={filter}
          setFilter={(value) => { setFilter(value); list.change({}); }}
          boardPath={`${base}/you-said-we-did`}
        />
      )}
    </div>
  );
}
