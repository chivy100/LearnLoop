import { useState } from 'react';
import { intlLocale, t } from '../../i18n/locale.js';
import { GLOSSARY_VI } from '../../i18n/vi.js';
import { YSWD_ACTION_REASON_REQUIRED_STATES, YSWD_STATES, YSWD_STATE_LABELS, YSWD_TRANSITIONS, validateYswdInput } from '../../api/education-model.js';
import { Card, CardContent, CardHeader } from '../../components/ui/card.jsx';
import Input from '../../components/ui/input.jsx';
import Button from '../../components/ui/button.jsx';
import RevealPanel from '../../components/ui/reveal-panel.jsx';

const SELECT = 'min-h-11 w-full rounded-xl border border-hairline bg-surface px-3.5 py-2.5 text-ink';
const DONE = new Set(['implemented', 'outcome_reviewed']);

// Readers see three columns; "received" and "under review" are both still being looked at.
const COLUMNS = Object.freeze([
  { title: YSWD_STATE_LABELS.action_taken, states: ['action_taken'] },
  { title: YSWD_STATE_LABELS.under_review, states: ['received', 'under_review'] },
  { title: YSWD_STATE_LABELS.not_implemented, states: ['not_implemented'] },
]);

const reasonLabel = (status) => (status === 'not_implemented' ? t('Lý do') : t('Chúng tôi làm'));

export function YswdForm({ item = null, cohorts, proposals, needsCohort, proposalId = '', busy, onSave, onCancel }) {
  const linked = proposals.find((proposal) => proposal.id === (item?.improvementProposalId ?? proposalId)) ?? null;
  const [form, setForm] = useState({
    summaryHeadline: item?.summaryHeadline ?? '',
    status: item?.status ?? (linked && DONE.has(linked.status) ? 'action_taken' : 'received'),
    actionOrReason: item?.actionOrReason ?? (linked && DONE.has(linked.status) ? linked.implementationNote ?? '' : ''),
    cohortId: item?.cohortId ?? linked?.cohortId ?? '',
    improvementProposalId: linked?.id ?? '',
  });
  const [errors, setErrors] = useState({});
  const set = (field) => (event) => setForm((previous) => ({ ...previous, [field]: event.target.value }));
  const statuses = item ? [item.status, ...YSWD_TRANSITIONS[item.status]] : YSWD_STATES;
  const chosen = proposals.find((proposal) => proposal.id === form.improvementProposalId);
  // Only what the server would accept is offered.
  const options = statuses.filter((status) => !chosen || (status !== 'action_taken' || DONE.has(chosen.status)) && (status !== 'not_implemented' || !DONE.has(chosen.status)) || status === item?.status);
  const sameScope = proposals.filter((proposal) => String(proposal.cohortId ?? '') === String(form.cohortId ?? ''));
  const required = YSWD_ACTION_REASON_REQUIRED_STATES.includes(form.status);

  async function submit(event) {
    event.preventDefault();
    const check = validateYswdInput(form);
    const found = { ...check.errors };
    if (needsCohort && !form.cohortId) found.cohortId = t('Vui lòng chọn khóa.');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    await onSave({
      summaryHeadline: form.summaryHeadline.trim(),
      status: form.status,
      actionOrReason: form.actionOrReason.trim() || null,
      cohortId: form.cohortId ? Number(form.cohortId) : null,
      improvementProposalId: form.improvementProposalId ? Number(form.improvementProposalId) : null,
    });
  }

  return (
    <form className="mt-3 grid gap-3 rounded-xl border border-hairline bg-canvas p-4 md:grid-cols-2" onSubmit={submit} noValidate>
      <label className="field md:col-span-2">
        <span>{t('Bạn nói')}</span>
        <Input required name="outcome_headline" maxLength={200} value={form.summaryHeadline} onChange={set('summaryHeadline')} />
        {errors.summaryHeadline && <small className="text-red-800">{errors.summaryHeadline}</small>}
      </label>
      <label className="field">
        <span>{needsCohort ? t('Khóa') : t('Khóa (tùy chọn)')}</span>
        <select name="outcome_cohort" className={SELECT} value={form.cohortId} onChange={(event) => setForm((previous) => ({ ...previous, cohortId: event.target.value, improvementProposalId: '' }))}>
          <option value="">{needsCohort ? t('Chọn khóa') : t('Toàn tổ chức')}</option>
          {cohorts.map((cohort) => <option key={cohort.id} value={cohort.id}>{cohort.name}</option>)}
        </select>
        {errors.cohortId && <small className="text-red-800">{errors.cohortId}</small>}
      </label>
      <label className="field">
        <span>{t('Đề xuất liên kết (tùy chọn)')}</span>
        <select name="outcome_proposal" className={SELECT} value={form.improvementProposalId} onChange={set('improvementProposalId')}>
          <option value="">{t('Không gắn đề xuất')}</option>
          {sameScope.map((proposal) => <option key={proposal.id} value={proposal.id}>{proposal.title}</option>)}
        </select>
      </label>
      <label className="field">
        <span>{t('Trạng thái')}</span>
        <select name="outcome_status" className={SELECT} value={form.status} onChange={set('status')}>
          {options.map((status) => <option key={status} value={status}>{YSWD_STATE_LABELS[status]}</option>)}
        </select>
        {chosen && !DONE.has(chosen.status) && <small>{t('Đề xuất này chưa làm xong nên chưa chọn được “{done}”.', { done: YSWD_STATE_LABELS.action_taken })}</small>}
        {errors.status && <small className="text-red-800">{errors.status}</small>}
      </label>
      <label className="field md:col-span-2">
        <span>{reasonLabel(form.status)}</span>
        <textarea name="outcome_reason" className={SELECT} rows={3} required={required} maxLength={2000} value={form.actionOrReason} onChange={set('actionOrReason')} />
        {errors.actionOrReason && <small className="text-red-800">{errors.actionOrReason}</small>}
      </label>
      <div className="flex flex-wrap gap-2 md:col-span-2">
        <Button type="submit" disabled={busy}>{item ? t('Lưu thay đổi') : t('Đăng mục')}</Button>
        <Button type="button" variant="quiet" onClick={onCancel}>{t('Hủy')}</Button>
      </div>
    </form>
  );
}

