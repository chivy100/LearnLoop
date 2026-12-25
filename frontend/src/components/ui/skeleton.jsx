import { cn } from './utils.js';
import { t } from '../../i18n/locale.js';

export function Skeleton({ className = '' }) {
  return <span className={cn('ll-skeleton', className)} aria-hidden="true" />;
}

export function SkeletonKpiStrip({ count = 4 }) {
  return (
    <div className="ll-kpi-strip" role="status" data-loading aria-label={t('Đang tải chỉ số tổng quan')}>
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="ll-kpi-card">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="mt-3 h-7 w-16" />
          <Skeleton className="mt-2 h-3 w-32" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonCardList({ count = 3 }) {
  return (
    <div className="grid gap-3" role="status" data-loading aria-label={t('Đang tải nội dung')}>
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="rounded-2xl border border-hairline bg-surface p-5">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="mt-3 h-3 w-full" />
          <Skeleton className="mt-2 h-3 w-2/3" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonTable({ rows = 4, cols = 4 }) {
  return (
    <div className="rounded-xl border border-hairline bg-surface p-4" role="status" data-loading aria-label={t('Đang tải bảng dữ liệu')}>
      <div className="grid gap-3">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {Array.from({ length: cols }).map((__, c) => (
              <Skeleton key={c} className={r === 0 ? 'h-3.5 w-3/4' : 'h-4 w-full'} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
