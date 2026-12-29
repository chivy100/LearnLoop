import { intlLocale, t } from '../../i18n/locale.js';
import { Globe, Lock, ShieldCheck } from 'lucide-react';
import { formatWorkspaceName } from '../../components/ui/display-hygiene.js';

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
  deleted_by_author: t('Tác giả đã xóa'),
});

export const GROUP_ROLE_LABELS = Object.freeze({
  group_owner: t('Chủ nhóm'),
  group_moderator: t('Điều phối viên'),
  member: t('Thành viên'),
});

export const MODERATION_DECISION_LABELS = Object.freeze({
  hide_content: t('Ẩn nội dung'),
  remove_content: t('Gỡ bỏ'),
  restore_content: t('Khôi phục'),
  warn_author: t('Cảnh báo'),
  dismiss_report: t('Bỏ qua báo cáo'),
  escalate_to_platform: t('Chuyển lên cấp nền tảng'),
});

export const VISIBILITY_META = Object.freeze({
  public: { label: t('Công khai'), icon: Globe },
  restricted: { label: t('Cần duyệt'), icon: Lock },
  org_restricted: { label: t('Nội bộ tổ chức'), icon: ShieldCheck },
});

/** Who can see the group. The server sends the organization name only to people of that organization. */
export function visibilityLabel(group) {
  if (group?.visibility === 'org_restricted' && group.organizationName) return t('Nội bộ của {organization}', { organization: formatWorkspaceName(group.organizationName) });
  return (VISIBILITY_META[group?.visibility] ?? VISIBILITY_META.public).label;
}

export const isSameNameRefusal = (error) => error?.response?.data?.error?.code === 'GROUP_NAME_IN_USE';

export function formatTimestamp(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(intlLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** A group's discussion opens for its members, and for anyone when the group is public. */
export const mayOpenGroup = (group) => group.visibility === 'public'
  || Boolean(group.viewerRoleCode || (group.membershipStatus === 'active' && group.roleCode));
