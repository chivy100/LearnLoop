import { intlLocale, t } from '../i18n/locale.js';

export const MARKET_IMPORT_LIMITS = Object.freeze({
  csvBytes: 5_000_000,
  dataRows: 5_000,
  columns: 256,
});

export const MARKET_IMPORT_STEPS = Object.freeze([
  Object.freeze({ number: 1, key: 'source', label: t('Nguồn và tệp') }),
  Object.freeze({ number: 2, key: 'mapping', label: t('Ánh xạ cột') }),
  Object.freeze({ number: 3, key: 'preview', label: t('Xem trước') }),
  Object.freeze({ number: 4, key: 'errors', label: t('Rà soát lỗi') }),
  Object.freeze({ number: 5, key: 'confirm', label: t('Xác nhận hoặc hủy') }),
]);

export const MARKET_IMPORT_FIELDS = Object.freeze([
  Object.freeze({ value: 'title', label: t('Tiêu đề'), hint: t('Tên vị trí, bắt buộc, tối đa 255 ký tự') }),
  Object.freeze({ value: 'external_ref', label: t('URL nguồn'), hint: t('Bắt buộc, địa chỉ HTTP/HTTPS ổn định, tối đa 500 byte') }),
  Object.freeze({ value: 'collected_at', label: t('Thời điểm thu thập (UTC)'), hint: t('Ngày ghi nhận, định dạng ISO-8601') }),
  Object.freeze({ value: 'source_published_at', label: t('Thời điểm nguồn đăng'), hint: t('Không bắt buộc; để trống nếu chưa rõ độ mới') }),
  Object.freeze({ value: 'level', label: t('Cấp độ'), hint: 'intern, fresher, junior, mid, senior, lead_other, unspecified' }),
  Object.freeze({ value: 'location', label: t('Địa điểm'), hint: t('Không bắt buộc, tối đa 120 ký tự') }),
  Object.freeze({ value: 'description', label: t('Mô tả'), hint: t('Không bắt buộc, tối đa 2.000 ký tự') }),
  Object.freeze({ value: 'role', label: t('Vai trò (nguyên văn)'), hint: t('Chưa thể xác nhận nhập khi cột này có giá trị') }),
  Object.freeze({ value: 'skills_raw', label: t('Kỹ năng (nguyên văn)'), hint: t('Chưa thể xác nhận nhập khi cột này có giá trị') }),
]);

export const MARKET_IMPORT_TAXONOMY_FIELDS = Object.freeze(['role', 'skills_raw']);

const FIELD_VALUES = new Set(MARKET_IMPORT_FIELDS.map((field) => field.value));
const HEADER_ALIAS_TO_CANONICAL = new Map([
  ['ingested_at', 'collected_at'],
  ['posted_at', 'source_published_at'],
  ['provenance_url', 'external_ref'],
]);

export function generateImportIdempotencyKey() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `mkt-import-${globalThis.crypto.randomUUID()}`;
  }
  const random = Math.random().toString(36).slice(2, 12);
  return `mkt-import-${Date.now().toString(36)}-${random}`;
}

export function validateImportFileClient(file) {
  if (!file) return t('Vui lòng chọn tệp .csv (UTF-8) để kiểm tra.');
  const name = String(file.name || '').trim();
  if (!name) return t('Tệp đã chọn phải có tên hợp lệ.');
  if (!name.toLowerCase().endsWith('.csv')) return t('Vui lòng chọn tệp có đuôi .csv.');
  if (typeof file.size === 'number' && file.size <= 0) return t('Tệp CSV đã chọn đang trống.');
  if (typeof file.size === 'number' && file.size > MARKET_IMPORT_LIMITS.csvBytes) {
    return t('Tệp CSV vượt quá giới hạn 5.000.000 byte.');
  }
  return null;
}

export function buildInitialColumnMapping(headers) {
  const mapping = {};
  const usedTargets = new Set();
  if (!Array.isArray(headers)) return mapping;
  for (const header of headers) {
    const normalized = String(header).normalize('NFC').trim().toLocaleLowerCase('en-US');
    const candidate = HEADER_ALIAS_TO_CANONICAL.get(normalized) ?? normalized;
    if (FIELD_VALUES.has(candidate) && !usedTargets.has(candidate)) {
      mapping[header] = candidate;
      usedTargets.add(candidate);
    } else {
      mapping[header] = '';
    }
  }
  return mapping;
}

