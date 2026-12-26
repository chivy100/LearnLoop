/**
 * Pure domain model & validators for Education Intelligence.
 * ZERO external npm imports so all rules are unit-testable with plain Node (`node --test`).
 */
import { GLOSSARY_VI, PROPOSAL_STATUS_VI, YSWD_STATUS_VI } from '../i18n/vi.js';
import { t } from '../i18n/locale.js';

export const MIN_DISTINCT_CONTRIBUTORS = 10;

export const SUPPRESSION_STATES = Object.freeze({
  VISIBLE: 'visible',
  PRIMARY: 'primary_suppressed',
  COMPLEMENTARY: 'complementary_suppressed',
});

export const REPORT_CODES = Object.freeze({
  COHORT_PULSE_CONFIDENCE: 'COHORT_PULSE_CONFIDENCE',
  COHORT_PULSE_DIFFICULTY: 'COHORT_PULSE_DIFFICULTY',
  COHORT_FEEDBACK_TOPICS: 'COHORT_FEEDBACK_TOPICS',
  ORG_COMPARABLE_COHORT_PULSE: 'ORG_COMPARABLE_COHORT_PULSE',
});

export const REPORT_CATALOGUE = Object.freeze({
  [REPORT_CODES.COHORT_PULSE_CONFIDENCE]: Object.freeze({
    code: REPORT_CODES.COHORT_PULSE_CONFIDENCE,
    label: t('Mức độ tự tin theo nhóm'),
    description: t('Điểm tự tin trung bình (1–5) của người học trong các kỳ đã chốt.'),
    allowedRoles: Object.freeze(['instructor', 'org_admin']),
    employerEligible: false,
    employerAllowedFields: Object.freeze([]),
    allowedFields: Object.freeze(['meanConfidence', 'responseCount', 'distribution']),
    granularity: 'cohort',
  }),
  [REPORT_CODES.COHORT_PULSE_DIFFICULTY]: Object.freeze({
    code: REPORT_CODES.COHORT_PULSE_DIFFICULTY,
    label: t('Mức độ khó khăn theo nhóm'),
    description: t('Tỷ lệ phản hồi ghi nhận khó khăn cao (mức 4–5) trong kỳ đã chốt.'),
    allowedRoles: Object.freeze(['instructor', 'org_admin']),
    employerEligible: false,
    employerAllowedFields: Object.freeze([]),
    allowedFields: Object.freeze(['difficultyRate', 'responseCount', 'distribution']),
    granularity: 'cohort',
  }),
  [REPORT_CODES.COHORT_FEEDBACK_TOPICS]: Object.freeze({
    code: REPORT_CODES.COHORT_FEEDBACK_TOPICS,
    label: t('Chủ đề phản hồi theo nhóm'),
    description: t('Tỷ trọng chủ đề phản hồi tổng hợp đáp ứng ngưỡng riêng tư N ≥ 10.'),
    allowedRoles: Object.freeze(['instructor', 'org_admin']),
    employerEligible: false,
    employerAllowedFields: Object.freeze([]),
    allowedFields: Object.freeze(['topicCode', 'topicLabel', 'sharePct']),
    granularity: 'cohort',
  }),
  [REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE]: Object.freeze({
    code: REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE,
    label: t('So sánh mức tự tin giữa các nhóm'),
    description: t('Chỉ số tổng hợp đã duyệt dành cho đối tác tuyển dụng ở chế độ chỉ đọc.'),
    allowedRoles: Object.freeze(['instructor', 'org_admin', 'employer']),
    employerEligible: true,
    employerAllowedFields: Object.freeze(['cohortPoolLabel', 'meanConfidence', 'difficultyRate']),
    allowedFields: Object.freeze(['cohortPoolLabel', 'meanConfidence', 'difficultyRate', 'cohortCount']),
    granularity: 'org_comparable',
  }),
});

export const REPORT_ALLOWLIST = Object.freeze(Object.keys(REPORT_CATALOGUE));

export const FORBIDDEN_RANGE_KEYS = Object.freeze([
  'dateFrom',
  'dateTo',
  'from',
  'to',
  'startDate',
  'endDate',
  'dateRange',
  'customRange',
  'window',
  'since',
  'until',
]);