export default function YswdBoard({ items, canEdit, busy, cohorts, proposals, needsCohort, onUpdate }) {
  const [editing, setEditing] = useState(null);
  if (items.length === 0) {
    return (
      <p role="status" data-empty className="rounded-lg border border-hairline p-4 text-sm text-muted">
        {t('Chưa có mục {yswd} nào được công bố.', { yswd: GLOSSARY_VI.yswd })}
      </p>
    );
  }
  return (
    <div className="space-y-4">
      {COLUMNS.map((column) => {
        const rows = items.filter((item) => column.states.includes(item.status));
        if (rows.length === 0) return null;
        return (
          <Card key={column.title} className="p-5 sm:p-6">
            <CardHeader><h2 className="text-lg font-semibold text-ink">{column.title} ({rows.length})</h2></CardHeader>
            <CardContent className="mt-4 space-y-3">
              {rows.map((item) => (
                <article key={item.id} className="rounded-xl border border-hairline bg-surface p-4">
                  <p className="text-xs font-bold text-muted">{t('Bạn nói')}</p>
                  <h3 className="text-base font-bold text-ink">{item.summaryHeadline}</h3>
                  {item.actionOrReason && (
                    <>
                      <p className="mt-2 text-xs font-bold text-muted">{reasonLabel(item.status)}</p>
                      <p className="whitespace-pre-wrap text-sm text-ink">{item.actionOrReason}</p>
                    </>
                  )}
                  <p className="mt-2 text-xs text-muted">
                    {[item.cohortId ? item.cohortName || t('Một khóa') : t('Toàn tổ chức'), item.publishedAt ? new Date(item.publishedAt).toLocaleDateString(intlLocale()) : null, YSWD_STATE_LABELS[item.status]].filter(Boolean).join(' · ')}
                  </p>
                  {canEdit(item) && (
                    <div className="mt-2">
                      <Button type="button" variant="quiet" aria-expanded={editing === item.id} onClick={() => setEditing(editing === item.id ? null : item.id)}>
                        {editing === item.id ? t('Hủy chỉnh sửa') : t('Chỉnh sửa')}
                      </Button>
                      {editing === item.id && (
                        <RevealPanel>
                          <YswdForm item={item} cohorts={cohorts} proposals={proposals} needsCohort={needsCohort} busy={busy} onCancel={() => setEditing(null)} onSave={async (payload) => { if (await onUpdate(item.id, payload)) setEditing(null); }} />
                        </RevealPanel>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
