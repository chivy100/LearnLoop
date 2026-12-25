import { Card } from '../../components/ui/card.jsx';
import { t } from '../../i18n/locale.js';
import { Lock } from 'lucide-react';
import { SkeletonCardList } from '../../components/ui/skeleton.jsx';
import { growthApi } from '../../api/growth.js';
import Button from '../../components/ui/button.jsx';
import { VISIBILITY_LABELS } from './growth-shared.js';

export default function ProfileSection({
  busy,
  field,
  form,
  setForm,
  state,
  submit,
}) {
  return (
    <Card className="content-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2>{t('Hồ sơ học tập lũy tiến')}</h2>
          <p className="muted-copy text-sm mt-1">{t('Chủ động chọn phạm vi hiển thị cho từng phần thông tin trong hồ sơ của bạn.')}</p>
        </div>
        <span className="status-pill status-verified_active inline-flex items-center gap-1.5">
          <Lock size={12} aria-hidden="true" />
          {VISIBILITY_LABELS[form.headlineVisibility ?? state.profile?.headlineVisibility ?? 'private']}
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
            headlineVisibility: form.headlineVisibility || 'private',
            bioVisibility: form.bioVisibility || 'private',
          }))}
        >
          {field('headline', t('Tiêu đề giới thiệu'))}
          {field('bio', t('Giới thiệu bản thân'), 'textarea')}
          <label className="field">
            <span>{t('Phạm vi hiển thị tiêu đề')}</span>
            <select
              name="personal_growth_f3"
              value={form.headlineVisibility ?? state.profile?.headlineVisibility ?? 'private'}
              onChange={(e) => setForm({ ...form, headlineVisibility: e.target.value })}
            >
              <option value="private">{t('Riêng tư')}</option>
              <option value="org_reviewers">{t('Người duyệt trong tổ chức')}</option>
              <option value="public_in_community">{t('Công khai trong cộng đồng')}</option>
            </select>
          </label>
          <div>
            <Button type="submit" disabled={busy}>{t('Lưu hồ sơ')}</Button>
          </div>
        </form>
      )}
    </Card>
  );
}
