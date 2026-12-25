import { PROPOSAL_STATE_LABELS, YSWD_ACTION_REASON_REQUIRED_STATES, YSWD_STATES, YSWD_STATE_LABELS, getAllowedNextProposalStates, getProposalRequiredFieldsForStatus, validateProposalTransition, validateYswdInput } from '../../api/education-model.js';
import { useEffect, useState } from 'react';
import { t } from '../../i18n/locale.js';
import Input from '../../components/ui/input.jsx';
import Button from '../../components/ui/button.jsx';
import { GLOSSARY_VI } from '../../i18n/vi.js';
import RecipientPicker from '../../components/RecipientPicker.jsx';

export const STATUS_BADGE_STYLES = Object.freeze({
  draft: 'bg-canvas text-ink border-border/70',
  under_review: 'bg-teal-100 text-teal-900 border-teal-200',
  approved: 'bg-success-soft text-success border-emerald-300',
  rejected: 'bg-danger-soft text-red-950 border-red-300',
  deferred: 'bg-warning-soft text-amber-950 border-amber-300',
  in_progress: 'bg-teal-100 text-teal-900 border-teal-300',
  implemented: 'bg-success-soft text-success border-emerald-300',
  outcome_reviewed: 'bg-success-soft text-success border-emerald-400',
  received: 'bg-canvas text-ink border-border/70',
  action_taken: 'bg-success-soft text-success border-emerald-300',
  not_implemented: 'bg-warning-soft text-amber-950 border-amber-300',
});

export const OWNER_PICKER_TEXT = Object.freeze({
  searchLabel: t('Tìm thành viên theo tên'),
  label: t('Người phụ trách'),
  placeholder: t('Chọn người phụ trách'),
  emptyText: t('Không tìm thấy thành viên phù hợp trong tổ chức này.'),
});

