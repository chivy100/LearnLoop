import { Globe } from 'lucide-react';
import { EN_RELEASED, getLocale, setLocale } from '../../i18n/locale.js';

/** Renders nothing until English is complete enough to release. */
export default function LanguageSwitcher() {
  if (!EN_RELEASED) return null;
  return (
    <div className="ll-language" role="group" aria-label="Language / Ngôn ngữ">
      <Globe size={16} aria-hidden="true" />
      {[['vi', 'VI'], ['en', 'EN']].map(([value, short]) => (
        <button key={value} type="button" lang={value} aria-pressed={getLocale() === value} onClick={() => { if (getLocale() !== value) setLocale(value); }}>
          {short}
        </button>
      ))}
    </div>
  );
}
