import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, BookOpen, Check, FileCheck, Lightbulb, MessageSquare, Users, UserCog } from 'lucide-react';
import { listNotifications, markNotificationsRead } from '../api/notifications.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import { pageRefusal } from '../auth/page-access.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button, { buttonStyles } from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import { formatWorkspaceName } from '../components/ui/display-hygiene.js';
import EmptyState from '../components/ui/empty-state.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import StatusNotice from '../components/ui/status-notice.jsx';
import { isNewer, useNotifications } from '../features/notifications/NotificationsProvider.jsx';
import { describeNotification } from '../features/notifications/notification-text.js';
import { intlLocale, t } from '../i18n/locale.js';

const SMALL = 'min-h-10 px-3 py-1.5';

/** One picture per kind of notice, so a list can be scanned. */
const KINDS = Object.freeze([['GROUP_', Users], ['PROPOSAL_', Lightbulb], ['OUTCOME_', Lightbulb], ['SUPPORT_', MessageSquare], ['EVIDENCE_', FileCheck], ['JOURNAL_', BookOpen], ['ORG_', UserCog], ['ACCOUNT_', UserCog], ['PLATFORM_', UserCog], ['COHORT_', Users]]);
const kindIcon = (event) => KINDS.find(([prefix]) => String(event).startsWith(prefix))?.[1] ?? Bell;

