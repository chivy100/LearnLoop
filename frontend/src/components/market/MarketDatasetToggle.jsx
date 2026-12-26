import { useRef } from 'react';
import { getMarketDatasetOptions } from '../../features/market/market-dataset-mode.js';
import { t } from '../../i18n/locale.js';

/**
 * Accessible segmented mode selector for Market Intelligence:
 * Thực tế (real, default) | Demo (synthetic) | Tất cả (all).
 */
export default function MarketDatasetToggle({ value = 'real', onChange, className = '' }) {
  const options = getMarketDatasetOptions();
  const buttonRefs = useRef([]);

  function handleKeyDown(event, index) {
    let nextIndex = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % options.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + options.length) % options.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = options.length - 1;
    }
    if (nextIndex >= 0) {
      event.preventDefault();
      onChange?.(options[nextIndex].value);
      buttonRefs.current[nextIndex]?.focus();
    }
  }

  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      <span className="text-xs font-medium text-muted" id="market-dataset-mode-label">
        {t('Chế độ dữ liệu:')}
      </span>
      <div
        role="radiogroup"
        aria-labelledby="market-dataset-mode-label"
        className="inline-flex rounded-xl border border-hairline bg-subtle p-1 gap-1"
      >
        {options.map((option, index) => {
          const active = value === option.value;
          return (
            <button
              key={option.value}
              ref={(el) => { buttonRefs.current[index] = el; }}
              type="button"
              role="radio"
              aria-checked={active}
              title={option.description}
              tabIndex={active ? 0 : -1}
              className={`min-h-8 rounded-lg px-3 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700/30 ${
                active
                  ? 'bg-teal-900 text-surface shadow-sm'
                  : 'text-text-secondary hover:bg-surface hover:text-ink'
              }`}
              onClick={() => onChange?.(option.value)}
              onKeyDown={(event) => handleKeyDown(event, index)}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
