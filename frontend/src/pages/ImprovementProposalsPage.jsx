import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Lock, RefreshCw, ShieldAlert } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider.jsx';
import { educationApi } from '../api/education.js';
import { MIN_DISTINCT_CONTRIBUTORS, PROPOSAL_STATE_LABELS, getEducationCapabilities, validateProposalCreate, validateYswdInput } from '../api/education-model.js';
import { GLOSSARY_VI } from '../i18n/vi.js';
import { getOrganizationRequestSignal } from '../api/context-scope.js';
import PageHeader from '../components/ui/page-header.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Alert from '../components/ui/alert.jsx';
import Button from '../components/ui/button.jsx';
import { t } from '../i18n/locale.js';
import ProposalBoard from '../features/proposals/ProposalBoard.jsx';
import YswdBoard from '../features/proposals/YswdBoard.jsx';
import { formatWorkspaceName } from '../components/ui/display-hygiene.js';

const EMPTY_PROPOSAL_FORM = Object.freeze({
  title: '',
  problemSummary: '',
  evidenceSummary: '',
  cohortId: '',
  aggregateSnapshotId: '',
  ownerUserId: '',
  noteText: '',
});

const EMPTY_YSWD_FORM = Object.freeze({
  summaryHeadline: '',
  status: 'received',
  actionOrReason: '',
  cohortId: '',
  improvementProposalId: '',
});

