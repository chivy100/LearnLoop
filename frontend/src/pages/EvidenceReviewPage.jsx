import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ClipboardCheck, ExternalLink } from 'lucide-react';
import { evidenceReviewApi } from '../api/evidence-review.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import StatusNotice from '../components/ui/status-notice.jsx';
import { t } from '../i18n/locale.js';
import { SKILL_LEVEL_LABELS } from '../features/growth/growth-shared.js';

export default function EvidenceReviewPage() {
  const { orgId } = useParams();
  const [items, setItems] = useState([]);
  const list = useListQuery('createdAt');
  const [selection, setSelection] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setItems(await evidenceReviewApi.listEvidenceReviews(orgId, { params: list.params }));
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  }, [orgId, list.params]);

  useEffect(() => { load(); }, [load]);

  async function decide(item, outcome) {
    const reviewedLevel = item.skill?.proficiencyLevel;
    const notes = selection[item.evidenceId]?.notes || '';
    if (['needs_revision', 'rejected'].includes(outcome) && !notes.trim()) {
      setError(t('Vui lòng nhập ghi chú trước khi yêu cầu chỉnh sửa hoặc từ chối minh chứng.'));
      return;
    }
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      await evidenceReviewApi.decideEvidenceReview(orgId, item.evidenceId, { outcome, notes: notes || null, ...(reviewedLevel ? { reviewedLevel } : {}) });
      setNotice(t('Đã lưu kết quả duyệt minh chứng.'));
      await load();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 ll-enter">
      <PageHeader
        eyebrow={t('Duyệt minh chứng tổ chức')}
        title={t('Minh chứng kỹ năng được chia sẻ')}
        description={t('Chỉ các minh chứng được chia sẻ cho tổ chức này và thuộc phạm vi phân công của bạn mới hiển thị tại đây.')}
        helpTo="/help"
      />

      <CanonicalErrorAlert error={error} onRetry={() => { void load(); }} />
      {notice && <StatusNotice variant="success" onDismiss={() => setNotice('')}>{notice}</StatusNotice>}

      <ListControls list={list} label={t('Tìm trong minh chứng')} sorts={[['createdAt', t('Thời điểm tạo')], ['title', t('Tiêu đề')]]} pagination={items.pagination} />
      {busy && items.length === 0 ? (
        <SkeletonCardList count={2} />
      ) : items.length === 0 && !error ? (
        <Card className="content-card">
          <EmptyState
            icon={ClipboardCheck}
            title={list.q ? t('Không tìm thấy kết quả phù hợp') : t('Không có minh chứng nào đang chờ duyệt')}
            description={list.q ? t('Hãy thử từ khóa khác.') : t('Khi người học chia sẻ minh chứng kỹ năng mới cho tổ chức, danh sách sẽ xuất hiện tại đây.')}
          />
        </Card>
      ) : (
        <ul className="grid gap-4 list-none p-0">
          {items.map((item) => {
            const noteId = `review-note-${item.evidenceId}`;
            return (
              <li key={item.evidenceId}>
                <Card className="content-card">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="mt-0 text-lg font-semibold text-ink">{item.skill?.name}: {item.title}</h2>
                      <p className="text-sm text-text-secondary mt-0.5">{item.owner?.displayName}</p>
                      {item.skill?.proficiencyLevel && <p className="text-sm text-text-secondary mt-0.5">{t('Phê duyệt sẽ xác minh mức {level}.', { level: SKILL_LEVEL_LABELS[item.skill.proficiencyLevel] })}</p>}
                    </div>
                    <span className="status-pill status-candidate">{t('Chờ duyệt')}</span>
                  </div>
                  {item.description && <p className="mt-3 text-sm leading-relaxed text-ink">{item.description}</p>}
                  {item.evidenceUrl && (
                    <p className="mt-3 text-sm">
                      <a href={item.evidenceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 font-semibold text-teal-800 hover:underline">
                        <span>{t('Mở liên kết minh chứng bên ngoài')}</span>
                        <ExternalLink size={14} aria-hidden="true" />
                      </a>
                    </p>
                  )}
                  <label className="field mt-4" htmlFor={noteId}>
                    <span>{t('Ghi chú duyệt (bắt buộc khi yêu cầu sửa hoặc từ chối)')}</span>
                    <textarea
                      id={noteId}
                      name={`reviewNote_${item.evidenceId}`}
                      rows={3}
                      maxLength={1000}
                      value={selection[item.evidenceId]?.notes ?? ''}
                      onChange={(event) => setSelection({ ...selection, [item.evidenceId]: { notes: event.target.value } })}
                    />
                    <small className="text-muted">{t('Người học đọc được ghi chú này.')}</small>
                  </label>
                  <div className="button-row mt-4">
                    <Button disabled={busy} onClick={() => decide(item, 'approved')}>{t('Phê duyệt')}</Button>
                    <Button variant="secondary" disabled={busy} onClick={() => decide(item, 'needs_revision')}>{t('Yêu cầu chỉnh sửa')}</Button>
                    <Button variant="danger" disabled={busy} onClick={() => decide(item, 'rejected')}>{t('Từ chối')}</Button>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
