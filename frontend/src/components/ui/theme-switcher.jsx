import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from '../../theme/ThemeProvider.jsx';
import { t } from '../../i18n/locale.js';

const OPTIONS = Object.freeze([
  { value: 'light', label: t('Giao diện sáng'), Icon: Sun },
  { value: 'dark', label: t('Giao diện tối'), Icon: Moon },
  { value: 'system', label: t('Theo thiết bị'), Icon: Monitor },
]);

/**
 * Compact segmented pill theme selector (Light / Dark / System).
 * Icon-only visual presentation with explicit Vietnamese accessible names and tooltips.
 */
export default function ThemeSwitcher({ className = '' }) {
  const { preference, setPreference } = useTheme();
  const activeIndex = Math.max(0, OPTIONS.findIndex((item) => item.value === preference));

  function handleKeyDown(event) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const nextIndex = (activeIndex + delta + OPTIONS.length) % OPTIONS.length;
    setPreference(OPTIONS[nextIndex].value);
  }

  return (
    <div
      className={`theme-switcher ${className}`.trim()}
      role="radiogroup"
      aria-label={t('Chế độ giao diện')}
      onKeyDown={handleKeyDown}
    >
      <span
        className="theme-switcher-indicator"
        aria-hidden="true"
        style={{ transform: `translateX(${activeIndex * 100}%)` }}
      />
      {OPTIONS.map(({ value, label, Icon }) => {
        const active = preference === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={label}
            title={label}
            className={`theme-switcher-option ${active ? 'is-active' : ''}`}
            onClick={() => setPreference(value)}
            tabIndex={active ? 0 : -1}
          >
            <Icon size={15} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
