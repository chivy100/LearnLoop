import { t } from '../i18n/locale.js';

export const AUDIENCE_SCOPES = Object.freeze([
  'public_in_group',
  'private_to_recipient',
  'anonymous_mode',
]);

export const AUDIENCE_RANK = Object.freeze({
  public_in_group: 0,
  private_to_recipient: 1,
  anonymous_mode: 2,
});

export const AUDIENCE_LABELS = Object.freeze({
  public_in_group: t('Công khai trong nhóm'),
  private_to_recipient: t('Riêng tư tới người nhận'),
  anonymous_mode: t('Chế độ ẩn danh'),
});

export const MIN_REASON_LENGTH = 20;
export const MAX_REASON_LENGTH = 500;
export const MAX_APPROVAL_REF_LENGTH = 128;

const CASE_REF_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL_CHARS_PATTERN = /[\u0000-\u001F\u007F]/u;

export function isValidCaseRef(value) {
  return typeof value === 'string' && CASE_REF_UUID_PATTERN.test(value.trim());
}

export function normalizeCaseRef(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function isValidAudienceScope(value) {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(AUDIENCE_RANK, value);
}

export function isAudienceNarrowing(currentAudience, targetAudience) {
  if (!isValidAudienceScope(currentAudience) || !isValidAudienceScope(targetAudience)) return false;
  return AUDIENCE_RANK[targetAudience] > AUDIENCE_RANK[currentAudience];
}

export function getAllowedNarrowingTargets(currentAudience = null) {
  if (!isValidAudienceScope(currentAudience)) {
    return [...AUDIENCE_SCOPES];
  }
  const currentRank = AUDIENCE_RANK[currentAudience];
  return AUDIENCE_SCOPES.filter((scope) => AUDIENCE_RANK[scope] > currentRank);
}

function validateReason(rawReason) {
  if (typeof rawReason !== 'string') return t('Vui lòng nhập lý do từ {min} đến {max} ký tự.', { min: MIN_REASON_LENGTH, max: MAX_REASON_LENGTH });
  const trimmed = rawReason.trim();
  const length = [...trimmed].length;
  if (length < MIN_REASON_LENGTH) return t('Lý do cần ít nhất {min} ký tự.', { min: MIN_REASON_LENGTH });
  if (length > MAX_REASON_LENGTH) return t('Lý do tối đa {max} ký tự.', { max: MAX_REASON_LENGTH });
  if (CONTROL_CHARS_PATTERN.test(trimmed)) return t('Lý do không được chứa ký tự điều khiển.');
  return null;
}

function validatePassword(rawPassword) {
  if (typeof rawPassword !== 'string' || rawPassword.length === 0) return t('Vui lòng nhập mật khẩu hiện tại để xác nhận thao tác.');
  if (rawPassword.length > 1024) return t('Mật khẩu hiện tại dài quá giới hạn hỗ trợ.');
  return null;
}

export function validateExceptionalAccessForm({ caseRef, approvalRef, reason, currentPassword } = {}) {
  const errors = {};
  const normalizedRef = normalizeCaseRef(caseRef);
  if (!CASE_REF_UUID_PATTERN.test(normalizedRef)) {
    errors.caseRef = t('Vui lòng nhập mã trường hợp hỗ trợ (UUID) hợp lệ.');
  }

  const trimmedApprovalRef = typeof approvalRef === 'string' ? approvalRef.trim() : '';
  if (!trimmedApprovalRef) {
    errors.approvalRef = t('Vui lòng nhập mã phê duyệt dùng một lần.');
  } else if (trimmedApprovalRef.length > MAX_APPROVAL_REF_LENGTH) {
    errors.approvalRef = t('Mã phê duyệt tối đa {max} ký tự.', { max: MAX_APPROVAL_REF_LENGTH });
  } else if (CONTROL_CHARS_PATTERN.test(trimmedApprovalRef)) {
    errors.approvalRef = t('Mã phê duyệt không được chứa ký tự điều khiển.');
  }

  const reasonError = validateReason(reason);
  if (reasonError) errors.reason = reasonError;

  const passwordError = validatePassword(currentPassword);
  if (passwordError) errors.currentPassword = passwordError;

  const valid = Object.keys(errors).length === 0;
  return {
    valid,
    errors,
    payload: valid
      ? {
          caseRef: normalizedRef,
          body: {
            approvalRef: trimmedApprovalRef,
            reason: reason.trim(),
            currentPassword,
          },
        }
      : null,
  };
}

export function validateAudienceNarrowingForm({
  caseRef,
  targetAudience,
  reason,
  currentPassword,
  currentAudience = null,
} = {}) {
  const errors = {};
  const normalizedRef = normalizeCaseRef(caseRef);
  if (!CASE_REF_UUID_PATTERN.test(normalizedRef)) {
    errors.caseRef = t('Vui lòng nhập mã trường hợp hỗ trợ (UUID) hợp lệ.');
  }

  if (!isValidAudienceScope(targetAudience)) {
    errors.targetAudience = t('Vui lòng chọn phạm vi hiển thị đích hợp lệ.');
  } else if (currentAudience !== null && isValidAudienceScope(currentAudience)) {
    if (AUDIENCE_RANK[targetAudience] < AUDIENCE_RANK[currentAudience]) {
      errors.targetAudience = t('Không thể mở rộng phạm vi hiển thị.');
    } else if (AUDIENCE_RANK[targetAudience] === AUDIENCE_RANK[currentAudience]) {
      errors.targetAudience = t('Vui lòng chọn phạm vi hẹp hơn thiết lập hiện tại.');
    }
  }

  const reasonError = validateReason(reason);
  if (reasonError) errors.reason = reasonError;

  const passwordError = validatePassword(currentPassword);
  if (passwordError) errors.currentPassword = passwordError;

  const valid = Object.keys(errors).length === 0;
  return {
    valid,
    errors,
    payload: valid
      ? {
          caseRef: normalizedRef,
          body: {
            targetAudience,
            reason: reason.trim(),
            currentPassword,
          },
        }
      : null,
  };
}

const ERROR_COPY = Object.freeze({
  APPROVAL_STORE_NOT_CONFIGURED: t('Chưa thể truy xuất danh tính ngoại lệ vì chưa cấu hình kho xác minh phê duyệt (503).'),
  APPROVAL_REF_ALREADY_USED: t('Mã phê duyệt này đã được sử dụng và không thể dùng lại.'),
  APPROVAL_REF_CONTEXT_MISMATCH: t('Mã phê duyệt này không khớp với trường hợp hoặc người thực hiện.'),
  APPROVAL_REF_INVALID_OR_EXPIRED: t('Mã phê duyệt này không hợp lệ hoặc đã hết hạn.'),
  AUDIENCE_WIDENING_FORBIDDEN: t('Không thể mở rộng phạm vi hiển thị. Chỉ được thu hẹp.'),
  AUDIENCE_NARROWING_REQUIRES_RECIPIENT: t('Không thể thu hẹp trường hợp này vì chưa có người nhận đích.'),
  INVALID_STATE_TRANSITION: t('Trường hợp này đã dùng phạm vi hiển thị được chọn.'),
  STEP_UP_REQUIRED: t('Xác nhận mật khẩu không thành công. Vui lòng nhập lại mật khẩu hiện tại.'),
  FORBIDDEN: t('Chỉ Quản trị viên nền tảng đang hoạt động mới được thực hiện thao tác hỗ trợ ngoại lệ.'),
  RESOURCE_NOT_FOUND: t('Không tìm thấy trường hợp hỗ trợ.'),
  VALIDATION_ERROR: t('Vui lòng kiểm tra các trường được đánh dấu rồi thử lại.'),
});

export function describeExceptionalAccessError(error) {
  const code = error?.response?.data?.error?.code || error?.code || null;
  const status = error?.response?.status ?? error?.statusCode ?? null;
  const message = (code && ERROR_COPY[code])
    ? ERROR_COPY[code]
    : (!error?.response ? t('Không thể kết nối đến LearnLoop. Vui lòng kiểm tra mạng và thử lại.') : t('Không thể hoàn tất thao tác.'));
  return {
    code,
    status,
    message,
    isStoreUnavailable: code === 'APPROVAL_STORE_NOT_CONFIGURED' || status === 503,
  };
}

export function formatIdentityRevealDto(dto) {
  if (!dto || typeof dto !== 'object') return null;
  const sender = dto.sender && typeof dto.sender === 'object'
    ? {
        publicId: typeof dto.sender.publicId === 'string' ? dto.sender.publicId : null,
        displayName: typeof dto.sender.displayName === 'string' ? dto.sender.displayName : null,
        email: typeof dto.sender.email === 'string' ? dto.sender.email : null,
        status: typeof dto.sender.status === 'string' ? dto.sender.status : null,
      }
    : null;
  return {
    caseRef: typeof dto.caseRef === 'string' ? dto.caseRef : '',
    linkageStatus: dto.linkageStatus === 'active' ? 'active' : 'unlinked',
    sender,
  };
}

export function hasPlatformAdminRole(platformRoles) {
  if (!Array.isArray(platformRoles)) return false;
  return platformRoles.some((role) => String(role).toLowerCase() === 'platform_admin');
}
