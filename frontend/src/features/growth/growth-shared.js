import { t } from '../../i18n/locale.js';

export const SKILL_CHECK_DISCLAIMER =
  t('Tự đánh giá kỹ năng chỉ mang tính tham khảo, không phải là chứng chỉ hoặc văn bằng chuyên môn.');

export function makeAttemptKey() {
  return `sc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const GOAL_LEVEL_LABELS = Object.freeze({ explorer: t('Khám phá'), beginner: t('Mới bắt đầu'), intermediate: t('Trung cấp'), advanced: t('Nâng cao') });

export const GOAL_STATUS_LABELS = Object.freeze({ active: t('Đang hoạt động'), completed: t('Hoàn thành'), paused: t('Tạm dừng'), archived: t('Lưu trữ') });

export const SKILL_LEVEL_LABELS = Object.freeze({ beginner: t('Mới bắt đầu'), intermediate: t('Trung cấp'), advanced: t('Nâng cao') });

/** Today in the person's own time zone, in the form date inputs use. */
export function localToday(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/** A plan date may not be moved into the past, but a record that already holds an old one can keep it. */
export const earliestPlanDate = (current) => (current && current < localToday() ? current : localToday());

/** A warning only: the link is still saved. */
export function githubLinkMismatch(evidenceType, url) {
  if (evidenceType !== 'github') return false;
  try { return !/(^|\.)github\.(com|io)$/i.test(new URL(url).hostname); } catch { return false; }
}

export function savedWarnings(result) {
  const texts = {
    DUPLICATE_GOAL: t('Lưu ý: bạn đang có một mục tiêu khác cho cùng vai trò này.'),
    DUPLICATE_EVIDENCE_LINK: t('Lưu ý: liên kết này đã dùng cho một minh chứng khác của bạn.'),
  };
  return (result?.warnings ?? []).map((code) => texts[code]).filter(Boolean).join(' ');
}

export const VERIFICATION_LABELS = Object.freeze({ self_reported: t('Tự khai báo'), assessed: t('Đã tự đánh giá kỹ năng'), verified: t('Đã duyệt minh chứng') });

export const EVIDENCE_TYPE_LABELS = Object.freeze({ github: 'GitHub', portfolio: 'Portfolio', public_demo: t('Bản demo công khai'), external_document: t('Tài liệu bên ngoài') });

export const REVIEW_STATUS_LABELS = Object.freeze({ unreviewed: t('Chưa duyệt'), pending_review: t('Đang chờ duyệt'), needs_revision: t('Cần chỉnh sửa'), approved: t('Đã duyệt'), rejected: t('Đã từ chối') });

export const VISIBILITY_LABELS = Object.freeze({ private: t('Riêng tư'), shared_scoped: t('Chia sẻ trong phạm vi'), org_reviewers: t('Người duyệt trong tổ chức'), public_in_community: t('Công khai cộng đồng') });

export const ROADMAP_STATUS_LABELS = Object.freeze({ not_started: t('Chưa bắt đầu'), in_progress: t('Đang học'), blocked: t('Đang vướng'), completed: t('Hoàn thành'), skipped: t('Bỏ qua') });

export const PRIORITY_LABELS = Object.freeze({ low: t('Thấp'), medium: t('Trung bình'), high: t('Cao') });

export function swappedIds(items, index, direction) {
  const ids = items.map(({ id }) => id);
  const target = index + direction;
  [ids[index], ids[target]] = [ids[target], ids[index]];
  return ids;
}

export const TRACK_LABELS = {
  software_engineering: t('Kỹ thuật phần mềm'),
  ai_data: t('AI & Dữ liệu'),
  cloud_infrastructure: t('Đám mây & Hạ tầng'),
  qa_conditional: t('Kiểm thử chất lượng'),
  cybersecurity_conditional: t('An ninh mạng'),
};
