import { t } from '../i18n/locale.js';
import { localToday } from '../features/growth/growth-shared.js';
export function buildSkillEvidencePayload({ title, evidenceType, description, evidenceUrl, completedOn }) {
  const errors = {};
  const cleanTitle = String(title ?? '').trim();
  const cleanUrl = String(evidenceUrl ?? '').trim();
  const cleanDescription = String(description ?? '').trim();
  const cleanCompletedOn = String(completedOn ?? '').trim();

  if (!cleanTitle) errors.title = t('Vui lòng nhập tiêu đề cho minh chứng.');
  else if (cleanTitle.length > 160) errors.title = t('Tiêu đề tối đa 160 ký tự.');

  let parsedUrl;
  try {
    parsedUrl = new URL(cleanUrl);
  } catch {
    errors.evidenceUrl = t('Vui lòng nhập địa chỉ HTTP hoặc HTTPS đầy đủ.');
  }
  if (parsedUrl && !['http:', 'https:'].includes(parsedUrl.protocol)) {
    errors.evidenceUrl = t('Chỉ hỗ trợ liên kết HTTP hoặc HTTPS.');
  } else if (parsedUrl && (parsedUrl.username || parsedUrl.password)) {
    errors.evidenceUrl = t('Không hỗ trợ liên kết chứa tên đăng nhập hoặc mật khẩu.');
  }

  if (cleanDescription.length > 1000) errors.description = t('Mô tả tối đa 1000 ký tự.');
  if (cleanCompletedOn) {
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(cleanCompletedOn);
    const parsedDate = dateMatch ? new Date(`${cleanCompletedOn}T00:00:00.000Z`) : null;
    if (!dateMatch || Number(dateMatch[1]) < 1000 || parsedDate.toISOString().slice(0, 10) !== cleanCompletedOn) {
      errors.completedOn = t('Vui lòng nhập ngày có thật theo dạng YYYY-MM-DD.');
    } else if (cleanCompletedOn > localToday()) {
      errors.completedOn = t('Ngày hoàn thành không được ở tương lai.');
    }
  }
  if (!['github', 'portfolio', 'public_demo', 'external_document'].includes(evidenceType)) {
    errors.evidenceType = t('Vui lòng chọn loại minh chứng được hỗ trợ.');
  }

  if (Object.keys(errors).length) return { errors, payload: null };
  return {
    errors,
    payload: {
      title: cleanTitle,
      evidenceType,
      ...(cleanDescription ? { description: cleanDescription } : {}),
      evidenceUrl: cleanUrl,
      ...(cleanCompletedOn ? { completedOn: cleanCompletedOn } : {}),
      shareScope: 'private',
    },
  };
}