export function ProposalTransitionPanel({ proposal, onTransition, disabled, owners }) {
  const allowedNext = getAllowedNextProposalStates(proposal.status);
  const [nextStatus, setNextStatus] = useState(allowedNext[0] || '');
  const [ownerUserId, setOwnerUserId] = useState(proposal.ownerUserId || '');
  const [decisionReason, setDecisionReason] = useState(proposal.decisionReason || '');
  const [implementationNote, setImplementationNote] = useState(proposal.implementationNote || '');
  const [outcomeSummary, setOutcomeSummary] = useState(proposal.outcomeSummary || '');
  const [noteText, setNoteText] = useState('');
  const [formErrors, setFormErrors] = useState({});

  useEffect(() => {
    setNextStatus(allowedNext[0] || '');
    setFormErrors({});
  }, [proposal.id, proposal.status]); // eslint-disable-line react-hooks/exhaustive-deps

  if (allowedNext.length === 0) {
    return (
      <p className="mt-3 text-xs font-bold text-muted">
        {t('Trạng thái kết thúc ({value}) — không thể chuyển thêm.', { value: PROPOSAL_STATE_LABELS[proposal.status] || t('Không xác định') })}
      </p>
    );
  }

  const requiredFields = getProposalRequiredFieldsForStatus(nextStatus);

  async function handleSubmit(event) {
    event.preventDefault();
    const check = validateProposalTransition({
      currentStatus: proposal.status,
      nextStatus,
      ownerUserId,
      decisionReason,
      implementationNote,
      outcomeSummary,
      currentProposal: proposal,
    });
    if (!check.valid) {
      setFormErrors(check.errors);
      return;
    }
    setFormErrors({});
    const payload = { status: nextStatus };
    if (String(ownerUserId).trim()) payload.ownerUserId = Number(ownerUserId);
    if (decisionReason.trim()) payload.decisionReason = decisionReason.trim();
    if (implementationNote.trim()) payload.implementationNote = implementationNote.trim();
    if (outcomeSummary.trim()) payload.outcomeSummary = outcomeSummary.trim();
    if (noteText.trim()) payload.noteText = noteText.trim();
    await onTransition(proposal.id, payload);
    setNoteText('');
  }

  return (
    <form className="mt-4 grid gap-3 rounded-xl border border-hairline bg-canvas p-4 md:grid-cols-2" onSubmit={handleSubmit} noValidate>
      <label className="field">
        <span>{t('Trạng thái tiếp theo')}</span>
        <select name="improvement_proposals_f1"
          value={nextStatus}
          onChange={(event) => setNextStatus(event.target.value)}
          className="min-h-11 w-full rounded-xl border border-hairline bg-surface px-3.5 py-2.5 text-ink"
        >
          {allowedNext.map((state) => (
            <option key={state} value={state}>{PROPOSAL_STATE_LABELS[state]}</option>
          ))}
        </select>
        {formErrors.status && <small className="text-red-800">{formErrors.status}</small>}
      </label>

      <RecipientPicker
        id={`proposal-${proposal.id}-owner`}
        recipients={owners}
        valueKey="userId"
        value={String(ownerUserId)}
        current={proposal.ownerUserId ? String(proposal.ownerUserId) : ''}
        onChange={setOwnerUserId}
        required={requiredFields.includes('ownerUserId')}
        error={formErrors.ownerUserId}
        {...OWNER_PICKER_TEXT}
      />

      {(requiredFields.includes('decisionReason') || decisionReason) && (
        <label className="field md:col-span-2">
          <span>{t('Lý do quyết định')}{requiredFields.includes('decisionReason') ? ' *' : ''}</span>
          <Input name="improvement_proposals_f3"
            type="text"
            value={decisionReason}
            onChange={(event) => setDecisionReason(event.target.value)}
            placeholder={t('Bắt buộc khi {rejected} hoặc {deferred}', { rejected: PROPOSAL_STATE_LABELS.rejected, deferred: PROPOSAL_STATE_LABELS.deferred })}
          />
          {formErrors.decisionReason && <small className="text-red-800">{formErrors.decisionReason}</small>}
        </label>
      )}

      {(requiredFields.includes('implementationNote') || implementationNote) && (
        <label className="field md:col-span-2">
          <span>{t('Ghi chú triển khai')}{requiredFields.includes('implementationNote') ? ' *' : ''}</span>
          <Input name="improvement_proposals_f4"
            type="text"
            value={implementationNote}
            onChange={(event) => setImplementationNote(event.target.value)}
            placeholder={t('Bắt buộc khi {implemented} hoặc {outcome_reviewed}', { implemented: PROPOSAL_STATE_LABELS.implemented, outcome_reviewed: PROPOSAL_STATE_LABELS.outcome_reviewed })}
          />
          {formErrors.implementationNote && <small className="text-red-800">{formErrors.implementationNote}</small>}
        </label>
      )}

      {(requiredFields.includes('outcomeSummary') || outcomeSummary) && (
        <label className="field md:col-span-2">
          <span>{t('Tóm tắt kết quả')}{requiredFields.includes('outcomeSummary') ? ' *' : ''}</span>
          <Input name="improvement_proposals_f5"
            type="text"
            value={outcomeSummary}
            onChange={(event) => setOutcomeSummary(event.target.value)}
            placeholder={t('Bắt buộc khi {outcome_reviewed}', { outcome_reviewed: PROPOSAL_STATE_LABELS.outcome_reviewed })}
          />
          {formErrors.outcomeSummary && <small className="text-red-800">{formErrors.outcomeSummary}</small>}
        </label>
      )}

      <label className="field md:col-span-2">
        <span>{t('Ghi chú chuyển trạng thái (tùy chọn)')}</span>
        <Input name="improvement_proposals_f6"
          type="text"
          value={noteText}
          onChange={(event) => setNoteText(event.target.value)}
          placeholder={t('Ghi chú kiểm toán')}
        />
      </label>

      <div className="md:col-span-2">
        <Button type="submit" disabled={disabled}>
          {t('Chuyển sang: {value}', { value: PROPOSAL_STATE_LABELS[nextStatus] || t('Không xác định') })}
        </Button>
      </div>
    </form>
  );
}

