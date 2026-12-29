import { useState } from 'react';
import { Card } from '../../components/ui/card.jsx';
import { formatDay, t } from '../../i18n/locale.js';
import { growthApi } from '../../api/growth.js';
import Button from '../../components/ui/button.jsx';
import RevealPanel from '../../components/ui/reveal-panel.jsx';
import { SkeletonCardList } from '../../components/ui/skeleton.jsx';
import EmptyState from '../../components/ui/empty-state.jsx';
import { Compass, Trash2, ArrowDown, ArrowUp, Pencil } from 'lucide-react';
import { MilestoneTimeline, ProgressRing } from '../../components/ui/data-viz.jsx';
import { earliestPlanDate, localToday, PRIORITY_LABELS, ROADMAP_STATUS_LABELS, swappedIds } from './growth-shared.js';

// A goal linked earlier stays selectable even when the list of goals does not hold it.
function GoalSelect({ goals, value, onChange }) {
  return (
    <label className="field">
      <span>{t('Mục tiêu nghề nghiệp (tùy chọn)')}</span>
      <select name="personal_growth_careerGoalId" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('Không gắn mục tiêu')}</option>
        {value && !goals.some((goal) => goal.id === value) && <option value={value}>{t('Mục tiêu đang gắn')}</option>}
        {goals.map((goal) => <option key={goal.id} value={goal.id}>{goal.roleName}</option>)}
      </select>
    </label>
  );
}