export default function NotificationsPage() {
  const { platformRoles, orgContexts, setActiveOrganizationPublicId } = useAuth();
  const { summary, setSummary, refresh } = useNotifications();
  const navigate = useNavigate();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [items, setItems] = useState([]);
  const [nextBefore, setNextBefore] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [newestShown, setNewestShown] = useState(null);
  const request = useRef(null);

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError(null);
    try {
      const page = await listNotifications({ unreadOnly, signal: controller.signal });
      if (controller.signal.aborted) return;
      setItems(page.items);
      setNextBefore(page.nextBefore);
      setNewestShown(page.items[0]?.id ?? '0');
    } catch (requestError) {
      if (!controller.signal.aborted) setError(requestError);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [unreadOnly]);

  useEffect(() => {
    void load();
    void refresh({ force: true });
    return () => request.current?.abort();
  }, [load, refresh]);

  async function loadMore() {
    const { signal } = request.current;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await listNotifications({ before: nextBefore, unreadOnly, signal });
      if (signal.aborted) return;
      setItems((current) => [...current, ...page.items]);
      setNextBefore(page.nextBefore);
    } catch (requestError) {
      if (!signal.aborted) setError(requestError);
    } finally {
      setLoadingMore(false);
    }
  }

  async function markRead(selection, isMarked) {
    setBusy(true);
    setError(null);
    try {
      setSummary(await markNotificationsRead(selection));
      setItems((current) => current.map((item) => (isMarked(item) ? { ...item, read: true } : item)));
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  }
  const markOne = (item) => markRead({ ids: [item.id] }, (other) => other.id === item.id);
  const markAll = () => markRead({ upToId: summary.latestUnreadId }, (item) => !isNewer(item.id, summary.latestUnreadId));

  function openWorkspace(item) {
    if (!item.read) void markOne(item);
    if (setActiveOrganizationPublicId(item.organization.publicId)) navigate('/app');
  }

  function actionFor(item, { to, openOrganization }) {
    if (openOrganization) {
      const isMember = orgContexts.some((context) => context.organizationPublicId === item.organization.publicId);
      return isMember && <Button variant="secondary" className={SMALL} onClick={() => openWorkspace(item)}>{t('Mở không gian này')}</Button>;
    }
    // Rights may have changed since the notice was written: never offer a page that will then refuse.
    if (!to || pageRefusal(to, { platformRoles, orgContexts })) return null;
    return <Link className={buttonStyles({ variant: 'secondary', className: SMALL })} to={to} onClick={() => { if (!item.read) void markOne(item); }}>{t('Xem')}</Link>;
  }

  const hasNewer = newestShown !== null && !loading && isNewer(summary.latestUnreadId, newestShown);

  return (
    <div className="grid gap-5 ll-enter">
      <PageHeader
        eyebrow={t('Tài khoản & hỗ trợ')}
        title={t('Thông báo của bạn')}
        description={t('Những việc liên quan trực tiếp tới bạn, từ mọi tổ chức và nhóm bạn tham gia.')}
        titleId="notifications-title"
        helpTo="/help"
      />

      {(summary.feedbackUpdates > 0 || summary.casesWaiting.length > 0) && (
        <Card className="content-card" aria-labelledby="notifications-waiting">
          <h2 id="notifications-waiting" className="mt-0">{t('Đang chờ bạn')}</h2>
          <ul className="mt-3 grid list-none gap-3 p-0">
            {summary.feedbackUpdates > 0 && (
              <li className="flex flex-wrap items-center justify-between gap-3">
                <span className="min-w-0">{t('{count} phản hồi bạn đã gửi có cập nhật mới.', { count: summary.feedbackUpdates })}</span>
                <Link className={buttonStyles({ variant: 'secondary', className: SMALL })} to="/me/feedback-cases">{t('Xem phản hồi của tôi')}</Link>
              </li>
            )}
            {summary.casesWaiting.map((entry) => (
              <li key={entry.organizationPublicId} className="flex flex-wrap items-center justify-between gap-3">
                <span className="min-w-0 break-words">{t('{count} phản hồi đang chờ xử lý tại {organization}.', { count: entry.total, organization: formatWorkspaceName(entry.organizationName) })}</span>
                <Link className={buttonStyles({ variant: 'secondary', className: SMALL })} to={`/orgs/${encodeURIComponent(entry.organizationPublicId)}/support/cases`}>{t('Mở hàng đợi hỗ trợ')}</Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="content-card" aria-labelledby="notifications-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('Lọc thông báo')}>
            {[[false, t('Tất cả')], [true, summary.unread > 0 ? t('Chưa đọc ({count})', { count: summary.unread }) : t('Chưa đọc')]].map(([value, label]) => (
              <Button key={String(value)} variant={unreadOnly === value ? 'primary' : 'secondary'} className={SMALL} aria-pressed={unreadOnly === value} onClick={() => setUnreadOnly(value)}>{label}</Button>
            ))}
          </div>
          {summary.latestUnreadId !== null && <Button variant="quiet" className={SMALL} disabled={busy} onClick={() => void markAll()}>{t('Đánh dấu tất cả đã đọc')}</Button>}
        </div>
        <CanonicalErrorAlert error={error} onRetry={() => { void load(); }} />
        {hasNewer && (
          <StatusNotice variant="info" className="mt-4">
            {t('Có thông báo mới.')} <button type="button" className="font-semibold underline" onClick={() => void load()}>{t('Tải lại danh sách')}</button>
          </StatusNotice>
        )}
        {loading ? (
          <div className="mt-5"><SkeletonCardList count={3} /></div>
        ) : items.length === 0 ? (!error && (
          <EmptyState
            className="mt-5"
            icon={Bell}
            title={unreadOnly ? t('Bạn đã đọc hết thông báo') : t('Chưa có thông báo nào')}
            description={t('Khi có việc liên quan tới bạn, ví dụ được thêm vào tổ chức hay có kết quả duyệt, thông báo sẽ xuất hiện tại đây.')}
          />
        )) : (
          <ul className="mt-4 grid list-none p-0 ll-stagger">
            {items.map((item) => {
              const description = describeNotification(item);
              const Icon = kindIcon(item.event);
              return (
                <li key={item.id} className="notification-row" data-unread={item.read ? undefined : 'true'}>
                  <span className="notification-mark" aria-hidden="true" />
                  <Icon size={18} className="shrink-0 text-teal-700" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className={item.read ? 'break-words' : 'break-words font-semibold text-ink'}>
                      {!item.read && <span className="sr-only">{t('Chưa đọc')}: </span>}
                      {description.text}
                    </p>
                    <time className="mt-1 block text-xs text-muted tabular-nums" dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString(intlLocale(), { dateStyle: 'medium', timeStyle: 'short' })}</time>
                  </div>
                  <div className="notification-actions">
                    {actionFor(item, description)}
                    {!item.read && <button type="button" className="ll-icon-button" aria-label={t('Đã đọc')} title={t('Đã đọc')} disabled={busy} onClick={() => void markOne(item)}><Check size={18} aria-hidden="true" /></button>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {!loading && nextBefore && (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? t('Đang tải…') : t('Xem thông báo cũ hơn')}</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