const FORBIDDEN_RANGE_KEY_SET = new Set(FORBIDDEN_RANGE_KEYS);
const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const QUARTER_PATTERN = /^(\d{4})-Q([1-4])$/;
const ISO_WEEK_PATTERN = /^(\d{4})-W(0[1-9]|[1-4]\d|5[0-3])$/;
const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;

export function isoWeeksInYear(year) {
  const jan1Day = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const dec31Day = new Date(Date.UTC(year, 11, 31)).getUTCDay();
  return jan1Day === 4 || dec31Day === 4 ? 53 : 52;
}

function isoWeekStartUtc(year, week) {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4IsoDay = (jan4.getUTCDay() + 6) % 7;
  const week1MondayMs = jan4.getTime() - jan4IsoDay * 86_400_000;
  return week1MondayMs + (week - 1) * 7 * 86_400_000;
}

function getIsoWeekParts(utcDate) {
  const target = new Date(Date.UTC(utcDate.getUTCFullYear(), utcDate.getUTCMonth(), utcDate.getUTCDate()));
  const dayNr = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNr + 3);
  const isoYear = target.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(isoYear, 0, 4));
  const firstDayNr = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNr + 3);
  const week = 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 86_400_000));
  return { isoYear, week };
}

export function assertDisjointPeriodQuery(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) {
    return Object.freeze({
      valid: false,
      errorCode: 'VALIDATION_ERROR',
      forbiddenKey: null,
      message: t('Bộ lọc báo cáo không hợp lệ.'),
    });
  }
  for (const key of Object.keys(query)) {
    if (FORBIDDEN_RANGE_KEY_SET.has(key)) {
      return Object.freeze({
        valid: false,
        errorCode: 'CUSTOM_DATE_RANGE_FORBIDDEN',
        forbiddenKey: key,
        message: t('Báo cáo không nhận khoảng ngày tự chọn. Hãy chọn một kỳ cố định.'),
      });
    }
  }
  return Object.freeze({ valid: true, errorCode: null, forbiddenKey: null, message: null });
}

export function validatePeriodBucket(
  periodBucket,
  { now = new Date(), requireFinalized = true } = {},
) {
  if (typeof periodBucket !== 'string' || periodBucket.trim() === '') {
    return Object.freeze({
      valid: false,
      key: null,
      bucketType: null,
      year: null,
      startUtc: null,
      endUtc: null,
      finalized: false,
      errorCode: 'INVALID_PERIOD_BUCKET',
      message: t('Kỳ báo cáo phải có dạng YYYY-MM, YYYY-Q1..Q4 hoặc YYYY-W01..53.'),
    });
  }

  const normalized = periodBucket.trim();
  let bucketType = null;
  let year = 0;
  let startUtc = 0;
  let endUtc = 0;

  let match = MONTH_PATTERN.exec(normalized);
  if (match) {
    year = Number(match[1]);
    const month = Number(match[2]);
    if (year < 2000 || year > 2100) {
      return Object.freeze({
        valid: false,
        key: normalized,
        bucketType: 'month',
        year,
        startUtc: null,
        endUtc: null,
        finalized: false,
        errorCode: 'INVALID_PERIOD_BUCKET',
        message: t('Năm của kỳ báo cáo phải từ 2000 đến 2100.'),
      });
    }
    bucketType = 'month';
    startUtc = Date.UTC(year, month - 1, 1, 0, 0, 0, 0);
    endUtc = Date.UTC(year, month, 1, 0, 0, 0, 0);
  } else if ((match = QUARTER_PATTERN.exec(normalized))) {
    year = Number(match[1]);
    const quarter = Number(match[2]);
    if (year < 2000 || year > 2100) {
      return Object.freeze({
        valid: false,
        key: normalized,
        bucketType: 'quarter',
        year,
        startUtc: null,
        endUtc: null,
        finalized: false,
        errorCode: 'INVALID_PERIOD_BUCKET',
        message: t('Năm của kỳ báo cáo phải từ 2000 đến 2100.'),
      });
    }
    bucketType = 'quarter';
    startUtc = Date.UTC(year, (quarter - 1) * 3, 1, 0, 0, 0, 0);
    endUtc = Date.UTC(year, quarter * 3, 1, 0, 0, 0, 0);
  } else if ((match = ISO_WEEK_PATTERN.exec(normalized))) {
    year = Number(match[1]);
    const week = Number(match[2]);
    if (year < 2000 || year > 2100) {
      return Object.freeze({
        valid: false,
        key: normalized,
        bucketType: 'week',
        year,
        startUtc: null,
        endUtc: null,
        finalized: false,
        errorCode: 'INVALID_PERIOD_BUCKET',
        message: t('Năm của kỳ báo cáo phải từ 2000 đến 2100.'),
      });
    }
    const maxWeeks = isoWeeksInYear(year);
    if (week > maxWeeks) {
      return Object.freeze({
        valid: false,
        key: normalized,
        bucketType: 'week',
        year,
        startUtc: null,
        endUtc: null,
        finalized: false,
        errorCode: 'INVALID_PERIOD_BUCKET',
        message: t('Năm {year} chỉ có {weeks} tuần.', { year, weeks: maxWeeks }),
      });
    }
    bucketType = 'week';
    startUtc = isoWeekStartUtc(year, week);
    endUtc = startUtc + 7 * 86_400_000;
  } else {
    return Object.freeze({
      valid: false,
      key: normalized,
      bucketType: null,
      year: null,
      startUtc: null,
      endUtc: null,
      finalized: false,
      errorCode: 'INVALID_PERIOD_BUCKET',
      message: t('Kỳ báo cáo phải có dạng YYYY-MM, YYYY-Q1..Q4 hoặc YYYY-W01..53.'),
    });
  }

  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const finalized = Number.isFinite(nowMs) && endUtc <= nowMs;

  if (requireFinalized && !finalized) {
    return Object.freeze({
      valid: false,
      key: normalized,
      bucketType,
      year,
      startUtc,
      endUtc,
      finalized: false,
      errorCode: 'PERIOD_BUCKET_NOT_FINALIZED',
      message: t('Chỉ xem được kỳ đã kết thúc.'),
    });
  }

  return Object.freeze({
    valid: true,
    key: normalized,
    bucketType,
    year,
    startUtc,
    endUtc,
    finalized,
    errorCode: null,
    message: null,
  });
}

