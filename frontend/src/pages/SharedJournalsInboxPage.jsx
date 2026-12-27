import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BookOpen } from 'lucide-react';
import { growthApi } from '../api/growth.js';
import ListControls from '../components/ui/list-controls.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import { Card } from '../components/ui/card.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import { buttonStyles } from '../components/ui/button.jsx';
import { intlLocale, t } from '../i18n/locale.js';
import { CONSENT_PURPOSE_LABELS_VI } from '../i18n/vi.js';

export default function SharedJournalsInboxPage() {
  const { orgId } = useParams();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);
  const list = useListQuery('sharedAt', 'desc');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    growthApi.listSharedJournals(orgId, { signal: controller.signal, params: list.params })
      .then((data) => {
        if (!controller.signal.aborted) {
          setItems(data);
        }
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
  }, [orgId, reloadTick, list.params]);

  return (
    <div className="grid gap-5 ll-enter">
      <PageHeader
        eyebrow={t('Nhật ký học tập · Chia sẻ theo đồng ý')}
        title={t('Nhật ký được chia sẻ với bạn')}
        description={t('Chỉ hiển thị các nhật ký mà người học đang cấp quyền chia sẻ còn hiệu lực cho bạn trong tổ chức này.')}
        titleId="shared-journals-inbox-title"
        helpTo="/help"
      />
      <Card className="content-card" aria-labelledby="shared-journals-inbox-title">
        <ListControls list={list} label={t('Tìm theo tiêu đề hoặc tên người học')} sorts={[['sharedAt', t('Ngày cấp quyền')], ['title', t('Tiêu đề')]]} pagination={items.pagination} />
        {error && <CanonicalErrorAlert error={error} onRetry={() => setReloadTick((n) => n + 1)} />}

        {loading ? (
          <div className="mt-5"><SkeletonCardList count={2} /></div>
        ) : items.length === 0 && !error ? (
          <EmptyState
            className="mt-5"
            icon={BookOpen}
            title={list.q ? t('Không tìm thấy kết quả phù hợp') : t('Chưa có nhật ký nào được chia sẻ')}
            description={list.q ? t('Hãy thử từ khóa khác.') : t('Khi người học chủ động cấp quyền chia sẻ nhật ký cho bạn trong tổ chức này, mục đó sẽ xuất hiện tại đây.')}
          />
        ) : (
          <ul className="mt-5 grid gap-3 list-none p-0">
            {items.map((item) => (
              <li key={`${item.consentId ?? item.id}`} className="rounded-xl border border-hairline bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-ink">{item.title}</h2>
                    <p className="mt-1 text-xs text-muted">
                      {[
                        item.owner?.displayName || t('Người học'),
                        CONSENT_PURPOSE_LABELS_VI[item.purpose] || item.purpose || t('Đồng ý rõ ràng'),
                        item.consentGrantedAt ? new Date(item.consentGrantedAt).toLocaleDateString(intlLocale()) : null,
                      ].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <Link
                    className={buttonStyles({ variant: 'secondary' })}
                    to={`/orgs/${encodeURIComponent(orgId)}/shared-journals/${encodeURIComponent(item.id)}`}
                  >
                    {t('Đọc nhật ký')}
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
