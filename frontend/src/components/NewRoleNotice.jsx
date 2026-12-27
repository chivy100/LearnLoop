import { useNavigate } from 'react-router-dom';
import { BadgeCheck } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider.jsx';
import Button from './ui/button.jsx';
import { formatWorkspaceName } from './ui/display-hygiene.js';
import { ORG_ROLE_LABELS_VI } from '../i18n/vi.js';
import { t } from '../i18n/locale.js';

/** Tells a person which organisation gave them a role, until they say they have read it. */
export default function NewRoleNotice() {
  const { orgContexts = [], activeOrganizationPublicId, setActiveOrganizationPublicId, markNewRolesSeen } = useAuth();
  const navigate = useNavigate();
  const granted = orgContexts.filter((context) => context.newRoles?.length > 0);
  if (granted.length === 0) return null;

  function open(organizationPublicId) {
    void markNewRolesSeen();
    if (setActiveOrganizationPublicId(organizationPublicId)) navigate('/app');
  }

  return (
    <section className="notice mb-4 grid gap-3" aria-label={t('Vai trò mới trong tổ chức')}>
      {granted.map((context, index) => (
        <div key={context.organizationPublicId} className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex min-w-0 items-start gap-2">
            <BadgeCheck size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">
              {t('Bạn vừa được thêm vào {organization} với vai trò: {roles}.', {
                organization: formatWorkspaceName(context.name),
                roles: context.newRoles.map((role) => ORG_ROLE_LABELS_VI[role] ?? role).join(', '),
              })}
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            {context.organizationPublicId !== activeOrganizationPublicId && (
              <Button type="button" variant="secondary" onClick={() => open(context.organizationPublicId)}>
                {t('Mở không gian này')}
              </Button>
            )}
            {index === granted.length - 1 && (
              <Button type="button" variant="secondary" onClick={() => void markNewRolesSeen()}>{t('Đã hiểu')}</Button>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}
