import { t } from '../../i18n/locale.js';

// Only the internal marker of fixtures: a person may really be called Demo or Sample.
const PLACEHOLDER_NAME_PATTERNS = [/\bSYNTHETIC_DEMO\b/iu];

const PLACEHOLDER_WORKSPACE_MAP = new Map([
  ['sample learning group', t('Không gian học tập minh họa')],
  ['sample college', t('Đơn vị đào tạo minh họa')],
  ['sample organization admin context', t('Tổ chức quản trị minh họa')],
  ['demo tech academy (active)', t('Học viện Công nghệ (Minh họa)')],
  ['demo tech academy (suspended)', t('Học viện Công nghệ (Đang tạm khóa)')],
]);

/**
 * User-facing provenance labels (never exposes internal enums/technical tokens).
 */
export const PROVENANCE_LABELS = Object.freeze({
  LIVE_BACKEND_DATABASE: t('Dữ liệu thực tế'),
  SYNTHETIC_DEMO_DATABASE: t('Dữ liệu minh họa'),
  CSV_IMPORTED: t('Dữ liệu nhập từ tệp'),
  MOCK_FIXTURE: t('Dữ liệu mẫu phát triển'),
  STATIC_CONTENT: t('Nội dung hướng dẫn'),
  DETERMINISTIC_DERIVED: t('Phân tích tự động theo quy tắc'),
  AI_GENERATED: t('Phân tích bằng AI'),
  EMPTY_STATE: t('Chưa có dữ liệu'),
  UNVERIFIED: t('Nguồn dữ liệu chưa được xác minh'),
});

export function isPlaceholderDisplayName(name) {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) return true;
  return PLACEHOLDER_NAME_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * Greeting without a comma after "Xin chào".
 * Falls back to a natural neutral greeting when the name is a placeholder/synthetic fixture.
 */
export function formatUserGreeting(displayName) {
  const trimmed = typeof displayName === 'string' ? displayName.trim() : '';
  if (isPlaceholderDisplayName(trimmed)) {
    return t('Chào mừng bạn trở lại');
  }
  return t('Xin chào {trimmed}', { trimmed });
}

export function formatUserBadgeName(displayName) {
  const trimmed = typeof displayName === 'string' ? displayName.trim() : '';
  if (isPlaceholderDisplayName(trimmed)) {
    return t('Tài khoản của bạn');
  }
  return trimmed;
}

/**
 * Replaces known sample/placeholder workspace names with natural Vietnamese labels,
 * while preserving genuine organization names intact.
 */
export function formatWorkspaceName(name) {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) return t('Không gian làm việc');
  const mapped = PLACEHOLDER_WORKSPACE_MAP.get(trimmed.toLowerCase());
  if (mapped) return mapped;
  if (/\bSYNTHETIC_DEMO\b/iu.test(trimmed)) {
    return trimmed.replace(/\(?\s*SYNTHETIC_DEMO\s*\)?/giu, '').trim() || t('Không gian minh họa');
  }
  return trimmed;
}

/**
 * Strips raw synthetic tags from display titles (keep provenance shown cleanly via ProvenanceBadge).
 */
export function cleanSyntheticTitle(title) {
  const trimmed = typeof title === 'string' ? title.trim() : '';
  if (!trimmed) return '';
  const hadLeadingPrefix = /^(DEMO\s|SYNTHETIC_DEMO\b|\(\s*SYNTHETIC_DEMO\s*\)|\(\s*sample\s*\))/u.test(trimmed);
  const cleaned = trimmed
    .replace(/\s*\(\s*SYNTHETIC_DEMO\s*\)/giu, '')
    .replace(/\s*\(\s*sample\s*\)/giu, '')
    // Upper case only: it is the fixture tag, while "Demo" can be part of a real name.
    .replace(/^DEMO\s+/u, '')
    .replace(/\bSYNTHETIC_DEMO\b/giu, '')
    .replace(/^\s*[:\-–—·]\s*/u, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (hadLeadingPrefix && cleaned && /^[a-zà-ỹ]/u.test(cleaned)) {
    return `${cleaned[0].toLocaleUpperCase('vi-VN')}${cleaned.slice(1)}`;
  }
  return cleaned;
}

export function getInitials(name, fallback = 'LL') {
  const cleaned = cleanSyntheticTitle(name || '');
  if (!cleaned) return fallback;
  const parts = cleaned.split(/\s+/u).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Detects genuine network / backend-unavailable failures (including Vite proxy 502/503/504 without JSON error envelope).
 */
export function isBackendConnectionError(error) {
  if (!error || typeof error === 'string') return false;
  if (error.code === 'ERR_CANCELED' || error.name === 'CanceledError') return false;
  if (!error.response) return true;
  const status = error.response?.status;
  const hasCanonicalCode = Boolean(error.response?.data?.error?.code);
  const hasErrorPayload = Boolean(error.response?.data?.error);
  return (status === 500 || status === 502 || status === 503 || status === 504) && !hasCanonicalCode && !hasErrorPayload;
}

// Refusals that a reload can clear up; every other one is final until somebody changes the access.
const RETRYABLE_REFUSALS = new Set(['ROLE_CONTEXT_STALE', 'CSRF_HEADER_MISSING', 'CSRF_ORIGIN_MISMATCH']);

/** True when asking again gives the same answer: the person has no access, or the item is not there. */
export function isFinalRefusal(error) {
  return [403, 404, 410].includes(error?.response?.status) && !RETRYABLE_REFUSALS.has(error.response.data?.error?.code);
}

/** True when what was sent has to change first, so neither trying again nor leaving the page helps. */
export function isInputRefusal(error) {
  return [400, 422].includes(error?.response?.status) || /^DUPLICATE_|_EXISTS$/u.test(error?.response?.data?.error?.code ?? '');
}
