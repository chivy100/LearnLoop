import { useState } from 'react';
import Button from '../../components/ui/button.jsx';
import Dialog from '../../components/ui/dialog.jsx';
import Input from '../../components/ui/input.jsx';
import { t } from '../../i18n/locale.js';
import { CHANGE_LABELS, OPEN_TRACKS, TRACK_LABELS } from './proposal-model.js';

/** Asks for what a change to an existing entry needs, then sends it for a second person to approve. */
export default function ChangeDialog({ request, catalog, busy, error, onSend, onClose }) {
  const { proposalKind, item, label, target } = request;
  const [name, setName] = useState(item.name ?? '');
  const [category, setCategory] = useState(item.category ?? '');
  const [domainTrack, setDomainTrack] = useState(item.domainTrack ?? '');
  const [replacementId, setReplacementId] = useState('');
  const retiring = proposalKind.startsWith('retire');
  const replacements = retiring
    ? (proposalKind === 'retire_role' ? catalog.roles : catalog.skills).filter((entry) => entry.status === 'active' && entry.id !== item.id)
    : [];

  function send(event) {
    event.preventDefault();
    if (busy) return;
    onSend({
      proposalKind,
      ...target,
      ...(proposalKind === 'edit_role' ? { name, domainTrack } : {}),
      ...(proposalKind === 'edit_skill' ? { name, category: category || null } : {}),
      ...(retiring ? { replacementId: replacementId || null } : {}),
    });
  }

  return (
    <Dialog
      open
      title={`${CHANGE_LABELS[proposalKind]}: ${label}`}
      description={t('Thay đổi chỉ áp dụng sau khi một Quản trị viên nền tảng khác phê duyệt.')}
      onClose={onClose}
    >
      <form className="market-source-form" onSubmit={send}>
        {(proposalKind === 'edit_role' || proposalKind === 'edit_skill') && (
          <label className="field"><span>{t('Tên hiển thị')}</span><Input required name="change_name" maxLength={150} value={name} onChange={(event) => setName(event.target.value)} /></label>
        )}
        {proposalKind === 'edit_skill' && (
          <label className="field"><span>{t('Danh mục')}</span><Input name="change_category" maxLength={80} value={category} onChange={(event) => setCategory(event.target.value)} /></label>
        )}
        {proposalKind === 'edit_role' && (
          <label className="field"><span>{t('Nhóm ngành IT')}</span><select required name="change_track" value={domainTrack} onChange={(event) => setDomainTrack(event.target.value)}>
            <option value="">{t('Chọn nhóm ngành')}</option>
            {OPEN_TRACKS.map((value) => <option key={value} value={value}>{TRACK_LABELS[value]}</option>)}
          </select></label>
        )}
        {retiring && (
          <>
            <p className="text-sm">{t('Dữ liệu cũ vẫn giữ mục này. Sau khi ngừng dùng, có thể đề xuất bật lại.')}</p>
            <label className="field"><span>{t('Mục thay thế (tùy chọn)')}</span><select name="change_replacement" value={replacementId} onChange={(event) => setReplacementId(event.target.value)}>
              <option value="">{t('Không có mục thay thế')}</option>
              {replacements.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select></label>
          </>
        )}
        {error && <p className="alert alert-error" role="alert">{error}</p>}
        <div className="button-row">
          <Button type="submit" disabled={busy}>{t('Gửi đề xuất')}</Button>
          <Button type="button" variant="secondary" onClick={onClose}>{t('Hủy')}</Button>
        </div>
      </form>
    </Dialog>
  );
}
