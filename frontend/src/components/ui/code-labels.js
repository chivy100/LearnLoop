import { t } from '../../i18n/locale.js';

// The API answers with stable codes; screens show these words for them in the chosen language.
export const SOURCE_KIND_LABELS = Object.freeze({ real: t('Dữ liệu thực tế'), synthetic: t('Dữ liệu minh họa') });
export const ROLE_GRANT_LABELS = Object.freeze({ active: t('Đang hoạt động'), revoked: t('Đã thu hồi') });
export const PROPOSAL_KIND_LABELS = Object.freeze({ new_skill: t('Kỹ năng mới'), new_role: t('Vai trò mới'), alias_to_skill: t('Tên gọi thay thế') });
export const PROPOSAL_ORIGIN_LABELS = Object.freeze({ manual: t('Nhập tay'), import: t('Từ tệp nhập'), ai_uc_01: t('Gợi ý từ AI') });
export const SUGGESTED_ACTION_LABELS = Object.freeze({
  MAP_ALIAS: t('Gộp thành tên gọi thay thế'),
  NEW_CANONICAL_IT: t('Thêm mục mới vào từ điển'),
  OUT_OF_IT_SCOPE: t('Ngoài phạm vi CNTT'),
});
export const SUGGESTION_EXPLANATIONS = Object.freeze({
  MAP_ALIAS: t('Từ này trùng nghĩa với một mục đã có trong từ điển. Người duyệt cần xác nhận.'),
  NEW_CANONICAL_IT: t('Chưa có mục nào tương đương trong từ điển. Người duyệt cần xác nhận.'),
  OUT_OF_IT_SCOPE: t('Từ này quá chung hoặc không thuộc lĩnh vực CNTT.'),
});
export const IT_DOMAIN_LABELS = Object.freeze({
  SE: t('Kỹ thuật phần mềm'),
  AI_DATA: t('AI và dữ liệu'),
  CLOUD: t('Đám mây và hạ tầng'),
  CYBER_QA: t('An ninh mạng và kiểm thử'),
  IT: t('Công nghệ thông tin'),
  NON_IT: t('Ngoài CNTT'),
});
export const CONFIDENCE_TIER_LABELS = Object.freeze({ HIGH: t('Độ tin cậy cao'), MEDIUM: t('Độ tin cậy trung bình'), LOW: t('Độ tin cậy thấp') });

// Publishers are names, not words to translate; older syncs stored them as lowercase keys.
const PUBLISHER_NAMES = Object.freeze({ arbeitnow: 'Arbeitnow', esco: 'ESCO', jobicy: 'Jobicy', remotive: 'Remotive', worldbank: 'World Bank' });
export const publisherName = (value) => PUBLISHER_NAMES[value] ?? value;
