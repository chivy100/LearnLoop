import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { MessageSquare } from 'lucide-react';
import { feedbackApi } from '../api/feedback.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button, { buttonStyles } from '../components/ui/button.jsx';
import { useAuth } from '../auth/AuthProvider.jsx';
import { mayOpenOrgPage } from '../auth/page-access.js';
import { Card } from '../components/ui/card.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import { intlLocale, t } from '../i18n/locale.js';
import { useNotifications } from '../features/notifications/NotificationsProvider.jsx';
import { CASE_STATUS_LABELS, caseHistoryLine, caseStatusLabel, shortCaseRef } from '../features/support/case-status.js';
import Toast from '../components/ui/toast.jsx';

export default function FeedbackCasesPage() {
  const { refresh } = useNotifications();
  const { orgContexts = [], activeOrganizationPublicId } = useAuth();
  // Feedback is sent inside an organization: the chosen one if it allows it, otherwise the first that does.
  const writable = orgContexts.filter((context) => mayOpenOrgPage('feedback', context.roles ?? []));
  const writeIn = writable.find((context) => context.organizationPublicId === activeOrganizationPublicId) ?? writable[0];
  const [items, setItems] = useState([]);
  const [searchParams] = useSearchParams();
  const list = useListQuery('submittedAt', 'desc', searchParams.get('case') ?? '');
  const [loading, setLoading] = useState(true);
  const [busyRef, setBusyRef] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');
  const [ratings, setRatings] = useState({});
  const [closeRef, setCloseRef] = useState(null);
  const [closeReason, setCloseReason] = useState('');
  const [reopenRef, setReopenRef] = useState(null);
  const [followUp, setFollowUp] = useState('');

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const found = await feedbackApi.listSenderCases({ params: list.params });
      setItems(found);
      // What is on screen counts as seen. If this is not saved, the page simply marks it as new again.
      const updated = found.filter((item) => item.hasUpdate).map((item) => item.caseRef);
      if (updated.length > 0) void feedbackApi.markSeen(updated).then(() => refresh({ force: true })).catch(() => {});
    } catch (requestError) {
      setError(requestError);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, [list.params]);

  async function verify(item) {
    setBusyRef(item.caseRef);
    setError(null);
    try {
      await feedbackApi.verifyOrClose(item.caseRef, { action: 'verify', rating: Number(ratings[item.caseRef]) });
      setNotice(t('Đã xác nhận đã giải quyết.'));
      await load();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusyRef(null);
    }
  }

  async function reopen(item) {
    if (!followUp.trim()) {
      setError(t('Vui lòng viết điều còn chưa được giải quyết.'));
      return;
    }
    setBusyRef(item.caseRef);
    setError(null);
    try {
      await feedbackApi.verifyOrClose(item.caseRef, { action: 'reopen', message: followUp.trim() });
      setNotice(t('Đã gửi. Người xử lý sẽ trao đổi tiếp và vẫn không biết bạn là ai.'));
      setReopenRef(null);
      setFollowUp('');
      await load();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusyRef(null);
    }
  }

  async function close(item) {
    const isWithdrawal = ['received', 'classified'].includes(item.status);
    if (!closeReason.trim()) {
      setError(isWithdrawal ? t('Vui lòng nhập lý do rút phản hồi.') : t('Vui lòng nhập lý do đóng hồ sơ.'));
      return;
    }
    setBusyRef(item.caseRef);
    setError(null);
    try {
      await feedbackApi.verifyOrClose(item.caseRef, { action: 'close', reason: closeReason.trim() });
      setNotice(isWithdrawal ? t('Đã rút phản hồi.') : t('Đã đóng hồ sơ phản hồi.'));
      setCloseRef(null);
      setCloseReason('');
      await load();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusyRef(null);
    }
  }

  return (
    <div className="grid gap-5 ll-enter">
      <PageHeader
        eyebrow={t('Hỗ trợ học tập')}
        title={t('Phản hồi của tôi')}
        description={t('Theo dõi tiến độ xử lý các phản hồi bạn đã gửi và xác nhận khi vấn đề được giải quyết.')}
        titleId="feedback-cases-title"
        helpTo="/help"
      />
      <Card className="content-card">
      <CanonicalErrorAlert error={error} onRetry={() => { void load(); }} />
      {notice && <Toast onDismiss={() => setNotice('')}>{notice}</Toast>}
      <ListControls list={list} label={t('Tìm trong phản hồi')} filters={[['status', t('Trạng thái'), CASE_STATUS_LABELS]]} sorts={[['submittedAt', t('Thời điểm gửi')], ['topic', t('Chủ đề')], ['status', t('Trạng thái')]]} pagination={items.pagination} />
      {loading ? (
        <SkeletonCardList count={2} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={MessageSquare}
          title={list.q ? t('Không tìm thấy kết quả phù hợp') : t('Bạn chưa gửi phản hồi nào')}
          description={list.q ? t('Hãy thử từ khóa khác.') : writeIn
            ? t('Khi bạn gửi phản hồi trong tổ chức học tập, trạng thái xử lý và câu trả lời sẽ xuất hiện tại đây.')
            : t('Phản hồi được gửi trong tổ chức học tập. Khi bạn tham gia một tổ chức với vai trò người học, bạn có thể gửi tại đó.')}
          action={!list.q && writeIn && (
            <Link className={buttonStyles()} to={`/orgs/${encodeURIComponent(writeIn.organizationPublicId)}/support/feedback`}>{t('Gửi phản hồi')}</Link>
          )}
        />
      ) : (
        <ul className="mt-5 grid gap-5 list-none p-0">
          {items.map((item) => (
            <li key={item.caseRef} className="border-b border-hairline pb-5 last:border-b-0">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="mt-0">{item.topic}</h2>
                <span className="flex flex-wrap gap-2">
                  {item.hasUpdate && <span className="status-pill status-verified_active">{t('Có cập nhật mới')}</span>}
                  <span className="status-pill status-validated">{caseStatusLabel(item)}</span>
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{item.body}</p>
              <p className="fine-print mt-2 tabular-nums">{t('Đã gửi ngày {value}', { value: new Date(item.submittedAt).toLocaleDateString(intlLocale()) })}</p>
              <p className="fine-print mt-1 font-mono break-all">{t('Mã hồ sơ: {ref}', { ref: shortCaseRef(item.caseRef) })}</p>
              {item.identityAccessedAt && (
                <p className="notice mt-3" role="status">{t('Danh tính của bạn đã được truy xuất theo quy trình ngoại lệ ngày {value}.', { value: new Date(item.identityAccessedAt).toLocaleDateString(intlLocale()) })}</p>
              )}
              {item.responses?.map((entry, index) => (
                <div className="mt-3 rounded-lg bg-subtle p-3 text-sm" key={index}>
                  <p className="fine-print font-semibold">
                    {entry.responderType === 'sender_masked' ? t('Bạn viết thêm') : t('Người xử lý trả lời')}
                    {entry.createdAt && `, ${new Date(entry.createdAt).toLocaleDateString(intlLocale())}`}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap">{entry.body}</p>
                </div>
              ))}
              {item.history?.length > 0 && (
                <ol className="mt-3 grid gap-1 pl-5 list-decimal text-xs text-text-secondary" aria-label={t('Lịch sử hồ sơ')}>
                  {item.history.map((entry, index) => <li key={`${entry.toStatus}-${index}`}>{caseHistoryLine(entry)}</li>)}
                </ol>
              )}
              {item.status === 'responded' && (
                <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); void verify(item); }}>
                  <label className="field" htmlFor={`rate-${item.caseRef}`}>
                    <span>{t('Đánh giá hỗ trợ (1–5)')}</span>
                    <select
                      id={`rate-${item.caseRef}`}
                      required
                      name={`rating_${item.caseRef}`}
                      value={ratings[item.caseRef] ?? ''}
                      onChange={(event) => setRatings((current) => ({ ...current, [item.caseRef]: event.target.value }))}
                    >
                      <option value="">{t('Chọn số điểm')}</option>
                      {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
                    </select>
                  </label>
                  <Button type="submit" disabled={busyRef === item.caseRef}>
                    {busyRef === item.caseRef ? t('Đang lưu…') : t('Xác nhận đã giải quyết')}
                  </Button>
                </form>
              )}
              {item.status === 'responded' && (reopenRef === item.caseRef ? (
                <form className="mt-4 grid gap-3" onSubmit={(event) => { event.preventDefault(); void reopen(item); }}>
                  <label className="field" htmlFor={`reopen-${item.caseRef}`}>
                    <span>{t('Điều gì còn chưa được giải quyết?')}</span>
                    <textarea
                      id={`reopen-${item.caseRef}`}
                      name={`followUp_${item.caseRef}`}
                      className="min-h-24"
                      required
                      value={followUp}
                      onChange={(event) => setFollowUp(event.target.value)}
                    />
                  </label>
                  <div className="flex gap-2">
                    <Button type="submit" disabled={busyRef === item.caseRef}>{t('Gửi và trao đổi tiếp')}</Button>
                    <Button type="button" variant="quiet" onClick={() => setReopenRef(null)}>{t('Hủy')}</Button>
                  </div>
                </form>
              ) : (
                <Button className="mt-4 mr-2" variant="secondary" disabled={busyRef === item.caseRef} onClick={() => { setReopenRef(item.caseRef); setFollowUp(''); }}>
                  {t('Chưa giải quyết, cần trao đổi tiếp')}
                </Button>
              ))}
              {((['received', 'classified'].includes(item.status) && !item.isAssigned) || ['assigned', 'in_progress', 'responded'].includes(item.status)) && (() => {
                const isWithdrawal = ['received', 'classified'].includes(item.status);
                const actionLabel = isWithdrawal ? t('Rút phản hồi') : t('Đóng hồ sơ');
                const reasonLabel = isWithdrawal ? t('Lý do rút phản hồi') : t('Lý do đóng hồ sơ');
                return closeRef === item.caseRef ? (
                  <form className="mt-4 grid gap-3" onSubmit={(event) => { event.preventDefault(); void close(item); }}>
                    <label className="field" htmlFor={`close-reason-${item.caseRef}`}>
                      <span>{reasonLabel}</span>
                      <textarea
                        id={`close-reason-${item.caseRef}`}
                        name={`closeReason_${item.caseRef}`}
                        className="min-h-20"
                        required
                        maxLength={500}
                        value={closeReason}
                        onChange={(event) => setCloseReason(event.target.value)}
                      />
                    </label>
                    <div className="flex gap-2">
                      <Button type="submit" disabled={busyRef === item.caseRef}>{actionLabel}</Button>
                      <Button type="button" variant="quiet" onClick={() => setCloseRef(null)}>{t('Hủy')}</Button>
                    </div>
                  </form>
                ) : (
                  <Button className="mt-4" variant="quiet" disabled={busyRef === item.caseRef} onClick={() => { setCloseRef(item.caseRef); setCloseReason(''); }}>
                    {actionLabel}
                  </Button>
                );
              })()}
            </li>
          ))}
        </ul>
      )}
      </Card>
    </div>
  );
}
