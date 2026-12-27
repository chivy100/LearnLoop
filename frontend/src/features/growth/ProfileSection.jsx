import { Card } from '../../components/ui/card.jsx';
import { t } from '../../i18n/locale.js';
import { Lock } from 'lucide-react';
import { SkeletonCardList } from '../../components/ui/skeleton.jsx';
import { growthApi } from '../../api/growth.js';
import Button from '../../components/ui/button.jsx';
import { VISIBILITY_LABELS } from './growth-shared.js';
import { Link } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider.jsx';

export default function ProfileSection({
  busy,
  field,
  form,
  setForm,
  state,
  submit,
}) {
  const publicId = useAuth().user?.publicId;
  // Only the community setting opens a field to others; any older value counts as private.
  const shown = (name) => ((form[name] ?? state.profile?.[name]) === 'public_in_community' ? 'public_in_community' : 'private');
  const anyShared = shown('headlineVisibility') !== 'private' || shown('bioVisibility') !== 'private';
  const visibilityField = (name, label) => (
    <label className="field">
      <span>{label}</span>
      <select name={`profile_${name}`} value={shown(name)} onChange={(e) => setForm({ ...form, [name]: e.target.value })}>
        <option value="private">{t('Riêng tư')}</option>
        <option value="public_in_community">{t('Công khai trong cộng đồng')}</option>
      </select>
    </label>
  );
  return (
    <Card className="content-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2>{t('Hồ sơ học tập lũy tiến')}</h2>
          <p className="muted-copy text-sm mt-1">{t('Chủ động chọn phạm vi hiển thị cho từng phần thông tin trong hồ sơ của bạn.')}</p>
        </div>
        <span className="status-pill status-verified_active inline-flex items-center gap-1.5">
          <Lock size={12} aria-hidden="true" />
          {VISIBILITY_LABELS[anyShared ? 'public_in_community' : 'private']}
        </span>
      </div>
      {busy && !state.profile ? (
        <div className="mt-4"><SkeletonCardList count={2} /></div>
      ) : (
        <form
          className="mt-5 grid gap-4"
          onSubmit={(e) => submit(e, () => growthApi.patchProfile({
            headline: form.headline || null,
            bio: form.bio || null,
            headlineVisibility: shown('headlineVisibility'),
            bioVisibility: shown('bioVisibility'),
          }))}
        >
          {field('headline', t('Tiêu đề giới thiệu'), 'text', false, { maxLength: 200 })}
          {field('bio', t('Giới thiệu bản thân'), 'textarea', false, { maxLength: 1500 })}
          {visibilityField('headlineVisibility', t('Phạm vi hiển thị tiêu đề'))}
          {visibilityField('bioVisibility', t('Phạm vi hiển thị phần giới thiệu'))}
          <p className="fine-print">{t('Công khai trong cộng đồng nghĩa là thành viên chung nhóm học tập với bạn xem được.')}</p>
          <div>
            <Button type="submit" disabled={busy}>{t('Lưu hồ sơ')}</Button>
            {publicId && <Link className="ml-3 text-sm font-medium text-teal-700 underline" to={`/profiles/${publicId}`}>{t('Xem hồ sơ công khai của tôi')}</Link>}
          </div>
        </form>
      )}
    </Card>
  );
}
