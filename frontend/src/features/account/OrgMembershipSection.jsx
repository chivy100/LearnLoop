import { useCallback, useState } from 'react';
import { apiClient } from '../../api/client.js';
import { leaveOrganization, listGroupSuccessors } from '../../api/org-members.js';
import { useAuth } from '../../auth/AuthProvider.jsx';
import Button from '../../components/ui/button.jsx';
import Input from '../../components/ui/input.jsx';
import { ORG_ROLE_LABELS_VI, PLATFORM_ROLE_LABELS_VI } from '../../i18n/vi.js';
import { t } from '../../i18n/locale.js';
import { formatWorkspaceName } from '../../components/ui/display-hygiene.js';
import ActionDialog from '../community/ActionDialog.jsx';
import GroupSuccessorPicker from '../community/GroupSuccessorPicker.jsx';
import Toast from '../../components/ui/toast.jsx';

function LeaveDialog({ context, onClose, onLeft }) {
  const organizationId = context.organizationPublicId;
  const [reason, setReason] = useState('');
  // null until every internal group this person alone owns has a new owner.
  const [successors, setSuccessors] = useState(null);
  const load = useCallback((options) => listGroupSuccessors(apiClient, organizationId, null, options), [organizationId]);
  return (
    <ActionDialog
      danger
      ready={Boolean(successors && reason.trim())}
      title={t('Rời tổ chức')}
      confirmLabel={t('Xác nhận rời')}
      description={t('Bạn sẽ mất mọi vai trò trong {name} và rời các nhóm học tập nội bộ ở đó; các chia sẻ và phân công liên quan bị thu hồi. Tài khoản và dữ liệu cá nhân vẫn giữ nguyên.', { name: formatWorkspaceName(context.name) })}
      onClose={onClose}
      onConfirm={async () => {
        try {
          await leaveOrganization(apiClient, organizationId, { reason: reason.trim(), successors });
        } catch (error) {
          // The shared text is written for whoever removes an administrator, not for the one leaving.
          if (error?.response?.data?.error?.code !== 'LAST_ORG_ADMIN_PROTECTED') throw error;
          throw t('Bạn là Quản trị tổ chức duy nhất nên chưa rời được. Hãy nhờ Quản trị viên nền tảng phân công thêm một người trước.');
        }
        await onLeft(context);
      }}
    >
      <GroupSuccessorPicker load={load} onChange={setSuccessors} description={t('Bạn là chủ duy nhất của các nhóm dưới đây. Hãy chọn người tiếp quản từng nhóm trước khi rời.')} />
      <label className="field"><span>{t('Lý do')}</span><Input required name="leave_organization_reason" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} /></label>
    </ActionDialog>
  );
}

/** The organizations this account belongs to, the roles held in each, and leaving one. */
export default function OrgMembershipSection() {
  const { orgContexts, platformRoles, refreshContexts } = useAuth();
  const [leaving, setLeaving] = useState(null);
  const [notice, setNotice] = useState('');

  if (!orgContexts.length && !notice) return null;
  const platformRoleNames = (platformRoles ?? []).map((role) => PLATFORM_ROLE_LABELS_VI[role]).filter(Boolean);

  async function left(context) {
    setLeaving(null);
    setNotice(t('Bạn đã rời tổ chức {name}.', { name: formatWorkspaceName(context.name) }));
    await refreshContexts();
  }

  return (
    <section className="mt-6 border-t border-hairline pt-6" aria-labelledby="org-membership-title">
      <h2 id="org-membership-title" className="mt-0">{t('Tổ chức của tôi')}</h2>
      <p className="muted-copy text-sm mt-1 mb-4">{t('Vai trò được cấp riêng cho từng tổ chức. Quyền ở tổ chức này không có hiệu lực ở tổ chức khác.')}</p>
      {platformRoleNames.length > 0 && <p className="text-sm mb-3">{t('Vai trò trên nền tảng (không thuộc tổ chức nào):')}{' '}<strong>{platformRoleNames.join(', ')}</strong></p>}
      {notice && <Toast>{notice}</Toast>}
      <ul className="grid gap-2">
        {orgContexts.map((context) => (
          <li key={context.organizationPublicId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-hairline p-3">
            <div>
              <strong>{formatWorkspaceName(context.name)}</strong>
              <p className="text-sm text-muted">{(context.roles ?? []).map((role) => ORG_ROLE_LABELS_VI[role.toLowerCase()] || role).join(', ')}</p>
            </div>
            <Button variant="secondary" disabled={context.organizationStatus !== 'approved'} onClick={() => { setNotice(''); setLeaving(context); }}>{t('Rời tổ chức')}</Button>
          </li>
        ))}
      </ul>
      {leaving && <LeaveDialog key={leaving.organizationPublicId} context={leaving} onClose={() => setLeaving(null)} onLeft={left} />}
    </section>
  );
}
