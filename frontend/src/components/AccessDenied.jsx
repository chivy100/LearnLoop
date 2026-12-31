import { Link, Outlet, useLocation } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider.jsx';
import { pageRefusal } from '../auth/page-access.js';
import { intlLocale, t } from '../i18n/locale.js';
import { ORG_ROLE_LABELS_VI, PLATFORM_ROLE_LABELS_VI } from '../i18n/vi.js';
import { formatWorkspaceName } from './ui/display-hygiene.js';
import { buttonStyles } from './ui/button.jsx';
import { Card } from './ui/card.jsx';

function explain({ reason, roles, organization }) {
  if (reason === 'not_member') return t('Bạn không phải là thành viên của tổ chức này, hoặc vai trò của bạn ở đây đã kết thúc.');
  if (reason === 'org_unavailable') {
    const name = formatWorkspaceName(organization?.name);
    return organization?.status === 'suspended'
      ? t('{name} đang tạm khóa nên chưa mở được các trang bên trong. Dữ liệu vẫn được giữ; bạn sẽ nhận thông báo khi tổ chức mở lại.', { name })
      : t('{name} chưa được duyệt nên chưa mở được các trang bên trong.', { name });
  }
  if (reason === 'group_staff') return t('Trang này dành cho chủ nhóm và điều phối viên của nhóm.');
  const names = roles.map((role) => ORG_ROLE_LABELS_VI[role] ?? PLATFORM_ROLE_LABELS_VI[role]);
  return t('Trang này dành cho: {roles}. Vai trò hiện tại của bạn không mở được.', { roles: new Intl.ListFormat(intlLocale(), { type: 'disjunction' }).format(names) });
}

/** A closed organization is not a matter of permission, so the title does not say it is. */
function title({ reason, organization }) {
  if (reason !== 'org_unavailable') return t('Bạn không có quyền xem trang này');
  return organization?.status === 'suspended' ? t('Tổ chức đang tạm khóa') : t('Tổ chức chưa được duyệt');
}

/** The one screen for a page the person may not open, whichever page it is. */
export default function AccessDenied({ refusal }) {
  return (
    <div className="center-state">
      <Card className="state-card text-left" role="alert">
        <Lock size={22} aria-hidden="true" className="mb-3 text-muted" />
        <h1>{title(refusal)}</h1>
        <p className="muted-copy mb-5">{explain(refusal)}</p>
        <Link className={buttonStyles({ variant: 'primary' })} to="/app">{t('Về trang chủ')}</Link>
      </Card>
    </div>
  );
}

/** Stands in front of every signed-in page, so a typed or old address gets an answer instead of a failed load. */
export function PageGate() {
  const { platformRoles, orgContexts } = useAuth();
  const { pathname } = useLocation();
  const refusal = pageRefusal(pathname, { platformRoles, orgContexts });
  return refusal ? <AccessDenied refusal={refusal} /> : <Outlet />;
}
