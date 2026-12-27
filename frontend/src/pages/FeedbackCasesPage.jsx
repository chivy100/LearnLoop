import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MessageSquare } from 'lucide-react';
import { feedbackApi } from '../api/feedback.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import StatusNotice from '../components/ui/status-notice.jsx';
import { intlLocale, t } from '../i18n/locale.js';
import { CASE_STATUS_LABELS, caseHistoryLine, caseStatusLabel } from '../features/support/case-status.js';

export default function FeedbackCasesPage() {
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

  async function load() {
    setLoading(true);
    setError(null);
    try {
      setItems(await feedbackApi.listSenderCases({ params: list.params }));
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
      await feedbackApi.verifyOrClose(item.caseRef, { action: 'verify', rating: Number(ratings[item.caseRef] || 5) });
      setNotice(t('Đã xác nhận đã giải quyết.'));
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
      {notice && <StatusNotice variant="success" onDismiss={() => setNotice('')}>{notice}</StatusNotice>}
      <ListControls list={list} label={t('Tìm trong phản hồi')} filters={[['status', t('Trạng thái'), CASE_STATUS_LABELS]]} sorts={[['submittedAt', t('Thời điểm gửi')], ['topic', t('Chủ đề')], ['status', t('Trạng thái')]]} pagination={items.pagination} />
      {loading ? (
        <SkeletonCardList count={2} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={MessageSquare}
          title={list.q ? t('Không tìm thấy kết quả phù hợp') : t('Bạn chưa gửi phản hồi nào')}
          description={list.q ? t('Hãy thử từ khóa khác.') : t('Khi bạn gửi phản hồi trong tổ chức học tập, trạng thái xử lý và câu trả lời sẽ xuất hiện tại đây.')}
        />
      ) : (
        <ul className="mt-5 grid gap-5 list-none p-0">
          {items.map((item) => (
            <li key={item.caseRef} className="border-b border-hairline pb-5 last:border-b-0">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="mt-0">{item.topic}</h2>
                <span className="status-pill status-validated">{caseStatusLabel(item)}</span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{item.body}</p>
              <p className="fine-print mt-2 tabular-nums">{t('Đã gửi ngày {value}', { value: new Date(item.submittedAt).toLocaleDateString(intlLocale()) })}</p>
              <p className="fine-print mt-1 font-mono break-all">{t('Mã hồ sơ: {ref}', { ref: item.caseRef })}</p>
              {item.identityAccessedAt && (
                <p className="notice mt-3" role="status">{t('Danh tính của bạn đã được truy xuất theo quy trình ngoại lệ ngày {value}.', { value: new Date(item.identityAccessedAt).toLocaleDateString(intlLocale()) })}</p>
              )}
              {item.responses?.map((entry, index) => (
                <p className="mt-3 rounded-lg bg-subtle p-3 text-sm whitespace-pre-wrap" key={index}>{entry.body}</p>
              ))}
              {item.history?.length > 0 && (
                <ol className="mt-3 grid gap-1 pl-5 list-decimal text-xs text-text-secondary" aria-label={t('Lịch sử hồ sơ')}>
                  {item.history.map((entry, index) => <li key={`${entry.toStatus}-${index}`}>{caseHistoryLine(entry)}</li>)}
                </ol>
              )}
              {item.status === 'responded' && (
                <div className="mt-4 flex flex-wrap items-end gap-3">
                  <label className="field" htmlFor={`rate-${item.caseRef}`}>
                    <span>{t('Đánh giá hỗ trợ (1–5)')}</span>
                    <select
                      id={`rate-${item.caseRef}`}
                      name={`rating_${item.caseRef}`}
                      value={ratings[item.caseRef] || '5'}
                      onChange={(event) => setRatings((current) => ({ ...current, [item.caseRef]: event.target.value }))}
                    >
                      {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
                    </select>
                  </label>
                  <Button disabled={busyRef === item.caseRef} onClick={() => verify(item)}>
                    {busyRef === item.caseRef ? t('Đang lưu…') : t('Xác nhận đã giải quyết')}
                  </Button>
                </div>
              )}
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
