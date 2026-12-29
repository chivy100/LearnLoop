import { Link } from 'react-router-dom';
import { LockKeyhole } from 'lucide-react';
import EmptyState from '../../components/ui/empty-state.jsx';
import { buttonStyles } from '../../components/ui/button.jsx';
import { t } from '../../i18n/locale.js';

/** What a visitor sees in place of a public group's discussion. */
export default function GuestGroupGate({ groupId }) {
  return (
    <EmptyState
      icon={LockKeyhole}
      title={t('Đăng nhập để xem thảo luận')}
      description={t('Bài viết và bình luận chỉ hiển thị cho người đã đăng nhập.')}
      action={(
        <div className="button-row justify-center">
          <Link className={buttonStyles({ variant: 'primary' })} to="/login" state={{ from: `/community/groups/${encodeURIComponent(groupId)}` }}>{t('Đăng nhập')}</Link>
          <Link className={buttonStyles({ variant: 'secondary' })} to="/register">{t('Tạo tài khoản mới')}</Link>
        </div>
      )}
    />
  );
}
