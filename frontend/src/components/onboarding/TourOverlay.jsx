import { useEffect, useRef } from 'react';
import Button from '../ui/button.jsx';
import { Card } from '../ui/card.jsx';
import { groupTourSections } from './tour-steps.js';
import { t } from '../../i18n/locale.js';

export default function TourOverlay({
  step,
  steps = [],
  index,
  total,
  replayMode = false,
  anchorFound = true,
  busy = false,
  onJumpToIndex,
  onBack,
  onNext,
  onPause,
  onClose,
}) {
  const regionRef = useRef(null);
  const closeButtonRef = useRef(null);
  const progressPct = total > 0 ? Math.round(((index + 1) / total) * 100) : 0;
  const sections = groupTourSections(steps.length ? steps : [step]);
  const guides = Array.isArray(step?.actionGuide) ? step.actionGuide : [];

  useEffect(() => {
    closeButtonRef.current?.focus();
  }, [step?.key]);

  if (!step) return null;

  return (
    <div
      ref={regionRef}
      className="fixed inset-x-3 bottom-24 z-50 mx-auto max-w-xl lg:inset-x-auto lg:right-6 lg:bottom-6"
      aria-live="polite"
    >
      <Card
        className="ll-tour-card flex max-h-[46dvh] flex-col p-4 border border-teal-700/40 bg-surface shadow-xl sm:p-5 lg:max-h-[calc(100dvh-3rem)]"
        role="region"
        aria-label={t('Hướng dẫn LearnLoop, bước {value} trên {total}', { value: index + 1, total })}
      >
        <div className="ll-tour-progress" aria-hidden="true">
          <div className="ll-tour-progress-fill" style={{ width: `${progressPct}%` }} />
        </div>

        <div className="mt-3 flex items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="eyebrow">
              {t('{value}, bước', { value: step.sectionLabel || t('Hướng dẫn') })}{' '}{index + 1}/{total}
            </span>
            {replayMode && (
              <span className="status-pill status-neutral text-[11px]">
                {t('Xem lại (không đổi tiến độ)')}
              </span>
            )}
          </div>
          <Button
            ref={closeButtonRef}
            variant="quiet"
            aria-label={t('Đóng hướng dẫn')}
            disabled={busy}
            onClick={onClose}
            className="shrink-0 whitespace-nowrap"
          >
            {t('Đóng')}
          </Button>
        </div>

        {/* The text scrolls on short screens; the step buttons below stay in view. */}
        <div className="min-h-0 overflow-y-auto" tabIndex={0} role="group" aria-label={t('Nội dung bước hướng dẫn')}>
        {sections.length > 1 && (
          <nav className="ll-tour-sections mt-2.5 flex flex-wrap gap-1.5" aria-label={t('Các phần trong lượt hướng dẫn')}>
            {sections.map((section) => {
              const isActive = (step.section || 'modules') === section.key;
              return (
                <button
                  key={section.key}
                  type="button"
                  disabled={busy}
                  onClick={() => onJumpToIndex?.(section.firstIndex)}
                  aria-current={isActive ? 'step' : undefined}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium border transition-colors ${
                    isActive
                      ? 'border-teal-700 bg-teal-700 text-surface'
                      : 'border-hairline bg-subtle text-text-secondary hover:border-teal-700/50'
                  }`}
                >
                  {section.label}
                </button>
              );
            })}
          </nav>
        )}

        <h2 className="mt-3 text-lg font-semibold text-ink">{step.title}</h2>
        <p id="product-tour-description" className="muted-copy mt-1.5 text-sm leading-relaxed">
          {step.description}
        </p>

        {guides.length > 0 && (
          <ul className="mt-2.5 grid gap-1.5 pl-5 text-xs text-text-secondary leading-relaxed list-disc">
            {guides.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}

        {!anchorFound && (
          <p className="mt-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-ink" role="status">
            {t('Mục này đang nằm trong menu thu gọn hoặc màn hình khác với thiết bị hiện tại; bạn vẫn có thể đọc hướng dẫn và tiếp tục bình thường.')}
          </p>
        )}

        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={busy || index === 0} onClick={onBack}>
              {t('Quay lại')}
            </Button>
            <Button disabled={busy} onClick={onNext}>
              {index + 1 === total ? (replayMode ? t('Kết thúc xem lại') : t('Hoàn tất')) : t('Tiếp theo')}
            </Button>
          </div>
          {!replayMode && (
            <Button variant="quiet" disabled={busy} onClick={onPause}>
              {t('Tạm dừng')}
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}
