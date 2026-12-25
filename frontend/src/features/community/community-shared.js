import { intlLocale, t } from '../../i18n/locale.js';
import { Globe, Lock, ShieldCheck } from 'lucide-react';

export const CHARTER = [
  t('Tôn trọng con người, trao đổi dựa trên lập luận thay vì công kích cá nhân.'),
  t('Đưa ra góp ý mang tính xây dựng, cụ thể và dễ áp dụng.'),
  t('Bảo vệ quyền riêng tư và thông tin cá nhân của thành viên.'),
  t('Không quấy rối, đe dọa, lạm dụng hoặc đăng nội dung rác trong nhóm.'),
];

export const REACTION_LABELS = Object.freeze({
  LIKE: t('Thích'),
  HELPFUL: t('Hữu ích'),
  INSIGHTFUL: t('Sâu sắc'),
  THANKS: t('Cảm ơn'),
});

// The Backend accepts lowercase category codes only, so the report form offers a fixed set.
export const REPORT_REASON_LABELS = Object.freeze({
  spam: t('Nội dung rác'),
  harassment: t('Quấy rối, công kích cá nhân'),
  inappropriate: t('Nội dung không phù hợp'),
  off_topic: t('Lạc chủ đề'),
  privacy: t('Lộ thông tin cá nhân'),
  other: t('Lý do khác'),
});

export const CONTENT_STATUS_LABELS = Object.freeze({
  visible: t('Đang hiển thị'),
  hidden: t('Đã ẩn'),
  removed: t('Đã gỡ'),
  hidden_by_mod: t('Đã ẩn'),
  removed_by_mod: t('Đã gỡ'),
});

export const VISIBILITY_META = Object.freeze({
  public: { label: t('Công khai'), icon: Globe },
  restricted: { label: t('Cần duyệt'), icon: Lock },
  org_restricted: { label: t('Nội bộ tổ chức'), icon: ShieldCheck },
});

export function formatTimestamp(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(intlLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' });
}
