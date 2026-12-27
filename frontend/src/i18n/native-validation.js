import { t } from './locale.js';

const CHOICE_TYPES = new Set(['checkbox', 'radio']);

/** The sentence for a field the browser refuses, or '' when the field is fine. */
export function nativeValidationMessage(field) {
  const { validity } = field;
  if (!validity || validity.valid) return '';
  if (validity.valueMissing) {
    if (field.type === 'checkbox') return t('Vui lòng tích vào ô này để tiếp tục.');
    if (field.type === 'file') return t('Vui lòng chọn một tệp.');
    if (field.type === 'radio' || field.tagName === 'SELECT') return t('Vui lòng chọn một mục.');
    return t('Vui lòng điền ô này.');
  }
  if (validity.typeMismatch) return field.type === 'url' ? t('Vui lòng nhập liên kết đầy đủ, bắt đầu bằng https://.') : t('Vui lòng nhập địa chỉ email hợp lệ.');
  if (validity.badInput) return ['date', 'datetime-local', 'month', 'time'].includes(field.type) ? t('Vui lòng nhập ngày hợp lệ.') : t('Vui lòng nhập một số.');
  if (validity.rangeUnderflow) return t('Giá trị phải từ {min} trở lên.', { min: field.min });
  if (validity.rangeOverflow) return t('Giá trị tối đa là {max}.', { max: field.max });
  if (validity.stepMismatch) return t('Vui lòng nhập giá trị đúng bước cho phép.');
  if (validity.tooShort) return t('Nội dung cần ít nhất {min} ký tự.', { min: field.minLength });
  if (validity.tooLong) return t('Nội dung chỉ được tối đa {max} ký tự.', { max: field.maxLength });
  if (validity.patternMismatch) return field.title || t('Nội dung chưa đúng định dạng.');
  return '';
}

/**
 * The browser words its own "fill in this field" bubble in the browser's language. This replaces the
 * wording for every form at once; the browser still decides which field is wrong and moves focus to it.
 */
export function installNativeValidationMessages(root = document) {
  const replaced = new Set();
  const clear = (field) => { if (replaced.delete(field)) field.setCustomValidity(''); };
  // A message left behind would keep a corrected field invalid, so every new attempt starts clean.
  const clearAll = () => { for (const field of replaced) clear(field); };

  root.addEventListener('invalid', (event) => {
    const field = event.target;
    clear(field);
    const message = nativeValidationMessage(field);
    if (!message) return;
    field.setCustomValidity(message);
    replaced.add(field);
  }, true);
  const onEdit = (event) => {
    if (CHOICE_TYPES.has(event.target?.type)) clearAll();
    else clear(event.target);
  };
  root.addEventListener('input', onEdit, true);
  root.addEventListener('change', onEdit, true);
  root.addEventListener('click', clearAll, true);
  root.addEventListener('keydown', (event) => { if (event.key === 'Enter') clearAll(); }, true);
}