export function getRecentFinalizedPeriodBuckets({ now = new Date(), count = 6 } = {}) {
  const ref = now instanceof Date ? now : new Date(now);
  const options = [];

  for (let i = 1; i <= count; i += 1) {
    const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - i, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    if (validatePeriodBucket(key, { now: ref, requireFinalized: true }).valid) {
      options.push({ key, bucketType: 'month', label: t('{key} (Tháng)', { key }) });
    }
  }

  const currentQuarter = Math.floor(ref.getUTCMonth() / 3);
  for (let i = 1; i <= 4; i += 1) {
    const totalQ = ref.getUTCFullYear() * 4 + currentQuarter - i;
    const qYear = Math.floor(totalQ / 4);
    const qNum = (totalQ % 4) + 1;
    const key = `${qYear}-Q${qNum}`;
    if (validatePeriodBucket(key, { now: ref, requireFinalized: true }).valid) {
      options.push({ key, bucketType: 'quarter', label: t('{key} (Quý)', { key }) });
    }
  }

  const lastWeekDate = new Date(ref.getTime() - 7 * 86_400_000);
  const { isoYear, week } = getIsoWeekParts(lastWeekDate);
  const weekKey = `${isoYear}-W${String(week).padStart(2, '0')}`;
  if (validatePeriodBucket(weekKey, { now: ref, requireFinalized: true }).valid) {
    options.push({ key: weekKey, bucketType: 'week', label: t('{weekKey} (Tuần ISO)', { weekKey }) });
  }

  return Object.freeze(options);
}

/**
 * Suppression display helpers (never infer counts < 10 or expose suppressed values).
 */
export function isCellSuppressed(cell) {
  if (!cell || typeof cell !== 'object' || Array.isArray(cell)) return true;
  if (cell.suppressed === true) return true;
  if (cell.suppressed !== undefined && cell.suppressed !== false) return true;
  if (cell.status !== undefined && cell.status !== 'AVAILABLE') return true;
  if (cell.suppressionState !== SUPPRESSION_STATES.VISIBLE) return true;
  return false;
}

