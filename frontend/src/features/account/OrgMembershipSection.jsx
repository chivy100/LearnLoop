import { useState } from 'react';
import { apiClient } from '../../api/client.js';
import { leaveOrganization } from '../../api/org-members.js';
import { useAuth } from '../../auth/AuthProvider.jsx';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import Button from '../../components/ui/button.jsx';
import Dialog from '../../components/ui/dialog.jsx';
import Input from '../../components/ui/input.jsx';
import { ORG_ROLE_LABELS_VI, PLATFORM_ROLE_LABELS_VI } from '../../i18n/vi.js';
import { t } from '../../i18n/locale.js';
import { formatWorkspaceName } from '../../components/ui/display-hygiene.js';

/** The organizations this account belongs to, the roles held in each, and leaving one. */
export default function OrgMembershipSection() {
  const { orgContexts, platformRoles, refreshContexts } = useAuth();
  const [leaving, setLeaving] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');

  if (!orgContexts.length && !notice) return null;
  const platformRoleNames = (platformRoles ?? []).map((role) => PLATFORM_ROLE_LABELS_VI[role]).filter(Boolean);

  async function confirm() {
    const target = leaving;
    setLeaving(null);
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      await leaveOrganization(apiClient, target.organizationPublicId, { reason: reason.trim() });
      setNotice(t('Bạn đã rời tổ chức {name}.', { name: formatWorkspaceName(target.name) }));
      await refreshContexts();
    } catch (nextError) { setError(nextError); }
    finally {
      setReason('');
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 border-t border-hairline pt-6" aria-labelledby="org-membership-title">
      <h2 id="org-membership-title" className="mt-0">{t('Tổ chức của tôi')}</h2>
      <p className="muted-copy text-sm mt-1 mb-4">{t('Vai trò được cấp riêng cho từng tổ chức. Quyền ở tổ chức này không có hiệu lực ở tổ chức khác.')}</p>
      {platformRoleNames.length > 0 && <p className="text-sm mb-3">{t('Vai trò trên nền tảng (không thuộc tổ chức nào):')}{' '}<strong>{platformRoleNames.join(', ')}</strong></p>}
      <CanonicalErrorAlert error={error} />
      {notice && <p className="notice" role="status">{notice}</p>}
      <ul className="grid gap-2">
        {orgContexts.map((context) => (
          <li key={context.organizationPublicId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-hairline p-3">
            <div>
              <strong>{formatWorkspaceName(context.name)}</strong>
              <p className="text-sm text-muted">{(context.roles ?? []).map((role) => ORG_ROLE_LABELS_VI[role.toLowerCase()] || role).join(', ')}</p>
            </div>
            <Button variant="secondary" disabled={busy || context.organizationStatus !== 'approved'} onClick={() => { setReason(''); setLeaving(context); }}>{t('Rời tổ chức')}</Button>
          </li>
        ))}
      </ul>
      <Dialog open={Boolean(leaving)} title={t('Rời tổ chức')} description={leaving ? t('Bạn sẽ mất mọi vai trò trong {name}; các chia sẻ và phân công liên quan bị thu hồi. Tài khoản và dữ liệu cá nhân vẫn giữ nguyên.', { name: leaving.name }) : ''} onClose={() => setLeaving(null)} footer={<><Button variant="secondary" onClick={() => setLeaving(null)}>{t('Hủy')}</Button><Button variant="danger" disabled={!reason.trim()} onClick={confirm}>{t('Xác nhận rời')}</Button></>}>
        <label className="field"><span>{t('Lý do *')}</span><Input name="leave_organization_reason" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} /></label>
      </Dialog>
    </section>
  );
}
