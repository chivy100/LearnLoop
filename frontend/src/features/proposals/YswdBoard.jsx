import { Card, CardContent, CardHeader } from '../../components/ui/card.jsx';
import { MessageSquare } from 'lucide-react';
import { t } from '../../i18n/locale.js';
import { GLOSSARY_VI } from '../../i18n/vi.js';
import { YSWD_ACTION_REASON_REQUIRED_STATES, YSWD_STATES, YSWD_STATE_LABELS } from '../../api/education-model.js';
import Disclosure from '../../components/ui/disclosure.jsx';
import Input from '../../components/ui/input.jsx';
import Button from '../../components/ui/button.jsx';
import { STATUS_BADGE_STYLES, YswdEditPanel } from './proposals-shared.jsx';

export default function YswdBoard({
  busy,
  capabilities,
  createYswdOpen,
  editingYswdId,
  handleCreateYswd,
  handleUpdateYswd,
  setCreateYswdOpen,
  setEditingYswdId,
  setYswdFilter,
  setYswdForm,
  yswdErrors,
  yswdFilter,
  yswdForm,
  yswdItems,
}) {
  return (
    <Card className="p-5 sm:p-6" aria-labelledby="yswd-board-title">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="yswd-board-title" className="flex items-center gap-2 text-xl font-semibold text-ink">
            <MessageSquare size={18} aria-hidden="true" />
            {t('Bảng {yswd}', { yswd: GLOSSARY_VI.yswd })}
          </h2>
          <p className="text-sm text-muted">
            {t('Bảng phản hồi phi định danh: không hiển thị danh tính người đăng hay người chỉnh sửa.')}
          </p>
        </div>
        <label className="field min-w-48">
          <span className="sr-only">{t('Lọc {yswd} theo trạng thái', { yswd: GLOSSARY_VI.yswd })}</span>
          <select name="improvement_proposals_f20"
            value={yswdFilter}
            onChange={(event) => setYswdFilter(event.target.value)}
            aria-label={t('Lọc {yswd} theo trạng thái', { yswd: GLOSSARY_VI.yswd })}
            className="min-h-11 w-full rounded-xl border border-hairline bg-surface px-3.5 py-2.5 text-ink"
          >
            <option value="">{t('Tất cả trạng thái')}</option>
            {YSWD_STATES.map((state) => (
              <option key={state} value={state}>{YSWD_STATE_LABELS[state]}</option>
            ))}
          </select>
        </label>
      </CardHeader>
    
      <CardContent className="mt-5 space-y-5">
        {capabilities.canMutateYswd && (
          <Disclosure label={t('Đăng mục {yswd}', { yswd: GLOSSARY_VI.yswd })} open={createYswdOpen} onOpenChange={setCreateYswdOpen}>
          <form className="mt-3 grid gap-4 rounded-xl border border-hairline bg-canvas p-4 md:grid-cols-2" onSubmit={handleCreateYswd} noValidate>
    
            <label className="field md:col-span-2">
              <span>{t('Tiêu đề tóm tắt *')}</span>
              <Input name="improvement_proposals_f21"
                type="text"
                value={yswdForm.summaryHeadline}
                onChange={(event) => setYswdForm((prev) => ({ ...prev, summaryHeadline: event.target.value }))}
                placeholder={t('Tóm tắt công khai chủ đề phản hồi')}
              />
              {yswdErrors.summaryHeadline && <small className="text-red-800">{yswdErrors.summaryHeadline}</small>}
            </label>
    
            <label className="field">
              <span>{t('Trạng thái')}</span>
              <select name="improvement_proposals_f22"
                value={yswdForm.status}
                onChange={(event) => setYswdForm((prev) => ({ ...prev, status: event.target.value }))}
                className="min-h-11 w-full rounded-xl border border-hairline bg-surface px-3.5 py-2.5 text-ink"
              >
                {YSWD_STATES.map((state) => (
                  <option key={state} value={state}>{YSWD_STATE_LABELS[state]}</option>
                ))}
              </select>
              {yswdErrors.status && <small className="text-red-800">{yswdErrors.status}</small>}
            </label>
    
            <label className="field">
              <span>{t('Mã nhóm so sánh (tùy chọn)')}</span>
              <Input name="improvement_proposals_f23"
                type="text"
                inputMode="numeric"
                value={yswdForm.cohortId}
                onChange={(event) => setYswdForm((prev) => ({ ...prev, cohortId: event.target.value }))}
                placeholder={t('Ví dụ: 50')}
              />
              {yswdErrors.cohortId && <small className="text-red-800">{yswdErrors.cohortId}</small>}
            </label>
    
            <label className="field">
              <span>{t('Mã đề xuất liên kết (tùy chọn)')}</span>
              <Input name="improvement_proposals_f24"
                type="text"
                inputMode="numeric"
                value={yswdForm.improvementProposalId}
                onChange={(event) => setYswdForm((prev) => ({ ...prev, improvementProposalId: event.target.value }))}
                placeholder={t('Nếu nhập, phải thuộc cùng nhóm so sánh')}
              />
              {yswdErrors.improvementProposalId && <small className="text-red-800">{yswdErrors.improvementProposalId}</small>}
            </label>
    
            <label className="field">
              <span>
                {t('Hành động hoặc lý do')}
                {YSWD_ACTION_REASON_REQUIRED_STATES.includes(yswdForm.status) ? ' *' : ''}
              </span>
              <Input name="improvement_proposals_f25"
                type="text"
                value={yswdForm.actionOrReason}
                onChange={(event) => setYswdForm((prev) => ({ ...prev, actionOrReason: event.target.value }))}
                placeholder={t('Bắt buộc khi {action_taken} hoặc {not_implemented}', { action_taken: YSWD_STATE_LABELS.action_taken, not_implemented: YSWD_STATE_LABELS.not_implemented })}
              />
              {yswdErrors.actionOrReason && <small className="text-red-800">{yswdErrors.actionOrReason}</small>}
            </label>
    
            <div className="md:col-span-2">
              <Button type="submit" disabled={busy}>{t('Đăng mục')}</Button>
            </div>
          </form>
          </Disclosure>
        )}
    
        {yswdItems.length === 0 ? (
          <p role="status" data-empty className="rounded-lg border border-hairline p-4 text-sm text-muted">
            {t('Không có mục {yswd} nào phù hợp bộ lọc hiện tại.', { yswd: GLOSSARY_VI.yswd })}
          </p>
        ) : (
          <div className="space-y-3">
            {yswdItems.map((item) => (
              <article key={item.id} className="rounded-xl border border-hairline bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-ink">{item.summaryHeadline}</h3>
                    <p className="mt-1 text-xs text-muted">
                      {t('Nhóm so sánh: {value} · Đề xuất:', { value: item.cohortId || t('Toàn tổ chức') })}{' '}{item.improvementProposalId ? `#${item.improvementProposalId}` : t('Không có')}
                    </p>
                  </div>
                  <span
                    className={`inline-flex rounded-full border px-3 py-1 text-xs font-bold ${STATUS_BADGE_STYLES[item.status] || STATUS_BADGE_STYLES.received}`}
                  >
                    {YSWD_STATE_LABELS[item.status] || t('Không xác định')}
                  </span>
                </div>
                {item.actionOrReason && (
                  <p className="mt-2 text-sm text-ink">{item.actionOrReason}</p>
                )}
                {capabilities.canMutateYswd && (
                  <div className="mt-3">
                    <Button
                      variant="quiet"
                      onClick={() => setEditingYswdId((cur) => (cur === item.id ? null : item.id))}
                    >
                      {editingYswdId === item.id ? t('Hủy chỉnh sửa') : t('Chỉnh sửa')}
                    </Button>
                    {editingYswdId === item.id && (
                      <YswdEditPanel item={item} onSave={handleUpdateYswd} disabled={busy} />
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
