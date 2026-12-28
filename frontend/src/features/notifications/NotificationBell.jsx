import { NavLink } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { t } from '../../i18n/locale.js';
import { useNotifications } from './NotificationsProvider.jsx';

export const countText = (count) => (count > 99 ? '99+' : String(count));

/** A number for news, a plain dot when only work is waiting. */
export default function NotificationBell() {
  const { summary } = useNotifications();
  const news = summary.unread + summary.feedbackUpdates;
  const waiting = summary.casesWaiting.reduce((sum, item) => sum + item.total, 0);
  const label = [
    news > 0 ? t('Thông báo: {count} mục mới', { count: news }) : t('Thông báo của bạn'),
    waiting > 0 ? t('{count} phản hồi đang chờ bạn xử lý', { count: waiting }) : null,
  ].filter(Boolean).join(', ');
  return (
    <NavLink to="/notifications" className="topbar-bell" aria-label={label} title={label}>
      <Bell size={20} aria-hidden="true" />
      {news > 0 ? <span className="topbar-bell-count" aria-hidden="true">{countText(news)}</span> : waiting > 0 && <span className="topbar-bell-dot" aria-hidden="true" />}
    </NavLink>
  );
}

/** The same count beside a menu item. */
export function MenuCount({ count, label }) {
  if (!count) return null;
  return <span className="sidebar-count"><span aria-hidden="true">{countText(count)}</span><span className="sr-only">{label}</span></span>;
}