export function getSuppressionBadge(cell) {
  if (!isCellSuppressed(cell)) {
    return Object.freeze({
      label: t('Khả dụng'),
      tone: 'available',
      description: t('Đáp ứng ngưỡng tối thiểu 10 người đóng góp khác nhau.'),
    });
  }
  const isComplementary = cell?.suppression === 'complementary'
    || cell?.suppressionState === SUPPRESSION_STATES.COMPLEMENTARY;
  return Object.freeze({
    label: isComplementary ? t('Đã ẩn (bảo vệ quyền riêng tư)') : t('Chưa đủ dữ liệu (< 10 người đóng góp)'),
    tone: 'suppressed',
    description: isComplementary
      ? t('Đã ẩn bổ sung nhằm ngăn suy diễn thông tin từ một nhóm nhỏ khác.')
      : t('Đã ẩn vì có ít hơn 10 người đóng góp khác nhau.'),
  });
}

export function formatSuppressedValue(cell, { reportCode = null, decimals = 2 } = {}) {
  if (isCellSuppressed(cell) || cell?.value === null || cell?.value === undefined || !Number.isFinite(Number(cell.value))) {
    return '—';
  }
  const numeric = Number(cell.value);
  if (reportCode === REPORT_CODES.COHORT_PULSE_DIFFICULTY) {
    return `${(numeric * 100).toFixed(1)}%`;
  }
  if (reportCode === REPORT_CODES.COHORT_FEEDBACK_TOPICS) {
    return `${numeric.toFixed(1)}%`;
  }
  return numeric.toFixed(decimals);
}

export function summarizeSuppression(cells = []) {
  const list = Array.isArray(cells) ? cells : [];
  let suppressedCells = 0;
  let primarySuppressed = 0;
  let complementarySuppressed = 0;
  for (const cell of list) {
    if (isCellSuppressed(cell)) {
      suppressedCells += 1;
      if (cell?.suppression === 'complementary' || cell?.suppressionState === SUPPRESSION_STATES.COMPLEMENTARY) {
        complementarySuppressed += 1;
      } else {
        primarySuppressed += 1;
      }
    }
  }
  return Object.freeze({
    totalCells: list.length,
    visibleCells: list.length - suppressedCells,
    suppressedCells,
    primarySuppressed,
    complementarySuppressed,
    hasSuppressed: suppressedCells > 0,
  });
}

/**
 * Exact 8-state Improvement Proposal lifecycle matching backend & migration 010.
 */
export const PROPOSAL_STATES = Object.freeze([
  'draft',
  'under_review',
  'approved',
  'rejected',
  'deferred',
  'in_progress',
  'implemented',
  'outcome_reviewed',
]);

export const PROPOSAL_STATE_LABELS = PROPOSAL_STATUS_VI;

export const PROPOSAL_TRANSITIONS = Object.freeze({
  draft: Object.freeze(['under_review']),
  under_review: Object.freeze(['approved', 'rejected', 'deferred']),
  approved: Object.freeze(['in_progress', 'deferred']),
  rejected: Object.freeze([]),
  deferred: Object.freeze(['under_review', 'draft']),
  in_progress: Object.freeze(['implemented', 'deferred']),
  implemented: Object.freeze(['outcome_reviewed']),
  outcome_reviewed: Object.freeze([]),
});

export function getAllowedNextProposalStates(currentStatus) {
  return PROPOSAL_TRANSITIONS[currentStatus] || Object.freeze([]);
}

export function getProposalRequiredFieldsForStatus(nextStatus) {
  const required = [];
  if (nextStatus === 'approved' || nextStatus === 'in_progress') required.push('ownerUserId');
  if (nextStatus === 'rejected' || nextStatus === 'deferred') required.push('decisionReason');
  if (nextStatus === 'implemented' || nextStatus === 'outcome_reviewed') required.push('implementationNote');
  if (nextStatus === 'outcome_reviewed') required.push('outcomeSummary');
  return Object.freeze(required);
}

function isPositiveIntInput(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0;
  if (typeof value === 'string') return POSITIVE_INT_PATTERN.test(value.trim());
  return false;
}

