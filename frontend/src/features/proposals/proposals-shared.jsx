import { PROPOSAL_STATE_LABELS } from '../../api/education-model.js';
import { t } from '../../i18n/locale.js';

export const STATUS_BADGE_STYLES = Object.freeze({
  draft: 'bg-canvas text-ink border-border/70',
  under_review: 'bg-teal-100 text-teal-900 border-teal-200',
  approved: 'bg-success-soft text-success border-emerald-300',
  rejected: 'bg-danger-soft text-red-950 border-red-300',
  deferred: 'bg-warning-soft text-amber-950 border-amber-300',
  in_progress: 'bg-teal-100 text-teal-900 border-teal-300',
  implemented: 'bg-success-soft text-success border-emerald-300',
  outcome_reviewed: 'bg-success-soft text-success border-emerald-400',
});

export const OWNER_PICKER_TEXT = Object.freeze({
  searchLabel: t('Tìm thành viên theo tên'),
  label: t('Người phụ trách'),
  placeholder: t('Chọn người phụ trách'),
  emptyText: t('Không tìm thấy thành viên phù hợp trong tổ chức này.'),
});

// Eight stored states read as five steps; a refused or paused proposal stands outside them.
const STEPS = Object.freeze([
  { label: t('Nháp'), states: ['draft'] },
  { label: t('Chờ duyệt'), states: ['under_review'] },
  { label: t('Đang làm'), states: ['approved', 'in_progress'] },
  { label: t('Chờ đánh giá'), states: ['implemented'] },
  { label: t('Đã xong'), states: ['outcome_reviewed'] },
]);

export function ProposalSteps({ status }) {
  const current = STEPS.findIndex((step) => step.states.includes(status));
  if (current < 0) return null;
  return (
    <ol className="mt-3 flex flex-wrap gap-2 text-xs" aria-label={t('Các bước của đề xuất')}>
      {STEPS.map((step, index) => (
        <li
          key={step.label}
          aria-current={index === current ? 'step' : undefined}
          className={`rounded-full border px-3 py-1 ${index === current ? 'border-teal-700 bg-teal-100 font-bold text-teal-900' : 'border-hairline text-muted'}`}
        >
          {index + 1}. {step.label}{index < current ? ' ✓' : ''}
        </li>
      ))}
    </ol>
  );
}

/** Says in one sentence who acts next. */
export function nextStepText(proposal) {
  const owner = proposal.ownerName || t('Người phụ trách');
  switch (proposal.status) {
    case 'draft': return t('Người soạn hoặc nhân sự phụ trách khóa gửi đề xuất đi duyệt.');
    case 'under_review': return t('Chờ một người không viết và không phụ trách đề xuất duyệt.');
    case 'approved': return t('Chờ {owner} bắt đầu làm.', { owner });
    case 'in_progress': return t('{owner} đang làm và ghi tiến độ.', { owner });
    case 'implemented': return t('Chờ một người khác {owner} đánh giá kết quả.', { owner });
    case 'outcome_reviewed': return t('Đã hoàn tất. Có thể công bố cho người học.');
    case 'deferred': return t('Đang tạm hoãn. Nhân sự phụ trách có thể gửi duyệt lại.');
    case 'rejected': return t('Đề xuất bị từ chối và đã khép lại.');
    default: return PROPOSAL_STATE_LABELS[proposal.status] ?? t('Không xác định');
  }
}
