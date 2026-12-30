import { Card } from '../../components/ui/card.jsx';
import { formatDay, t } from '../../i18n/locale.js';
import { growthApi } from '../../api/growth.js';
import { Plus, Target } from 'lucide-react';
import Button from '../../components/ui/button.jsx';
import RevealPanel from '../../components/ui/reveal-panel.jsx';
import { Skeleton, SkeletonCardList } from '../../components/ui/skeleton.jsx';
import EmptyState from '../../components/ui/empty-state.jsx';
import { earliestPlanDate, localToday, GOAL_LEVEL_LABELS, GOAL_STATUS_LABELS, TRACK_LABELS } from './growth-shared.js';

export default function GoalsSection({
  searching,
  askDelete,
  busy,
  canonicalRoles,
  rolesLoading,
  clearFields,
  editingGoalId,
  field,
  form,
  setEditingGoalId,
  setForm,
  state,
  submit,
  taxonomyError,
}) {
  return (
    <Card className="content-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2>{t('Mục tiêu nghề nghiệp')}</h2>
          <p className="muted-copy text-sm mt-1">{t('Mục tiêu chính được dùng làm cơ sở để phân tích khoảng trống kỹ năng.')}</p>
        </div>
        <span className="status-pill status-validated tabular-nums">{t('{length} mục tiêu', { length: state.goals.length })}</span>
      </div>
    
      {rolesLoading ? (
        <div className="mt-5" role="status" data-loading aria-label={t('Đang tải nội dung')}><Skeleton className="h-80 w-full" /></div>
      ) : taxonomyError ? (
        <p role="status" className="notice mt-4">{t('Danh sách vai trò chuẩn hiện chưa khả dụng. Các mục tiêu hiện có vẫn được hiển thị bình thường.')}</p>
      ) : canonicalRoles.length === 0 ? (
        <p role="status" data-empty className="notice mt-4">{t('Hiện chưa có vai trò chuẩn nào đang hoạt động.')}</p>
      ) : (
        <form
          className="mt-5 grid gap-4 rounded-xl border border-hairline bg-subtle p-4 md:grid-cols-2"
          onSubmit={(e) => submit(e, () => growthApi.createGoal({
            canonicalRoleId: form.canonicalRoleId,
            currentLevel: form.currentLevel || null,
            targetDate: form.targetDate || null,
            weeklyTimeBudget: form.weeklyTimeBudget ? Number(form.weeklyTimeBudget) : null,
            isPrimary: Boolean(form.isPrimary),
          }), () => clearFields('canonicalRoleId', 'currentLevel', 'targetDate', 'weeklyTimeBudget', 'isPrimary'))}
        >
          <p className="md:col-span-2 text-sm font-semibold text-teal-900 flex items-center gap-2">
            <Plus size={16} aria-hidden="true" />
            {t('Thêm mục tiêu nghề nghiệp mới')}
          </p>
          <label className="field">
            <span>{t('Vai trò mục tiêu')}</span>
            <select name="personal_growth_f4" required value={form.canonicalRoleId ?? ''} onChange={(e) => setForm({ ...form, canonicalRoleId: e.target.value })}>
              <option value="">{t('Chọn một vai trò chuẩn đang hoạt động')}</option>
              {canonicalRoles.map((role) => (
                <option key={role.id} value={role.id}>{role.name} ({TRACK_LABELS[role.domainTrack] || role.domainTrack})</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t('Mức độ hiện tại')}</span>
            <select name="personal_growth_f5" value={form.currentLevel ?? ''} onChange={(e) => setForm({ ...form, currentLevel: e.target.value })}>
              <option value="">{t('Chưa xác định')}</option>
              {['explorer', 'beginner', 'intermediate', 'advanced'].map((value) => (
                <option key={value} value={value}>{GOAL_LEVEL_LABELS[value]}</option>
              ))}
            </select>
          </label>
          {field('targetDate', t('Ngày mục tiêu (tùy chọn)'), 'date', false, { min: localToday() })}
          <label className="field">
            <span>{t('Số giờ học mỗi tuần (1–168)')}</span>
            <input
              name="weeklyTimeBudget"
              type="number"
              min={1}
              max={168}
              step={1}
              inputMode="numeric"
              placeholder="1–168"
              value={form.weeklyTimeBudget ?? ''}
              onChange={(e) => setForm({ ...form, weeklyTimeBudget: e.target.value })}
            />
            <small className="muted-copy">{t('Nhập số giờ nguyên từ 1 đến 168 giờ/tuần.')}</small>
          </label>
          <label className="md:col-span-2 inline-flex items-center gap-2 text-sm">
            <input name="personal_growth_f6" type="checkbox" className="size-4 accent-teal-700" checked={Boolean(form.isPrimary)} onChange={(e) => setForm({ ...form, isPrimary: e.target.checked })} />
            <span>{t('Đặt làm mục tiêu chính')}</span>
          </label>
          {state.goals.some((goal) => goal.status === 'active' && goal.canonicalRoleId === form.canonicalRoleId) && (
            <p role="status" className="md:col-span-2 text-sm text-warning">{t('Lưu ý: bạn đang có một mục tiêu khác cho cùng vai trò này.')}</p>
          )}
          <div className="md:col-span-2">
            <Button type="submit" disabled={busy || canonicalRoles.length === 0}>{t('Thêm mục tiêu')}</Button>
          </div>
        </form>
      )}
    
      {busy && state.goals.length === 0 ? (
        <div className="mt-5"><SkeletonCardList count={2} /></div>
      ) : state.goals.length === 0 ? (
        <EmptyState
          className="mt-5"
          icon={Target}
          title={searching ? t('Không tìm thấy kết quả phù hợp') : t('Chưa có mục tiêu nghề nghiệp nào')}
          description={searching ? t('Hãy thử từ khóa khác.') : t('Chọn một vai trò chuẩn ở biểu mẫu phía trên để bắt đầu theo dõi khoảng trống kỹ năng và xây dựng lộ trình học.')}
        />
      ) : (
        <ul className="mt-5 grid gap-3 list-none p-0">
          {state.goals.map((goal) => (
            <li key={goal.id} className={`rounded-xl border p-4 ${goal.isPrimary ? 'border-teal-700/40 bg-info-soft/40' : 'border-hairline bg-surface'}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <strong className="text-base text-ink">{goal.roleName}</strong>
                  <p className="text-xs text-muted mt-1">
                    {goal.currentLevel ? t('Trình độ: {value}', { value: GOAL_LEVEL_LABELS[goal.currentLevel] || goal.currentLevel }) : t('Chưa đặt trình độ')}
                    {goal.targetDate ? t('. Hạn: {targetDate}', { targetDate: formatDay(goal.targetDate) }) : ''}
                    {goal.weeklyTimeBudget ? t('. Mỗi tuần {weeklyTimeBudget} giờ', { weeklyTimeBudget: goal.weeklyTimeBudget }) : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {goal.isPrimary && <span className="status-pill status-verified_active">{t('Mục tiêu chính')}</span>}
                  <span className="status-pill">{GOAL_STATUS_LABELS[goal.status] || goal.status}</span>
                </div>
              </div>
              <div className="button-row mt-3">
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    setEditingGoalId(editingGoalId === goal.id ? null : goal.id);
                    setForm({
                      ...form,
                      editCurrentLevel: goal.currentLevel || '',
                      editTargetDate: goal.targetDate || '',
                      editWeeklyTimeBudget: goal.weeklyTimeBudget ?? '',
                      editIsPrimary: goal.isPrimary,
                      editStatus: goal.status,
                    });
                  }}
                >
                  {t('Chỉnh sửa')}
                </Button>
                <Button variant="danger" disabled={busy} onClick={() => askDelete({ key: `goal-${goal.id}`, title: t('Xóa mục tiêu này?'), description: t('Mục tiêu và thiết lập của nó sẽ bị xóa vĩnh viễn.'), run: () => growthApi.deleteGoal(goal.id) })}>
                  {t('Xóa')}
                </Button>
              </div>
              {editingGoalId === goal.id && (
                <RevealPanel>
                  <form
                    className="mt-3 grid gap-3 rounded-lg bg-subtle p-3 md:grid-cols-2"
                    onSubmit={(e) => submit(e, () => growthApi.patchGoal(goal.id, {
                      currentLevel: form.editCurrentLevel || null,
                      targetDate: form.editTargetDate || null,
                      weeklyTimeBudget: form.editWeeklyTimeBudget === '' ? null : Number(form.editWeeklyTimeBudget),
                      isPrimary: Boolean(form.editIsPrimary),
                      status: form.editStatus,
                    }), () => setEditingGoalId(null))}
                  >
                    <label className="field">
                      <span>{t('Mức độ hiện tại')}</span>
                      <select name="personal_growth_f7" value={form.editCurrentLevel} onChange={(e) => setForm({ ...form, editCurrentLevel: e.target.value })}>
                        <option value="">{t('Chưa xác định')}</option>
                        {['explorer', 'beginner', 'intermediate', 'advanced'].map((value) => (
                          <option key={value} value={value}>{GOAL_LEVEL_LABELS[value]}</option>
                        ))}
                      </select>
                    </label>
                    {field('editTargetDate', t('Ngày mục tiêu (tùy chọn)'), 'date', false, { min: earliestPlanDate(goal.targetDate) })}
                    <label className="field">
                      <span>{t('Số giờ học mỗi tuần (1–168)')}</span>
                      <input
                        name="editWeeklyTimeBudget"
                        type="number"
                        min={1}
                        max={168}
                        step={1}
                        inputMode="numeric"
                        placeholder="1–168"
                        value={form.editWeeklyTimeBudget ?? ''}
                        onChange={(e) => setForm({ ...form, editWeeklyTimeBudget: e.target.value })}
                      />
                      <small className="muted-copy">{t('Nhập số giờ nguyên từ 1 đến 168 giờ/tuần.')}</small>
                    </label>
                    <label className="field">
                      <span>{t('Trạng thái')}</span>
                      <select name="personal_growth_f8" value={form.editStatus} onChange={(e) => setForm({ ...form, editStatus: e.target.value })}>
                        {['active', 'completed', 'paused', 'archived'].map((value) => (
                          <option key={value} value={value}>{GOAL_STATUS_LABELS[value]}</option>
                        ))}
                      </select>
                    </label>
                    <label className="md:col-span-2 inline-flex items-center gap-2 text-sm">
                      <input name="personal_growth_f9" type="checkbox" className="size-4 accent-teal-700" checked={Boolean(form.editIsPrimary)} onChange={(e) => setForm({ ...form, editIsPrimary: e.target.checked })} />
                      <span>{t('Mục tiêu chính')}</span>
                    </label>
                    <div className="md:col-span-2">
                      <Button type="submit" disabled={busy}>{t('Lưu mục tiêu')}</Button>
                    </div>
                  </form>
                </RevealPanel>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
