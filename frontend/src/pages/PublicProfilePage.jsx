import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { growthApi } from '../api/growth.js';
import { extractPublicProfileFields } from './public-profile-model.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import { Card } from '../components/ui/card.jsx';
import StatusNotice from '../components/ui/status-notice.jsx';
import { buttonStyles } from '../components/ui/button.jsx';
import { t } from '../i18n/locale.js';

/**
 * Community Public Profile Projection.
 * Route: /profiles/:publicUserRef.
 * Renders strictly allowlisted public fields returned by the backend DTO.
 */
export default function PublicProfilePage() {
  const { publicUserRef } = useParams();
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setProfile(null);
    growthApi.getPublicProfile(publicUserRef, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) {
          setProfile(extractPublicProfileFields(data));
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
  }, [publicUserRef, reloadTick]);

  return (
    <div className="w-full ll-enter">
      <Card className="content-card ll-page-reading mx-auto" aria-labelledby="public-profile-title">
        <p className="eyebrow">{t('Hồ sơ thành viên cộng đồng')}</p>
        {loading ? (
          <StatusNotice variant="loading">{t('Đang tải hồ sơ…')}</StatusNotice>
        ) : error ? (
          <>
            <h1 id="public-profile-title" className="font-editorial">{t('Không thể xem hồ sơ')}</h1>
            <CanonicalErrorAlert error={error} onRetry={() => setReloadTick((n) => n + 1)} />
            <p className="fine-print">{t('Hồ sơ này không được công khai hoặc không tồn tại trong nhóm học tập chung của bạn.')}</p>
            <div className="mt-5">
              <Link className={buttonStyles({ variant: 'secondary' })} to="/community">{t('Quay lại cộng đồng')}</Link>
            </div>
          </>
        ) : profile ? (
          <>
            <h1 id="public-profile-title" className="font-editorial">{profile.displayName}</h1>
            {profile.headline ? (
              <p className="mt-2 text-lg font-medium text-text-secondary">{profile.headline}</p>
            ) : (
              <p className="fine-print">{t('Chưa chia sẻ dòng giới thiệu ngắn.')}</p>
            )}
            {profile.bio ? (
              <section className="mt-6 border-t border-hairline pt-5" aria-label={t('Giới thiệu công khai')}>
                <h2 className="mt-0">{t('Giới thiệu')}</h2>
                <p className="mt-2 whitespace-pre-wrap leading-7 text-ink">{profile.bio}</p>
              </section>
            ) : (
              <p className="fine-print">{t('Chưa chia sẻ tiểu sử công khai.')}</p>
            )}
            <p className="fine-print mt-6">{t('Chỉ hiển thị các trường được chủ tài khoản chủ động chia sẻ cho cộng đồng. Email, kỹ năng riêng tư, minh chứng và nhật ký cá nhân không bao giờ hiển thị tại đây.')}</p>
            <div className="mt-4">
              <Link className={buttonStyles({ variant: 'secondary' })} to="/community">{t('Quay lại cộng đồng')}</Link>
            </div>
          </>
        ) : null}
      </Card>
    </div>
  );
}
