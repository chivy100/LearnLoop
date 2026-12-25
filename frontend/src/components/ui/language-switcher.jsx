import { Globe } from 'lucide-react';
import { EN_RELEASED, getLocale, setLocale } from '../../i18n/locale.js';

/** Renders nothing until English is complete enough to release. */
export default function LanguageSwitcher() {
  if (!EN_RELEASED) return null;
  return (
    <label className="ll-language">
      <Globe size={16} aria-hidden="true" />
      <span className="sr-only">Language / Ngôn ngữ</span>
      <select value={getLocale()} onChange={(event) => setLocale(event.target.value)}>
        <option value="vi">VI</option>
        <option value="en">EN</option>
      </select>
    </label>
  );
}
