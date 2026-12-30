import Button from '../ui/button.jsx';
import { Card } from '../ui/card.jsx';
import { Link } from 'react-router-dom';
import { t } from '../../i18n/locale.js';

export default function OnboardingChecklist({ items, loading, error, busyKey, onComplete, onRetry }) {
  return <Card className="mt-6 p-5" aria-labelledby="onboarding-checklist-title"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="eyebrow">{t('Thiết lập tùy chọn')}</p><h2 id="onboarding-checklist-title">{t('Danh sách làm quen')}</h2></div>{loading && <span data-loading role="status" className="text-sm text-muted">{t('Đang tải danh sách…')}</span>}</div>
    {error && <div className="mt-3" role="alert"><p>{t('Không thể tải tiến độ làm quen.')}</p><Button variant="quiet" onClick={onRetry}>{t('Thử lại')}</Button></div>}
    {!loading && !error && items.length === 0 && <p className="muted-copy mt-3">{t('Chưa có mục thiết lập nào cho không gian này.')}</p>}
    {!error && items.length > 0 && <ul className="mt-3 grid gap-3 list-none p-0">{items.map((item) => <li key={item.key} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-hairline p-3"><div><h3 className="text-sm font-semibold">{item.title}</h3><p className="muted-copy text-sm">{item.description}{item.optional ? t(' (tùy chọn)') : ''}</p>{item.progressStatus && <p className="fine-print mt-1">{item.progressStatus === 'completed' ? t('Đã hoàn thành') : t('Đã bỏ qua')}</p>}</div>{!item.progressStatus && <div className="flex flex-wrap gap-2">{item.routePath && <Link className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-teal-700 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700" to={item.routePath}>{t('Mở')}</Link>}<Button variant="secondary" disabled={busyKey === item.key} onClick={() => onComplete(item.key, 'complete_step')}>{t('Đánh dấu xong')}</Button><Button variant="quiet" disabled={busyKey === item.key} onClick={() => onComplete(item.key, 'skip_step')}>{t('Bỏ qua')}</Button></div>}</li>)}</ul>}
  </Card>;
}
