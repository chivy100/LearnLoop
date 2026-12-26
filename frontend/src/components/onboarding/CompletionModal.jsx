import { Link } from 'react-router-dom';
import Dialog from '../ui/dialog.jsx';
import Button from '../ui/button.jsx';
import { resolveOnboardingRoute } from './tour-steps.js';
import { t } from '../../i18n/locale.js';

export default function CompletionModal({
  open,
  tourSteps = [],
  organizationPublicId = null,
  onClose,
}) {
  if (!open) return null;

  const uniqueSections = [];
  const seen = new Set();
  for (const step of tourSteps) {
    if (step.sectionLabel && !seen.has(step.sectionLabel)) {
      seen.add(step.sectionLabel);
      uniqueSections.push(step.sectionLabel);
    }
  }

  const nextAction = tourSteps.find((s) => s.section === 'workflows' && s.routePath)
    || tourSteps.find((s) => s.section === 'modules' && s.routePath)
    || null;
  const nextRoute = nextAction ? resolveOnboardingRoute(nextAction.routePath, organizationPublicId) : '/app';

  return (
    <Dialog
      open={open}
      title={t('Bạn đã sẵn sàng sử dụng LearnLoop')}
      description={t('Tiến độ hướng dẫn đã được lưu trên máy chủ. Lượt giới thiệu này sẽ không tự mở lại ở những lần đăng nhập sau.')}
      onClose={onClose}
      closeLabel={t('Đóng tổng kết')}
      footer={(
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Link
            to="/help"
            onClick={onClose}
            className="inline-flex min-h-10 items-center rounded-xl border border-hairline px-3.5 text-sm font-medium text-ink hover:bg-subtle no-underline"
          >
            {t('Trung tâm hướng dẫn')}
          </Link>
          {nextRoute && (
            <Link
              to={nextRoute}
              onClick={onClose}
              className="inline-flex min-h-10 items-center rounded-xl border border-teal-700 bg-teal-700 px-4 text-sm font-semibold text-surface hover:bg-teal-800 no-underline"
            >
              {t('Mở nghiệp vụ chính')}
            </Link>
          )}
          <Button variant="secondary" onClick={onClose}>
            {t('Đóng')}
          </Button>
        </div>
      )}
    >
      <div className="grid gap-3">
        <p className="text-sm font-medium text-ink">{t('Các phần đã hoàn thành:')}</p>
        <ul className="grid gap-1.5 pl-5 text-sm text-text-secondary list-disc">
          {uniqueSections.map((label) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
        <p className="fine-print mt-1">
          {t('Cần xem lại hướng dẫn bất kỳ lúc nào? Nhấn mục')}{' '}<strong>{t('Hướng dẫn')}</strong>{' '}{t('trên thanh trên cùng để mở chế độ phát lại (không làm mất trạng thái đã hoàn thành).')}
        </p>
      </div>
    </Dialog>
  );
}