export function validateColumnMappingClient(headers, mapping) {
  if (!Array.isArray(headers) || headers.length === 0) {
    return { valid: false, error: t('Hãy tải lên tệp CSV có ít nhất một cột tiêu đề.') };
  }
  const used = new Map();
  for (const header of headers) {
    const target = String(mapping?.[header] ?? '').trim();
    if (!target) {
      return { valid: false, error: t('Hãy chọn trường đích cho cột "{header}".', { header }) };
    }
    if (!FIELD_VALUES.has(target)) {
      return { valid: false, error: t('Trường "{target}" không nằm trong danh sách trường được hỗ trợ.', { target }) };
    }
    if (used.has(target)) {
      return {
        valid: false,
        error: t('Trường "{target}" đang được gán cho cả "{used}" và "{header}". Mỗi trường chỉ được gán một lần.', { target, used: used.get(target), header }),
      };
    }
    used.set(target, header);
  }
  return { valid: true, error: null };
}

export function hasNonEmptyTaxonomyData(previewRows) {
  if (!Array.isArray(previewRows)) return false;
  return previewRows.some((row) => {
    const status = row?.status ?? row?.previewStatus;
    if (status !== 'new_eligible') return false;
    const mapped = row?.mapped ?? {};
    return MARKET_IMPORT_TAXONOMY_FIELDS.some((field) => String(mapped[field] ?? '').trim() !== '');
  });
}

const UNKNOWN_IMPORT_ISSUE = t('Dữ liệu chưa hợp lệ. Vui lòng kiểm tra lại dòng này trong tệp CSV.');

export function importFieldLabel(field) {
  if (field === 'row') return t('Cả dòng');
  if (field === 'request') return t('Yêu cầu');
  if (field === 'mapping') return t('Ánh xạ cột');
  return MARKET_IMPORT_FIELDS.find((item) => item.value === field)?.label ?? field;
}

/**
 * Vietnamese text for an import issue, chosen by error code and field. The server
 * message is never shown; it is only read for the numeric limit of FIELD_TOO_LONG.
 */
export function describeImportIssue({ code, field, message, comparisonComplete } = {}) {
  const label = importFieldLabel(field || 'row');
  switch (code) {
    case 'REQUIRED_FIELD':
      return t('Thiếu "{label}". Vui lòng bổ sung giá trị.', { label });
    case 'FIELD_TOO_LONG': {
      const limit = /exceeds (\d+) (characters|bytes)/u.exec(String(message ?? ''));
      if (!limit) return t('"{label}" dài quá giới hạn cho phép.', { label });
      const unit = limit[2] === 'bytes' ? 'byte' : t('ký tự');
      return t('"{label}" dài quá giới hạn {value} {unit}.', { label, value: Number(limit[1]).toLocaleString(intlLocale()), unit });
    }
    case 'STABLE_IDENTIFIER_REQUIRED':
      return t('Cần một URL nguồn hợp lệ bắt đầu bằng http hoặc https để nhận diện tin.');
    case 'INVALID_TIMESTAMP':
      return t('"{label}" không đúng định dạng ngày giờ. Ví dụ hợp lệ: 2026-12-01.', { label });
    case 'INVALID_TYPE':
      return t('"{label}" phải là văn bản.', { label });
    case 'INVALID_CAREER_LEVEL':
      return t('Cấp độ không hợp lệ. Dùng một trong: intern, fresher, junior, mid, senior, lead_other, unspecified.');
    case 'TAXONOMY_MAPPING_REQUIRED':
      return t('Chưa thể nhập "{label}" vì chưa có quy tắc đối chiếu với danh mục. Hãy để trống cột này.', { label });
    case 'CSV_MAPPING_INVALID':
      return t('Ánh xạ cột chưa hợp lệ. Vui lòng kiểm tra lại các trường đích.');
    case 'DUPLICATE_IN_FILE':
      return t('Tin này đã xuất hiện ở một dòng phía trên trong cùng tệp.');
    case 'DUPLICATE_CONFLICT':
      return t('Các dòng cùng URL nguồn có nội dung khác nhau.');
    case 'DUPLICATE_EXISTING_CONTENT_DIFFERS':
      return t('URL nguồn này đã có với nội dung khác. Dữ liệu cũ được giữ nguyên.');
    case 'DUPLICATE_EXISTING':
      return comparisonComplete === false
        ? t('URL nguồn này đã có. Một số nội dung không so sánh được; dữ liệu cũ được giữ nguyên.')
        : t('URL nguồn này đã có. Dữ liệu cũ được giữ nguyên.');
    default:
      return UNKNOWN_IMPORT_ISSUE;
  }
}

