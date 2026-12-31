import { useState } from 'react';
import { Link } from 'react-router-dom';
import { communityApi } from '../../api/community.js';
import Button from '../../components/ui/button.jsx';
import { cleanSyntheticTitle } from '../../components/ui/display-hygiene.js';
import { t } from '../../i18n/locale.js';
import ActionDialog from './ActionDialog.jsx';

/** Joining records that the Charter was accepted, so the person is shown it and ticks the box first. */
export default function JoinGroupButton({ group, disabled = false, variant = 'secondary', onJoined }) {
  const [open, setOpen] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const needsApproval = group.visibility === 'restricted';
  const label = needsApproval ? t('Xin tham gia') : t('Tham gia');
  const close = () => { setOpen(false); setAccepted(false); };

  return (
    <>
      <Button type="button" variant={variant} disabled={disabled} onClick={() => setOpen(true)}>{label}</Button>
      {open && (
        <ActionDialog
          title={t('Tham gia nhóm {name}', { name: cleanSyntheticTitle(group.name) })}
          description={needsApproval ? t('Chủ nhóm duyệt yêu cầu trước khi bạn vào nhóm.') : t('Bạn vào nhóm ngay sau khi xác nhận.')}
          confirmLabel={label}
          ready={accepted}
          onClose={close}
          onConfirm={async () => {
            await communityApi.joinGroup(group.publicId, { charterAcknowledged: true });
            close();
            onJoined(needsApproval ? t('Đã gửi yêu cầu tham gia. Hãy chờ chủ nhóm duyệt.') : t('Bạn đã tham gia nhóm.'));
          }}
        >
          <p className="text-sm text-muted">
            <Link className="text-button" to="/community/charter" target="_blank" rel="noreferrer">{t('Đọc Quy ước cộng đồng (mở ở thẻ mới)')}</Link>
          </p>
          <label className="community-check" htmlFor={`join-charter-${group.publicId}`}>
            <input id={`join-charter-${group.publicId}`} name="joinCharter" type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} required />
            <span>{t('Tôi đã đọc và đồng ý tuân thủ Quy ước cộng đồng.')}</span>
          </label>
        </ActionDialog>
      )}
    </>
  );
}
