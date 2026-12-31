import { periodLabel } from '../api/education-model.js';
import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import { feedbackApi } from '../api/feedback.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button from '../components/ui/button.jsx';
import RevealPanel from '../components/ui/reveal-panel.jsx';
import { Card } from '../components/ui/card.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import { t } from '../i18n/locale.js';
import { CASE_STATUS_LABELS, caseHistoryLine, caseStatusLabel } from '../features/support/case-status.js';
import RecipientPicker, { useRecipients } from '../components/RecipientPicker.jsx';
import Toast from '../components/ui/toast.jsx';

// The steps a case normally goes through; a rejected or withdrawn one has left this path.
// It ends one of two ways, confirmed or closed, never one after the other.
const STAGES = ['received', 'assigned', 'in_progress', 'responded', 'end'];
const stageOf = (status) => STAGES.indexOf(status === 'classified' ? 'received' : ['verified', 'closed'].includes(status) ? 'end' : status);
const stageLabel = (code, status) => {
  if (code !== 'end') return CASE_STATUS_LABELS[code];
  return ['verified', 'closed'].includes(status) ? CASE_STATUS_LABELS[status] : t('Kết thúc: xác nhận hoặc đóng');
};

export default function CaseHandlerQueuePage() {
  const { orgId, caseRef: linkedCaseRef = '' } = useParams();
  const { orgContexts } = useAuth();
  const activeOrg = (orgContexts || []).find((ctx) => ctx.organizationPublicId === orgId) || null;
  const isOrgAdmin = Boolean(activeOrg?.roles?.map((r) => String(r).toLowerCase()).includes('org_admin'));
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyRef, setBusyRef] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');
  const [details, setDetails] = useState({});
  const [draftAction, setDraftAction] = useState(null);
  const [draftText, setDraftText] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [selectedHandlerPublicId, setSelectedHandlerPublicId] = useState('');
  const [pagination, setPagination] = useState(null);
  const list = useListQuery('createdAt', 'desc', linkedCaseRef);
  const handlers = useRecipients(orgId, { enabled: isOrgAdmin && draftAction?.nextStatus === 'reassign', purpose: 'support_handler' });

  const [selectedRef, setSelectedRef] = useState('');
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await feedbackApi.listHandlerCases(orgId, { params: list.params });
      setItems(page.items);
      setPagination(page.pagination);
    } catch (requestError) {
      setError(requestError);
    } finally {
      setLoading(false);
    }
  }, [orgId, list.params]);

  // A link to one case opens the queue on that case with its history.
  const { change } = list;
  useEffect(() => {
    if (!linkedCaseRef) return;
    change({ q: linkedCaseRef });
    void showDetails({ caseRef: linkedCaseRef });
  }, [linkedCaseRef, change]);

  useEffect(() => { void load(); }, [load]);

  // History that is already open is read again, so it shows the step just taken.
  async function reload(item) {
    await load();
    if (details[item.caseRef]) await showDetails(item);
  }

  function open(item, nextStatus) {
    setDraftAction({ caseRef: item.caseRef, nextStatus });
    setDraftText('');
    setDraftNote('');
    setSelectedHandlerPublicId('');
    setError(null);
  }

  async function act(item, nextStatus, text = '') {
    if (nextStatus === 'reassign') {
      if (!selectedHandlerPublicId) {
        setError(t('Vui lòng chọn người xử lý mới.'));
        return;
      }
      if (!text.trim()) {
        setError(t('Vui lòng nhập lý do phân công lại.'));
        return;
      }
      setBusyRef(item.caseRef);
      setError(null);
      try {
        const result = await feedbackApi.assign(orgId, item.caseRef, {
          assigneePublicId: selectedHandlerPublicId,
          reason: text.trim(),
        });
        setNotice(t('Đã phân công hồ sơ cho {name}.', { name: result.assignedHandlerDisplayName || t('người xử lý mới') }));
        setDraftAction(null);
        setDraftText('');
        setSelectedHandlerPublicId('');
        await reload(item);
      } catch (requestError) {
        setError(requestError);
      } finally {
        setBusyRef(null);
      }
      return;
    }
    if (nextStatus === 'identity' && text.trim().length < 20) {
      setError(t('Lý do đề nghị cần ít nhất 20 ký tự.'));
      return;
    }
    if (['rejected', 'closed'].includes(nextStatus) && !text.trim()) {
      setError(t('Vui lòng viết lời nhắn cho người gửi trước khi tiếp tục.'));
      return;
    }
    if (nextStatus === 'responded' && !text.trim()) {
      setError(t('Vui lòng nhập nội dung phản hồi trước khi gửi.'));
      return;
    }
    setBusyRef(item.caseRef);
    setError(null);
    try {
      const note = draftAction?.caseRef === item.caseRef ? draftNote.trim() : '';
      if (nextStatus === 'identity') await feedbackApi.requestIdentity(orgId, item.caseRef, text.trim());
      else if (nextStatus === 'responded') await feedbackApi.respond(orgId, item.caseRef, text, note);
      else await feedbackApi.transition(orgId, item.caseRef, nextStatus, text.trim(), note);
      setNotice(nextStatus === 'identity'
        ? t('Đã gửi đề nghị tới quản trị viên nền tảng. Chưa có danh tính nào được tiết lộ.')
        : t('Đã chuyển hồ sơ sang trạng thái {value}.', { value: CASE_STATUS_LABELS[nextStatus] || nextStatus }));
      setDraftAction(null);
      setDraftText('');
      setDraftNote('');
      await reload(item);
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

  const selected = items.find((item) => item.caseRef === selectedRef) ?? items.find((item) => item.caseRef === linkedCaseRef) ?? items[0];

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
      {notice && <Toast onDismiss={() => setNotice('')}>{notice}</Toast>}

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
        <div className="ll-queue mt-5">
          <ul className="ll-queue-list ll-stagger">
            {items.map((entry) => (
              <li key={entry.caseRef}>
                <button type="button" className={entry.caseRef === selected?.caseRef ? 'is-current' : undefined} aria-current={entry.caseRef === selected?.caseRef ? 'true' : undefined} onClick={() => { setSelectedRef(entry.caseRef); setDraftAction(null); setError(null); }}>
                  <strong>{entry.topic}</strong>
                  <span className="status-pill status-validated">{caseStatusLabel(entry)}</span>
                </button>
              </li>
            ))}
          </ul>
          {[selected].map((item) => (
              <article key={item.caseRef} className="ll-queue-detail">
                {!item.withdrawn && item.status !== 'rejected' && <ol className="ll-stages" aria-label={t('Tiến trình hồ sơ')}>
                  {STAGES.map((code, index) => <li key={code} className={index <= stageOf(item.status) ? 'is-done' : undefined}><span aria-hidden="true" style={{ animationDelay: `${index * 120}ms` }} />{stageLabel(code, item.status)}</li>)}
                </ol>}
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="mt-0">{item.topic}</h2>
                  <span className="flex flex-wrap gap-2">
                    {item.reopened && <span className="status-pill status-candidate">{t('Người gửi muốn trao đổi tiếp')}</span>}
                    <span className="status-pill status-validated">{caseStatusLabel(item)}</span>
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{item.body}</p>
                <p className="fine-print mt-2 tabular-nums">{t('Kỳ gửi: {displayPeriodBucket}', { displayPeriodBucket: periodLabel(item.displayPeriodBucket) })}</p>
                <p className="fine-print mt-1 font-mono break-all"><Link className="underline" to={`/orgs/${encodeURIComponent(orgId)}/support/cases/${encodeURIComponent(item.caseRef)}`}>{t('Mã hồ sơ: {ref}', { ref: item.caseRef })}</Link></p>
                {isOrgAdmin && (
                  <p className="fine-print mt-1">
                    {t('Người xử lý hiện tại: {name}', { name: item.assignedHandlerDisplayName || t('Chưa phân công') })}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  {['received', 'classified'].includes(item.status) && <Button disabled={busyRef === item.caseRef} onClick={() => act(item, 'assigned')}>{t('Nhận xử lý')}</Button>}
                  {item.status === 'assigned' && <Button disabled={busyRef === item.caseRef} onClick={() => act(item, 'in_progress')}>{t('Bắt đầu xử lý')}</Button>}
                  {item.status === 'in_progress' && <Button disabled={busyRef === item.caseRef} onClick={() => open(item, 'responded')}>{t('Phản hồi')}</Button>}
                  {item.status === 'responded' && <Button variant="secondary" disabled={busyRef === item.caseRef} onClick={() => open(item, 'responded')}>{t('Bổ sung câu trả lời')}</Button>}
                  {isOrgAdmin && ['received', 'classified', 'assigned', 'in_progress'].includes(item.status) && (
                    <Button
                      variant="secondary"
                      disabled={busyRef === item.caseRef}
                      onClick={() => open(item, 'reassign')}
                    >
                      {item.assignedHandlerPublicId ? t('Phân công lại') : t('Phân công người xử lý')}
                    </Button>
                  )}
                  <Button variant="quiet" disabled={busyRef === item.caseRef} onClick={() => showDetails(item)}>{details[item.caseRef] ? t('Tải lại lịch sử') : t('Xem lịch sử')}</Button>
                  {['received', 'classified', 'assigned', 'in_progress'].includes(item.status) && <Button variant="quiet" disabled={busyRef === item.caseRef} onClick={() => open(item, 'rejected')}>{t('Từ chối')}</Button>}
                  {['assigned', 'in_progress', 'responded'].includes(item.status) && <Button variant="quiet" disabled={busyRef === item.caseRef} onClick={() => open(item, 'closed')}>{t('Đóng')}</Button>}
                </div>
                {draftAction?.caseRef === item.caseRef && (
                  <RevealPanel key={draftAction.nextStatus}>
                    <form className="mt-4 grid gap-3" onSubmit={(event) => { event.preventDefault(); void act(item, draftAction.nextStatus, draftText); }}>
                      {draftAction.nextStatus === 'reassign' && (
                        <RecipientPicker
                          id={`case-assignee-${item.caseRef}`}
                          recipients={{ ...handlers, items: handlers.items.filter((person) => person.publicUserRef !== item.assignedHandlerPublicId) }}
                          valueKey="publicUserRef"
                          value={selectedHandlerPublicId}
                          onChange={setSelectedHandlerPublicId}
                          searchLabel={t('Tìm người xử lý theo tên')}
                          label={t('Người xử lý mới')}
                          placeholder={t('— Chọn người xử lý —')}
                          emptyText={t('Không tìm thấy người xử lý phù hợp trong tổ chức này.')}
                        />
                      )}
                      <label className="field" htmlFor={`case-draft-${item.caseRef}`}>
                        <span>
                          {draftAction.nextStatus === 'responded'
                            ? t('Nội dung phản hồi gửi người học')
                            : draftAction.nextStatus === 'reassign'
                              ? t('Lý do phân công lại (ghi chú nội bộ)')
                              : draftAction.nextStatus === 'identity'
                                ? t('Vì sao cần biết người gửi? (20–500 ký tự)')
                                : t('Lời nhắn cho người gửi')}
                        </span>
                        <textarea
                          id={`case-draft-${item.caseRef}`}
                          name={`caseDraft_${item.caseRef}`}
                          className="min-h-24"
                          required
                          maxLength={draftAction.nextStatus === 'responded' ? 65_535 : 500}
                          value={draftText}
                          onChange={(event) => setDraftText(event.target.value)}
                        />
                        <small className="text-muted">
                          {draftAction.nextStatus === 'reassign'
                            ? t('Người gửi không thấy nội dung này.')
                            : draftAction.nextStatus === 'identity'
                              ? t('Chỉ dùng khi có đe dọa an toàn, quấy rối, gian lận nghiêm trọng hoặc yêu cầu pháp lý. Quản trị viên nền tảng đọc nội dung này; không chép lại phản hồi hay thông tin cá nhân.')
                              : t('Người gửi đọc được nội dung này.')}
                        </small>
                      </label>
                      {['responded', 'rejected', 'closed'].includes(draftAction.nextStatus) && (
                        <label className="field" htmlFor={`case-note-${item.caseRef}`}>
                          <span>{t('Ghi chú nội bộ (tùy chọn)')}</span>
                          <textarea
                            id={`case-note-${item.caseRef}`}
                            name={`caseNote_${item.caseRef}`}
                            className="min-h-20"
                            maxLength={500}
                            value={draftNote}
                            onChange={(event) => setDraftNote(event.target.value)}
                          />
                          <small className="text-muted">{t('Chỉ người xử lý và quản trị tổ chức đọc được. Người gửi không thấy.')}</small>
                        </label>
                      )}
                      <div className="flex gap-2">
                        <Button type="submit" disabled={busyRef === item.caseRef}>{busyRef === item.caseRef ? t('Đang lưu…') : t('Gửi')}</Button>
                        <Button type="button" variant="quiet" onClick={() => setDraftAction(null)}>{t('Hủy')}</Button>
                      </div>
                    </form>
                  </RevealPanel>
                )}
                {details[item.caseRef] && (
                  <section className="mt-4 rounded-xl bg-subtle p-4" aria-label={t('Lịch sử hồ sơ')}>
                    <h3 className="text-sm font-semibold text-teal-900">{t('Lịch sử xử lý và phản hồi')}</h3>
                    <ol className="mt-2 grid gap-1.5 text-xs text-text-secondary pl-5 list-decimal">
                      {details[item.caseRef].history.map((entry, index) => (
                        <li key={`${entry.toStatus}-${index}`}>
                          {caseHistoryLine(entry)}
                          {entry.internalNote && <span className="mt-0.5 block text-ink">{t('Ghi chú nội bộ: {note}', { note: entry.internalNote })}</span>}
                        </li>
                      ))}
                    </ol>
                    <ul className="mt-3 grid gap-2 list-none p-0 text-sm">
                      {details[item.caseRef].responses.map((entry, index) => (
                        <li key={index} className="whitespace-pre-wrap">
                          <strong>{entry.responderType === 'sender_masked' ? t('Người gửi viết thêm') : t('Đã trả lời')}: </strong>{entry.body}
                        </li>
                      ))}
                    </ul>
                    <div className="mt-4 border-t border-hairline pt-3 text-sm">
                      {details[item.caseRef].identityRequest && (
                        <p role="status">
                          {{
                            pending: t('Đã đề nghị truy xuất danh tính, đang chờ quản trị viên nền tảng.'),
                            completed: t('Quản trị viên nền tảng đã truy xuất danh tính theo đề nghị.'),
                            declined: t('Đề nghị truy xuất bị từ chối: {reason}', { reason: details[item.caseRef].identityRequest.declineReason }),
                          }[details[item.caseRef].identityRequest.status]}
                        </p>
                      )}
                      {details[item.caseRef].identityRequest?.status !== 'pending' && (
                        <Button className="mt-2" variant="quiet" disabled={busyRef === item.caseRef} onClick={() => open(item, 'identity')}>{t('Đề nghị truy xuất danh tính')}</Button>
                      )}
                    </div>
                  </section>
                )}
              </article>
          ))}
        </div>
      )}
      </Card>
    </div>
  );
}
