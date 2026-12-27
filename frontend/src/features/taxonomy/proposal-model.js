import { t } from '../../i18n/locale.js';

export const TRACK_LABELS = Object.freeze({
  software_engineering: t('Kỹ thuật phần mềm'),
  ai_data: t('AI & Dữ liệu'),
  cloud_infrastructure: t('Đám mây & Hạ tầng'),
  qa_conditional: t('Kiểm thử chất lượng'),
  cybersecurity_conditional: t('An ninh mạng'),
});
export const OPEN_TRACKS = Object.freeze(['software_engineering', 'ai_data', 'cloud_infrastructure']);
export const TIER_LABELS = Object.freeze({ core_required: t('Cốt lõi'), nice_to_have: t('Khuyến nghị') });

export const CHANGE_LABELS = Object.freeze({
  new_skill: t('Kỹ năng mới'),
  new_role: t('Vai trò mới'),
  alias_to_skill: t('Tên gọi thay thế'),
  edit_role: t('Sửa vai trò'),
  edit_skill: t('Sửa kỹ năng'),
  retire_role: t('Ngừng dùng vai trò'),
  retire_skill: t('Ngừng dùng kỹ năng'),
  restore_role: t('Bật lại vai trò'),
  restore_skill: t('Bật lại kỹ năng'),
  remove_alias: t('Xóa tên gọi thay thế'),
  add_requirement: t('Thêm yêu cầu vai trò – kỹ năng'),
  remove_requirement: t('Xóa yêu cầu vai trò – kỹ năng'),
});

export const DECISION_LABELS = Object.freeze({
  pending_human_review: t('Chờ duyệt'),
  approved: t('Đã phê duyệt'),
  rejected: t('Đã từ chối'),
  withdrawn: t('Đã rút lại'),
});

/** What would change, in words a reviewer can check without opening another screen. */
export function describeChange({ proposalKind, change = {}, targetSkillName, targetRoleName }) {
  const code = change.code ? t('mã {code}', { code: change.code }) : t('mã tạo từ tên');
  switch (proposalKind) {
    case 'new_skill': return [code, change.category && t('danh mục {category}', { category: change.category })].filter(Boolean).join(' · ');
    case 'new_role': return [code, TRACK_LABELS[change.domainTrack] ?? t('người duyệt chọn nhóm ngành')].join(' · ');
    case 'alias_to_skill': return t('Gắn vào kỹ năng {skill}', { skill: targetSkillName ?? '—' });
    case 'edit_role': return t('Thành: {name} · {detail}', { name: change.name, detail: TRACK_LABELS[change.domainTrack] ?? '—' });
    case 'edit_skill': return t('Thành: {name} · {detail}', { name: change.name, detail: change.category || t('CNTT tổng quát') });
    case 'retire_role':
    case 'retire_skill': return change.replacementName ? t('Thay bằng {name}', { name: change.replacementName }) : t('Không có mục thay thế');
    case 'remove_alias': return t('Đang gắn với kỹ năng {skill}', { skill: targetSkillName ?? '—' });
    case 'add_requirement': return t('Mức độ {tier}, trọng số {weight}%', { tier: TIER_LABELS[change.importanceTier] ?? '—', weight: change.weightPct });
    case 'remove_requirement': return `${targetRoleName ?? '—'} – ${targetSkillName ?? '—'}`;
    default: return '';
  }
}

const EXISTING_NAME = Object.freeze({
  SKILL: (name) => t('Đã có trong danh mục: kỹ năng “{name}”.', { name }),
  SKILL_RETIRED: (name) => t('Kỹ năng “{name}” đang ngừng dùng. Hãy đề xuất bật lại thay vì thêm mới.', { name }),
  ALIAS: (name) => t('Đây đã là tên gọi khác của kỹ năng “{name}”.', { name }),
  ROLE: (name) => t('Đã có trong danh mục: vai trò “{name}”.', { name }),
  ROLE_RETIRED: (name) => t('Vai trò “{name}” đang ngừng dùng. Hãy đề xuất bật lại thay vì thêm mới.', { name }),
  CODE: (name) => t('Mã này đang thuộc về “{name}”.', { name }),
  REQUIREMENT: (name) => t('Đã có yêu cầu: {name}.', { name }),
});

/** The sentence for a refused proposal that says where the name is already used; null for other errors. */
export function existingTermMessage(error) {
  const body = error?.response?.data?.error;
  const detail = body?.code === 'TAXONOMY_TERM_EXISTS' ? body.details?.[0] : null;
  return detail ? EXISTING_NAME[detail.issue]?.(detail.message) ?? null : null;
}

/** For the search box: capitals and accents do not matter while looking something up. */
export function matchesSearch(search, ...texts) {
  const fold = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/gu, '').replace(/đ/giu, 'd').toLowerCase();
  const wanted = fold(search).trim();
  return !wanted || texts.some((value) => fold(value).includes(wanted));
}
