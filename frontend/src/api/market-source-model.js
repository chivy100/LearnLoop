import { t } from '../i18n/locale.js';
export const MARKET_SOURCE_CRITERIA = Object.freeze([
  ['tos_legal', t('Điều khoản dịch vụ và cơ sở pháp lý')],
  ['geography_vn_eligibility', t('Phù hợp với Việt Nam')],
  ['freshness_cadence', t('Độ mới và tần suất cập nhật')],
  ['valid_records', t('Bản ghi hợp lệ')],
  ['cross_source_deduplication', t('Khử trùng lặp giữa các nguồn')],
  ['field_completeness', t('Độ đầy đủ của trường dữ liệu')],
  ['canonical_role_skill_mapping', t('Ánh xạ vai trò và kỹ năng chuẩn')],
  ['sample_representativeness', t('Tính đại diện của mẫu')],
  ['reliability_provenance', t('Độ tin cậy và nguồn gốc')],
]);

const TRANSITIONS = Object.freeze({
  candidate: ['verified_active', 'hidden', 'archived'],
  verified_active: ['hidden', 'archived'],
  hidden: ['verified_active', 'archived'],
  archived: [],
  rejected: [],
});

export function allowedMarketSourceTransitions(source) {
  let allowed = [...(TRANSITIONS[source?.status] || [])];
  if (['candidate', 'hidden'].includes(source?.status) && !isMarketSourceVettingComplete(source)) {
    allowed = allowed.filter((status) => status !== 'verified_active');
  }
  if (source?.needsAnotherAdminToActivate) {
    allowed = allowed.filter((status) => status !== 'verified_active');
  }
  if (source?.status === 'candidate' && source.rubric?.some((item) => item.criterion === 'tos_legal' && item.result === 'fail')) {
    allowed.push('rejected');
  }
  return allowed;
}

export function isMarketSourceVettingComplete(source) {
  return Object.keys(validateMarketSourceForm(source || {})).length === 0
    && Array.isArray(source?.rubric)
    && source.rubric.every((item) => item.result === 'pass');
}

export function emptyMarketSourceForm() {
  return {
    name: '', sourceKind: '', publisherOwner: '', referenceUrl: '', evidenceReferenceUrl: '',
    geographyScope: '', legalBasis: '', tosAndDataRightsNotes: '',
    rubric: MARKET_SOURCE_CRITERIA.map(([criterion]) => ({ criterion, result: '', notes: '' })),
  };
}

export function validateMarketSourceForm(value) {
  const errors = {};
  for (const field of ['name', 'publisherOwner', 'referenceUrl', 'evidenceReferenceUrl', 'legalBasis', 'tosAndDataRightsNotes']) {
    if (!String(value?.[field] ?? '').trim()) errors[field] = t('Trường này là bắt buộc.');
  }
  for (const field of ['referenceUrl', 'evidenceReferenceUrl']) {
    const raw = String(value?.[field] ?? '').trim();
    if (!raw) continue;
    try {
      const parsed = new URL(raw);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
        errors[field] = t('Dùng địa chỉ HTTP hoặc HTTPS không kèm thông tin đăng nhập.');
      }
    } catch {
      errors[field] = t('Vui lòng nhập địa chỉ HTTP hoặc HTTPS đầy đủ.');
    }
  }
  for (const field of ['sourceKind', 'geographyScope']) {
    if (!value?.[field]) errors[field] = t('Vui lòng chọn một mục.');
  }
  const notes = String(value?.tosAndDataRightsNotes ?? '').trim();
  if (notes && new TextEncoder().encode(notes).byteLength > 65_535) errors.tosAndDataRightsNotes = t('Ghi chú vượt quá giới hạn độ dài cho phép.');
  if (!Array.isArray(value?.rubric) || value.rubric.length !== MARKET_SOURCE_CRITERIA.length) {
    errors.rubric = t('Vui lòng hoàn tất đủ 9 tiêu chí nguồn.');
  } else {
    value.rubric.forEach((item, index) => {
      if (item?.criterion !== MARKET_SOURCE_CRITERIA[index][0] || !['pass', 'fail'].includes(item?.result)) {
        errors.rubric = t('Vui lòng chọn Đạt hoặc Không đạt cho cả 9 tiêu chí.');
      }
      if (String(item?.notes ?? '').length > 2000) errors[`rubric.${index}.notes`] = t('Ghi chú tối đa 2000 ký tự.');
      if (item?.result === 'fail' && !String(item.notes ?? '').trim()) errors[`rubric.${index}.notes`] = t('Vui lòng giải thích từng tiêu chí không đạt.');
    });
  }
  return errors;
}