export function YswdEditPanel({ item, onSave, disabled }) {
  const [summaryHeadline, setSummaryHeadline] = useState(item.summaryHeadline || '');
  const [status, setStatus] = useState(item.status || 'received');
  const [actionOrReason, setActionOrReason] = useState(item.actionOrReason || '');
  const [cohortId, setCohortId] = useState(item.cohortId || '');
  const [improvementProposalId, setImprovementProposalId] = useState(item.improvementProposalId || '');
  const [formErrors, setFormErrors] = useState({});

  const needsActionReason = YSWD_ACTION_REASON_REQUIRED_STATES.includes(status);

  async function handleSubmit(event) {
    event.preventDefault();
    const check = validateYswdInput({
      summaryHeadline,
      status,
      actionOrReason,
      cohortId,
      improvementProposalId,
    });
    if (!check.valid) {
      setFormErrors(check.errors);
      return;
    }
    setFormErrors({});
    const payload = {
      summaryHeadline: summaryHeadline.trim(),
      status,
      actionOrReason: actionOrReason.trim() || null,
      cohortId: cohortId.trim() ? Number(cohortId.trim()) : null,
      improvementProposalId: improvementProposalId.trim() ? Number(improvementProposalId.trim()) : null,
    };
    await onSave(item.id, payload);
  }

  return (
    <form className="mt-3 grid gap-3 rounded-xl border border-hairline bg-canvas p-4 md:grid-cols-2" onSubmit={handleSubmit} noValidate>
      <label className="field md:col-span-2">
        <span>{t('Tiêu đề tóm tắt *')}</span>
        <Input name="improvement_proposals_f7" type="text" value={summaryHeadline} onChange={(event) => setSummaryHeadline(event.target.value)} />
        {formErrors.summaryHeadline && <small className="text-red-800">{formErrors.summaryHeadline}</small>}
      </label>

      <label className="field">
        <span>{t('Trạng thái')}</span>
        <select name="improvement_proposals_f8"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          className="min-h-11 w-full rounded-xl border border-hairline bg-surface px-3.5 py-2.5 text-ink"
        >
          {YSWD_STATES.map((state) => (
            <option key={state} value={state}>{YSWD_STATE_LABELS[state]}</option>
          ))}
        </select>
        {formErrors.status && <small className="text-red-800">{formErrors.status}</small>}
      </label>

      <label className="field">
        <span>{t('Mã nhóm so sánh (tùy chọn)')}</span>
        <Input name="improvement_proposals_f9" type="text" inputMode="numeric" value={cohortId} onChange={(event) => setCohortId(event.target.value)} />
        {formErrors.cohortId && <small className="text-red-800">{formErrors.cohortId}</small>}
      </label>

      <label className="field md:col-span-2">
        <span>{t('Hành động hoặc lý do')}{needsActionReason ? ' *' : ''}</span>
        <Input name="improvement_proposals_f10"
          type="text"
          value={actionOrReason}
          onChange={(event) => setActionOrReason(event.target.value)}
          placeholder={needsActionReason ? t('Bắt buộc khi {action_taken} hoặc {not_implemented}', { action_taken: YSWD_STATE_LABELS.action_taken, not_implemented: YSWD_STATE_LABELS.not_implemented }) : t('Chi tiết cập nhật (tùy chọn)')}
        />
        {formErrors.actionOrReason && <small className="text-red-800">{formErrors.actionOrReason}</small>}
      </label>

      <label className="field">
        <span>{t('Mã đề xuất liên kết (tùy chọn)')}</span>
        <Input name="improvement_proposals_f11"
          type="text"
          inputMode="numeric"
          value={improvementProposalId}
          onChange={(event) => setImprovementProposalId(event.target.value)}
        />
        {formErrors.improvementProposalId && <small className="text-red-800">{formErrors.improvementProposalId}</small>}
      </label>

      <div className="flex items-end">
        <Button type="submit" variant="secondary" disabled={disabled}>{t('Lưu mục {yswd}', { yswd: GLOSSARY_VI.yswd })}</Button>
      </div>
    </form>
  );
}