export default function ImprovementProposalsPage() {
  const { orgId } = useParams();
  const { orgContexts } = useAuth();

  const activeOrg = useMemo(
    () => (orgContexts || []).find((ctx) => ctx.organizationPublicId === orgId) || null,
    [orgContexts, orgId],
  );
  const capabilities = useMemo(
    () => getEducationCapabilities(activeOrg?.roles || []),
    [activeOrg],
  );

  const [proposalFilter, setProposalFilter] = useState('');
  const [yswdFilter, setYswdFilter] = useState('');
  const [proposals, setProposals] = useState([]);
  const [yswdItems, setYswdItems] = useState([]);
  const proposalList = useListQuery('createdAt', 'desc');
  const yswdList = useListQuery('publishedAt', 'desc');
  const [proposalForm, setProposalForm] = useState(EMPTY_PROPOSAL_FORM);
  const [yswdForm, setYswdForm] = useState(EMPTY_YSWD_FORM);
  const [proposalErrors, setProposalErrors] = useState({});
  const [yswdErrors, setYswdErrors] = useState({});
  const [editingYswdId, setEditingYswdId] = useState(null);
  const [createProposalOpen, setCreateProposalOpen] = useState(false);
  const [createYswdOpen, setCreateYswdOpen] = useState(false);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const encodedOrgId = encodeURIComponent(orgId || '');

  const refreshAll = useCallback(async () => {
    if (!orgId || (!capabilities.canViewProposals && !capabilities.canViewYswd)) return;
    setLoading(true);
    setError(null);
    const signal = getOrganizationRequestSignal();
    try {
      const [nextProposals, nextYswd] = await Promise.all([
        capabilities.canViewProposals
          ? educationApi.listProposals(orgId, { status: proposalFilter || undefined, ...proposalList.params }, { signal })
          : Promise.resolve([]),
        capabilities.canViewYswd
          ? educationApi.listYswd(orgId, { status: yswdFilter || undefined, ...yswdList.params }, { signal })
          : Promise.resolve([]),
      ]);
      setProposals(Array.isArray(nextProposals) ? nextProposals : []);
      setYswdItems(Array.isArray(nextYswd) ? nextYswd : []);
    } catch (requestError) {
      if (requestError?.name !== 'CanceledError' && requestError?.code !== 'ERR_CANCELED') {
        setError(requestError);
      }
    } finally {
      setLoading(false);
    }
  }, [orgId, capabilities.canViewProposals, capabilities.canViewYswd, proposalFilter, yswdFilter, proposalList.params, yswdList.params]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  async function handleCreateProposal(event) {
    event.preventDefault();
    const check = validateProposalCreate(proposalForm);
    if (!check.valid) {
      setProposalErrors(check.errors);
      return;
    }
    setProposalErrors({});
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        title: proposalForm.title.trim(),
        problemSummary: proposalForm.problemSummary.trim(),
        evidenceSummary: proposalForm.evidenceSummary.trim(),
      };
      if (proposalForm.cohortId.trim()) payload.cohortId = Number(proposalForm.cohortId.trim());
      if (proposalForm.aggregateSnapshotId.trim()) {
        payload.aggregateSnapshotId = Number(proposalForm.aggregateSnapshotId.trim());
      }
      if (proposalForm.ownerUserId.trim()) payload.ownerUserId = Number(proposalForm.ownerUserId.trim());
      if (proposalForm.noteText.trim()) payload.noteText = proposalForm.noteText.trim();

      const created = await educationApi.createProposal(orgId, payload, {
        signal: getOrganizationRequestSignal(),
      });
      setProposalForm(EMPTY_PROPOSAL_FORM);
      setNotice(t('Đã tạo đề xuất nháp #{id}.', { id: created.id }));
      setCreateProposalOpen(false);
      await refreshAll();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  }

  async function handleTransitionProposal(proposalId, payload) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await educationApi.transitionProposal(orgId, proposalId, payload, {
        signal: getOrganizationRequestSignal(),
      });
      setNotice(t('Đề xuất #{id} đã chuyển sang trạng thái {value}.', { id: updated.id, value: PROPOSAL_STATE_LABELS[updated.status] || t('Không xác định') }));
      await refreshAll();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  }

  async function handleReviewProposal(proposalId, payload) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await educationApi.reviewProposal(orgId, proposalId, payload);
      setNotice(t('Đã ghi nhận quyết định.'));
      await refreshAll();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateYswd(event) {
    event.preventDefault();
    const check = validateYswdInput(yswdForm);
    if (!check.valid) {
      setYswdErrors(check.errors);
      return;
    }
    setYswdErrors({});
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        summaryHeadline: yswdForm.summaryHeadline.trim(),
        status: yswdForm.status,
      };
      if (yswdForm.actionOrReason.trim()) payload.actionOrReason = yswdForm.actionOrReason.trim();
      if (yswdForm.cohortId.trim()) payload.cohortId = Number(yswdForm.cohortId.trim());
      if (yswdForm.improvementProposalId.trim()) {
        payload.improvementProposalId = Number(yswdForm.improvementProposalId.trim());
      }

      const created = await educationApi.createYswd(orgId, payload, {
        signal: getOrganizationRequestSignal(),
      });
      setYswdForm(EMPTY_YSWD_FORM);
      setNotice(t('Đã đăng mục {yswd} #{id}.', { yswd: GLOSSARY_VI.yswd, id: created.id }));
      setCreateYswdOpen(false);
      await refreshAll();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateYswd(itemId, payload) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await educationApi.updateYswd(orgId, itemId, payload, {
        signal: getOrganizationRequestSignal(),
      });
      setEditingYswdId(null);
      setNotice(t('Đã cập nhật mục {yswd} #{id}.', { yswd: GLOSSARY_VI.yswd, id: updated.id }));
      await refreshAll();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 ll-enter">
      <PageHeader
        eyebrow={t('Trí tuệ giáo dục')}
        title={t('Đề xuất cải tiến & {yswd}', { yswd: GLOSSARY_VI.yswd })}
        description={t('{value}Quy trình đề xuất 8 trạng thái dựa trên các bản tổng hợp đủ ngưỡng riêng tư (từ {MIN_DISTINCT_CONTRIBUTORS} người đóng góp khác nhau) và bảng cập nhật {yswd} phi định danh.', { value: activeOrg ? `${formatWorkspaceName(activeOrg.name)} — ` : '', MIN_DISTINCT_CONTRIBUTORS, yswd: GLOSSARY_VI.yswd })}
        titleId="edu-proposals-title"
        helpTo="/help"
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            {capabilities.canViewAnalytics && (
              <Link className="ll-inline-action-link" to={`/orgs/${encodedOrgId}/education/analytics`}>
                {t('Phân tích tổng hợp')}
              </Link>
            )}
            <Button variant="quiet" onClick={refreshAll} disabled={loading || busy}>
              <RefreshCw size={16} aria-hidden="true" />
              {loading ? t('Đang làm mới…') : t('Làm mới')}
            </Button>
          </div>
        )}
      />

      <div className="grid gap-3">
          {capabilities.isEmployerReadOnly && (
            <Alert variant="info" role="status" className="flex items-start gap-2">
              <Lock size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                <strong>{t('Quyền chỉ đọc (Nhà tuyển dụng):')}</strong>{' '}{t('Bạn xem được bảng {yswd} mà tổ chức đã công bố. Đề xuất cải tiến là tài liệu làm việc nội bộ.', { yswd: GLOSSARY_VI.yswd })}
              </span>
            </Alert>
          )}
          {capabilities.canViewProposals && (
            <Alert variant="warning" role="status" className="flex items-start gap-2">
              <ShieldAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                <strong>{t('Bảo vệ bản tổng hợp bị ẩn:')}</strong>{' '}{t('Đề xuất chỉ có thể liên kết tới bản tổng hợp đạt ngưỡng tối thiểu {MIN_DISTINCT_CONTRIBUTORS} người đóng góp khác nhau.', { MIN_DISTINCT_CONTRIBUTORS })}
              </span>
            </Alert>
          )}
          {notice && <Alert variant="success" role="status">{notice}</Alert>}
          <CanonicalErrorAlert error={error} onRetry={() => { void refreshAll(); }} />
          {loading && <p role="status" data-loading className="center-state">{t('Đang tải…')}</p>}
      </div>

      {capabilities.canViewProposals && <ListControls list={proposalList} label={t('Tìm trong đề xuất')} sorts={[['createdAt', t('Thời điểm tạo')], ['updatedAt', t('Lần cập nhật')], ['title', t('Tiêu đề')], ['status', t('Trạng thái')]]} pagination={proposals.pagination} />}
      {capabilities.canViewProposals && (
        <ProposalBoard
          organizationId={orgId}
          busy={busy}
          capabilities={capabilities}
          createProposalOpen={createProposalOpen}
          handleCreateProposal={handleCreateProposal}
          handleTransitionProposal={handleTransitionProposal}
          handleReviewProposal={handleReviewProposal}
          proposalErrors={proposalErrors}
          proposalFilter={proposalFilter}
          proposalForm={proposalForm}
          proposals={proposals}
          setCreateProposalOpen={setCreateProposalOpen}
          setProposalFilter={(value) => { setProposalFilter(value); proposalList.change({}); }}
          setProposalForm={setProposalForm}
        />
      )}

      {capabilities.canViewYswd && <ListControls list={yswdList} label={t('Tìm trong bảng phản hồi và hành động')} sorts={[['publishedAt', t('Thời điểm công bố')], ['updatedAt', t('Lần cập nhật')], ['title', t('Tiêu đề')]]} pagination={yswdItems.pagination} />}
      {capabilities.canViewYswd && (
        <YswdBoard
          busy={busy}
          capabilities={capabilities}
          createYswdOpen={createYswdOpen}
          editingYswdId={editingYswdId}
          handleCreateYswd={handleCreateYswd}
          handleUpdateYswd={handleUpdateYswd}
          setCreateYswdOpen={setCreateYswdOpen}
          setEditingYswdId={setEditingYswdId}
          setYswdFilter={(value) => { setYswdFilter(value); yswdList.change({}); }}
          setYswdForm={setYswdForm}
          yswdErrors={yswdErrors}
          yswdFilter={yswdFilter}
          yswdForm={yswdForm}
          yswdItems={yswdItems}
        />
      )}
    </div>
  );
}
