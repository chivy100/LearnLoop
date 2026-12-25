import { t } from '../../i18n/locale.js';

export const CASE_STATUS_LABELS = Object.freeze({
  received: t('Đã tiếp nhận'),
  classified: t('Đã phân loại'),
  assigned: t('Đã phân công'),
  in_progress: t('Đang xử lý'),
  responded: t('Đã phản hồi'),
  verified: t('Đã xác nhận xử lý'),
  rejected: t('Đã từ chối'),
  closed: t('Đã đóng'),
});