function trimmedOrNull(value) {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function validateProposalCreate({
  title,
  problemSummary,
  evidenceSummary,
  cohortId = '',
  aggregateSnapshotId = '',
  ownerUserId = '',
} = {}) {
  const errors = {};
  const titleText = trimmedOrNull(title);
  const p = trimmedOrNull(problemSummary);
  const e = trimmedOrNull(evidenceSummary);

  if (!titleText) errors.title = t('Vui lòng nhập tiêu đề.');
  else if (titleText.length > 200) errors.title = t('Tiêu đề tối đa 200 ký tự.');

  if (!p) errors.problemSummary = t('Vui lòng nhập tóm tắt vấn đề.');
  else if (p.length > 2000) errors.problemSummary = t('Tóm tắt vấn đề tối đa 2000 ký tự.');

  if (!e) errors.evidenceSummary = t('Vui lòng nhập tóm tắt minh chứng.');
  else if (e.length > 2000) errors.evidenceSummary = t('Tóm tắt minh chứng tối đa 2000 ký tự.');

  if (trimmedOrNull(cohortId) && !isPositiveIntInput(cohortId)) {
    errors.cohortId = t('Mã nhóm so sánh phải là số nguyên dương.');
  }
  if (trimmedOrNull(aggregateSnapshotId) && !isPositiveIntInput(aggregateSnapshotId)) {
    errors.aggregateSnapshotId = t('Mã bản chốt số liệu phải là số nguyên dương.');
  }
  if (trimmedOrNull(ownerUserId) && !isPositiveIntInput(ownerUserId)) {
    errors.ownerUserId = t('Mã người phụ trách phải là số nguyên dương.');
  }

  return Object.freeze({
    valid: Object.keys(errors).length === 0,
    errors: Object.freeze(errors),
  });
}

export function validateProposalTransition({
  currentStatus,
  nextStatus,
  ownerUserId,
  decisionReason,
  implementationNote,
  outcomeSummary,
  currentProposal = null,
} = {}) {
  const errors = {};

  if (!PROPOSAL_STATES.includes(currentStatus)) {
    errors.currentStatus = t('Không xác định được trạng thái hiện tại của đề xuất.');
  }
  if (!PROPOSAL_STATES.includes(nextStatus)) {
    errors.status = t('Vui lòng chọn trạng thái tiếp theo hợp lệ.');
  } else if (PROPOSAL_STATES.includes(currentStatus) && !getAllowedNextProposalStates(currentStatus).includes(nextStatus)) {
    errors.status = t('Không thể chuyển từ "{value}" sang "{value2}".', { value: PROPOSAL_STATE_LABELS[currentStatus], value2: PROPOSAL_STATE_LABELS[nextStatus] });
  }

  const effectiveOwner = trimmedOrNull(ownerUserId) ?? trimmedOrNull(currentProposal?.ownerUserId);
  const effectiveDecision = trimmedOrNull(decisionReason) ?? trimmedOrNull(currentProposal?.decisionReason);
  const effectiveImpl = trimmedOrNull(implementationNote) ?? trimmedOrNull(currentProposal?.implementationNote);
  const effectiveOutcome = trimmedOrNull(outcomeSummary) ?? trimmedOrNull(currentProposal?.outcomeSummary);

  if (trimmedOrNull(ownerUserId) && !isPositiveIntInput(ownerUserId)) {
    errors.ownerUserId = t('Mã người phụ trách phải là số nguyên dương.');
  } else if ((nextStatus === 'approved' || nextStatus === 'in_progress') && !effectiveOwner) {
    errors.ownerUserId = t('Vui lòng chọn người phụ trách để chuyển sang "{value}".', { value: PROPOSAL_STATE_LABELS[nextStatus] });
  }

  if ((nextStatus === 'rejected' || nextStatus === 'deferred') && !effectiveDecision) {
    errors.decisionReason = t('Vui lòng nhập lý do quyết định để chuyển sang "{value}".', { value: PROPOSAL_STATE_LABELS[nextStatus] });
  } else if (effectiveDecision && effectiveDecision.length > 500) {
    errors.decisionReason = t('Lý do quyết định tối đa 500 ký tự.');
  }

  if ((nextStatus === 'implemented' || nextStatus === 'outcome_reviewed') && !effectiveImpl) {
    errors.implementationNote = t('Vui lòng nhập ghi chú triển khai để chuyển sang "{value}".', { value: PROPOSAL_STATE_LABELS[nextStatus] });
  } else if (effectiveImpl && effectiveImpl.length > 1500) {
    errors.implementationNote = t('Ghi chú triển khai tối đa 1500 ký tự.');
  }

  if (nextStatus === 'outcome_reviewed' && !effectiveOutcome) {
    errors.outcomeSummary = t('Vui lòng nhập tóm tắt kết quả để chuyển sang "{outcome_reviewed}".', { outcome_reviewed: PROPOSAL_STATE_LABELS.outcome_reviewed });
  } else if (effectiveOutcome && effectiveOutcome.length > 1500) {
    errors.outcomeSummary = t('Tóm tắt kết quả tối đa 1500 ký tự.');
  }

  return Object.freeze({
    valid: Object.keys(errors).length === 0,
    errors: Object.freeze(errors),
  });
}

/**
 * Exact 4-state You Said-We Did board matching backend & migration 010.
 */
export const YSWD_STATES = Object.freeze([
  'received',
  'under_review',
  'action_taken',
  'not_implemented',
]);

export const YSWD_STATE_LABELS = YSWD_STATUS_VI;

export const YSWD_ACTION_REASON_REQUIRED_STATES = Object.freeze([
  'action_taken',
  'not_implemented',
]);

export function validateYswdInput({
  summaryHeadline,
  status = 'received',
  actionOrReason = '',
  cohortId = '',
  improvementProposalId = '',
} = {}) {
  const errors = {};
  const headline = trimmedOrNull(summaryHeadline);
  const action = trimmedOrNull(actionOrReason);

  if (!headline) errors.summaryHeadline = t('Vui lòng nhập tiêu đề tóm tắt.');
  else if (headline.length > 200) errors.summaryHeadline = t('Tiêu đề tóm tắt tối đa 200 ký tự.');

  if (!YSWD_STATES.includes(status)) {
    errors.status = t('Vui lòng chọn trạng thái hợp lệ cho mục {yswd}.', { yswd: GLOSSARY_VI.yswd });
  }

  if (YSWD_ACTION_REASON_REQUIRED_STATES.includes(status) && !action) {
    errors.actionOrReason = t('Vui lòng nhập hành động hoặc lý do khi trạng thái là "{value}".', { value: YSWD_STATE_LABELS[status] });
  } else if (action && action.length > 2000) {
    errors.actionOrReason = t('Hành động hoặc lý do tối đa 2000 ký tự.');
  }

  if (trimmedOrNull(cohortId) && !isPositiveIntInput(cohortId)) {
    errors.cohortId = t('Mã nhóm so sánh phải là số nguyên dương.');
  }
  if (trimmedOrNull(improvementProposalId) && !isPositiveIntInput(improvementProposalId)) {
    errors.improvementProposalId = t('Mã đề xuất liên kết phải là số nguyên dương.');
  }

  return Object.freeze({
    valid: Object.keys(errors).length === 0,
    errors: Object.freeze(errors),
  });
}

/**
 * Role normalization & capability helpers (handles uppercase mock roles and lowercase backend roles).
 */
export function normalizeRoles(roles = []) {
  if (!Array.isArray(roles)) return Object.freeze([]);
  return Object.freeze(
    Array.from(
      new Set(
        roles
          .map((role) => String(role ?? '').trim().toLowerCase())
          .filter(Boolean),
      ),
    ),
  );
}

export function isEmployerReadOnly(roles = []) {
  const list = normalizeRoles(roles);
  const hasInternal = list.includes('org_admin') || list.includes('instructor');
  return list.includes('employer') && !hasInternal;
}

export function getAllowedReportCodesForRoles(roles = []) {
  const list = normalizeRoles(roles);
  const hasInternal = list.includes('org_admin') || list.includes('instructor');
  const hasEmployer = list.includes('employer');
  return Object.freeze(
    REPORT_ALLOWLIST.filter((code) => {
      const def = REPORT_CATALOGUE[code];
      if (hasInternal && def.allowedRoles.some((r) => list.includes(r))) return true;
      if (hasEmployer && def.employerEligible) return true;
      return false;
    }),
  );
}

export function getEducationCapabilities(roles = []) {
  const list = normalizeRoles(roles);
  const isInternalStaff = list.includes('org_admin') || list.includes('instructor');
  const hasEmployer = list.includes('employer');
  const employerReadOnly = hasEmployer && !isInternalStaff;
  const allowedReportCodes = getAllowedReportCodesForRoles(list);

  return Object.freeze({
    roles: list,
    isInternalStaff,
    isEmployerReadOnly: employerReadOnly,
    allowedReportCodes,
    canViewAnalytics: allowedReportCodes.length > 0,
    canViewTopics: isInternalStaff,
    canPersistSnapshots: isInternalStaff,
    canViewProposals: isInternalStaff,
    canMutateProposals: isInternalStaff,
    canViewYswd: list.some((r) => ['learner', 'instructor', 'mentor', 'employer', 'org_admin'].includes(r)),
    canMutateYswd: isInternalStaff,
  });
}
