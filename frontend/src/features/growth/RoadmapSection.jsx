import { useState } from 'react';
import { Card } from '../../components/ui/card.jsx';
import { t } from '../../i18n/locale.js';
import { growthApi } from '../../api/growth.js';
import Button from '../../components/ui/button.jsx';
import { SkeletonCardList } from '../../components/ui/skeleton.jsx';
import EmptyState from '../../components/ui/empty-state.jsx';
import { Compass, Trash2 } from 'lucide-react';
import { MilestoneTimeline, ProgressRing } from '../../components/ui/data-viz.jsx';
import { PRIORITY_LABELS, ROADMAP_STATUS_LABELS, swappedIds } from './growth-shared.js';

export default function RoadmapSection({
  searching,
  askDelete,
  busy,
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
  const [renaming, setRenaming] = useState(null);
  return (
    <Card className="content-card">
      <h2>{t('Lộ trình học tập')}</h2>
      <form
        className="mt-4 grid gap-3 rounded-xl border border-hairline bg-subtle p-4 sm:grid-cols-3"
        onSubmit={(e) => submit(e, () => growthApi.createRoadmap({
          title: form.title,
          careerGoalId: form.careerGoalId || null,
        }))}
      >
        {field('title', t('Tên lộ trình'), 'text', true)}
        <label className="field">
          <span>{t('Mục tiêu nghề nghiệp (tùy chọn)')}</span>
          <select name="personal_growth_careerGoalId" value={form.careerGoalId ?? ''} onChange={(e) => setForm({ ...form, careerGoalId: e.target.value })}>
            <option value="">{t('Không gắn mục tiêu')}</option>
            {goalOptions.map((goal) => <option key={goal.id} value={goal.id}>{goal.roleName}</option>)}
          </select>
        </label>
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
                  {renaming?.id === roadmap.id ? (
                    <form
                      className="flex flex-wrap items-center gap-2"
                      onSubmit={(e) => submit(e, async () => { await growthApi.patchRoadmap(roadmap.id, { title: renaming.title }); setRenaming(null); })}
                    >
                      <input name="roadmapTitle" aria-label={t('Tên lộ trình')} required maxLength={160} value={renaming.title} onChange={(e) => setRenaming({ ...renaming, title: e.target.value })} />
                      <Button type="submit" disabled={busy}>{t('Lưu')}</Button>
                      <Button type="button" variant="secondary" onClick={() => setRenaming(null)}>{t('Hủy')}</Button>
                    </form>
                  ) : (
                    <h3 className="text-base font-semibold text-ink">{roadmap.title}</h3>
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
                    <Button type="button" variant="secondary" disabled={busy} onClick={() => setRenaming({ id: roadmap.id, title: roadmap.title })}>{t('Đổi tên')}</Button>
                    <Button variant="danger" disabled={busy} onClick={() => askDelete({ key: `roadmap-${roadmap.id}`, title: t('Xóa lộ trình này?'), description: t('Lộ trình cùng toàn bộ các mốc và tiến độ trong đó sẽ bị xóa vĩnh viễn.'), run: () => growthApi.deleteRoadmap(roadmap.id) })}>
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
                        meta: t('Độ ưu tiên: {value}{value2}', { value: PRIORITY_LABELS[item.priority] || item.priority || t('Trung bình'), value2: item.dueDate ? t(' · Hạn: {dueDate}', { dueDate: item.dueDate }) : '' }),
                        action: (
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="text-xs text-muted inline-flex items-center gap-1.5">
                              <span>{t('Tiến độ')}</span>
                              <select
                                name={`personal_growth_rm_${item.id}`}
                                aria-label={t('Tiến độ cho {title}', { title: item.title })}
                                value={item.status}
                                disabled={busy}
                                onChange={(event) => submit({ preventDefault() {} }, () => growthApi.patchRoadmapItem(roadmap.id, item.id, { status: event.target.value }))}
                              >
                                {['not_started', 'in_progress', 'blocked', 'completed', 'skipped'].map((value) => (
                                  <option key={value} value={value}>{ROADMAP_STATUS_LABELS[value]}</option>
                                ))}
                              </select>
                            </label>
                            <Button variant="quiet" disabled={busy || index === 0} aria-label={t('Di chuyển {title} lên', { title: item.title })} onClick={() => submit({ preventDefault() {} }, () => growthApi.reorderRoadmapItems(roadmap.id, swappedIds(items, index, -1)))}>
                              {t('Lên')}
                            </Button>
                            <Button variant="quiet" disabled={busy || index === items.length - 1} aria-label={t('Di chuyển {title} xuống', { title: item.title })} onClick={() => submit({ preventDefault() {} }, () => growthApi.reorderRoadmapItems(roadmap.id, swappedIds(items, index, 1)))}>
                              {t('Xuống')}
                            </Button>
                            <Button variant="quiet" disabled={busy} onClick={() => askDelete({ key: `item-${item.id}`, title: t('Xóa mốc này?'), description: t('Mốc "{title}" và tiến độ của nó sẽ bị xóa vĩnh viễn.', { title: item.title }), run: () => growthApi.deleteRoadmapItem(roadmap.id, item.id) })}>
                              <Trash2 size={14} aria-hidden="true" />
                              <span>{t('Xóa mốc')}</span>
                            </Button>
                          </div>
                        ),
                      }))}
                    />
    
                    <form
                      className="grid gap-3 border-t border-hairline pt-4 sm:grid-cols-3"
                      onSubmit={(e) => submit(e, () => growthApi.createRoadmapItem(roadmap.id, {
                        title: form.itemTitle,
                        priority: form.itemPriority || 'medium',
                        dueDate: form.itemDueDate || null,
                      }))}
                    >
                      {field('itemTitle', t('Tên mốc học tập'), 'text', true)}
                      <label className="field">
                        <span>{t('Độ ưu tiên')}</span>
                        <select name="personal_growth_f18" value={form.itemPriority ?? 'medium'} onChange={(e) => setForm({ ...form, itemPriority: e.target.value })}>
                          {['low', 'medium', 'high'].map((value) => (
                            <option key={value} value={value}>{PRIORITY_LABELS[value]}</option>
                          ))}
                        </select>
                      </label>
                      {field('itemDueDate', t('Hạn hoàn thành'), 'date')}
                      <div className="sm:col-span-3">
                        <Button type="submit" disabled={busy}>{t('Thêm mốc học tập')}</Button>
                      </div>
                    </form>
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
      <p className="fine-print mt-3">{t('Dùng nút Lên / Xuống để sắp xếp thứ tự các mốc bằng chuột hoặc bàn phím.')}</p>
    </Card>
  );
}
