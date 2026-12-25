import { useState } from 'react';
import { Card, CardContent, CardHeader } from '../../components/ui/card.jsx';
import { t } from '../../i18n/locale.js';
import { PROPOSAL_STATES, PROPOSAL_STATE_LABELS } from '../../api/education-model.js';
import Disclosure from '../../components/ui/disclosure.jsx';
import Input from '../../components/ui/input.jsx';
import Button from '../../components/ui/button.jsx';
import { OWNER_PICKER_TEXT, ProposalTransitionPanel, STATUS_BADGE_STYLES } from './proposals-shared.jsx';
import RecipientPicker, { useRecipients } from '../../components/RecipientPicker.jsx';

/** A proposal from before authors were recorded: two people who took no part in it each record a review. */
function LegacyReview({ proposal, disabled, onReview }) {
  const [reason, setReason] = useState('');
  const send = async (decision) => {
    await onReview(proposal.id, { decision, reason: reason.trim() });
    setReason('');
  };
  const blocked = disabled || !reason.trim();
  return (
    <div className="mt-3 grid gap-2 rounded-xl border border-hairline p-3 text-sm">
      <p>{t('Đề xuất này không rõ người viết nên cần hai người rà soát độc lập trước khi duyệt. Đã có {count}/2 lượt đồng ý.', { count: proposal.approvingReviews ?? 0 })}</p>
      <label className="field">{t('Lý do *')}<Input name={`proposal_review_${proposal.id}`} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} disabled={disabled} /></label>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={blocked} onClick={() => send('approve')}>{t('Đồng ý')}</Button>
        <Button type="button" variant="secondary" disabled={blocked} onClick={() => send('reject')}>{t('Không đồng ý')}</Button>
        <Button type="button" variant="ghost" disabled={blocked} onClick={() => send('recuse')}>{t('Tôi có xung đột lợi ích')}</Button>
      </div>
    </div>
  );
}

