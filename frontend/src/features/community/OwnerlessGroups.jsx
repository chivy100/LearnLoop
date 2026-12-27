import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '../../api/client.js';
import { assignGroupOwner, listOwnerlessGroups } from '../../api/org-members.js';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import Button from '../../components/ui/button.jsx';
import Input from '../../components/ui/input.jsx';
import StatusNotice from '../../components/ui/status-notice.jsx';
import { t } from '../../i18n/locale.js';
import ActionDialog from './ActionDialog.jsx';
import GroupSuccessorPicker from './GroupSuccessorPicker.jsx';

function ChooseOwner({ organizationPublicId, group, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [chosen, setChosen] = useState(null);
  const load = useCallback(async (options) => (await listOwnerlessGroups(apiClient, organizationPublicId, options)).filter((item) => item.groupPublicId === group.groupPublicId), [organizationPublicId, group.groupPublicId]);
  return (
    <ActionDialog
      title={t('Chọn chủ nhóm')}
      confirmLabel={t('Giao làm chủ nhóm')}
      ready={Boolean(chosen?.length && reason.trim())}
      onClose={onClose}
      onConfirm={async () => {
        await assignGroupOwner(apiClient, organizationPublicId, group.groupPublicId, { userPublicId: chosen[0].successorUserPublicId, reason: reason.trim() });
        onDone(t('Nhóm {name} đã có chủ mới.', { name: group.groupName }));
      }}
    >
      <GroupSuccessorPicker load={load} onChange={setChosen} description={t('Chỉ những thành viên đang hoạt động của nhóm và của tổ chức mới làm chủ được. Người được chọn sẽ nhận thông báo.')} />
      <label className="field"><span>{t('Lý do')}</span><Input required name="ownerless_group_reason" maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
    </ActionDialog>
  );
}

/** Internal groups of the organization that lost their owner; shown only while there are some. */
export default function OwnerlessGroups({ organizationPublicId, refreshKey }) {
  const [groups, setGroups] = useState([]);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    listOwnerlessGroups(apiClient, organizationPublicId, { signal: controller.signal })
      .then((items) => { setGroups(items); setError(null); })
      .catch((nextError) => { if (!controller.signal.aborted) setError(nextError); });
    return () => controller.abort();
  }, [organizationPublicId, refreshKey, version]);
  if (!error && !notice && groups.length === 0) return null;
  return (
    <section className="mt-8 grid gap-3" aria-labelledby="ownerless-groups-title">
      <h2 id="ownerless-groups-title" className="text-xl font-semibold">{t('Nhóm học tập không còn chủ')}</h2>
      <CanonicalErrorAlert error={error} onRetry={() => setVersion((value) => value + 1)} />
      {notice && <StatusNotice variant="success" onDismiss={() => setNotice('')}>{notice}</StatusNotice>}
      {groups.length > 0 && <p className="text-sm text-text-secondary">{t('Chủ của các nhóm này đã rời tổ chức. Hãy chọn một thành viên của nhóm làm chủ để nhóm có người quản lý.')}</p>}
      <ul className="grid gap-2">
        {groups.map((group) => (
          <li key={group.groupPublicId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-hairline p-3">
            <strong className="min-w-0 break-words">{group.groupName}</strong>
            {group.hasCandidates
              ? <Button variant="secondary" aria-label={`${t('Chọn chủ nhóm')}: ${group.groupName}`} onClick={() => { setNotice(''); setSelected(group); }}>{t('Chọn chủ nhóm')}</Button>
              : <span className="text-sm text-muted">{t('Chưa có ai trong nhóm làm chủ được. Hãy nhờ một thành viên tổ chức tham gia nhóm trước.')}</span>}
          </li>
        ))}
      </ul>
      {selected && <ChooseOwner key={selected.groupPublicId} organizationPublicId={organizationPublicId} group={selected} onClose={() => setSelected(null)} onDone={(text) => { setSelected(null); setNotice(text); setVersion((value) => value + 1); }} />}
    </section>
  );
}
