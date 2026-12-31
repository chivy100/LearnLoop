import { useEffect, useState } from 'react';
import { communityApi } from '../../api/community.js';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import Button from '../../components/ui/button.jsx';
import ListControls from '../../components/ui/list-controls.jsx';
import { cleanSyntheticTitle } from '../../components/ui/display-hygiene.js';
import { t } from '../../i18n/locale.js';
import { GROUP_ROLE_LABELS } from './community-shared.js';

/** People whom the owner or a moderator blocked, with the reason that only those who run the group see. */
function BlockedMembers({ groupId, isOwner, busy, onUnblock, members }) {
  const [state, setState] = useState({ items: null, error: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    communityApi.listBlockedMembers(groupId, { signal: controller.signal })
      .then((items) => setState({ items, error: null }))
      .catch((error) => { if (!controller.signal.aborted) setState({ items: null, error }); });
    return () => controller.abort();
  }, [groupId, attempt, members]);
  if (state.error) return <CanonicalErrorAlert error={state.error} onRetry={() => setAttempt((value) => value + 1)} />;
  if (!state.items?.length) return null;
  return (
    <div className="grid gap-1 border-t border-hairline pt-3">
      <h3 className="text-sm font-semibold text-ink">{t('Đang bị chặn')}</h3>
      <ul className="community-moderator-list">
        {state.items.map((member) => (
          <li key={member.publicId}>
            <span className="min-w-0 break-words text-xs">
              <strong className="block text-ink">{cleanSyntheticTitle(member.displayName)}</strong>
              <span className="text-muted">{t('Lý do: {reason}', { reason: member.reason })}</span>
            </span>
            {isOwner && <Button type="button" variant="secondary" disabled={busy} aria-label={`${t('Bỏ chặn')}: ${member.displayName}`} onClick={() => onUnblock(member)}>{t('Bỏ chặn')}</Button>}
          </li>
        ))}
      </ul>
      {!isOwner && <p className="text-xs text-muted">{t('Chỉ chủ nhóm bỏ chặn được.')}</p>}
    </div>
  );
}

/** Members of one group: the owner manages everyone, a moderator only ordinary members. */
export default function GroupMembers({ group, groupId, members, memberList, open, onToggle, busy, nameLink, onChangeRole, onAction, onUnblock }) {
  const isOwner = group.viewerRoleCode === 'group_owner';
  const others = members.filter((member) => member.roleCode !== 'group_owner');
  const labelled = (label, member) => `${label}: ${member.displayName}`;
  return (
    <section className="ll-dash-panel grid gap-3" aria-labelledby="group-mod-title">
      <div className="flex items-center justify-between gap-2">
        <h2 id="group-mod-title" className="ll-dash-panel-title">{t('Thành viên nhóm')}</h2>
        <button type="button" className="text-button text-xs" aria-expanded={open} onClick={onToggle}>{open ? t('Thu gọn') : t('Quản lý')}</button>
      </div>
      {open && (
        <>
          <ListControls list={memberList} label={t('Tìm thành viên')} filters={[['role', t('Vai trò'), { member: GROUP_ROLE_LABELS.member, group_moderator: GROUP_ROLE_LABELS.group_moderator }]]} sorts={[['name', t('Tên')], ['role', t('Vai trò')]]} pagination={members.pagination} />
          {others.length === 0 ? (
            <p className="text-xs text-muted">{t('Chưa có thành viên hoạt động khác trong nhóm.')}</p>
          ) : (
            <ul className="community-moderator-list">
              {others.map((member) => {
                const isModerator = member.roleCode === 'group_moderator';
                const roleLabel = isModerator ? t('Thu hồi quyền điều phối') : t('Chỉ định điều phối viên');
                return (
                  <li key={member.publicId}>
                    <span className="text-xs">
                      <strong className="block text-ink">{nameLink(member.publicId, cleanSyntheticTitle(member.displayName))}</strong>
                      <span className="text-muted">{GROUP_ROLE_LABELS[member.roleCode]}</span>
                    </span>
                    <span className="flex flex-wrap gap-2">
                      {isOwner && <Button type="button" variant="secondary" disabled={busy} aria-label={labelled(roleLabel, member)} onClick={() => onChangeRole(member, isModerator ? 'member' : 'group_moderator')}>{roleLabel}</Button>}
                      {isOwner && !group.ownerOffer && <Button type="button" variant="secondary" disabled={busy} aria-label={labelled(t('Mời làm chủ nhóm'), member)} onClick={() => onAction({ kind: 'offer', member })}>{t('Mời làm chủ nhóm')}</Button>}
                      {(isOwner || !isModerator) && (
                        <>
                          <Button type="button" variant="secondary" disabled={busy} aria-label={labelled(t('Đưa ra khỏi nhóm'), member)} onClick={() => onAction({ kind: 'remove', member })}>{t('Đưa ra khỏi nhóm')}</Button>
                          <Button type="button" variant="danger" disabled={busy} aria-label={labelled(t('Chặn'), member)} onClick={() => onAction({ kind: 'block', member })}>{t('Chặn')}</Button>
                        </>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <BlockedMembers groupId={groupId} isOwner={isOwner} busy={busy} onUnblock={onUnblock} members={members} />
        </>
      )}
    </section>
  );
}
