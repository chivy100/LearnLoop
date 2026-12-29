import { intlLocale, t } from '../../i18n/locale.js';
import { ORG_ROLE_LABELS_VI } from '../../i18n/vi.js';
import { periodLabel } from '../../api/education-model.js';

/** People quote this to each other; the first eight characters are enough to tell their cases apart. */
export const shortCaseRef = (ref) => String(ref ?? '').slice(0, 8).toUpperCase();

export const CASE_STATUS_LABELS = Object.freeze({
  received: t('Đã tiếp nhận'),
  classified: t('Đã phân loại'),
  assigned: t('Đã phân công'),
  in_progress: t('Đang xử lý'),
  responded: t('Đã phản hồi'),
  verified: t('Đã xác nhận xử lý'),
  rejected: t('Đã từ chối'),
  closed: t('Đã đóng'),
});

/** A case that its sender took back before anyone handled it is stored as closed. */
export function caseStatusLabel(item) {
  if (item.withdrawn) return t('Người gửi đã rút');
  return CASE_STATUS_LABELS[item.status] || item.status;
}

/** One line of the case history: step, who took it, when, and why. */
export function caseHistoryLine(entry) {
  let step = CASE_STATUS_LABELS[entry.toStatus] || entry.toStatus;
  if (entry.fromStatus && entry.fromStatus === entry.toStatus) step = entry.toStatus === 'responded' ? t('Bổ sung câu trả lời') : t('Phân công lại');
  else if (entry.fromStatus === 'responded' && entry.toStatus === 'in_progress') step = t('Chưa giải quyết, trao đổi tiếp');
  const role = entry.actorRole === 'learner' ? t('Người gửi')
    : String(entry.actorRole ?? '').split('+').map((code) => ORG_ROLE_LABELS_VI[code]).filter(Boolean).join(', ') || null;
  const actor = entry.actorName && role ? `${entry.actorName} (${role})` : role;
  const when = entry.changedAt
    ? new Date(entry.changedAt).toLocaleDateString(intlLocale())
    : entry.displayPeriodBucket ? periodLabel(entry.displayPeriodBucket) : null;
  return [step, actor, when, entry.reason].filter(Boolean).join(', ');
}
