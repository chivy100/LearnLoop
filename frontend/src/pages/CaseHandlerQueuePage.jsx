import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import { feedbackApi } from '../api/feedback.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import StatusNotice from '../components/ui/status-notice.jsx';
import { t } from '../i18n/locale.js';
import { CASE_STATUS_LABELS } from '../features/support/case-status.js';

export default function CaseHandlerQueuePage() {
  const { orgId } = useParams();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyRef, setBusyRef] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');
  const [details, setDetails] = useState({});
  const [draftAction, setDraftAction] = useState(null);
  const [draftText, setDraftText] = useState('');
  const [pagination, setPagination] = useState(null);
  const list = useListQuery('createdAt', 'desc');

  const load = useCallback(async (cursor = null, append = false) => {
    if (!append) setLoading(true);
    setError(null);
    try {
      const page = await feedbackApi.listHandlerCases(orgId, { params: list.params });
      setItems((current) => (append ? [...current, ...page.items] : page.items));
      setPagination(page.pagination);
    } catch (requestError) {
      setError(requestError);
    } finally {
      if (!append) setLoading(false);
    }
  }, [orgId, list.params]);

  useEffect(() => { void load(); }, [load]);

  async function act(item, nextStatus, text = '') {
    if (['rejected', 'closed'].includes(nextStatus) && !text.trim()) {
      setError(t('Vui lòng nhập lý do trước khi tiếp tục.'));
      return;
    }
    if (nextStatus === 'responded' && !text.trim()) {
      setError(t('Vui lòng nhập nội dung phản hồi trước khi gửi.'));
      return;
    }
    setBusyRef(item.caseRef);
    setError(null);
    try {
      if (nextStatus === 'responded') await feedbackApi.respond(orgId, item.caseRef, text);
      else await feedbackApi.transition(orgId, item.caseRef, nextStatus, text);
      setNotice(t('Đã chuyển hồ sơ sang trạng thái {value}.', { value: CASE_STATUS_LABELS[nextStatus] || nextStatus }));
      setDraftAction(null);
      setDraftText('');
      await load();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusyRef(null);
    }
  }

  async function showDetails(item) {
    setBusyRef(item.caseRef);
    setError(null);
    try {
      const detail = await feedbackApi.getHandlerCase(orgId, item.caseRef);
      setDetails((current) => ({ ...current, [item.caseRef]: detail }));
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusyRef(null);
    }
  }

  return (
    <div className="grid gap-5 ll-enter">
      <PageHeader
        eyebrow={t('Hỗ trợ học tập tổ chức')}
        title={t('Hàng đợi xử lý phản hồi')}
        description={t('Danh tính người gửi và thời gian gửi chính xác được ẩn hoàn toàn.')}
        titleId="case-queue-title"
        helpTo="/help"
      />
      <Card className="content-card">
      <CanonicalErrorAlert error={error} onRetry={() => { void load(); }} />
      {notice && <StatusNotice variant="success" onDismiss={() => setNotice('')}>{notice}</StatusNotice>}

      <ListControls list={list} label={t('Tìm trong hồ sơ')} filters={[['status', t('Trạng thái'), CASE_STATUS_LABELS]]} sorts={[['createdAt', t('Thời điểm tạo')], ['topic', t('Chủ đề')], ['status', t('Trạng thái')]]} pagination={pagination} />
      {loading ? (
        <SkeletonCardList count={2} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title={list.q ? t('Không tìm thấy kết quả phù hợp') : t('Không có hồ sơ phản hồi nào trong hàng đợi')}
          description={list.q ? t('Hãy thử từ khóa khác.') : t('Khi người học gửi phản hồi thuộc phạm vi phụ trách của bạn, hồ sơ sẽ xuất hiện tại đây.')}
        />
      ) : (
        <ul className="mt-5 grid gap-5 list-none p-0">
          {items.map((item) => (
            <li key={item.caseRef} className="border-b border-hairline pb-5 last:border-b-0">
              <article>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="mt-0">{item.topic}</h2>
                  <span className="status-pill status-validated">{CASE_STATUS_LABELS[item.status] || item.status}</span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{item.body}</p>
                <p className="fine-print mt-2 tabular-nums">{t('Kỳ gửi: {displayPeriodBucket}', { displayPeriodBucket: item.displayPeriodBucket })}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {item.status === 'received' && <Button disabled={busyRef === item.caseRef} onClick={() => act(item, 'classified')}>{t('Phân loại')}</Button>}
                  {item.status === 'classified' && <Button disabled={busyRef === item.caseRef} onClick={() => act(item, 'assigned')}>{t('Nhận xử lý')}</Button>}
                  {item.status === 'assigned' && <Button disabled={busyRef === item.caseRef} onClick={() => act(item, 'in_progress')}>{t('Bắt đầu xử lý')}</Button>}
                  {item.status === 'in_progress' && <Button disabled={busyRef === item.caseRef} onClick={() => { setDraftAction({ caseRef: item.caseRef, nextStatus: 'responded' }); setDraftText(''); }}>{t('Phản hồi')}</Button>}
                  <Button variant="quiet" disabled={busyRef === item.caseRef} onClick={() => showDetails(item)}>{details[item.caseRef] ? t('Tải lại lịch sử') : t('Xem lịch sử')}</Button>
                  {['received', 'classified', 'assigned', 'in_progress'].includes(item.status) && <Button variant="quiet" disabled={busyRef === item.caseRef} onClick={() => { setDraftAction({ caseRef: item.caseRef, nextStatus: 'rejected' }); setDraftText(''); }}>{t('Từ chối')}</Button>}
                  {['assigned', 'in_progress', 'responded'].includes(item.status) && <Button variant="quiet" disabled={busyRef === item.caseRef} onClick={() => { setDraftAction({ caseRef: item.caseRef, nextStatus: 'closed' }); setDraftText(''); }}>{t('Đóng')}</Button>}
                </div>
                {draftAction?.caseRef === item.caseRef && (
                  <form className="mt-4 grid gap-3" onSubmit={(event) => { event.preventDefault(); void act(item, draftAction.nextStatus, draftText); }}>
                    <label className="field" htmlFor={`case-draft-${item.caseRef}`}>
                      <span>{draftAction.nextStatus === 'responded' ? t('Nội dung phản hồi gửi người học') : t('Lý do ({nextStatus})', { nextStatus: draftAction.nextStatus })}</span>
                      <textarea
                        id={`case-draft-${item.caseRef}`}
                        name={`caseDraft_${item.caseRef}`}
                        className="min-h-24"
                        required
                        maxLength={draftAction.nextStatus === 'responded' ? 65_535 : 500}
                        value={draftText}
                        onChange={(event) => setDraftText(event.target.value)}
                      />
                    </label>
                    <div className="flex gap-2">
                      <Button type="submit" disabled={busyRef === item.caseRef}>{busyRef === item.caseRef ? t('Đang lưu…') : t('Gửi')}</Button>
                      <Button type="button" variant="quiet" onClick={() => setDraftAction(null)}>{t('Hủy')}</Button>
                    </div>
                  </form>
                )}
                {details[item.caseRef] && (
                  <section className="mt-4 rounded-xl bg-subtle p-4" aria-label={t('Lịch sử hồ sơ')}>
                    <h3 className="text-sm font-semibold text-teal-900">{t('Lịch sử xử lý và phản hồi')}</h3>
                    <ol className="mt-2 grid gap-1.5 text-xs text-text-secondary pl-5 list-decimal">
                      {details[item.caseRef].history.map((entry, index) => (
                        <li key={`${entry.toStatus}-${index}`}>{CASE_STATUS_LABELS[entry.fromStatus] || entry.fromStatus || t('mới')} → {CASE_STATUS_LABELS[entry.toStatus] || entry.toStatus} · {entry.displayPeriodBucket || ''}{entry.reason ? ` · ${entry.reason}` : ''}</li>
                      ))}
                    </ol>
                    <ul className="mt-3 grid gap-2 list-none p-0 text-sm">
                      {details[item.caseRef].responses.map((entry, index) => <li key={index} className="whitespace-pre-wrap">{entry.body}</li>)}
                    </ul>
                  </section>
                )}
              </article>
            </li>
          ))}
        </ul>
      )}
      </Card>
    </div>
  );
}
