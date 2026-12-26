import { t } from '../../i18n/locale.js';

const SAFE_REASON_LABELS = Object.freeze({
  LOCAL_RUNTIME_UNAVAILABLE: t('Dịch vụ AI cục bộ tạm thời không khả dụng.'),
  MODEL_MISSING: t('Mô hình AI cục bộ chưa được cài đặt.'),
  TIMEOUT: t('Yêu cầu AI quá thời gian chờ.'),
  AI_BUSY: t('AI cục bộ đang bận hoặc máy còn dưới 1,5 GB bộ nhớ trống. Vui lòng thử lại sau.'),
  VALIDATION_FAILED: t('Đầu ra AI không đạt kiểm tra tính xác thực và ràng buộc dữ liệu.'),
  CLIENT_CANCELLED: t('Yêu cầu AI đã được hủy.'),
  AI_DISABLED: t('Tính năng AI đang tắt theo cấu hình.'),
  LIVE_API_NOT_AUTHORIZED: t('Kết nối AI đám mây chưa được kích hoạt.'),
  NO_DETERMINISTIC_FIXTURE: t('Không có quy tắc ánh xạ chắc chắn — cần duyệt thủ công.'),
  CANONICAL_CATALOG_UNAVAILABLE: t('Danh mục chuẩn tạm thời không khả dụng.'),
  INPUT_CONTEXT_REJECTED: t('Ngữ cảnh đầu vào không hợp lệ.'),
  INPUT_REJECTED: t('Dữ liệu báo cáo không đủ để diễn giải.'),
  INVOCATION_LOG_UNAVAILABLE: t('Không ghi nhận được nhật ký kiểm toán AI.'),
});

/**
 * Derive an honest, user-safe AI mode descriptor strictly from Backend `meta.ai`.
 * Never guesses mode from model name, latency, or prose text; never leaks local URLs or paths.
 */
export function describeAiMode(aiMeta) {
  const mode = typeof aiMeta?.mode === 'string' ? aiMeta.mode : null;
  const rawReason = typeof aiMeta?.fallbackReason === 'string' ? aiMeta.fallbackReason : null;
  const reasonText = rawReason && Object.hasOwn(SAFE_REASON_LABELS, rawReason)
    ? SAFE_REASON_LABELS[rawReason]
    : null;

  if (mode === 'local_ollama') {
    return Object.freeze({
      mode: 'local_ollama',
      tone: 'success',
      label: t('AI xử lý trên máy'),
      detail: t('Đầu ra được kiểm tra ràng buộc bởi hệ thống trước khi hiển thị.'),
      isLiveLocalLlm: true,
    });
  }
  if (mode === 'fallback_deterministic') {
    return Object.freeze({
      mode: 'fallback_deterministic',
      tone: 'warning',
      label: t('Dự phòng theo quy tắc (không dùng LLM)'),
      detail: reasonText || t('Kết quả dự phòng tất định — không phải đầu ra từ mô hình ngôn ngữ.'),
      isLiveLocalLlm: false,
    });
  }
  if (mode === 'mock_deterministic') {
    return Object.freeze({
      mode: 'mock_deterministic',
      tone: 'info',
      label: t('Phân tích tự động theo quy tắc'),
      detail: t('Kết quả tất định trực tiếp từ dữ liệu báo cáo và quy tắc nghiệp vụ; không gọi mô hình ngôn ngữ.'),
      isLiveLocalLlm: false,
    });
  }
  if (mode === 'disabled') {
    return Object.freeze({
      mode: 'disabled',
      tone: 'neutral',
      label: t('Tính năng AI đang tắt'),
      detail: reasonText || t('Các số liệu và thao tác thủ công vẫn hoạt động bình thường.'),
      isLiveLocalLlm: false,
    });
  }
  return Object.freeze({
    mode: 'unknown',
    tone: 'neutral',
    label: t('Chưa xác định chế độ AI'),
    detail: t('Không hiển thị nhãn AI trực tiếp khi máy chủ chưa trả metadata xác nhận.'),
    isLiveLocalLlm: false,
  });
}
