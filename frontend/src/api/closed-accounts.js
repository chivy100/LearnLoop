import { t } from '../i18n/locale.js';

// What the database keeps in place of the name and email of a closed account.
const MARKERS = new Set(['[Deleted User]', '[Deleted]']);
const PERSON_FIELD = /(name|email)$/iu;

/**
 * Says "account closed" in the reader's language wherever a name or email of a closed account comes
 * back, so no screen has to remember to do it. What people wrote is left alone, and the original
 * object is never changed.
 */
export function nameClosedAccounts(value, key = '') {
  if (typeof value === 'string') {
    if (!MARKERS.has(value) || !PERSON_FIELD.test(key)) return value;
    return /email$/iu.test(key) ? t('Không còn email') : t('Tài khoản đã đóng');
  }
  if (value === null || typeof value !== 'object') return value;
  const isList = Array.isArray(value);
  if (!isList && Object.getPrototypeOf(value) !== Object.prototype) return value;
  let copy = null;
  for (const [field, item] of Object.entries(value)) {
    const next = nameClosedAccounts(item, isList ? key : field);
    if (next === item) continue;
    copy ??= isList ? [...value] : { ...value };
    copy[field] = next;
  }
  return copy ?? value;
}
