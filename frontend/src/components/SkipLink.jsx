import { t } from '../i18n/locale.js';

/** First focusable element of a shell: moves focus past the navigation into the page content. */
export default function SkipLink({ targetId = 'noi-dung' }) {
  return (
    <a
      className="ll-skip-link"
      href={`#${targetId}`}
      onClick={(event) => {
        event.preventDefault();
        document.getElementById(targetId)?.focus();
      }}
    >
      {t('Bỏ qua điều hướng')}
    </a>
  );
}
