import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { growthApi } from '../api/growth.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import { Card } from '../components/ui/card.jsx';
import StatusNotice from '../components/ui/status-notice.jsx';
import { buttonStyles } from '../components/ui/button.jsx';
import { intlLocale, t } from '../i18n/locale.js';
import { CONSENT_PURPOSE_LABELS_VI } from '../i18n/vi.js';

/**
 * Shared Journal Recipient View.
 * Route: /orgs/:orgId/shared-journals/:journalId (intentionally outside /admin/).
 * Strictly read-only: backend enforces active Instructor/Mentor membership and active consent.
 * Journal body is never rendered before authorization succeeds, never logged, and never passed to AI.
 */
export default function SharedJournalPage() {
  const { orgId, journalId } = useParams();
  const [journal, setJournal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setJournal(null);
    growthApi.getSharedJournal(orgId, journalId, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setJournal(data);
      })
      .catch((requestError) => {
        if (requestError?.code !== 'ERR_CANCELED' && !controller.signal.aborted) {
          setError(requestError);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [orgId, journalId, reloadTick]);

  return (
    <div className="w-full ll-enter">
      <Card className="content-card ll-page-reading" aria-labelledby="shared-journal-title">
        <p className="eyebrow">{t('Nhật ký chia sẻ theo đồng ý · Chỉ đọc')}</p>
        {loading ? (
          <StatusNotice variant="loading">{t('Đang kiểm tra quyền chia sẻ và tải nhật ký…')}</StatusNotice>
        ) : error ? (
          <>
            <h1 id="shared-journal-title" className="font-editorial">{t('Không thể xem nhật ký được chia sẻ')}</h1>
            <CanonicalErrorAlert error={error} onRetry={() => setReloadTick((n) => n + 1)} />
            <p className="fine-print">{t('Nội dung này chỉ hiển thị khi người học đang cấp quyền chia sẻ còn hiệu lực cho bạn trong tổ chức tương ứng.')}</p>
            <div className="mt-5">
              <Link className={buttonStyles({ variant: 'secondary' })} to={`/orgs/${encodeURIComponent(orgId)}/shared-journals`}>{t('Quay lại danh sách nhật ký')}</Link>
            </div>
          </>
        ) : journal ? (
          <>
            <h1 id="shared-journal-title" className="font-editorial">{journal.title}</h1>
            <dl className="profile-list sm:grid-cols-3">
              <div>
                <dt>{t('Người học')}</dt>
                <dd>{journal.owner?.displayName || t('Người học')}</dd>
              </div>
              <div>
                <dt>{t('Mục đích chia sẻ')}</dt>
                <dd>{CONSENT_PURPOSE_LABELS_VI[journal.purpose] || journal.purpose || t('Đồng ý rõ ràng')}</dd>
              </div>
              {journal.consentGrantedAt && (
                <div>
                  <dt>{t('Ngày cấp quyền')}</dt>
                  <dd className="tabular-nums">{new Date(journal.consentGrantedAt).toLocaleDateString(intlLocale())}</dd>
                </div>
              )}
            </dl>
            <article className="mt-6 whitespace-pre-wrap leading-7 text-ink border-t border-hairline pt-6 font-editorial-body text-[1.03rem]">
              {journal.body}
            </article>
            <p className="fine-print mt-6">{t('Chế độ chỉ đọc. Không hỗ trợ chỉnh sửa, xuất tệp hoặc chuyển tiếp nội dung nhật ký cá nhân.')}</p>
            <div className="mt-4">
              <Link className={buttonStyles({ variant: 'secondary' })} to={`/orgs/${encodeURIComponent(orgId)}/shared-journals`}>{t('Quay lại danh sách nhật ký')}</Link>
            </div>
          </>
        ) : null}
      </Card>
    </div>
  );
}
