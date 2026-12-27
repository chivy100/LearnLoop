import Dialog from '../ui/dialog.jsx';
import Button from '../ui/button.jsx';
import BrandLogo from '../BrandLogo.jsx';
import { t } from '../../i18n/locale.js';

const DEFAULT_WELCOME_TITLE = t('Chào mừng bạn đến với LearnLoop!');
const DEFAULT_WELCOME_DESCRIPTION =
  t('Chúng tôi sẽ cùng bạn khám phá các khu vực và chức năng phù hợp với vai trò của bạn. Sau phần giới thiệu, bạn sẽ biết cách sử dụng LearnLoop trong những hoạt động hằng ngày.');
const DEFAULT_GUIDE_POINTS = [
  t('Hướng dẫn được thiết kế theo vai trò hiện tại.'),
  t('Bạn có thể tạm dừng và tiếp tục vào lần sau.'),
  t('Bạn có thể tìm lại hướng dẫn trong Trung tâm hướng dẫn.'),
];

export default function WelcomeModal({
  item,
  onboardingStatus = 'PENDING',
  progressSummary = null,
  busy = false,
  onStart,
  onPause,
  onDismiss,
}) {
  if (!item) return null;

  const isResume = onboardingStatus === 'IN_PROGRESS';
  const completedCount = (progressSummary?.completedTourSteps || 0) + (progressSummary?.skippedTourSteps || 0);
  const totalCount = progressSummary?.totalTourSteps || 0;
  const percent = progressSummary?.percentComplete || 0;

  const heading = isResume
    ? t('Tiếp tục khám phá LearnLoop')
    : (item.title || DEFAULT_WELCOME_TITLE);

  const description = isResume
    ? t('Bạn đã xem {completedCount}/{totalCount} bước ({percent}%). Hệ thống sẽ đưa bạn quay lại đúng phần đang dừng.', { completedCount, totalCount, percent })
    : (item.description || DEFAULT_WELCOME_DESCRIPTION);

  const primaryLabel = isResume ? t('Tiếp tục hướng dẫn') : t('Bắt đầu khám phá');
  const guides = Array.isArray(item.actionGuide) && item.actionGuide.length > 0
    ? item.actionGuide
    : DEFAULT_GUIDE_POINTS;

  return (
    <Dialog
      open={Boolean(item)}
      title={heading}
      description={description}
      onClose={() => {
        if (!busy) onPause?.();
      }}
      closeLabel={t('Để sau')}
      closeOnBackdrop={false}
      footer={(
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          {onDismiss && (
            <Button variant="quiet" disabled={busy} onClick={onDismiss} className="whitespace-nowrap">
              {t('Bỏ qua hướng dẫn')}
            </Button>
          )}
          <div className="ml-auto flex items-center gap-2">
            <Button variant="secondary" disabled={busy} onClick={onPause} className="whitespace-nowrap">
              {t('Để sau')}
            </Button>
            <Button disabled={busy} onClick={onStart} className="whitespace-nowrap">
              {primaryLabel}
            </Button>
          </div>
        </div>
      )}
    >
      <div className="grid gap-4">
        <div className="rounded-xl border border-hairline bg-subtle p-4 flex items-center justify-between gap-3">
          <BrandLogo showTagline />
          {isResume && totalCount > 0 && (
            <span className="status-pill status-validated tabular-nums">{percent}%</span>
          )}
        </div>

        {isResume && totalCount > 0 && (
          <div className="ll-tour-progress" aria-label={t('Tiến độ hướng dẫn {percent}%', { percent })}>
            <div className="ll-tour-progress-fill" style={{ width: `${percent}%` }} />
          </div>
        )}

        <ul className="grid gap-2 pl-5 text-sm text-text-secondary leading-relaxed list-disc">
          {guides.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}