export default function RoadmapSection({
  searching,
  askDelete,
  busy,
  clearFields,
  field,
  form,
  goalOptions,
  loadItemsForRoadmap,
  loadMoreRoadmaps,
  roadmapItems,
  roadmapsPagination,
  selectedRoadmapId,
  setError,
  setForm,
  setSelectedRoadmapId,
  state,
  submit,
}) {
  const [editing, setEditing] = useState(null);
  const [editingItem, setEditingItem] = useState(null);
  return (
    <Card className="content-card">
      <h2>{t('Lộ trình học tập')}</h2>
      <form
        className="mt-4 grid items-end gap-3 rounded-xl border border-hairline bg-subtle p-4 sm:grid-cols-3"
        onSubmit={(e) => submit(e, () => growthApi.createRoadmap({
          title: form.title,
          careerGoalId: form.careerGoalId || null,
        }), () => clearFields('title', 'careerGoalId'))}
      >
        {field('title', t('Tên lộ trình'), 'text', true, { maxLength: 160 })}
        <GoalSelect goals={goalOptions} value={form.careerGoalId ?? ''} onChange={(careerGoalId) => setForm({ ...form, careerGoalId })} />
        <div className="flex items-end">
          <Button type="submit" wide disabled={busy}>{t('Tạo lộ trình')}</Button>
        </div>
      </form>
    
      {busy && state.roadmaps.length === 0 ? (
        <div className="mt-5"><SkeletonCardList count={2} /></div>
      ) : state.roadmaps.length === 0 ? (
        <EmptyState
          className="mt-5"
          icon={Compass}
          title={searching ? t('Không tìm thấy kết quả phù hợp') : t('Chưa có lộ trình học nào')}
          description={searching ? t('Hãy thử từ khóa khác.') : t('Tạo lộ trình đầu tiên để chia nhỏ mục tiêu thành các mốc học tập dễ theo dõi.')}
        />
      ) : (
        <ul className="mt-5 grid gap-4 list-none p-0">
          {state.roadmaps.map((roadmap) => {
            const isSelected = selectedRoadmapId === roadmap.id;
            const items = roadmapItems[roadmap.id] || [];
            const completedCount = items.filter((item) => item.status === 'completed').length;
            return (
              <li key={roadmap.id} className="rounded-xl border border-hairline bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {editing?.id === roadmap.id ? (
                    <RevealPanel className="w-full">
                      <form
                        className="grid w-full items-end gap-3 rounded-lg bg-subtle p-3 sm:grid-cols-2"
                        onSubmit={(e) => submit(e, () => growthApi.patchRoadmap(roadmap.id, { title: editing.title, careerGoalId: editing.careerGoalId || null }), () => setEditing(null))}
                      >
                        <label className="field">
                          <span>{t('Tên lộ trình')}</span>
                          <input name="roadmapTitle" required maxLength={160} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
                        </label>
                        <GoalSelect goals={goalOptions} value={editing.careerGoalId} onChange={(careerGoalId) => setEditing({ ...editing, careerGoalId })} />
                        <div className="button-row sm:col-span-2">
                          <Button type="submit" disabled={busy}>{t('Lưu')}</Button>
                          <Button type="button" variant="secondary" onClick={() => setEditing(null)}>{t('Hủy')}</Button>
                        </div>
                      </form>
                    </RevealPanel>
                  ) : (
                    <div>
                      <h3 className="text-base font-semibold text-ink">{roadmap.title}</h3>
                      <p className="mt-1 text-xs text-muted">
                        {roadmap.careerGoalId
                          ? t('Mục tiêu: {value}', { value: goalOptions.find((goal) => goal.id === roadmap.careerGoalId)?.roleName ?? t('Mục tiêu đang gắn') })
                          : t('Không gắn mục tiêu')}
                      </p>
                    </div>
                  )}
                  <div className="button-row">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy}
                      onClick={async () => {
                        if (isSelected) { setSelectedRoadmapId(''); return; }
                        setSelectedRoadmapId(roadmap.id);
                        try { await loadItemsForRoadmap(roadmap.id); }
                        catch (requestError) { setError(requestError); }
                      }}
                    >
                      {isSelected ? t('Ẩn các mốc') : t('Xem các mốc')}
                    </Button>
                    <Button type="button" variant="secondary" disabled={busy} onClick={() => setEditing({ id: roadmap.id, title: roadmap.title, careerGoalId: roadmap.careerGoalId ?? '' })}>{t('Chỉnh sửa')}</Button>
                    <Button variant="danger" className="is-outline" disabled={busy} onClick={() => askDelete({ key: `roadmap-${roadmap.id}`, title: t('Xóa lộ trình này?'), description: t('Lộ trình cùng toàn bộ các mốc và tiến độ trong đó sẽ bị xóa vĩnh viễn.'), run: () => growthApi.deleteRoadmap(roadmap.id) })}>
                      {t('Xóa lộ trình')}
                    </Button>
                  </div>
                </div>
    
                {isSelected && (
                  <div className="mt-4 border-t border-hairline pt-4 grid gap-4">
                    <ProgressRing
                      value={completedCount}
                      total={items.length}
                      label={t('Tiến độ hoàn thành lộ trình')}
                      caption={items.length ? t('{completedCount}/{length} mốc đã hoàn thành', { completedCount, length: items.length }) : t('Thêm mốc học tập bên dưới để bắt đầu theo dõi')}
                    />
    
                    <MilestoneTimeline
                      emptyMessage={t('Chưa có mốc học tập nào trong lộ trình này.')}
                      items={items.map((item, index) => ({
                        key: item.id,
                        title: item.title,
                        status: item.status,
                        statusLabel: ROADMAP_STATUS_LABELS[item.status] || item.status,
                        // The progress picker below already says it.
                        hideStatus: editingItem?.id !== item.id,
                        meta: t('Độ ưu tiên: {value}{value2}', { value: PRIORITY_LABELS[item.priority] || item.priority || t('Trung bình'), value2: item.dueDate ? t('. Hạn: {dueDate}', { dueDate: formatDay(item.dueDate) }) : '' }),
                        action: editingItem?.id === item.id ? (
                          <form
                            className="grid w-full items-end gap-3 sm:grid-cols-3"
                            onSubmit={(e) => submit(e, () => growthApi.patchRoadmapItem(roadmap.id, item.id, {
                              title: editingItem.title,
                              priority: editingItem.priority,
                              dueDate: editingItem.dueDate || null,
                            }), () => setEditingItem(null), () => loadItemsForRoadmap(roadmap.id))}
                          >
                            <label className="field">
                              <span>{t('Tên mốc học tập')}</span>
                              <input name="roadmap_item_title" required maxLength={200} value={editingItem.title} onChange={(e) => setEditingItem({ ...editingItem, title: e.target.value })} />
                            </label>
                            <label className="field">
                              <span>{t('Độ ưu tiên')}</span>
                              <select name="roadmap_item_priority" value={editingItem.priority} onChange={(e) => setEditingItem({ ...editingItem, priority: e.target.value })}>
                                {['low', 'medium', 'high'].map((value) => <option key={value} value={value}>{PRIORITY_LABELS[value]}</option>)}
                              </select>
                            </label>
                            <label className="field">
                              <span>{t('Hạn hoàn thành (tùy chọn)')}</span>
                              <input name="roadmap_item_due" type="date" min={earliestPlanDate(item.dueDate)} value={editingItem.dueDate} onChange={(e) => setEditingItem({ ...editingItem, dueDate: e.target.value })} />
                            </label>
                            <div className="flex gap-2 sm:col-span-3">
                              <Button type="submit" disabled={busy}>{t('Lưu')}</Button>
                              <Button type="button" variant="quiet" onClick={() => setEditingItem(null)}>{t('Hủy')}</Button>
                            </div>
                          </form>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="text-xs text-muted inline-flex items-center gap-1.5">
                              <span>{t('Tiến độ')}</span>
                              <select
                                className="min-h-11 rounded-xl border border-border bg-surface px-3 text-sm text-ink"
                                name={`personal_growth_rm_${item.id}`}
                                aria-label={t('Tiến độ cho {title}', { title: item.title })}
                                value={item.status}
                                disabled={busy}
                                onChange={(event) => submit({ preventDefault() {} }, () => growthApi.patchRoadmapItem(roadmap.id, item.id, { status: event.target.value }), null, () => loadItemsForRoadmap(roadmap.id))}
                              >
                                {['not_started', 'in_progress', 'blocked', 'completed', 'skipped'].map((value) => (
                                  <option key={value} value={value}>{ROADMAP_STATUS_LABELS[value]}</option>
                                ))}
                              </select>
                            </label>
                            <span className="ll-row-tools">
                            <Button variant="quiet" disabled={busy} aria-label={t('Sửa mốc')} title={t('Sửa mốc')} onClick={() => setEditingItem({ id: item.id, title: item.title, priority: item.priority || 'medium', dueDate: item.dueDate?.slice(0, 10) ?? '' })}>
                              <Pencil size={16} aria-hidden="true" />
                            </Button>
                            <Button variant="quiet" disabled={busy || index === 0} aria-label={t('Di chuyển {title} lên', { title: item.title })} title={t('Lên')} onClick={() => submit({ preventDefault() {} }, () => growthApi.reorderRoadmapItems(roadmap.id, swappedIds(items, index, -1)), null, () => loadItemsForRoadmap(roadmap.id))}>
                              <ArrowUp size={16} aria-hidden="true" />
                            </Button>
                            <Button variant="quiet" disabled={busy || index === items.length - 1} aria-label={t('Di chuyển {title} xuống', { title: item.title })} title={t('Xuống')} onClick={() => submit({ preventDefault() {} }, () => growthApi.reorderRoadmapItems(roadmap.id, swappedIds(items, index, 1)), null, () => loadItemsForRoadmap(roadmap.id))}>
                              <ArrowDown size={16} aria-hidden="true" />
                            </Button>
                            <Button variant="quiet" className="is-danger" disabled={busy} aria-label={t('Xóa mốc')} title={t('Xóa mốc')} onClick={() => askDelete({ key: `item-${item.id}`, title: t('Xóa mốc này?'), description: t('Mốc "{title}" và tiến độ của nó sẽ bị xóa vĩnh viễn.', { title: item.title }), run: () => growthApi.deleteRoadmapItem(roadmap.id, item.id) })}>
                              <Trash2 size={16} aria-hidden="true" />
                            </Button>
                            </span>
                          </div>
                        ),
                      }))}
                    />
    
                    <details className="ll-add-row border-t border-hairline pt-3" open={items.length === 0 || undefined}>
                    <summary>{t('Thêm mốc học tập')}</summary>
                    <form
                      className="grid items-end gap-3 pt-3 sm:grid-cols-3"
                      onSubmit={(e) => submit(e, () => growthApi.createRoadmapItem(roadmap.id, {
                        title: form.itemTitle,
                        priority: form.itemPriority || 'medium',
                        dueDate: form.itemDueDate || null,
                      }), () => clearFields('itemTitle', 'itemPriority', 'itemDueDate'), () => loadItemsForRoadmap(roadmap.id))}
                    >
                      {field('itemTitle', t('Tên mốc học tập'), 'text', true, { maxLength: 200 })}
                      <label className="field">
                        <span>{t('Độ ưu tiên')}</span>
                        <select name="personal_growth_f18" value={form.itemPriority ?? 'medium'} onChange={(e) => setForm({ ...form, itemPriority: e.target.value })}>
                          {['low', 'medium', 'high'].map((value) => (
                            <option key={value} value={value}>{PRIORITY_LABELS[value]}</option>
                          ))}
                        </select>
                      </label>
                      {field('itemDueDate', t('Hạn hoàn thành (tùy chọn)'), 'date', false, { min: localToday() })}
                      <div className="sm:col-span-3">
                        <Button type="submit" disabled={busy}>{t('Thêm mốc học tập')}</Button>
                      </div>
                    </form>
                    </details>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {roadmapsPagination?.hasNext && (
        <div className="mt-4">
          <Button type="button" variant="secondary" disabled={busy} onClick={loadMoreRoadmaps}>
            {t('Tải thêm lộ trình')}
          </Button>
        </div>
      )}
      <p className="fine-print mt-3">{t('Dùng hai nút mũi tên để đổi thứ tự các mốc.')}</p>
    </Card>
  );
}