export function collectImportRowIssues(previewRows) {
  if (!Array.isArray(previewRows)) return [];
  const issues = [];
  previewRows.forEach((row, index) => {
    const rowNumber = row?.rowNumber ?? index + 1;
    const status = row?.status ?? row?.previewStatus ?? 'unknown';
    const rowErrors = Array.isArray(row?.errors) ? row.errors : [];
    for (const err of rowErrors) {
      const field = err?.field || 'row';
      const code = err?.code || err?.issue || 'ISSUE';
      issues.push({
        rowNumber,
        status,
        field,
        code,
        message: describeImportIssue({ code, field, message: err?.message, comparisonComplete: row?.contentComparisonComplete }),
      });
    }
  });
  return issues;
}

export function extractImportErrorDetails(error) {
  const details = error?.response?.data?.error?.details;
  if (!Array.isArray(details)) return [];
  return details.map((item, index) => ({
    key: `${item?.rowNumber ?? 'x'}-${item?.field ?? 'f'}-${item?.issue ?? item?.code ?? index}`,
    rowNumber: item?.rowNumber ?? null,
    field: item?.field || 'request',
    issue: item?.issue || item?.code || 'VALIDATION_ERROR',
    message: describeImportIssue({ code: item?.issue || item?.code, field: item?.field || 'request', message: item?.message }),
  }));
}

export function isConfirmableBatch(preview) {
  if (!preview || preview.status !== 'validated' || !preview.counts) return false;
  const { newEligible = 0, duplicateExisting = 0, duplicateInFile = 0, duplicateConflict = 0 } = preview.counts;
  return (newEligible + duplicateExisting + duplicateInFile + duplicateConflict) > 0;
}

export function formatFreshnessState(sourcePublishedAt) {
  const text = String(sourcePublishedAt ?? '').trim();
  return text ? { status: 'known', label: text } : { status: 'unknown', label: 'UNKNOWN' };
}

const IMPORT_BATCH_BASE_PATH = '/admin/market/import-batches';

function idempotencyHeaders(idempotencyKey) {
  return { 'Idempotency-Key': idempotencyKey };
}

export function createMarketImportBatchesApi(client) {
  if (!client || typeof client.post !== 'function') {
    throw new TypeError('createMarketImportBatchesApi requires an Axios-compatible client');
  }
  return Object.freeze({
    async createBatch({ sourceId, originalFilename, idempotencyKey }) {
      const response = await client.post(
        IMPORT_BATCH_BASE_PATH,
        { sourceId: String(sourceId), originalFilename },
        { headers: idempotencyHeaders(idempotencyKey) },
      );
      return response.data.data;
    },

    async previewBatch({ batchId, file, mapping = null, idempotencyKey }) {
      const formData = new FormData();
      formData.append('file', file, file?.name || 'import.csv');
      if (mapping !== null && mapping !== undefined) {
        formData.append('mapping', JSON.stringify(mapping));
      }
      const response = await client.post(
        `${IMPORT_BATCH_BASE_PATH}/${encodeURIComponent(batchId)}/preview`,
        formData,
        { headers: idempotencyHeaders(idempotencyKey) },
      );
      return response.data.data;
    },

    async confirmBatch({ batchId, idempotencyKey }) {
      const response = await client.post(
        `${IMPORT_BATCH_BASE_PATH}/${encodeURIComponent(batchId)}/confirm`,
        {},
        { headers: idempotencyHeaders(idempotencyKey) },
      );
      return response.data.data;
    },

    async cancelBatch({ batchId, idempotencyKey }) {
      const response = await client.post(
        `${IMPORT_BATCH_BASE_PATH}/${encodeURIComponent(batchId)}/cancel`,
        {},
        { headers: idempotencyHeaders(idempotencyKey) },
      );
      return response.data.data;
    },
  });
}