export default function ProposalBoard({
  busy,
  capabilities,
  createProposalOpen,
  handleCreateProposal,
  handleTransitionProposal,
  handleReviewProposal,
  proposalErrors,
  proposalFilter,
  proposalForm,
  proposals,
  setCreateProposalOpen,
  setProposalFilter,
  setProposalForm,
  organizationId,
}) {
  const owners = useRecipients(organizationId, { enabled: capabilities.canMutateProposals, purpose: 'proposal_owner' });
  // The lookup is capped, so an owner outside its first page is shown by number until searched for.
  const ownerName = (id) => owners.nameOf(id) ?? t('mã {id}', { id });
  return (
    <Card className="p-5 sm:p-6" aria-labelledby="proposals-list-title">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="proposals-list-title" className="text-xl font-semibold text-ink">
            {t('Đề xuất cải tiến')}
          </h2>
          <p className="text-sm text-muted">
            {PROPOSAL_STATE_LABELS.draft} &rarr; {PROPOSAL_STATE_LABELS.under_review} &rarr; {PROPOSAL_STATE_LABELS.approved} / {PROPOSAL_STATE_LABELS.rejected} / {PROPOSAL_STATE_LABELS.deferred} &rarr; {PROPOSAL_STATE_LABELS.in_progress} &rarr; {PROPOSAL_STATE_LABELS.implemented} &rarr; {PROPOSAL_STATE_LABELS.outcome_reviewed}
          </p>
        </div>
        <label className="field min-w-48">
          <span className="sr-only">{t('Lọc đề xuất theo trạng thái')}</span>
          <select name="improvement_proposals_f12"
            value={proposalFilter}
            onChange={(event) => setProposalFilter(event.target.value)}
            aria-label={t('Lọc đề xuất theo trạng thái')}
            className="min-h-11 w-full rounded-xl border border-hairline bg-surface px-3.5 py-2.5 text-ink"
          >
            <option value="">{t('Tất cả trạng thái')}</option>
            {PROPOSAL_STATES.map((state) => (
              <option key={state} value={state}>{PROPOSAL_STATE_LABELS[state]}</option>
            ))}
          </select>
        </label>
      </CardHeader>
    
      <CardContent className="mt-5 space-y-5">
        {capabilities.canMutateProposals && (
          <Disclosure label={t('Tạo đề xuất nháp')} open={createProposalOpen} onOpenChange={setCreateProposalOpen}>
          <form className="mt-3 grid gap-4 rounded-xl border border-hairline bg-canvas p-4 md:grid-cols-2" onSubmit={handleCreateProposal} noValidate>
    
            <label className="field md:col-span-2">
              <span>{t('Tiêu đề *')}</span>
              <Input name="improvement_proposals_f13"
                type="text"
                value={proposalForm.title}
                onChange={(event) => setProposalForm((prev) => ({ ...prev, title: event.target.value }))}
                placeholder={t('Tiêu đề cải tiến ngắn gọn')}
              />
              {proposalErrors.title && <small className="text-red-800">{proposalErrors.title}</small>}
            </label>
    
            <label className="field">
              <span>{t('Tóm tắt vấn đề *')}</span>
              <Input name="improvement_proposals_f14"
                type="text"
                value={proposalForm.problemSummary}
                onChange={(event) => setProposalForm((prev) => ({ ...prev, problemSummary: event.target.value }))}
                placeholder={t('Xu hướng tổng hợp ghi nhận được')}
              />
              {proposalErrors.problemSummary && <small className="text-red-800">{proposalErrors.problemSummary}</small>}
            </label>
    
            <label className="field">
              <span>{t('Tóm tắt minh chứng *')}</span>
              <Input name="improvement_proposals_f15"
                type="text"
                value={proposalForm.evidenceSummary}
                onChange={(event) => setProposalForm((prev) => ({ ...prev, evidenceSummary: event.target.value }))}
                placeholder={t('Tham chiếu kỳ đã chốt và bản chốt số liệu')}
              />
              {proposalErrors.evidenceSummary && <small className="text-red-800">{proposalErrors.evidenceSummary}</small>}
            </label>
    
            <label className="field">
              <span>{t('Mã nhóm so sánh (tùy chọn)')}</span>
              <Input name="improvement_proposals_f16"
                type="text"
                inputMode="numeric"
                value={proposalForm.cohortId}
                onChange={(event) => setProposalForm((prev) => ({ ...prev, cohortId: event.target.value }))}
                placeholder={t('Ví dụ: 50')}
              />
              {proposalErrors.cohortId && <small className="text-red-800">{proposalErrors.cohortId}</small>}
            </label>
    
            <label className="field">
              <span>{t('Mã bản chốt số liệu (tùy chọn)')}</span>
              <Input name="improvement_proposals_f17"
                type="text"
                inputMode="numeric"
                value={proposalForm.aggregateSnapshotId}
                onChange={(event) => setProposalForm((prev) => ({ ...prev, aggregateSnapshotId: event.target.value }))}
                placeholder={t('Phải hiển thị (>= 10 người đóng góp)')}
              />
              {proposalErrors.aggregateSnapshotId && <small className="text-red-800">{proposalErrors.aggregateSnapshotId}</small>}
            </label>
    
            <div className="md:col-span-2">
              <RecipientPicker
                id="proposal-new-owner"
                recipients={owners}
                valueKey="userId"
                value={proposalForm.ownerUserId}
                onChange={(ownerUserId) => setProposalForm((prev) => ({ ...prev, ownerUserId }))}
                required={false}
                error={proposalErrors.ownerUserId}
                {...OWNER_PICKER_TEXT}
              />
            </div>
    
            <label className="field">
              <span>{t('Ghi chú ban đầu (tùy chọn)')}</span>
              <Input name="improvement_proposals_f19"
                type="text"
                value={proposalForm.noteText}
                onChange={(event) => setProposalForm((prev) => ({ ...prev, noteText: event.target.value }))}
                placeholder={t('Ghi chú bối cảnh bản nháp')}
              />
            </label>
    
            <div className="md:col-span-2">
              <Button type="submit" disabled={busy}>{t('Tạo đề xuất nháp')}</Button>
            </div>
          </form>
          </Disclosure>
        )}
    
        {proposals.length === 0 ? (
          <p role="status" data-empty className="rounded-lg border border-hairline p-4 text-sm text-muted">
            {t('Không có đề xuất cải tiến nào phù hợp bộ lọc hiện tại.')}
          </p>
        ) : (
          <div className="space-y-4">
            {proposals.map((proposal) => (
              <article key={proposal.id} className="rounded-xl border border-hairline bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-ink">
                      #{proposal.id} · {proposal.title}
                    </h3>
                    <p className="mt-1 text-xs text-muted">
                      {t('Nhóm so sánh: {value} · Bản chốt: {value2} · Người phụ trách: {value3}', { value: proposal.cohortId || t('Toàn tổ chức'), value2: proposal.aggregateSnapshotId || t('Không có'), value3: proposal.ownerUserId ? ownerName(proposal.ownerUserId) : t('Chưa phân công') })}
                    </p>
                  </div>
                  <span
                    className={`inline-flex rounded-full border px-3 py-1 text-xs font-bold ${STATUS_BADGE_STYLES[proposal.status] || STATUS_BADGE_STYLES.draft}`}
                  >
                    {PROPOSAL_STATE_LABELS[proposal.status] || t('Không xác định')}
                  </span>
                </div>
    
                <dl className="mt-3 grid gap-2 text-sm md:grid-cols-2">
                  <div>
                    <dt className="text-xs font-bold text-muted">{t('Tóm tắt vấn đề')}</dt>
                    <dd>{proposal.problemSummary}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-bold text-muted">{t('Tóm tắt minh chứng')}</dt>
                    <dd>{proposal.evidenceSummary}</dd>
                  </div>
                  {proposal.decisionReason && (
                    <div>
                      <dt className="text-xs font-bold text-muted">{t('Lý do quyết định')}</dt>
                      <dd>{proposal.decisionReason}</dd>
                    </div>
                  )}
                  {proposal.implementationNote && (
                    <div>
                      <dt className="text-xs font-bold text-muted">{t('Ghi chú triển khai')}</dt>
                      <dd>{proposal.implementationNote}</dd>
                    </div>
                  )}
                  {proposal.outcomeSummary && (
                    <div className="md:col-span-2">
                      <dt className="text-xs font-bold text-muted">{t('Tóm tắt kết quả')}</dt>
                      <dd>{proposal.outcomeSummary}</dd>
                    </div>
                  )}
                </dl>
    
                {capabilities.canMutateProposals && proposal.authorKnown === false && proposal.status === 'under_review' && (
                  <LegacyReview proposal={proposal} disabled={busy} onReview={handleReviewProposal} />
                )}

                {capabilities.canMutateProposals && (
                  <div className="mt-3">
                    <Disclosure label={t('Chuyển trạng thái')} closeLabel={t('Đóng phần chuyển trạng thái')} variant="secondary">
                      <ProposalTransitionPanel
                        owners={owners}
                        proposal={proposal}
                        onTransition={handleTransitionProposal}
                        disabled={busy}
                      />
                    </Disclosure>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
