import { intlLocale, t } from '../i18n/locale.js';

export const MARKET_IMPORT_LIMITS = Object.freeze({
  csvBytes: 5 * 1024 * 1024,
  dataRows: 5_000,
  columns: 256,
});

/** A size the way people read it; 1 MB is 1024 × 1024 bytes, as the file manager shows. */
export function formatFileSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.ceil(bytes / 1024)).toLocaleString(intlLocale())} KB`;
  return `${(Math.ceil(bytes / (1024 * 1024) * 10) / 10).toLocaleString(intlLocale())} MB`;
}

export const MARKET_IMPORT_STEPS = Object.freeze([
  Object.freeze({ number: 1, key: 'source', label: t('Nguồn và tệp') }),
  Object.freeze({ number: 2, key: 'mapping', label: t('Ánh xạ cột') }),
  Object.freeze({ number: 3, key: 'preview', label: t('Xem trước') }),
  Object.freeze({ number: 4, key: 'errors', label: t('Rà soát lỗi') }),
  Object.freeze({ number: 5, key: 'confirm', label: t('Xác nhận hoặc hủy') }),
]);

export const MARKET_IMPORT_FIELDS = Object.freeze([
  Object.freeze({ value: 'title', label: t('Tiêu đề'), hint: t('Tên vị trí, bắt buộc, tối đa 255 ký tự') }),
  Object.freeze({ value: 'company', label: t('Doanh nghiệp'), hint: t('Không bắt buộc, tối đa 200 ký tự') }),
  Object.freeze({ value: 'external_ref', label: t('URL nguồn'), hint: t('Bắt buộc, địa chỉ HTTP/HTTPS ổn định, tối đa 500 ký tự') }),
  Object.freeze({ value: 'collected_at', label: t('Thời điểm thu thập (UTC)'), hint: t('Ngày ghi nhận, định dạng ISO-8601') }),
  Object.freeze({ value: 'source_published_at', label: t('Thời điểm nguồn đăng'), hint: t('Không bắt buộc; để trống nếu chưa rõ độ mới') }),
  Object.freeze({ value: 'level', label: t('Cấp độ'), hint: 'intern, fresher, junior, mid, senior, lead_other, unspecified' }),
  Object.freeze({ value: 'location', label: t('Địa điểm'), hint: t('Không bắt buộc, tối đa 120 ký tự') }),
  Object.freeze({ value: 'description', label: t('Mô tả'), hint: t('Không bắt buộc, tối đa 2.000 ký tự') }),
  Object.freeze({ value: 'role', label: t('Vai trò'), hint: t('Không bắt buộc; đối chiếu với danh mục vai trò') }),
  Object.freeze({ value: 'skills_raw', label: t('Kỹ năng'), hint: t('Không bắt buộc; các kỹ năng cách nhau bằng dấu phẩy') }),
]);

/** Mapping value for a column that is left out of the import. */
export const MARKET_IMPORT_SKIP = '__skip__';

const FIELD_VALUES = new Set(MARKET_IMPORT_FIELDS.map((field) => field.value));
const HEADER_ALIAS_TO_CANONICAL = new Map([
  ['company_name', 'company'],
  ['ingested_at', 'collected_at'],
  ['posted_at', 'source_published_at'],
  ['provenance_url', 'external_ref'],
  ['skills', 'skills_raw'],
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
    return t('Tệp CSV lớn hơn 5 MB. Hãy tách thành nhiều tệp nhỏ hơn.');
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
    if (target === MARKET_IMPORT_SKIP) continue;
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
  for (const required of ['title', 'external_ref']) {
    if (!used.has(required)) {
      return { valid: false, error: t('Chưa có cột nào được gán cho "{label}". Trường này là bắt buộc.', { label: importFieldLabel(required) }) };
    }
  }
  return { valid: true, error: null };
}

const UNKNOWN_IMPORT_ISSUE = t('Dữ liệu chưa hợp lệ. Vui lòng kiểm tra lại dòng này trong tệp CSV.');

export function importFieldLabel(field) {
  if (field === 'row') return t('Cả dòng');
  if (field === 'file') return t('Tệp');
  if (field === 'request') return t('Yêu cầu');
  if (field === 'mapping') return t('Ánh xạ cột');
  return MARKET_IMPORT_FIELDS.find((item) => item.value === field)?.label ?? field;
}

/**
 * Vietnamese text for an import issue, chosen by error code and field. The server
 * message is never shown; it is only read for the numeric limit of FIELD_TOO_LONG.
 */
export function describeImportIssue({ code, field, message, comparisonComplete, values } = {}) {
  const label = importFieldLabel(field || 'row');
  switch (code) {
    case 'REQUIRED_FIELD':
      return t('Thiếu "{label}". Vui lòng bổ sung giá trị.', { label });
    case 'FIELD_TOO_LONG': {
      const limit = /exceeds (\d+) (characters|bytes)/u.exec(String(message ?? ''));
      if (!limit) return t('"{label}" dài quá giới hạn cho phép.', { label });
      return t('"{label}" dài quá giới hạn {value} ký tự.', { label, value: Number(limit[1]).toLocaleString(intlLocale()) });
    }
    case 'STABLE_IDENTIFIER_REQUIRED':
      return t('Cần một URL nguồn hợp lệ bắt đầu bằng http hoặc https để nhận diện tin.');
    case 'INVALID_TIMESTAMP':
      return t('"{label}" không đúng định dạng ngày giờ. Ví dụ hợp lệ: 2026-12-01.', { label });
    case 'INVALID_TYPE':
      return t('"{label}" phải là văn bản.', { label });
    case 'INVALID_CAREER_LEVEL':
      return t('Cấp độ không hợp lệ. Dùng một trong: intern, fresher, junior, mid, senior, lead_other, unspecified.');
    case 'ROLE_NOT_RECOGNIZED':
      return t('Vai trò "{values}" chưa có trong danh mục. Tin vẫn được nhập nhưng không gắn vai trò.', { values: (values ?? []).join(', ') });
    case 'SKILLS_NOT_RECOGNIZED':
      return t('Kỹ năng chưa có trong danh mục: {values}. Tin vẫn được nhập, chỉ không gắn các kỹ năng này.', { values: (values ?? []).join(', ') });
    case 'CSV_COLUMN_COUNT':
      return t('Dòng này có số ô khác với dòng tiêu đề. Kiểm tra dấu phẩy thừa hoặc thiếu; ô có dấu phẩy phải đặt trong dấu ngoặc kép.');
    case 'CSV_QUOTE_NOT_CLOSED':
      return t('Có dấu ngoặc kép mở ra nhưng không đóng lại.');
    case 'CSV_QUOTE_MISPLACED':
      return t('Dấu ngoặc kép đặt sai chỗ. Ô có dấu ngoặc kép phải được bao cả ô, và dấu bên trong viết thành hai dấu liền nhau.');
    case 'CSV_SYNTAX':
      return t('Không đọc được cấu trúc CSV ở dòng này.');
    case 'FORMULA_CELL':
      return t('Ô "{label}" bắt đầu như một công thức bảng tính. Nội dung được lưu nguyên văn; hãy kiểm tra trước khi xác nhận.', { label });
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
        ? t('URL nguồn này đã có. Vai trò, cấp độ và kỹ năng trong tệp không được đem ra so sánh; tin đã lưu được giữ nguyên.')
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
    // A warning does not stop the row; it says what will not be linked.
    const rowErrors = [...(Array.isArray(row?.errors) ? row.errors : []), ...(Array.isArray(row?.warnings) ? row.warnings : [])];
    for (const err of rowErrors) {
      const field = err?.field || 'row';
      const code = err?.code || err?.issue || 'ISSUE';
      issues.push({
        rowNumber,
        status,
        field,
        code,
        message: describeImportIssue({ code, field, message: err?.message, values: err?.values, comparisonComplete: row?.contentComparisonComplete }),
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
  return (preview.counts.newEligible ?? 0) > 0;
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

    async confirmBatch({ batchId, idempotencyKey, sourceKind }) {
      const response = await client.post(
        `${IMPORT_BATCH_BASE_PATH}/${encodeURIComponent(batchId)}/confirm`,
        { sourceKind },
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
